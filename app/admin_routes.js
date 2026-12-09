'use strict';
// 管理后台 API：首次设置、登录会话、文章、备忘录(TG存储)、账号批量管理、IP 安全、设置
const crypto = require('node:crypto');
const U = require('./util');
const SEARCH = require('./search');
const MD = require('./md');
const TG = require('./tg');
const IPS = require('./ipsec');
const { getSetting, setSetting, bumpCounter, hashPassword } = require('./db');
const { verifyPassword, now } = require('./util');

const COOKIE = 'mb_a';

function sha(s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex');
}

function createSession(req, res, db, kind, username = '') {
  const token = U.randomToken(24);
  db.prepare('INSERT INTO sessions(token_hash, kind, username, created, expires, ip) VALUES(?,?,?,?,?,?)').run(
    sha(token),
    kind,
    String(username || '').slice(0, 64),
    now(),
    now() + 7 * 24 * 3600,
    String((req.socket && req.socket.remoteAddress) || '').slice(0, 64)
  );
  U.setCookie(res, kind === 'admin' ? COOKIE : 'mb_u', token, {
    maxAge: 7 * 24 * 3600,
    secure: Boolean(req.socket.encrypted),
  });
  return token;
}

function adminSession(req, db) {
  const tok = U.parseCookies(req)[COOKIE];
  if (!tok) return null;
  const row = db
    .prepare('SELECT username FROM sessions WHERE token_hash=? AND kind=? AND expires>?')
    .get(sha(tok), 'admin', now());
  return row ? { username: row.username || getSetting(db, 'admin_user') || 'admin' } : null;
}

function requireAdmin(req, res, db) {
  const s = adminSession(req, db);
  if (!s) {
    U.sendJson(res, 401, { ok: false, error: '未登录或会话已过期' });
    return null;
  }
  return s;
}

function verifyAdminPass(db, password) {
  const h = getSetting(db, 'admin_hash');
  if (!h) return false;
  return verifyPassword(password, h);
}

function tgInfo(db) {
  const token = getSetting(db, 'tg_token') || '';
  const chatId = getSetting(db, 'tg_chat_id') || '';
  return { token, chatId, bound: Boolean(token && chatId), title: getSetting(db, 'tg_chat_title') || '' };
}

function needTg(res, db) {
  const t = tgInfo(db);
  if (!t.bound) {
    U.sendJson(res, 400, { ok: false, error: '请先在「设置」中绑定 Telegram 机器人与会话' });
    return null;
  }
  return t;
}

function bad(res, msg, status = 400) {
  U.sendJson(res, status, { ok: false, error: msg });
}

// ---------- 路由入口 ----------
async function handleAdmin(ctx, req, res, u) {
  const { db } = ctx;
  const pathname = u.pathname;

  // 备忘录视频流（需管理员登录）
  const mFile = /^\/tgfile\/(\d+)$/.exec(pathname);
  if (mFile) {
    if (!requireAdmin(req, res, db)) return;
    const memo = db.prepare("SELECT * FROM memos WHERE id=? AND kind='video'").get(Number(mFile[1]));
    if (!memo || !memo.file_id) {
      bad(res, '文件不存在', 404);
      return;
    }
    const t = tgInfo(db);
    if (!t.token) {
      bad(res, 'Telegram 未绑定', 400);
      return;
    }
    try {
      await TG.streamTgFile(t.token, memo.file_id, req, res);
    } catch (e) {
      if (!res.headersSent) bad(res, '获取视频失败: ' + String(e.message).slice(0, 120), 502);
      else res.destroy();
    }
    return;
  }

  if (!pathname.startsWith('/api/')) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      ctx.serveShell(res);
      return;
    }
    U.sendText(res, 405, 'method not allowed');
    return;
  }

  const isMut = req.method === 'POST' || req.method === 'DELETE' || req.method === 'PUT';
  if (isMut && !U.checkMutation(req)) {
    bad(res, '请求被拒绝', 403);
    return;
  }

  // ---- 免登录接口 ----
  if (pathname === '/api/bootstrap' && req.method === 'GET') {
    const adminUser = getSetting(db, 'admin_user') || '';
    const session = adminSession(req, db);
    U.sendJson(res, 200, {
      ok: true,
      needSetup: !adminUser,
      authed: Boolean(session),
      adminUser: adminUser,
      cfg: { blogUrl: ctx.blogUrl(), adminUrl: ctx.adminUrl(), siteName: '我的博客' },
    });
    return;
  }

  if (pathname === '/api/setup' && req.method === 'POST') {
    if (getSetting(db, 'admin_user')) {
      bad(res, '管理员已初始化', 400);
      return;
    }
    const b = await readBody(req);
    const username = String(b.username || '').trim();
    const password = String(b.password || '');
    if (!/^[\w一-龥-]{2,32}$/.test(username)) {
      bad(res, '用户名需为 2-32 位字母/数字/下划线/中文');
      return;
    }
    if (password.length < 8 || password.length > 128) {
      bad(res, '密码至少 8 位');
      return;
    }
    setSetting(db, 'admin_user', username);
    setSetting(db, 'admin_hash', hashPassword(password));
    createSession(req, res, db, 'admin', username);
    U.sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname === '/api/login' && req.method === 'POST') {
    const ipKey = ctx.ipKey || '?';
    if (ctx.loginLimited(ipKey)) {
      bad(res, '尝试次数过多，请 10 分钟后再试', 429);
      return;
    }
    const b = await readBody(req);
    const username = String(b.username || '').trim();
    const password = String(b.password || '');
    const adminUser = getSetting(db, 'admin_user') || '';
    if (!adminUser || username !== adminUser || !verifyAdminPass(db, password)) {
      ctx.loginFail(ipKey);
      bad(res, '账号或密码错误', 401);
      return;
    }
    ctx.loginOk(ipKey);
    createSession(req, res, db, 'admin', adminUser);
    U.sendJson(res, 200, { ok: true });
    return;
  }

  // ---- 以下需管理员登录 ----
  const session = requireAdmin(req, res, db);
  if (!session) return;

  if (pathname === '/api/logout' && req.method === 'POST') {
    const tok = U.parseCookies(req)[COOKIE];
    if (tok) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha(tok));
    U.clearCookie(res, COOKIE);
    U.sendJson(res, 200, { ok: true });
    return;
  }

  // ===== 概览 =====
  if (pathname === '/api/dashboard' && req.method === 'GET') {
    const today = new Date().toISOString().slice(0, 10);
    const since = now() - 48 * 3600;
    const one = (sql, ...args) => Number((db.prepare(sql).get(...args) || { c: 0 }).c || 0);
    U.sendJson(res, 200, {
      ok: true,
      stats: {
        published: one("SELECT COUNT(*) c FROM posts WHERE status='published'"),
        drafts: one("SELECT COUNT(*) c FROM posts WHERE status='draft'"),
        visits: ctx.counter('visits_total'),
        today: Number((db.prepare('SELECT val FROM visits_daily WHERE day=?').get(today) || { val: 0 }).val),
        accounts: one('SELECT COUNT(*) c FROM accounts'),
        bans: one('SELECT COUNT(*) c FROM bans'),
        logs48: one('SELECT COUNT(*) c FROM ip_logs WHERE ts > ?', since),
        malicious48: one('SELECT COUNT(*) c FROM ip_logs WHERE ts > ? AND malicious=1', since),
        memos: one('SELECT COUNT(*) c FROM memos'),
        tgBound: tgInfo(db).bound ? 1 : 0,
      },
      adminUser: session.username,
    });
    return;
  }

  // ===== 文章 =====
  if (pathname === '/api/posts' && req.method === 'GET') {
    const q = (u.searchParams.get('q') || '').slice(0, 100);
    const status = ['all', 'published', 'draft'].includes(u.searchParams.get('status'))
      ? u.searchParams.get('status')
      : 'all';
    const page = Math.max(1, Number(u.searchParams.get('page') || 1));
    const pageSize = Math.min(50, Math.max(5, Number(u.searchParams.get('pageSize') || 20)));
    let items;
    let total;
    if (q) {
      total = SEARCH.count(db, q, { status });
      const all = SEARCH.search(db, q, { limit: 500, status });
      items = all.slice((page - 1) * pageSize, page * pageSize);
    } else {
      const where = status === 'all' ? '' : 'WHERE status=?';
      const args = status === 'all' ? [] : [status];
      total = Number((db.prepare(`SELECT COUNT(*) c FROM posts ${where}`).get(...args) || { c: 0 }).c);
      items = db
        .prepare(
          `SELECT id, title, excerpt, tags, status, updated_at, views FROM posts ${where}
           ORDER BY updated_at DESC LIMIT ? OFFSET ?`
        )
        .all(...args, pageSize, (page - 1) * pageSize);
    }
    U.sendJson(res, 200, { ok: true, items, total, page, pageSize });
    return;
  }

  if (pathname === '/api/post' && req.method === 'GET') {
    const id = Number(u.searchParams.get('id') || 0);
    const post = db.prepare('SELECT * FROM posts WHERE id=?').get(id);
    if (!post) {
      bad(res, '文章不存在', 404);
      return;
    }
    U.sendJson(res, 200, { ok: true, post });
    return;
  }

  if (pathname === '/api/post' && req.method === 'POST') {
    const b = await readBody(req, 4 * 1024 * 1024);
    const title = String(b.title || '').trim().slice(0, 200);
    const content = String(b.content || '').slice(0, 2 * 1024 * 1024);
    const tags = String(b.tags || '').trim().slice(0, 500);
    const status = b.status === 'published' ? 'published' : 'draft';
    if (!title) {
      bad(res, '标题不能为空');
      return;
    }
    const id = Number(b.id || 0);
    const t = now();
    const excerpt = U.excerptOf(content);
    db.exec('BEGIN');
    try {
      let old = null;
      let newId = id;
      if (id) {
        old = db.prepare('SELECT * FROM posts WHERE id=?').get(id);
        if (!old) throw new Error('文章不存在');
        db.prepare('UPDATE posts SET title=?, content=?, excerpt=?, tags=?, status=?, updated_at=? WHERE id=?').run(
          title, content, excerpt, tags, status, t, id
        );
      } else {
        const r = db
          .prepare(
            'INSERT INTO posts(title, content, excerpt, tags, status, created_at, updated_at) VALUES(?,?,?,?,?,?,?)'
          )
          .run(title, content, excerpt, tags, status, t, t);
        newId = Number(r.lastInsertRowid);
        bumpCounter(db, 'posts_created', 1);
      }
      const post = db.prepare('SELECT * FROM posts WHERE id=?').get(newId);
      SEARCH.indexPost(db, post, old);
      db.exec('COMMIT');
      U.sendJson(res, 200, { ok: true, id: newId });
    } catch (e) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* ignore */
      }
      bad(res, String(e.message || e).slice(0, 200), 500);
    }
    return;
  }

  if (pathname === '/api/post/delete' && req.method === 'POST') {
    const b = await readBody(req);
    const id = Number(b.id || 0);
    const old = db.prepare('SELECT * FROM posts WHERE id=?').get(id);
    if (!old) {
      bad(res, '文章不存在', 404);
      return;
    }
    db.exec('BEGIN');
    try {
      SEARCH.removePost(db, old);
      db.prepare('DELETE FROM posts WHERE id=?').run(id);
      bumpCounter(db, 'posts_deleted', 1);
      db.exec('COMMIT');
      U.sendJson(res, 200, { ok: true });
    } catch (e) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* ignore */
      }
      bad(res, String(e.message || e), 500);
    }
    return;
  }

  if (pathname === '/api/preview' && req.method === 'POST') {
    const b = await readBody(req, 2 * 1024 * 1024);
    const html = MD.render(String(b.content || ''), { proxyTg: getSetting(db, 'proxy_tg_images') !== '0' });
    U.sendJson(res, 200, { ok: true, html });
    return;
  }

  // ===== 备忘录（文字/视频落 Telegram，不落盘） =====
  if (pathname === '/api/memos' && req.method === 'GET') {
    const page = Math.max(1, Number(u.searchParams.get('page') || 1));
    const pageSize = 24;
    const total = Number((db.prepare('SELECT COUNT(*) c FROM memos').get() || { c: 0 }).c);
    const items = db
      .prepare('SELECT id, kind, text, name, size, created_at, tg_msg_id FROM memos ORDER BY id DESC LIMIT ? OFFSET ?')
      .all(pageSize, (page - 1) * pageSize);
    U.sendJson(res, 200, { ok: true, items, total, page, pageSize });
    return;
  }

  if (pathname === '/api/memo/text' && req.method === 'POST') {
    const t = needTg(res, db);
    if (!t) return;
    const b = await readBody(req, 64 * 1024);
    const text = String(b.text || '').trim().slice(0, 4000);
    if (!text) {
      bad(res, '内容不能为空');
      return;
    }
    try {
      const msg = await TG.sendText(t.token, t.chatId, text);
      // 文字正文只存于 Telegram，本地仅保留引用（tg_msg_id / chat_id），不落盘
      db.prepare(
        "INSERT INTO memos(kind, tg_msg_id, chat_id, created_at) VALUES('text', ?, ?, ?)"
      ).run(msg.message_id, t.chatId, now());
      U.sendJson(res, 200, { ok: true, id: Number(db.prepare('SELECT last_insert_rowid() r').get().r) });
    } catch (e) {
      bad(res, '发送失败: ' + String(e.message).slice(0, 160), 502);
    }
    return;
  }

  if (pathname === '/api/memo/video' && req.method === 'POST') {
    const t = needTg(res, db);
    if (!t) return;
    const size = Number(req.headers['content-length'] || 0);
    if (!size || size > 50 * 1024 * 1024) {
      bad(res, size > 50 * 1024 * 1024 ? '视频超过 50MB（Telegram 机器人限制）' : '无法读取文件大小', 413);
      req.destroy();
      return;
    }
    const name = (u.searchParams.get('name') || 'video.mp4').replace(/[^\w.\-\u4e00-\u9fa5]/g, '_').slice(0, 80);
    const caption = (u.searchParams.get('caption') || '').slice(0, 1000);
    // 预检：token 无效时立即失败，不上传
    try {
      await TG.getMe(t.token);
    } catch (e) {
      bad(res, 'Telegram token 无效: ' + String(e.message).slice(0, 120), 400);
      req.resume();
      return;
    }
    try {
      const msg = await TG.sendVideoStream(t.token, t.chatId, req, { fileName: name, caption, size });
      db.prepare(
        "INSERT INTO memos(kind, text, file_id, tg_msg_id, chat_id, name, size, created_at) VALUES('video', ?, ?, ?, ?, ?, ?, ?)"
      ).run(caption || null, msg.video ? msg.video.file_id : msg.document ? msg.document.file_id : '', msg.message_id, t.chatId, name, size, now());
      U.sendJson(res, 200, { ok: true, id: Number(db.prepare('SELECT last_insert_rowid() r').get().r) });
    } catch (e) {
      // 若请求体尚未读完，先排空以便正常回包
      if (!req.readableEnded) await drain(req, 15_000);
      if (!res.headersSent) bad(res, '视频上传失败: ' + String(e.message).slice(0, 160), 502);
      else res.destroy();
    }
    return;
  }

  if (pathname === '/api/memo/delete' && req.method === 'POST') {
    const b = await readBody(req);
    const id = Number(b.id || 0);
    const memo = db.prepare('SELECT * FROM memos WHERE id=?').get(id);
    if (!memo) {
      bad(res, '备忘录不存在', 404);
      return;
    }
    const t = tgInfo(db);
    if (t.bound && memo.tg_msg_id && memo.chat_id) {
      await TG.deleteMessage(t.token, memo.chat_id, memo.tg_msg_id).catch(() => false);
    }
    db.prepare('DELETE FROM memos WHERE id=?').run(id);
    U.sendJson(res, 200, { ok: true });
    return;
  }

  // ===== 账号（批量管理） =====
  if (pathname === '/api/accounts' && req.method === 'GET') {
    const q = (u.searchParams.get('q') || '').slice(0, 64);
    const page = Math.max(1, Number(u.searchParams.get('page') || 1));
    const pageSize = 20;
    let total;
    let items;
    if (q) {
      const like = `%${q.replace(/[%_]/g, '')}%`;
      total = Number((db.prepare('SELECT COUNT(*) c FROM accounts WHERE username LIKE ?').get(like) || { c: 0 }).c);
      items = db
        .prepare('SELECT id, username, status, created_at FROM accounts WHERE username LIKE ? ORDER BY id DESC LIMIT ? OFFSET ?')
        .all(like, pageSize, (page - 1) * pageSize);
    } else {
      total = Number((db.prepare('SELECT COUNT(*) c FROM accounts').get() || { c: 0 }).c);
      items = db
        .prepare('SELECT id, username, status, created_at FROM accounts ORDER BY id DESC LIMIT ? OFFSET ?')
        .all(pageSize, (page - 1) * pageSize);
    }
    U.sendJson(res, 200, { ok: true, items, total, page, pageSize });
    return;
  }

  if (pathname === '/api/accounts/create' && req.method === 'POST') {
    const b = await readBody(req, 256 * 1024);
    const lines = String(b.text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (!lines.length) {
      bad(res, '请输入账号，每行一个：用户名:密码');
      return;
    }
    if (lines.length > 500) {
      bad(res, '单次最多 500 个');
      return;
    }
    let created = 0;
    const errors = [];
    const ins = db.prepare('INSERT INTO accounts(username, pass_hash, status, created_at) VALUES(?,?,?,?)');
    for (const line of lines.slice(0, 500)) {
      const m = /^([^:\s,，\t]+)[:\s,，\t]+(.+)$/.exec(line);
      if (!m) {
        errors.push(`格式错误: ${line.slice(0, 40)}`);
        continue;
      }
      const username = m[1].trim().slice(0, 64);
      const password = m[2].trim();
      if (!/^[\w一-龥-]{2,64}$/.test(username)) {
        errors.push(`用户名无效: ${username.slice(0, 30)}`);
        continue;
      }
      if (password.length < 6) {
        errors.push(`密码太短: ${username}`);
        continue;
      }
      try {
        ins.run(username, hashPassword(password), 'active', now());
        created++;
      } catch {
        errors.push(`已存在: ${username}`);
      }
    }
    U.sendJson(res, 200, { ok: true, created, errors: errors.slice(0, 30) });
    return;
  }

  if (pathname === '/api/accounts/batch' && req.method === 'POST') {
    const b = await readBody(req, 256 * 1024);
    const action = String(b.action || '');
    const ids = Array.isArray(b.ids) ? b.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 1000) : [];
    if (!ids.length) {
      bad(res, '请先选择账号');
      return;
    }
    if (!['enable', 'disable', 'delete'].includes(action)) {
      bad(res, '未知操作');
      return;
    }
    const ph = ids.map(() => '?').join(',');
    let affected = 0;
    if (action === 'delete') {
      const users = db.prepare(`SELECT username FROM accounts WHERE id IN (${ph})`).all(...ids).map((r) => r.username);
      affected = db.prepare(`DELETE FROM accounts WHERE id IN (${ph})`).run(...ids).changes;
      for (const un of users) {
        db.prepare("DELETE FROM sessions WHERE kind='user' AND username=?").run(un);
      }
    } else {
      const st = action === 'enable' ? 'active' : 'disabled';
      affected = db.prepare(`UPDATE accounts SET status=? WHERE id IN (${ph})`).run(st, ...ids).changes;
      if (action === 'disable') {
        // 停用即踢下线
        const users = db.prepare(`SELECT username FROM accounts WHERE id IN (${ph})`).all(...ids).map((r) => r.username);
        for (const un of users) {
          db.prepare("DELETE FROM sessions WHERE kind='user' AND username=?").run(un);
        }
      }
    }
    U.sendJson(res, 200, { ok: true, affected });
    return;
  }

  if (pathname === '/api/account/reset' && req.method === 'POST') {
    const b = await readBody(req);
    const id = Number(b.id || 0);
    const password = String(b.password || '');
    if (password.length < 6) {
      bad(res, '密码至少 6 位');
      return;
    }
    const row = db.prepare('SELECT * FROM accounts WHERE id=?').get(id);
    if (!row) {
      bad(res, '账号不存在', 404);
      return;
    }
    db.prepare('UPDATE accounts SET pass_hash=? WHERE id=?').run(hashPassword(password), id);
    db.prepare("DELETE FROM sessions WHERE kind='user' AND username=?").run(row.username);
    U.sendJson(res, 200, { ok: true });
    return;
  }

  // ===== 安全（封禁 / 日志） =====
  if (pathname === '/api/bans' && req.method === 'GET') {
    const page = Math.max(1, Number(u.searchParams.get('page') || 1));
    const pageSize = 50;
    const total = Number((db.prepare('SELECT COUNT(*) c FROM bans').get() || { c: 0 }).c);
    const rows = db.prepare('SELECT * FROM bans ORDER BY id DESC LIMIT ? OFFSET ?').all(pageSize, (page - 1) * pageSize);
    const items = rows.map((r) => ({
      id: r.id,
      display: banDisplay(r),
      note: r.note || '',
      hidden: Number(r.hidden) ? 1 : 0,
      created: r.created,
    }));
    U.sendJson(res, 200, { ok: true, items, total, page, pageSize });
    return;
  }

  if (pathname === '/api/ban' && req.method === 'POST') {
    const b = await readBody(req, 64 * 1024);
    const parts = String(b.input || '')
      .split(/[\s,，;；]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!parts.length) {
      bad(res, '请输入 IP / CIDR，可用空格、逗号或换行批量输入（支持 IPv4 / IPv6）');
      return;
    }
    if (parts.length > 500) {
      bad(res, '单次最多 500 条');
      return;
    }
    const note = String(b.note || '').slice(0, 100);
    let added = 0;
    const invalid = [];
    const ins = db.prepare('INSERT INTO bans(cidr, ver, start, end, note, hidden, created) VALUES(?,?,?,?,?,0,?)');
    for (const p of parts) {
      const c = IPS.parseCidr(p);
      if (!c) {
        invalid.push(p.slice(0, 40));
        continue;
      }
      try {
        ins.run(c.cidr, c.ver, c.start.toString(), c.end.toString(), note, now());
        added++;
      } catch {
        invalid.push(p.slice(0, 40));
      }
    }
    bansReload(ctx);
    U.sendJson(res, 200, { ok: true, added, invalid });
    return;
  }

  if (pathname === '/api/ban/delete' && req.method === 'POST') {
    const b = await readBody(req);
    db.prepare('DELETE FROM bans WHERE id=?').run(Number(b.id || 0));
    bansReload(ctx);
    U.sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname === '/api/logs' && req.method === 'GET') {
    const filter = u.searchParams.get('filter') || 'all';
    const page = Math.max(1, Number(u.searchParams.get('page') || 1));
    const pageSize = 30;
    const since = now() - 48 * 3600;
    let where = 'WHERE ts > ?';
    const args = [since];
    if (filter === 'malicious') {
      where += ' AND malicious=1';
    }
    const total = Number((db.prepare(`SELECT COUNT(*) c FROM ip_logs ${where}`).get(...args) || { c: 0 }).c);
    // 注意：绝不返回完整 IP，只返回掩码
    const items = db
      .prepare(
        `SELECT id, ts, masked, method, path, status, malicious, reason FROM ip_logs ${where}
         ORDER BY id DESC LIMIT ? OFFSET ?`
      )
      .all(...args, pageSize, (page - 1) * pageSize);
    const maliciousTotal = Number(
      (db.prepare('SELECT COUNT(*) c FROM ip_logs WHERE ts > ? AND malicious=1').get(since) || { c: 0 }).c
    );
    U.sendJson(res, 200, { ok: true, items, total, page, pageSize, maliciousTotal });
    return;
  }

  if (pathname === '/api/log/ban' && req.method === 'POST') {
    const b = await readBody(req);
    const row = db.prepare('SELECT ip, masked FROM ip_logs WHERE id=?').get(Number(b.log_id || 0));
    if (!row) {
      bad(res, '日志不存在', 404);
      return;
    }
    const info = IPS.normalizeIp(row.ip);
    if (!info) {
      bad(res, '无法解析该地址');
      return;
    }
    const cidr = info.ver === 4 ? `${info.ip}/32` : `${info.ip}/128`;
    try {
      const c = IPS.parseCidr(cidr);
      db.prepare('INSERT INTO bans(cidr, ver, start, end, note, hidden, created) VALUES(?,?,?,?,?,1,?)').run(
        c.cidr, c.ver, c.start.toString(), c.end.toString(), '按日志封禁', now()
      );
      bansReload(ctx);
    } catch (e) {
      bad(res, String(e.message || e), 500);
      return;
    }
    // 响应同样只含掩码
    U.sendJson(res, 200, { ok: true, display: row.masked });
    return;
  }

  // ===== 设置 =====
  if (pathname === '/api/settings' && req.method === 'GET') {
    const t = tgInfo(db);
    U.sendJson(res, 200, {
      ok: true,
      proxyTg: getSetting(db, 'proxy_tg_images') !== '0',
      tgBound: t.bound,
      tgChatTitle: t.title,
      blogUrl: ctx.blogUrl(),
      adminUrl: ctx.adminUrl(),
      adminUser: getSetting(db, 'admin_user') || '',
    });
    return;
  }

  if (pathname === '/api/settings' && req.method === 'POST') {
    const b = await readBody(req);
    if (b.proxy_tg !== undefined) setSetting(db, 'proxy_tg_images', b.proxy_tg ? '1' : '0');
    U.sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname === '/api/tg/bind' && req.method === 'POST') {
    const b = await readBody(req);
    const token = String(b.token || '').trim();
    if (!/^\d{5,20}:[A-Za-z0-9_-]{30,60}$/.test(token)) {
      bad(res, 'Bot Token 格式不正确（形如 123456789:ABCdef...）');
      return;
    }
    let me;
    try {
      me = await TG.getMe(token);
    } catch (e) {
      bad(res, 'Token 无效或网络不通: ' + String(e.message).slice(0, 140), 502);
      return;
    }
    let chatId = String(b.chat_id || '').trim();
    let title = '';
    if (!chatId) {
      try {
        const found = await TG.bindChat(token);
        if (!found) {
          bad(res, '未读到消息：请先给你的机器人发任意一条消息，再点「获取会话」');
          return;
        }
        chatId = String(found.chatId);
        title = String(found.title || '');
      } catch (e) {
        bad(res, '获取会话失败: ' + String(e.message).slice(0, 140), 502);
        return;
      }
    } else {
      if (!/^-?\d{5,30}$/.test(chatId)) {
        bad(res, '会话 ID 应为数字');
        return;
      }
      title = '手动指定';
    }
    try {
      await TG.sendText(token, chatId, '我的博客已连接，备忘录与视频将保存到这里。');
    } catch (e) {
      bad(res, '测试发送失败（机器人需要能向该会话发消息）: ' + String(e.message).slice(0, 140), 502);
      return;
    }
    setSetting(db, 'tg_token', token);
    setSetting(db, 'tg_chat_id', chatId);
    setSetting(db, 'tg_chat_title', title || (me.username ? '@' + me.username : chatId));
    U.sendJson(res, 200, { ok: true, username: me.username || '', title: title || me.username || chatId });
    return;
  }

  if (pathname === '/api/tg/test' && req.method === 'POST') {
    const t = needTg(res, db);
    if (!t) return;
    try {
      await TG.sendText(t.token, t.chatId, '测试消息：来自我的博客管理后台。');
      U.sendJson(res, 200, { ok: true });
    } catch (e) {
      bad(res, '发送失败: ' + String(e.message).slice(0, 140), 502);
    }
    return;
  }

  if (pathname === '/api/tg/unbind' && req.method === 'POST') {
    setSetting(db, 'tg_token', '');
    setSetting(db, 'tg_chat_id', '');
    setSetting(db, 'tg_chat_title', '');
    U.sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname === '/api/password' && req.method === 'POST') {
    const b = await readBody(req);
    const oldP = String(b.old_password || '');
    const newP = String(b.new_password || '');
    if (!verifyAdminPass(db, oldP)) {
      bad(res, '原密码错误', 401);
      return;
    }
    if (newP.length < 8 || newP.length > 128) {
      bad(res, '新密码至少 8 位');
      return;
    }
    setSetting(db, 'admin_hash', hashPassword(newP));
    U.sendJson(res, 200, { ok: true });
    return;
  }

  bad(res, '接口不存在', 404);
}

// ---------- 辅助 ----------
function banDisplay(row) {
  if (!Number(row.hidden)) return row.cidr;
  try {
    const c = IPS.parseCidr(row.cidr);
    if (!c) return '***';
    const ip = c.ver === 4 ? IPS.v4FromBigInt(c.start) : IPS.v6FromBigInt(c.start);
    return IPS.maskIp({ ver: c.ver, ip });
  } catch {
    return '***';
  }
}

function bansReload(ctx) {
  ctx.bans.load(ctx.db);
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('请求体过大'));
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
        reject(new Error('JSON 解析失败'));
      }
    });
    req.on('error', reject);
  });
}

function drain(req, timeoutMs) {
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      req.destroy();
      resolve();
    }, timeoutMs);
    req.on('data', () => {});
    req.on('end', () => {
      clearTimeout(t);
      resolve();
    });
    req.on('error', () => {
      clearTimeout(t);
      resolve();
    });
    req.resume();
  });
}

module.exports = { handleAdmin, requireAdmin, createSession, verifyAdminPass, adminSession };
