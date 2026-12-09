/* 我的博客 — 前台交互：主题切换、即时搜索、分页（无第三方库，无全局泄漏） */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var ic = function (n, c) { return '<svg class="ic ' + (c || '') + '" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-' + n + '"/></svg>'; };

  // ---------- 主题 ----------
  var themeBtn = $('#btn-theme');
  function applyThemeIcon() {
    if (!themeBtn) return;
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    themeBtn.innerHTML = ic(dark ? 'sun' : 'moon');
  }
  applyThemeIcon();
  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try { localStorage.setItem('mb_theme', next); } catch (e) { /* ignore */ }
      applyThemeIcon();
    });
  }

  // ---------- 顶栏阴影 ----------
  var topbar = $('#topbar');
  if (topbar) {
    var onScroll = function () { topbar.classList.toggle('scrolled', window.scrollY > 6); };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  // ---------- 聚焦搜索 ----------
  var focusBtn = $('#btn-focus-search');
  if (focusBtn) {
    focusBtn.addEventListener('click', function () {
      var input = $('#home-search');
      if (input) {
        input.focus();
        input.select();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        try { sessionStorage.setItem('mb_focus_search', '1'); } catch (e) { /* ignore */ }
        location.href = '/';
      }
    });
  }
  if (sessionStorage.getItem && sessionStorage.getItem('mb_focus_search') === '1') {
    try { sessionStorage.removeItem('mb_focus_search'); } catch (e) { /* ignore */ }
    setTimeout(function () { var i = $('#home-search'); if (i) i.focus(); }, 120);
  }

  // ---------- 文章列表（搜索 / 分页） ----------
  var listEl = $('#post-list');
  var pagerSlot = $('#pager-slot');
  var searchInput = $('#home-search');
  if (!listEl) return;

  var state = (window.__BLOG__ && { page: window.__BLOG__.page || 1, q: window.__BLOG__.q || '' }) || { page: 1, q: '' };
  var seq = 0;
  var timer = null;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function postCard(p) {
    var d = new Date(Number(p.updated_at) * 1000);
    var ds = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    var tags = String(p.tags || '').split(/[,，\s]+/).filter(Boolean).slice(0, 3)
      .map(function (t) { return '<span class="chip">' + esc(t) + '</span>'; }).join('');
    return '<article class="card hoverable post-card" data-id="' + Number(p.id) + '" tabindex="0">' +
      '<h3>' + esc(p.title || '无标题') + '</h3>' +
      '<p class="excerpt">' + esc(p.excerpt || '') + '</p>' +
      '<div class="post-meta"><span>' + ic('clock', 'ic-sm') + ds + '</span>' +
      '<span>' + ic('eye', 'ic-sm') + Number(p.views || 0) + '</span>' + tags + '</div></article>';
  }

  function renderPager(r) {
    if (!pagerSlot) return;
    if (r.totalPages <= 1) { pagerSlot.innerHTML = ''; return; }
    pagerSlot.innerHTML = '<div class="pager">' +
      '<button class="btn btn-tonal btn-sm" data-page="' + (r.page - 1) + '"' + (r.page <= 1 ? ' disabled' : '') + '>' + ic('left', 'ic-sm') + '上一页</button>' +
      '<span class="info">' + r.page + ' / ' + r.totalPages + ' 页 · 共 ' + r.total + ' 篇</span>' +
      '<button class="btn btn-tonal btn-sm" data-page="' + (r.page + 1) + '"' + (r.page >= r.totalPages ? ' disabled' : '') + '>下一页' + ic('right', 'ic-sm') + '</button>' +
      '</div>';
  }

  function load(page) {
    var my = ++seq;
    var q = state.q;
    listEl.style.opacity = '0.45';
    fetch('/api/search?q=' + encodeURIComponent(q) + '&page=' + (page || 1), { headers: { 'X-Requested-With': 'blog' } })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (my !== seq) return;
        listEl.style.opacity = '1';
        if (!data.ok) throw new Error(data.error || '加载失败');
        state.page = data.page;
        listEl.innerHTML = data.items.length
          ? data.items.map(postCard).join('')
          : '<div class="empty">' + ic('inbox') + '<p>' + (q ? '没有找到相关文章' : '还没有发布文章') + '</p></div>';
        renderPager(data);
      })
      .catch(function () {
        if (my !== seq) return;
        listEl.style.opacity = '1';
      });
  }

  if (searchInput) {
    searchInput.addEventListener('input', function () {
      clearTimeout(timer);
      var clearBtn = $('#search-clear');
      if (clearBtn) clearBtn.style.display = searchInput.value ? 'inline-flex' : 'none';
      timer = setTimeout(function () {
        state.q = searchInput.value.trim().slice(0, 100);
        load(1);
      }, 160);
    });
  }

  var clearBtn = $('#search-clear');
  if (clearBtn) {
    clearBtn.addEventListener('click', function () {
      searchInput.value = '';
      state.q = '';
      clearBtn.style.display = 'none';
      load(1);
      searchInput.focus();
    });
  }

  if (pagerSlot) {
    pagerSlot.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-page]') : null;
      if (!b || b.disabled) return;
      load(Number(b.getAttribute('data-page')));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  listEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('post-card')) {
      location.href = '/post/' + e.target.getAttribute('data-id');
    }
  });
})();
