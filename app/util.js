'use strict';
// 通用工具：转义、Cookie、密码哈希、响应助手
const crypto = require('node:crypto');

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function now() {
  return Math.floor(Date.now() / 1000);
}

function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('hex');
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  try {
    const [algo, salt, hash] = String(stored).split('$');
    if (algo !== 'scrypt' || !salt || !hash) return false;
    const calc = crypto.scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1 });
    const expect = Buffer.from(hash, 'hex');
    return calc.length === expect.length && crypto.timingSafeEqual(calc, expect);
  } catch {
    return false;
  }
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setCookie(res, name, value, opts = {}) {
  const bits = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (opts.secure !== false) bits.push('Secure');
  if (opts.maxAge) bits.push(`Max-Age=${opts.maxAge}`);
  const prev = res.getHeader('Set-Cookie');
  const one = bits.join('; ');
  res.setHeader('Set-Cookie', prev ? [].concat(prev, one) : [one]);
}

function clearCookie(res, name) {
  setCookie(res, name, '', { maxAge: 0 });
}

function sendJson(res, status, obj, headers = {}) {
  const body = JSON.stringify(obj);
  securityHeaders(res);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(body);
}

function sendHtml(res, status, html, headers = {}) {
  securityHeaders(res);
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    ...headers,
  });
  res.end(html);
}

function sendText(res, status, text) {
  securityHeaders(res);
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

function readJsonBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

// 状态变更请求防护：自定义头 + 同源(Origin == Host)校验
// 仅允许：带 X-Requested-With 头，且 Origin 主机名与请求 Host 一致（无 Origin 视为非浏览器客户端放行）
function checkMutation(req) {
  if (req.headers['x-requested-with'] !== 'blog') return false;
  const origin = req.headers.origin;
  if (!origin) return true; // curl 等非浏览器客户端
  const host = req.headers.host;
  if (!host) return false;
  try {
    const o = new URL(origin);
    const h = host.split(':')[0].toLowerCase();
    return o.hostname.toLowerCase() === h;
  } catch {
    return false;
  }
}

// 统一安全响应头（HSTS / 防嵌套 / CSP / 引荐策略）
function securityHeaders(res, extra) {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'"
  );
  if (extra) for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
}

function stripHtml(html) {
  return String(html)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function excerptOf(text, n = 160) {
  const plain = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > n ? plain.slice(0, n) + '…' : plain;
}

module.exports = {
  escapeHtml,
  now,
  randomToken,
  hashPassword,
  verifyPassword,
  parseCookies,
  setCookie,
  clearCookie,
  sendJson,
  sendHtml,
  sendText,
  readJsonBody,
  checkMutation,
  securityHeaders,
  stripHtml,
  excerptOf,
};
