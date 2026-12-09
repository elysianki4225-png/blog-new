'use strict';
// IP 安全模块：IPv4/IPv6 归一化、CIDR 封禁、48 小时访问日志、恶意识别、访问量
const { now } = require('./util');

// ---------- IP 解析 ----------
function isV4(s) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(s);
}

function v4ToBigInt(s) {
  const p = s.split('.').map((x) => Number(x));
  if (p.length !== 4 || p.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) return null;
  return (BigInt(p[0]) << 24n) | (BigInt(p[1]) << 16n) | (BigInt(p[2]) << 8n) | BigInt(p[3]);
}

function v4FromBigInt(b) {
  return [Number(b >> 24n & 255n), Number(b >> 16n & 255n), Number(b >> 8n & 255n), Number(b & 255n)].join('.');
}

function parseV6(s) {
  // 返回8组 16bit 或 null；支持 :: 与内嵌 IPv4
  let addr = String(s).trim().toLowerCase();
  if (addr.startsWith('[') && addr.endsWith(']')) addr = addr.slice(1, -1);
  const zone = addr.indexOf('%');
  if (zone > 0) addr = addr.slice(0, zone);
  if (!addr.includes(':')) return null;
  let head = addr;
  let embed = null;
  if (addr.includes('.')) {
    const idx = addr.lastIndexOf(':');
    const v4 = v4ToBigInt(addr.slice(idx + 1));
    if (v4 == null) return null;
    embed = v4;
    head = addr.slice(0, idx);
  }
  const parts = head.split('::');
  if (parts.length > 2) return null;
  let groups;
  const toGroups = (seg) => (seg === '' ? [] : seg.split(':'));
  if (parts.length === 2) {
    const a = toGroups(parts[0]);
    const b = toGroups(parts[1]);
    const fill = 8 - a.length - b.length - (embed != null ? 2 : 0);
    if (fill < 0) return null;
    groups = [...a, ...Array(fill).fill('0'), ...b];
  } else {
    groups = toGroups(head);
  }
  if (embed != null) {
    groups.push(((embed >> 16n) & 0xffffn).toString(16));
    groups.push((embed & 0xffffn).toString(16));
  }
  if (groups.length !== 8) return null;
  const nums = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    nums.push(parseInt(g, 16));
  }
  return nums;
}

function v6ToBigInt(nums) {
  let b = 0n;
  for (const n of nums) b = (b << 16n) | BigInt(n);
  return b;
}

function v6FromBigInt(b) {
  const g = [];
  for (let i = 7; i >= 0; i--) g.push(Number((b >> BigInt(i * 16)) & 0xffffn).toString(16));
  return compressV6(g);
}

function compressV6(groups) {
  // 简单压缩最长零串
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < 8; i++) {
    if (groups[i] === '0') {
      if (curStart < 0) curStart = i;
      curLen++;
      if (curLen > bestLen) {
        bestLen = curLen;
        bestStart = curStart;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }
  const arr = [...groups];
  if (bestLen < 2) return arr.join(':');
  const head = arr.slice(0, bestStart).join(':');
  const tail = arr.slice(bestStart + bestLen).join(':');
  return `${head}::${tail}`;
}

// 归一化外部传入 IP；::ffff:a.b.c.d 视为 IPv4
function normalizeIp(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  if (s.startsWith('::ffff:') || s.startsWith('::FFFF:')) {
    const v4 = s.slice(7);
    if (isV4(v4)) return { ver: 4, ip: v4, big: v4ToBigInt(v4) };
  }
  if (isV4(s)) {
    const b = v4ToBigInt(s);
    return b == null ? null : { ver: 4, ip: s, big: b };
  }
  const g = parseV6(s);
  if (g) {
    const norm = compressV6(g.map((n) => n.toString(16)));
    return { ver: 6, ip: norm, big: v6ToBigInt(g) };
  }
  return null;
}

// 隐私掩码：v4 隐藏末段，v6 隐藏后 64 位（管理端永不返回完整 IP）
function maskIp(info) {
  if (!info) return '*';
  if (info.ver === 4) {
    const p = info.ip.split('.');
    return `${p[0]}.${p[1]}.${p[2]}.*`;
  }
  const g = parseV6(info.ip) || [0, 0, 0, 0, 0, 0, 0, 0];
  return compressV6(g.slice(0, 4).map((n) => n.toString(16))) + ':*';
}

// ---------- CIDR ----------
function parseCidr(str) {
  let s = String(str || '').trim().toLowerCase();
  if (!s) return null;
  let bits;
  if (s.includes('/')) {
    const [addr, b] = s.split('/');
    bits = Number(b);
    s = addr;
  }
  const info = normalizeIp(s);
  if (!info) return null;
  const maxBits = info.ver === 4 ? 32 : 128;
  if (bits == null || Number.isNaN(bits)) bits = maxBits;
  if (bits < 0 || bits > maxBits) return null;
  const mask = bits === 0 ? 0n : ((1n << BigInt(bits)) - 1n) << BigInt(maxBits - bits);
  const start = info.big & mask;
  const end = start | ((1n << BigInt(maxBits)) - 1n - mask);
  return { cidr: `${info.ip}/${bits}`, ver: info.ver, start, end, bits };
}

// ---------- 封禁缓存（内存，二分查找） ----------
class BanCache {
  constructor() {
    this.v4 = [];
    this.v6 = [];
  }
  load(db) {
    const rows = db.prepare('SELECT cidr FROM bans').all();
    const v4 = [];
    const v6 = [];
    for (const r of rows) {
      const c = parseCidr(r.cidr);
      if (!c) continue;
      (c.ver === 4 ? v4 : v6).push(c);
    }
    v4.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    v6.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    this.v4 = v4;
    this.v6 = v6;
  }
  test(info) {
    if (!info) return false;
    const arr = info.ver === 4 ? this.v4 : this.v6;
    const v = info.big;
    let lo = 0;
    let hi = arr.length - 1;
    let hit = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const c = arr[mid];
      if (c.start > v) hi = mid - 1;
      else if (c.end < v) lo = mid + 1;
      else {
        hit = c;
        break;
      }
    }
    return Boolean(hit);
  }
}

// ---------- 恶意识别 ----------
const BAD_PATH = /\/(\.env|\.git|\.svn|\.DS_Store|wp-login|wp-admin|wp-content|xmlrpc|phpmyadmin|etc\/passwd|etc\/shadow|actuator|vendor\/phpunit|cgi-bin|shell|manager\/html|\.aws|id_rsa|\.svn\/|config\.json|\.htaccess|phpinfo|boaform|tsstatus|login\.action|actuator\/env)/i;
const BAD_UA = /(sqlmap|nmap|zgrab|masscan|nikto|dirbuster|gobuster|wpscan|acunetix|hydra|nessus|nessus|netsparker|arachni|metasploit|masscan|censys|shodan)/i;

class Threat {
  constructor() {
    this.f404 = new Map(); // ip -> {n, win}
    this.timer = setInterval(() => this.decay(), 60_000);
    this.timer.unref?.();
  }
  decay() {
    const t = Date.now();
    for (const [k, v] of this.f404) if (t - v.win > 120_000) this.f404.delete(k);
  }
  // 返回 {malicious, reason} 或 null
  judge(req, status, ipKey) {
    const url = req.url || '/';
    const pathOnly = url.split('?')[0];
    const ua = String(req.headers['user-agent'] || '');
    if (BAD_PATH.test(pathOnly)) return { malicious: 1, reason: '敏感路径探测' };
    if (ua && BAD_UA.test(ua)) return { malicious: 1, reason: '攻击工具UA' };
    if (status === 404 || status === 403) {
      const t = Date.now();
      let e = this.f404.get(ipKey);
      if (!e || t - e.win > 60_000) {
        e = { n: 0, win: t };
        this.f404.set(ipKey, e);
      }
      e.n++;
      if (e.n >= 20) return { malicious: 1, reason: `${Math.floor((t - e.win) / 1000) || 1}s 内 ${e.n} 次 404/403` };
    }
    return null;
  }
}

// ---------- 访问日志（保留 48h） ----------
const LOG_TTL = 48 * 3600;

class LogStore {
  constructor(db) {
    this.db = db;
    this.ins = db.prepare(
      'INSERT INTO ip_logs(ts, ip, masked, host, method, path, status, malicious, reason) VALUES(?,?,?,?,?,?,?,?,?)'
    );
  }
  write(info, req, status, threat) {
    const t = threat || { malicious: 0, reason: '' };
    try {
      this.ins.run(
        now(),
        info ? info.ip : '?',
        maskIp(info),
        String(req.headers.host || '').slice(0, 80),
        String(req.method || '').slice(0, 8),
        String((req.url || '/').split('?')[0]).slice(0, 200),
        status | 0,
        t.malicious ? 1 : 0,
        String(t.reason || '').slice(0, 120)
      );
    } catch {
      /* 日志失败不影响业务 */
    }
  }
  purge() {
    try {
      this.db.prepare('DELETE FROM ip_logs WHERE ts < ?').run(now() - LOG_TTL);
      this.db.prepare('DELETE FROM visits_daily WHERE day < date(\'now\', \'-30 day\')').run();
      this.db.prepare('DELETE FROM sessions WHERE expires < ?').run(now());
    } catch {
      /* ignore */
    }
  }
}

// ---------- 访问量 ----------
function recordVisit(db, req) {
  // 每浏览器每天计一次（cookie mb_vd），另累计总数
  const cookies = req.headers.cookie || '';
  const m = /(?:^|;\s*)mb_vd=([^;]+)/.exec(cookies);
  const today = new Date().toISOString().slice(0, 10);
  let fresh = false;
  if (!m || decodeURIComponent(m[1]) !== today) fresh = true;
  if (fresh) {
    db.prepare('INSERT INTO counters(key, val) VALUES(\'visits_total\', 1) ON CONFLICT(key) DO UPDATE SET val=val+1').run();
    db.prepare('INSERT INTO visits_daily(day, val) VALUES(?, 1) ON CONFLICT(day) DO UPDATE SET val=val+1').run(today);
    return true; // 需要下发 cookie
  }
  return false;
}

module.exports = {
  normalizeIp,
  maskIp,
  parseCidr,
  v4FromBigInt,
  v6FromBigInt,
  BanCache,
  Threat,
  LogStore,
  recordVisit,
  parseV6,
  compressV6,
};
