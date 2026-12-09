'use strict';
// 博客前台：服务端渲染页面 + 公开 API + 账号登录
const U = require('./util');
const V = require('./views');
const SEARCH = require('./search');
const MD = require('./md');
const { verifyPassword } = require('./util');

const PAGE_SIZE = 10;

function listPosts(db, { page = 1, q = '' } = {}) {
  const total = q
    ? SEARCH.count(db, q, { status: 'published' })
    : Number(db.prepare("SELECT COUNT(*) c FROM posts WHERE status='published'").get().c || 0);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const p = Math.min(Math.max(1, page), totalPages);
  let items;
  if (q) {
    const all = SEARCH.search(db, q, { limit: 500, status: 'published' });
    items = all.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE);
  } else {
    items = db
      .prepare(
        "SELECT id, title, excerpt, tags, updated_at, views FROM posts WHERE status='published' ORDER BY updated_at DESC LIMIT ? OFFSET ?"
      )
      .all(PAGE_SIZE, (p - 1) * PAGE_SIZE);
  }
  return { items, page: p, totalPages, total, q };
}

async function handleBlogPage(ctx, req, res, u) {
  const { db } = ctx;
  const pathname = u.pathname;

  // ---- 公开 API ----
  if (pathname === '/api/search' && req.method === 'GET') {
    const q = (u.searchParams.get('q') || '').slice(0, 100);
    const page = Number(u.searchParams.get('page') || 1);
    const r = listPosts(db, { page, q });
    U.sendJson(res, 200, { ok: true, ...r });
    return;
  }

  if (pathname === '/api/stats' && req.method === 'GET') {
    const today = new Date().toISOString().slice(0, 10);
    U.sendJson(res, 200, {
      ok: true,
      visits: ctx.counter('visits_total'),
      today: Number((db.prepare('SELECT val FROM visits_daily WHERE day=?').get(today) || { val: 0 }).val),
      posts: Number(db.prepare("SELECT COUNT(*) c FROM posts WHERE status='published'").get().c),
    });
    return;
  }

  if (pathname === '/api/me' && req.method === 'GET') {
    const me = currentUser(ctx, req);
    U.sendJson(res, 200, { ok: true, username: me || null });
    return;
  }

  // ---- 登录（表单） ----
  if (pathname === '/login' && req.method === 'POST') {
    const raw = await readBody(req, 64 * 1024);
    const form = parseForm(raw);
    const username = String(form.username || '').slice(0, 64);
    const password = String(form.password || '');
    if (ctx.loginLimited(ctx.ipKey)) {
      U.sendHtml(res, 429, V.blogLogin({ cfg: ctx.siteCfg(), error: '尝试次数过多，请 10 分钟后再试', username }));
      return;
    }
    const row = db.prepare('SELECT * FROM accounts WHERE username=?').get(username);
    if (!row || row.status !== 'active' || !verifyPassword(password, row.pass_hash)) {
      ctx.loginFail(ctx.ipKey);
      U.sendHtml(res, 401, V.blogLogin({ cfg: ctx.siteCfg(), error: '用户名或密码错误', username }));
      return;
    }
    ctx.loginOk(ctx.ipKey);
    ctx.createSession(req, res, 'user', row.username);
    res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  if (pathname === '/logout' && req.method === 'POST') {
    const { clearCookie } = require('./util');
    const tok = U.parseCookies(req).mb_u;
    if (tok) {
      const crypto = require('node:crypto');
      ctx.db.prepare("DELETE FROM sessions WHERE token_hash=? AND kind='user'").run(
        crypto.createHash('sha256').update(tok).digest('hex')
      );
    }
    clearCookie(res, 'mb_u');
    res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    U.sendText(res, 405, 'method not allowed');
    return;
  }

  // ---- 页面 ----
  const cfg = ctx.siteCfg();

  // 访问量统计（HTML 页面，按浏览器每日去重）
  const accept = String(req.headers.accept || '');
  const isPage = pathname === '/' || /^\/post\/\d+$/.test(pathname);
  if (isPage && accept.includes('text/html')) {
    const today = new Date().toISOString().slice(0, 10);
    const cookies = U.parseCookies(req);
    if (cookies.mb_vd !== today) {
      ctx.bump('visits_total', 1);
      db.prepare('INSERT INTO visits_daily(day, val) VALUES(?, 1) ON CONFLICT(day) DO UPDATE SET val=val+1').run(today);
      cfg.visits = ctx.counter('visits_total');
      cfg.today = Number((db.prepare('SELECT val FROM visits_daily WHERE day=?').get(today) || { val: 0 }).val);
      U.setCookie(res, 'mb_vd', today, { maxAge: 60 * 60 * 24 * 400, secure: ctx.isTls });
    }
  }

  if (pathname === '/') {
    const q = (u.searchParams.get('q') || '').slice(0, 100);
    const page = Number(u.searchParams.get('page') || 1);
    const r = listPosts(db, { page, q });
    U.sendHtml(res, 200, V.blogHome({ ...r, posts: r.items, cfg }));
    return;
  }

  const mPost = /^\/post\/(\d+)$/.exec(pathname);
  if (mPost) {
    const id = Number(mPost[1]);
    const post = db.prepare("SELECT * FROM posts WHERE id=? AND status='published'").get(id);
    if (!post) {
      U.sendHtml(res, 404, V.errorPage(404, '文章不存在或未发布', cfg));
      return;
    }
    db.prepare('UPDATE posts SET views=views+1 WHERE id=?').run(id);
    post.views = Number(post.views) + 1;
    post.html = MD.render(post.content, { proxyTg: ctx.get('proxy_tg_images', '1') !== '0' });
    U.sendHtml(res, 200, V.blogPost({ post, cfg }));
    return;
  }

  if (pathname === '/login') {
    const me = currentUser(ctx, req);
    if (me) {
      res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    U.sendHtml(res, 200, V.blogLogin({ cfg }));
    return;
  }

  U.sendHtml(res, 404, V.errorPage(404, '页面不存在', cfg));
}

function currentUser(ctx, req) {
  const cookies = U.parseCookies(req);
  const tok = cookies.mb_u;
  if (!tok) return null;
  const crypto = require('node:crypto');
  const hash = crypto.createHash('sha256').update(tok).digest('hex');
  const row = ctx.db
    .prepare('SELECT username FROM sessions WHERE token_hash=? AND kind=? AND expires>?')
    .get(hash, 'user', U.now());
  return row ? row.username : null;
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function parseForm(raw) {
  const out = {};
  for (const kv of String(raw).split('&')) {
    const i = kv.indexOf('=');
    if (i < 0) continue;
    const k = decodeURIComponent(kv.slice(0, i).replace(/\+/g, ' '));
    const v = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' '));
    out[k] = v;
  }
  return out;
}

module.exports = { handleBlogPage, listPosts, parseForm, readBody, currentUser };
