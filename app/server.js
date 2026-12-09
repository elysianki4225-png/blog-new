#!/usr/bin/env node
'use strict';
// 我的博客 —— 单进程服务：博客前台 + 管理后台 + 图片/文件中转 + IP 安全
// 零第三方依赖（node:sqlite + 内置 http/https/fetch），适合小内存 VPS
const http = require('node:http');
const https = require('node:https');
const tls = require('node:tls');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { open: openDb, getSetting, setSetting, getCounter, bumpCounter } = require('./db');
const U = require('./util');
const IPS = require('./ipsec');
const SEARCH = require('./search');
const MD = require('./md');
const V = require('./views');
const { handleAdmin, requireAdmin, createSession, verifyAdminPass } = require('./admin_routes');
const { handleBlogApi, handleBlogPage } = require('./blog_routes');

// ---------- 配置 ----------
function loadEnvFile(p) {
  try {
    const raw = fs.readFileSync(p, 'utf8');
    for (const line of raw.split('\n')) {
      const s = line.trim();
      if (!s || s.startsWith('#')) continue;
      const i = s.indexOf('=');
      if (i < 1) continue;
      const k = s.slice(0, i).trim();
      let v = s.slice(i + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!(k in process.env)) process.env[k] = v;
    }
  } catch {
    /* 无 env 文件则用环境变量 */
  }
}

const APP_DIR = __dirname;
const ROOT_DIR = path.dirname(APP_DIR);
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT_DIR, 'data');
loadEnvFile(path.join(DATA_DIR, '.env'));

const CFG = {
  blogHost: (process.env.BLOG_HOST || 'localhost').toLowerCase(),
  adminHost: (process.env.ADMIN_HOST || 'admin.localhost').toLowerCase(),
  httpPort: Number(process.env.PORT_HTTP || 80),
  httpsPort: process.env.PORT_HTTPS === undefined ? 443 : Number(process.env.PORT_HTTPS),
  dataDir: DATA_DIR,
  staticDir: path.join(APP_DIR, 'static'),
  acmeWebroot: path.join(DATA_DIR, 'acme-webroot'),
  certDir: path.join(DATA_DIR, 'certs'),
};

const db = openDb(CFG.dataDir);
SEARCH.ensureIndex(db);

const bans = new IPS.BanCache();
bans.load(db);
const threat = new IPS.Threat();
const logs = new IPS.LogStore(db);

function cfgGet(k, d = '') {
  const v = getSetting(db, k);
  return v == null || v === '' ? d : v;
}
function cfgSet(k, v) {
  setSetting(db, k, v);
}

// 公网访问地址
function originOf(host, scheme) {
  const s = scheme || (CFG.httpsPort > 0 ? 'https' : 'http');
  const port = s === 'https' ? CFG.httpsPort : CFG.httpPort;
  const portPart =
    (s === 'https' && port !== 443 && port !== 0) || (s === 'http' && port !== 80 && port !== 0)
      ? `:${port}`
      : '';
  return `${s}://${host}${portPart}`;
}
function blogUrl() {
  return originOf(CFG.blogHost);
}
function adminUrl() {
  return originOf(CFG.adminHost);
}
function siteCfg() {
  return {
    blogUrl: blogUrl(),
    adminUrl: adminUrl(),
    visits: getCounter(db, 'visits_total'),
    today: Number(
      (db.prepare('SELECT val FROM visits_daily WHERE day=?').get(new Date().toISOString().slice(0, 10)) || { val: 0 }).val
    ),
    siteName: '我的博客',
  };
}

// ---------- 证书 ----------
function certPaths() {
  return {
    blog: { key: path.join(CFG.certDir, 'blog', 'privkey.pem'), cert: path.join(CFG.certDir, 'blog', 'fullchain.pem') },
    admin: { key: path.join(CFG.certDir, 'admin', 'privkey.pem'), cert: path.join(CFG.certDir, 'admin', 'fullchain.pem') },
    self: { key: path.join(CFG.certDir, 'self', 'key.pem'), cert: path.join(CFG.certDir, 'self', 'cert.pem') },
  };
}

function ensureSelfSigned() {
  const p = certPaths().self;
  if (fs.existsSync(p.key) && fs.existsSync(p.cert)) return p;
  try {
    fs.mkdirSync(path.dirname(p.key), { recursive: true });
    const san = `subjectAltName=DNS:${CFG.blogHost},DNS:${CFG.adminHost}`;
    const r = spawnSync(
      'openssl',
      [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
        '-keyout', p.key, '-out', p.cert,
        '-days', '825', '-subj', '/CN=self-signed',
        '-addext', san,
      ],
      { stdio: 'ignore' }
    );
    if (r.status === 0 && fs.existsSync(p.key)) return p;
  } catch {
    /* ignore */
  }
  return null;
}

function readKeyCert(p) {
  try {
    if (!fs.existsSync(p.key) || !fs.existsSync(p.cert)) return null;
    return { key: fs.readFileSync(p.key), cert: fs.readFileSync(p.cert) };
  } catch {
    return null;
  }
}

let sniMap = {};
let httpsServer = null;
let certState = { blog: 0, admin: 0 };

function buildCertState() {
  const p = certPaths();
  const blog = readKeyCert(p.blog);
  const admin = readKeyCert(p.admin);
  const self = blog ? null : readKeyCert(ensureSelfSigned());
  // SNI map uses SecureContext objects
  sniMap = {};
  if (blog) sniMap[CFG.blogHost] = new tls.SecureContext(blog);
  if (admin) sniMap[CFG.adminHost] = new tls.SecureContext(admin);
  if (self && CFG.blogHost) sniMap[CFG.blogHost] = sniMap[CFG.blogHost] || new tls.SecureContext(self);
  if (self && CFG.adminHost) sniMap[CFG.adminHost] = sniMap[CFG.adminHost] || new tls.SecureContext(self);
  // Default context for createServer: raw key/cert buffers
  const def = blog || self || (() => {
    const sp = ensureSelfSigned();
    return sp ? { key: fs.readFileSync(sp.key), cert: fs.readFileSync(sp.cert) } : null;
  })();
  try {
    certState.blog = fs.statSync(p.blog.cert).mtimeMs;
  } catch {
    certState.blog = 0;
  }
  try {
    certState.admin = fs.statSync(p.admin.cert).mtimeMs;
  } catch {
    certState.admin = 0;
  }
  return def;
}

function reloadCerts() {
  try {
    const def = buildCertState();
    if (httpsServer) {
      httpsServer.setSecureContext({ key: def.key, cert: def.cert });
      console.log('[cert] 证书已热加载');
    }
  } catch (e) {
    console.error('[cert] 热加载失败:', e.message);
  }
}

// ---------- 静态资源 ----------
const MIME = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function serveStatic(req, res, pathname) {
  const rel = pathname.replace(/^\/assets\//, '');
  const full = path.resolve(CFG.staticDir, rel);
  if (!full.startsWith(path.resolve(CFG.staticDir) + path.sep)) {
    U.sendText(res, 403, 'forbidden');
    return true;
  }
  let st;
  try {
    st = fs.statSync(full);
  } catch {
    return false;
  }
  if (!st.isFile()) return false;
  const ext = path.extname(full).toLowerCase();
  U.securityHeaders(res);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': st.size,
  });
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }
  fs.createReadStream(full)
    .on('error', () => res.destroy())
    .pipe(res);
  return true;
}

// ---------- ACME challenge ----------
function serveAcme(req, res, pathname) {
  if (!pathname.startsWith('/.well-known/acme-challenge/')) return false;
  const token = pathname.slice('/.well-known/acme-challenge/'.length);
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(token)) {
    U.sendText(res, 400, 'bad token');
    return true;
  }
  try {
    const file = path.join(CFG.acmeWebroot, token);
    const body = fs.readFileSync(file, 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    U.sendText(res, 404, 'not found');
  }
  return true;
}

// ---------- Telegram 图片代理（国内无法直连 t.me，经本机中转） ----------
async function imgProxy(req, res, u) {
  const target = u.searchParams.get('url') || '';
  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    U.sendText(res, 400, 'bad url');
    return;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    U.sendText(res, 400, 'bad protocol');
    return;
  }
  if (parsed.username || parsed.password) {
    U.sendText(res, 400, 'bad url');
    return;
  }
  if (!MD.isTgHost(parsed.hostname)) {
    U.sendText(res, 403, 'host not allowed');
    return;
  }
  try {
    const upstream = await fetch(parsed.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; myblog-image-proxy/1.0)' },
      redirect: 'follow',
      signal: AbortSignal.timeout(30_000),
    });
    const ctype = upstream.headers.get('content-type') || '';
    if (!upstream.ok || !/^image\//i.test(ctype)) {
      U.sendText(res, upstream.ok ? 415 : 502, upstream.ok ? 'not an image' : 'upstream error');
      return;
    }
    const len = Number(upstream.headers.get('content-length') || 0);
    if (len > 40 * 1024 * 1024) {
      U.sendText(res, 413, 'too large');
      return;
    }
    const out = {
      'Content-Type': ctype.split(';')[0],
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    };
    if (upstream.headers.get('content-length')) out['Content-Length'] = upstream.headers.get('content-length');
    res.writeHead(200, out);
    if (!upstream.body) {
      res.end();
      return;
    }
    let size = 0;
    const stream = ReadableFromWeb(upstream.body, (n) => {
      size += n;
      if (size > 40 * 1024 * 1024) throw new Error('too large');
    });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } catch (e) {
    if (!res.headersSent) U.sendText(res, 502, 'fetch failed: ' + String(e.message || e).slice(0, 120));
    else res.destroy();
  }
}

function ReadableFromWeb(web, onChunk) {
  const { Readable } = require('node:stream');
  const reader = web.getReader();
  return new Readable({
    async read() {
      try {
        const { done, value } = await reader.read();
        if (done) this.push(null);
        else {
          if (onChunk) onChunk(value.length);
          this.push(value);
        }
      } catch (e) {
        this.destroy(e);
      }
    },
    destroy(err, cb) {
      reader.cancel().catch(() => {});
      cb(err);
    },
  });
}

// ---------- 登录限速 ----------
const loginAttempts = new Map();
function loginLimited(ipKey) {
  const now = Date.now();
  let e = loginAttempts.get(ipKey);
  if (!e || now - e.reset > 10 * 60_000) {
    e = { n: 0, reset: now + 10 * 60_000 };
    loginAttempts.set(ipKey, e);
  }
  return e.n >= 8;
}
function loginFail(ipKey) {
  let e = loginAttempts.get(ipKey);
  if (!e) {
    e = { n: 0, reset: Date.now() + 10 * 60_000 };
    loginAttempts.set(ipKey, e);
  }
  e.n++;
}
function loginOk(ipKey) {
  loginAttempts.delete(ipKey);
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of loginAttempts) if (now > v.reset) loginAttempts.delete(k);
}, 60_000).unref?.();

// ---------- 请求上下文 ----------
function clientIp(req) {
  const raw = (req.socket && req.socket.remoteAddress) || '';
  return IPS.normalizeIp(raw);
}

function attachLogs(req, res, info) {
  res.on('finish', () => {
    try {
      const p = (req.url || '/').split('?')[0];
      if (p.startsWith('/assets/') || p.startsWith('/.well-known/')) return;
      const t = threat.judge(req, res.statusCode, info ? info.ip : '?');
      logs.write(info, req, res.statusCode, t);
    } catch {
      /* ignore */
    }
  });
}

// ---------- 路由 ----------
async function handle(req, res) {
  let u;
  try {
    u = new URL(req.url || '/', 'http://internal');
  } catch {
    U.sendText(res, 400, 'bad request');
    return;
  }
  const pathname = u.pathname;
  const isTls = Boolean(req.socket.encrypted);
  const hostHeader = String(req.headers.host || '').split(':')[0].toLowerCase();
  const isAdminHost = hostHeader === CFG.adminHost;

  // ACME（仅 80 端口）
  if (!isTls && serveAcme(req, res, pathname)) return;

  // 生产模式：80 端口全部跳转 HTTPS
  if (!isTls && CFG.httpsPort > 0) {
    const scheme = 'https';
    const port = CFG.httpsPort !== 443 ? `:${CFG.httpsPort}` : '';
    res.writeHead(301, {
      Location: `${scheme}://${hostHeader || CFG.blogHost}${port}${req.url || '/'}`,
      'Cache-Control': 'no-store',
    });
    res.end();
    return;
  }

  // IP 封禁检查
  const info = clientIp(req);
  const ipKey = info ? info.ip : '?';
  if (bans.test(info)) {
    attachLogs(req, res, info);
    U.sendHtml(res, 403, V.bannedPage(), { 'Cache-Control': 'no-store' });
    return;
  }
  attachLogs(req, res, info);

  // 静态资源
  if (pathname.startsWith('/assets/')) {
    if (serveStatic(req, res, pathname)) return;
    U.sendText(res, 404, 'not found');
    return;
  }

  // 图片代理（两个界面共用）
  if (pathname === '/img-proxy') {
    if (req.method !== 'GET') {
      U.sendText(res, 405, 'method not allowed');
      return;
    }
    await imgProxy(req, res, u);
    return;
  }

  const ctx = {
    db,
    cfg: CFG,
    bans,
    threat,
    logs,
    get: cfgGet,
    set: cfgSet,
    siteCfg,
    blogUrl,
    adminUrl,
    info,
    ipKey,
    loginLimited,
    loginFail,
    loginOk,
    isTls,
    originOf,
    bump: (k, n) => bumpCounter(db, k, n),
    counter: (k) => getCounter(db, k),
    requireAdmin: (rq, rs) => requireAdmin(rq, rs, db),
    createSession: (rq, rs, kind, username) => createSession(rq, rs, db, kind, username),
    verifyAdminPass: (p) => verifyAdminPass(db, p),
    serveShell: (rs) => {
      U.sendHtml(rs, 200, V.adminShell({ blogUrl: blogUrl(), adminUrl: adminUrl() }));
    },
  };

  try {
    if (isAdminHost) {
      await handleAdmin(ctx, req, res, u);
      return;
    }
    // 博客侧：/admin 跳转管理域名
    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      const port = CFG.httpsPort > 0 && CFG.httpsPort !== 443 ? `:${CFG.httpsPort}` : '';
      const scheme = CFG.httpsPort > 0 ? 'https' : 'http';
      res.writeHead(302, { Location: `${scheme}://${CFG.adminHost}${port}/`, 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    await handleBlogPage(ctx, req, res, u);
  } catch (e) {
    console.error('[error]', req.method, req.url, e);
    if (!res.headersSent) U.sendText(res, 500, '服务器内部错误');
    else res.destroy();
  }
}

// ---------- 启动 ----------
function start() {
  const requestHandler = (req, res) => {
    handle(req, res).catch((e) => {
      console.error('[fatal]', e);
      try {
        if (!res.headersSent) U.sendText(res, 500, '服务器内部错误');
        else res.destroy();
      } catch {
        /* ignore */
      }
    });
  };

  const httpServer = http.createServer(requestHandler);
  httpServer.keepAliveTimeout = 30_000;

  if (CFG.httpsPort > 0) {
    const def = buildCertState();
    httpsServer = https.createServer(
      {
        key: def.key,
        cert: def.cert,
        minVersion: 'TLSv1.2',
        SNICallback: (servername, cb) => {
          const ctx = sniMap[String(servername || '').toLowerCase()];
          cb(null, ctx || undefined);
        },
      },
      requestHandler
    );
    httpsServer.keepAliveTimeout = 30_000;
    httpsServer.on('tlsClientError', () => {});
    httpsServer.listen(CFG.httpsPort, '0.0.0.0', () => {
      console.log(`[https] 监听 :${CFG.httpsPort}  博客=${CFG.blogHost} 管理=${CFG.adminHost}`);
    });
  }

  httpServer.listen(CFG.httpPort, '0.0.0.0', () => {
    console.log(`[http] 监听 :${CFG.httpPort}`);
    if (CFG.httpsPort > 0) console.log(`[http] ACME webroot=${CFG.acmeWebroot}`);
    console.log(`[blog] ${blogUrl()}   [admin] ${adminUrl()}`);
  });

  // 证书热加载：SIGUSR1（acme.sh renewcmd）+ 定时检查
  process.on('SIGUSR1', reloadCerts);
  const certWatch = setInterval(() => {
    try {
      const p = certPaths();
      const b = fs.statSync(p.blog.cert).mtimeMs;
      const a = fs.statSync(p.admin.cert).mtimeMs;
      if (b !== certState.blog || a !== certState.admin) reloadCerts();
    } catch {
      /* ignore */
    }
  }, 5 * 60_000);
  certWatch.unref?.();

  // 定期清理：48h 日志 / 过期会话 / 30 天访问明细
  const purge = setInterval(() => logs.purge(), 60 * 60_000);
  purge.unref?.();
  logs.purge();

  let closing = false;
  const shutdown = (sig) => {
    if (closing) return;
    closing = true;
    console.log(`[shutdown] ${sig}`);
    clearInterval(certWatch);
    clearInterval(purge);
    threat.timer && clearInterval(threat.timer);
    try {
      httpServer.close();
      httpsServer && httpsServer.close();
    } catch {
      /* ignore */
    }
    setTimeout(() => {
      try {
        db.close();
      } catch {
        /* ignore */
      }
      process.exit(0);
    }, 800);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

if (require.main === module) {
  start();
}

module.exports = { CFG, db, start, blogUrl, adminUrl, siteCfg };
