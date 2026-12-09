'use strict';
// HTML 视图：博客服务端页面 + 管理端 SPA 外壳 + SVG 图标精灵（全部使用图标，不使用 emoji）
const { escapeHtml } = require('./util');

const ICONS = {
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>',
  moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 13.5-12.5z"/>',
  trash: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/>',
  close: '<path d="M18 6L6 18M6 6l12 12"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  settings: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
  video: '<path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="M21 2l-9.6 9.6M15.5 7.5l3 3"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  refresh: '<path d="M23 4v6h-6M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
  left: '<path d="M15 18l-6-6 6-6"/>',
  right: '<path d="M9 18l6-6-6-6"/>',
  send: '<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
  alert: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/>',
  home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  cpu: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M1 9h3M1 15h3M20 9h3M20 15h3"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6M10 14L21 3"/>',
  ban: '<circle cx="12" cy="12" r="10"/><path d="M4.93 4.93l14.14 14.14"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  inbox: '<path d="M21 8v13H3V8"/><path d="M1 3h22v5H1z"/><path d="M10 12h4"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
  bolt: '<path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>',
};

function icon(name, cls = '') {
  const body = ICONS[name] || ICONS.info;
  return `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
}

function sprite() {
  return `<svg class="sprite" xmlns="http://www.w3.org/2000/svg"><defs>${Object.entries(ICONS)
    .map(([k, v]) => `<symbol id="i-${k}" viewBox="0 0 24 24">${v}</symbol>`)
    .join('')}</defs></svg>`;
}

const THEME_INIT = `(function(){try{var t=localStorage.getItem('mb_theme');if(!t)t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.setAttribute('data-theme',t);}catch(e){document.documentElement.setAttribute('data-theme','light');}})();`;

function layout({ title, body, cfg = {}, extraHead = '' }) {
  const siteName = '我的博客';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#6750A4" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#141218" media="(prefers-color-scheme: dark)">
<title>${escapeHtml(title)} · ${siteName}</title>
<script>${THEME_INIT}</script>
<link rel="stylesheet" href="/assets/style.css">
${extraHead}
</head>
<body>
${sprite()}
${body}
<div class="snack-host" id="snack-host"></div>
<script src="/assets/blog.js" defer></script>
</body>
</html>`;
}

function topbar({ active = '', searchValue = '' } = {}) {
  return `<header class="topbar" id="topbar">
  <a class="brand" href="/">${icon('home', 'tonal-ic')}<span>我的博客</span></a>
  <div class="spacer"></div>
  <div class="topbar-actions">
    <button class="icon-btn" id="btn-focus-search" title="搜索" aria-label="搜索">${icon('search')}</button>
    <button class="icon-btn" id="btn-theme" title="切换主题" aria-label="切换主题">${icon('moon')}</button>
    <a class="icon-btn" id="btn-account" href="/login" title="账号" aria-label="账号">${icon('user')}</a>
  </div>
</header>`;
}

function footer(cfg) {
  const visits = Number(cfg.visits || 0);
  const today = Number(cfg.today || 0);
  return `<footer class="foot">
  <span class="visit-pill">${icon('eye', 'ic-sm')}总访问量 ${visits.toLocaleString('zh-CN')}</span>
  <span class="visit-pill">${icon('activity', 'ic-sm')}今日 ${today.toLocaleString('zh-CN')}</span>
  <span class="sep">|</span>
  <a href="${escapeHtml(cfg.adminUrl || '/admin')}">管理入口</a>
  <span class="sep">|</span>
  <span>${escapeHtml(cfg.siteName || '我的博客')}</span>
</footer>`;
}

function postCard(p) {
  const d = new Date(Number(p.updated_at) * 1000);
  const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const tags = String(p.tags || '')
    .split(/[,，\s]+/)
    .filter(Boolean)
    .slice(0, 3)
    .map((t) => `<span class="chip">${escapeHtml(t)}</span>`)
    .join('');
  return `<article class="card hoverable post-card" data-id="${Number(p.id)}" onclick="location.href='/post/${Number(p.id)}'" tabindex="0">
  <h3>${escapeHtml(p.title || '无标题')}</h3>
  <p class="excerpt">${escapeHtml(p.excerpt || '')}</p>
  <div class="post-meta">
    <span>${icon('clock', 'ic-sm')}${ds}</span>
    <span>${icon('eye', 'ic-sm')}${Number(p.views || 0)}</span>
    ${tags}
  </div>
</article>`;
}

function blogHome({ posts, page, totalPages, total, q, cfg }) {
  const list = posts.length
    ? posts.map(postCard).join('\n')
    : `<div class="empty">${icon('inbox')}<p>${q ? '没有找到相关文章' : '还没有发布文章'}</p></div>`;
  const pager =
    totalPages > 1
      ? `<div class="pager">
      <button class="btn btn-tonal btn-sm" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>${icon('left', 'ic-sm')}上一页</button>
      <span class="info">${page} / ${totalPages} 页 · 共 ${total} 篇</span>
      <button class="btn btn-tonal btn-sm" data-page="${page + 1}" ${page >= totalPages ? 'disabled' : ''}>下一页${icon('right', 'ic-sm')}</button>
    </div>`
      : '';
  const body = `${topbar()}
<main class="container" id="main">
  <div class="searchbox" style="max-width:none;margin-bottom:18px">
    ${icon('search')}
    <input id="home-search" type="search" placeholder="搜索文章…" value="${escapeHtml(q || '')}" autocomplete="off">
    <button class="icon-btn" id="search-clear" title="清空" aria-label="清空" style="display:${q ? 'inline-flex' : 'none'}">${icon('close', 'ic-sm')}</button>
  </div>
  <div class="section-title">${icon('list', 'ic-sm')}最新文章</div>
  <div class="list" id="post-list">${list}</div>
  <div id="pager-slot">${pager}</div>
</main>
${footer(cfg)}
<script>window.__BLOG__=${JSON.stringify({ page, totalPages, total, q: q || '' })};</script>`;
  return layout({ title: q ? `搜索：${q}` : '文章列表', body, cfg });
}

function blogPost({ post, cfg }) {
  const d = new Date(Number(post.updated_at) * 1000);
  const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const body = `${topbar()}
<main class="container">
  <article class="article">
    <a href="/" class="btn btn-text btn-sm" style="margin-bottom:10px">${icon('left', 'ic-sm')}返回列表</a>
    <h1>${escapeHtml(post.title)}</h1>
    <div class="post-meta" style="margin-bottom:18px">
      <span>${icon('clock', 'ic-sm')}${ds}</span>
      <span>${icon('eye', 'ic-sm')}${Number(post.views || 0)} 次浏览</span>
      ${String(post.tags || '')
        .split(/[,，\s]+/)
        .filter(Boolean)
        .map((t) => `<span class="chip">${escapeHtml(t)}</span>`)
        .join('')}
    </div>
    <div class="md-body">${post.html}</div>
  </article>
</main>
${footer(cfg)}`;
  return layout({ title: post.title || '文章', body, cfg });
}

function blogLogin({ cfg, error, username }) {
  const body = `${topbar()}
<div class="auth-wrap">
  <div class="auth-card">
    <div class="logo-row">${icon('user', 'ic-lg')}<h1>账号登录</h1></div>
    <p class="sub">登录后可访问受限内容</p>
    ${error ? `<div class="card card-filled" style="border-left:4px solid var(--md-error);margin-bottom:14px;color:var(--md-error);padding:12px 14px">${escapeHtml(error)}</div>` : ''}
    <form method="post" action="/login" id="login-form">
      <div class="field"><input name="username" id="f-user" required autocomplete="username" value="${escapeHtml(username || '')}" placeholder=" "><label for="f-user">用户名</label></div>
      <div class="field"><input name="password" id="f-pass" type="password" required autocomplete="current-password" placeholder=" "><label for="f-pass">密码</label></div>
      <button class="btn btn-filled btn-block" type="submit" style="margin-top:10px">${icon('logout', 'ic-sm')}登录</button>
    </form>
    <div style="text-align:center;margin-top:16px"><a href="/" class="btn btn-text btn-sm">${icon('left', 'ic-sm')}返回博客</a></div>
  </div>
</div>
${footer(cfg)}`;
  return layout({ title: '登录', body, cfg });
}

function errorPage(status, msg, cfg = {}) {
  const body = `${topbar()}
<div class="auth-wrap"><div class="auth-card" style="text-align:center">
  <div style="color:var(--md-error)">${icon(status === 404 ? 'search' : 'ban', 'ic-lg')}</div>
  <h1 style="margin-top:10px">${status}</h1>
  <p class="sub">${escapeHtml(msg || '出错了')}</p>
  <a class="btn btn-filled" href="/">${icon('home', 'ic-sm')}回到首页</a>
</div></div>`;
  return layout({ title: String(status), body, cfg });
}

function bannedPage() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>访问受限</title><script>${THEME_INIT}</script><link rel="stylesheet" href="/assets/style.css"></head><body>
<div class="auth-wrap"><div class="auth-card" style="text-align:center">
<div style="color:var(--md-error)">${icon('ban', 'ic-lg')}</div>
<h1 style="margin-top:10px">访问受限</h1>
<p class="sub">当前网络已被限制访问本站</p>
</div></div></body></html>`;
}

// 管理端 SPA 外壳
function adminShell(cfg) {
  const nav = [
    ['dashboard', 'grid', '概览'],
    ['posts', 'file', '文章'],
    ['memos', 'inbox', '备忘录'],
    ['accounts', 'users', '账号'],
    ['security', 'shield', '安全'],
    ['settings', 'settings', '设置'],
  ];
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>管理 · 我的博客</title>
<script>${THEME_INIT}</script>
<link rel="stylesheet" href="/assets/style.css">
</head>
<body>
${sprite()}
<div class="admin-shell">
  <aside class="drawer" id="drawer">
    <div class="drawer-brand">${icon('bolt')}<span>我的博客</span></div>
    ${nav
      .map(
        ([id, ic, label]) =>
          `<button class="nav-item" data-route="${id}">${icon(ic)}<span>${label}</span></button>`
      )
      .join('\n    ')}
    <div style="flex:1"></div>
    <a class="nav-item" href="${escapeHtml(cfg.blogUrl || '/')}" target="_blank" rel="noopener">${icon('external')}<span>查看博客</span></a>
    <button class="nav-item" id="nav-logout">${icon('logout')}<span>退出登录</span></button>
  </aside>
  <div class="scrim" id="scrim"></div>
  <div class="admin-main">
    <header class="topbar" id="topbar">
      <button class="icon-btn menu-btn" id="menu-btn" aria-label="菜单">${icon('menu')}</button>
      <span class="brand" style="font-size:17px">管理后台</span>
      <div class="spacer"></div>
      <div class="topbar-actions">
        <a class="icon-btn" href="${escapeHtml(cfg.blogUrl || '/')}" target="_blank" rel="noopener" title="打开博客">${icon('external')}</a>
        <button class="icon-btn" id="btn-theme" title="切换主题" aria-label="切换主题">${icon('moon')}</button>
      </div>
    </header>
    <main class="admin-content" id="view"><div class="spinner"></div></main>
  </div>
</div>
<div class="snack-host" id="snack-host"></div>
<script>window.__CFG__=${JSON.stringify(cfg)};</script>
<script src="/assets/admin.js" defer></script>
</body>
</html>`;
}

module.exports = {
  icon,
  sprite,
  layout,
  blogHome,
  blogPost,
  blogLogin,
  errorPage,
  bannedPage,
  adminShell,
  postCard,
  THEME_INIT,
};
