/* 我的博客 — 管理后台 SPA：概览/文章/备忘录/账号/安全/设置（Material 3，纯图标，无第三方库） */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var view = null;
  var BOOT = null;
  var CFG = window.__CFG__ || {};
  var currentRoute = 'dashboard';

  function ic(n, c) {
    return '<svg class="ic ' + (c || '') + '" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-' + n + '"/></svg>';
  }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmtTs(sec) {
    var d = new Date(Number(sec) * 1000);
    if (isNaN(d.getTime())) return '-';
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') +
      ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  function fmtSize(n) {
    n = Number(n) || 0;
    if (n > 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n > 1024) return (n / 1024).toFixed(1) + ' KB';
    return n + ' B';
  }

  // ---------- Snackbar ----------
  function snack(msg, isErr) {
    var host = $('#snack-host');
    if (!host) return;
    var el = document.createElement('div');
    el.className = 'snack' + (isErr ? ' error' : '');
    el.innerHTML = ic(isErr ? 'alert' : 'check', 'ic-sm') + '<span>' + esc(msg) + '</span>';
    host.appendChild(el);
    setTimeout(function () {
      el.classList.add('out');
      setTimeout(function () { el.remove(); }, 300);
    }, 2600);
  }

  // ---------- API ----------
  function api(path, opts) {
    opts = opts || {};
    var init = {
      method: opts.method || 'GET',
      headers: { 'X-Requested-With': 'blog' },
      credentials: 'same-origin',
    };
    if (opts.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    return fetch(path, init).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (data) {
        if (r.status === 401) {
          showLogin();
          throw new Error((data && data.error) || '登录已过期');
        }
        if (!r.ok || !data || data.ok === false) {
          throw new Error((data && data.error) || '请求失败 (' + r.status + ')');
        }
        return data;
      });
    });
  }

  // ---------- 确认对话框 ----------
  function confirmDlg(title, msg, danger) {
    return new Promise(function (resolve) {
      var d = document.createElement('dialog');
      d.className = 'md-dialog';
      d.innerHTML = '<h2>' + esc(title) + '</h2><p style="color:var(--md-on-surface-variant);margin:6px 0 0">' +
        esc(msg) + '</p><div class="dlg-actions"><button class="btn btn-text" data-act="no">取消</button>' +
        '<button class="btn ' + (danger ? 'btn-danger' : 'btn-filled') + '" data-act="yes">确定</button></div>';
      document.body.appendChild(d);
      function done(v) {
        d.close();
        d.remove();
        resolve(v);
      }
      d.addEventListener('click', function (e) {
        var t = e.target.closest ? e.target.closest('button[data-act]') : null;
        if (t) done(t.getAttribute('data-act') === 'yes');
        else if (e.target === d) done(false);
      });
      d.addEventListener('cancel', function () { done(false); });
      d.showModal();
    });
  }

  // ---------- 登录 / 首次设置 ----------
  function authCard(inner) {
    return '<div class="auth-wrap"><div class="auth-card">' + inner + '</div></div>';
  }

  function showSetup() {
    view.innerHTML = authCard(
      '<div class="logo-row">' + ic('shield', 'ic-lg') + '<h1>设置管理员</h1></div>' +
      '<p class="sub">首次进入，请设置管理员账号与密码</p>' +
      '<form id="setup-form">' +
      '<div class="field"><input id="su-user" required autocomplete="username" placeholder=" "><label for="su-user">管理员用户名</label></div>' +
      '<div class="field"><input id="su-pass" type="password" required minlength="8" autocomplete="new-password" placeholder=" "><label for="su-pass">密码（至少 8 位）</label></div>' +
      '<div class="field"><input id="su-pass2" type="password" required minlength="8" autocomplete="new-password" placeholder=" "><label for="su-pass2">确认密码</label></div>' +
      '<button class="btn btn-filled btn-block" type="submit" style="margin-top:8px">' + ic('check', 'ic-sm') + '完成设置</button>' +
      '</form>'
    );
    $('#setup-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var u = $('#su-user').value.trim();
      var p = $('#su-pass').value;
      if (p !== $('#su-pass2').value) { snack('两次密码不一致', true); return; }
      api('/api/setup', { method: 'POST', body: { username: u, password: p } })
        .then(function () { snack('设置成功'); return boot(); })
        .catch(function (e2) { snack(e2.message, true); });
    });
  }

  function showLogin() {
    view.innerHTML = authCard(
      '<div class="logo-row">' + ic('lock', 'ic-lg') + '<h1>管理员登录</h1></div>' +
      '<p class="sub">我的博客 · 管理后台</p>' +
      '<form id="login-form">' +
      '<div class="field"><input id="lg-user" required autocomplete="username" placeholder=" "><label for="lg-user">用户名</label></div>' +
      '<div class="field"><input id="lg-pass" type="password" required autocomplete="current-password" placeholder=" "><label for="lg-pass">密码</label></div>' +
      '<button class="btn btn-filled btn-block" type="submit" style="margin-top:8px">' + ic('logout', 'ic-sm') + '登录</button>' +
      '</form>'
    );
    $('#login-form').addEventListener('submit', function (e) {
      e.preventDefault();
      api('/api/login', { method: 'POST', body: { username: $('#lg-user').value.trim(), password: $('#lg-pass').value } })
        .then(function () { return boot(); })
        .catch(function (e2) { snack(e2.message, true); });
    });
  }

  // ---------- 主题 / 抽屉 ----------
  function initChrome() {
    var btn = $('#btn-theme');
    function icon() {
      var dark = document.documentElement.getAttribute('data-theme') === 'dark';
      btn.innerHTML = ic(dark ? 'sun' : 'moon');
    }
    icon();
    btn.addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try { localStorage.setItem('mb_theme', next); } catch (e) { /* ignore */ }
      icon();
    });
    var drawer = $('#drawer');
    var scrim = $('#scrim');
    function closeDrawer() { drawer.classList.remove('open'); scrim.classList.remove('show'); }
    $('#menu-btn').addEventListener('click', function () {
      drawer.classList.toggle('open');
      scrim.classList.toggle('show');
    });
    scrim.addEventListener('click', closeDrawer);
    $$('.nav-item[data-route]').forEach(function (b) {
      b.addEventListener('click', function () {
        location.hash = '#/' + b.getAttribute('data-route');
        closeDrawer();
      });
    });
    $('#nav-logout').addEventListener('click', function () {
      api('/api/logout', { method: 'POST', body: {} })
        .catch(function () {})
        .then(function () { showLogin(); });
    });
    var tb = $('#topbar');
    window.addEventListener('scroll', function () {
      tb.classList.toggle('scrolled', window.scrollY > 4);
    }, { passive: true });
    window.addEventListener('hashchange', router);
  }

  // ---------- 路由 ----------
  function router() {
    if (!BOOT || !BOOT.authed) return;
    var r = (location.hash || '').replace(/^#\/?/, '') || 'dashboard';
    if (['dashboard', 'posts', 'memos', 'accounts', 'security', 'settings'].indexOf(r) < 0) r = 'dashboard';
    currentRoute = r;
    $$('.nav-item[data-route]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-route') === r);
    });
    var fn = { dashboard: renderDashboard, posts: renderPosts, memos: renderMemos, accounts: renderAccounts, security: renderSecurity, settings: renderSettings }[r];
    view.innerHTML = '<div class="spinner"></div>';
    fn();
  }

  // ---------- 概览 ----------
  function renderDashboard() {
    api('/api/dashboard').then(function (d) {
      var s = d.stats;
      var items = [
        ['file', s.published, '已发布文章'],
        ['edit', s.drafts, '草稿'],
        ['eye', s.visits.toLocaleString('zh-CN'), '总访问量'],
        ['activity', s.today.toLocaleString('zh-CN'), '今日访问'],
        ['users', s.accounts, '用户账号'],
        ['ban', s.bans, '封禁条目'],
        ['shield', s.logs48, '48h 访问日志'],
        ['alert', s.malicious48, '48h 恶意标记'],
        ['inbox', s.memos, '备忘录'],
        ['send', s.tgBound ? '已连接' : '未连接', 'Telegram'],
      ];
      view.innerHTML = '<div class="page-anim">' +
        '<div class="page-head"><h1>概览<span class="sub">欢迎，' + esc(d.adminUser) + '</span></h1>' +
        '<button class="btn btn-filled" id="dash-new">' + ic('plus', 'ic-sm') + '写文章</button></div>' +
        '<div class="stat-grid">' +
        items.map(function (it) {
          return '<div class="stat"><span class="num">' + esc(String(it[1])) + '</span><span class="lbl">' + ic(it[0], 'ic-sm') + esc(it[2]) + '</span></div>';
        }).join('') +
        '</div>' +
        '<div class="section-title">' + ic('bolt', 'ic-sm') + '快捷操作</div>' +
        '<div class="toolbar">' +
        '<button class="btn btn-tonal" data-go="posts">' + ic('file', 'ic-sm') + '管理文章</button>' +
        '<button class="btn btn-tonal" data-go="memos">' + ic('inbox', 'ic-sm') + '发备忘录</button>' +
        '<button class="btn btn-tonal" data-go="accounts">' + ic('users', 'ic-sm') + '账号管理</button>' +
        '<button class="btn btn-tonal" data-go="security">' + ic('shield', 'ic-sm') + '安全日志</button>' +
        '</div></div>';
      $('#dash-new').addEventListener('click', function () { location.hash = '#/posts'; setTimeout(function () { openEditor(null); }, 60); });
      $$('[data-go]').forEach(function (b) {
        b.addEventListener('click', function () { location.hash = '#/' + b.getAttribute('data-go'); });
      });
    }).catch(function (e) { snack(e.message, true); });
  }

  // ---------- 文章 ----------
  var postsState = { q: '', status: 'all', page: 1 };

  function renderPosts() {
    view.innerHTML = '<div class="page-anim">' +
      '<div class="page-head"><h1>文章</h1>' +
      '<button class="btn btn-filled" id="p-new">' + ic('plus', 'ic-sm') + '新建文章</button></div>' +
      '<div class="toolbar">' +
      '<div class="searchbox">' + ic('search') + '<input id="p-q" type="search" placeholder="搜索标题 / 正文…" value="' + esc(postsState.q) + '"></div>' +
      '<div class="seg" id="p-seg">' +
      ['all:全部', 'published:已发布', 'draft:草稿'].map(function (x) {
        var k = x.split(':')[0];
        return '<button data-s="' + k + '" class="' + (postsState.status === k ? 'active' : '') + '">' + x.split(':')[1] + '</button>';
      }).join('') +
      '</div></div>' +
      '<div id="p-table"></div><div id="p-pager"></div></div>';
    $('#p-new').addEventListener('click', function () { openEditor(null); });
    var t = null;
    $('#p-q').addEventListener('input', function (e) {
      clearTimeout(t);
      t = setTimeout(function () { postsState.q = e.target.value.trim().slice(0, 100); postsState.page = 1; loadPosts(); }, 150);
    });
    $('#p-seg').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-s]');
      if (!b) return;
      postsState.status = b.getAttribute('data-s');
      postsState.page = 1;
      $$('#p-seg button').forEach(function (x) { x.classList.toggle('active', x === b); });
      loadPosts();
    });
    loadPosts();
  }

  function loadPosts() {
    var box = $('#p-table');
    if (!box) return;
    box.innerHTML = '<div class="progress" style="margin:10px 0"><i style="width:65%"></i></div>';
    api('/api/posts?q=' + encodeURIComponent(postsState.q) + '&status=' + postsState.status + '&page=' + postsState.page)
      .then(function (d) {
        if (currentRoute !== 'posts') return;
        if (!d.items.length) {
          box.innerHTML = '<div class="empty">' + ic('inbox') + '<p>' + (postsState.q ? '没有匹配的文章' : '还没有文章') + '</p></div>';
          $('#p-pager').innerHTML = '';
          return;
        }
        box.innerHTML = '<div class="table-wrap"><table class="data"><thead><tr>' +
          '<th>标题</th><th>状态</th><th>更新时间</th><th>浏览</th><th style="text-align:right">操作</th>' +
          '</tr></thead><tbody>' +
          d.items.map(function (p) {
            return '<tr><td data-l="标题"><div style="text-align:left;min-width:0"><div style="font-weight:600">' + esc(p.title) + '</div>' +
              '<div style="font-size:12.5px;color:var(--md-on-surface-variant);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:340px">' + esc(p.excerpt || '') + '</div></div></td>' +
              '<td data-l="状态"><span class="chip ' + (p.status === 'published' ? 'success' : 'outlined') + '">' + (p.status === 'published' ? '已发布' : '草稿') + '</span></td>' +
              '<td data-l="更新时间" class="num">' + fmtTs(p.updated_at) + '</td>' +
              '<td data-l="浏览" class="num">' + Number(p.views || 0) + '</td>' +
              '<td data-l="操作"><div class="row-actions">' +
              '<button class="icon-btn tonal" data-edit="' + p.id + '" title="编辑">' + ic('edit', 'ic-sm') + '</button>' +
              '<button class="icon-btn danger" data-del="' + p.id + '" title="删除">' + ic('trash', 'ic-sm') + '</button>' +
              '</div></td></tr>';
          }).join('') +
          '</tbody></table></div>';
        var tp = Math.max(1, Math.ceil(d.total / d.pageSize));
        $('#p-pager').innerHTML = tp > 1 ? '<div class="pager">' +
          '<button class="btn btn-tonal btn-sm" data-page="' + (d.page - 1) + '"' + (d.page <= 1 ? ' disabled' : '') + '>' + ic('left', 'ic-sm') + '上一页</button>' +
          '<span class="info">' + d.page + ' / ' + tp + ' 页 · 共 ' + d.total + ' 篇</span>' +
          '<button class="btn btn-tonal btn-sm" data-page="' + (d.page + 1) + '"' + (d.page >= tp ? ' disabled' : '') + '>下一页' + ic('right', 'ic-sm') + '</button></div>' : '';

        $$('[data-edit]', box).forEach(function (b) {
          b.addEventListener('click', function () { openEditor(Number(b.getAttribute('data-edit'))); });
        });
        $$('[data-del]', box).forEach(function (b) {
          b.addEventListener('click', function () {
            confirmDlg('删除文章', '删除后不可恢复，确定吗？', true).then(function (ok) {
              if (!ok) return;
              api('/api/post/delete', { method: 'POST', body: { id: Number(b.getAttribute('data-del')) } })
                .then(function () { snack('已删除'); loadPosts(); })
                .catch(function (e) { snack(e.message, true); });
            });
          });
        });
        $('#p-pager').onclick = function (e) {
          var b = e.target.closest('button[data-page]');
          if (!b || b.disabled) return;
          postsState.page = Number(b.getAttribute('data-page'));
          loadPosts();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        };
      })
      .catch(function (e) { snack(e.message, true); });
  }

  // 文章编辑器（对话框 + 实时预览）
  function openEditor(id) {
    var d = document.createElement('dialog');
    d.className = 'md-dialog wide';
    d.style.maxWidth = '980px';
    d.style.width = 'calc(100vw - 32px)';
    d.innerHTML = '<div style="display:flex;align-items:center;gap:10px;margin-bottom:6px">' +
      '<h2 style="flex:1;margin:0" id="ed-title">' + (id ? '编辑文章' : '新建文章') + '</h2>' +
      '<button class="icon-btn" id="ed-close" title="关闭">' + ic('close') + '</button></div>' +
      '<div class="field"><input id="ed-t" placeholder=" " maxlength="200"><label>标题</label></div>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">' +
      '<div class="field" style="flex:1;min-width:200px;margin:6px 0"><input id="ed-tags" placeholder=" " maxlength="500"><label>标签（逗号分隔）</label></div>' +
      '<div class="seg" id="ed-status" style="margin:6px 0"><button data-v="draft" class="active">草稿</button><button data-v="published">发布</button></div>' +
      '</div>' +
      '<div class="editor-grid" style="margin-top:6px">' +
      '<div class="editor-pane"><div class="pane-label">' + ic('edit', 'ic-sm') + 'Markdown 正文</div><textarea id="ed-c" placeholder="支持 Markdown：# 标题、**加粗**、图片、代码块、表格…"></textarea></div>' +
      '<div class="editor-pane"><div class="pane-label">' + ic('eye', 'ic-sm') + '实时预览</div><div class="preview-box md-body" id="ed-p"><p style="color:var(--md-on-surface-variant)">预览区域</p></div></div>' +
      '</div>' +
      '<div class="dlg-actions"><button class="btn btn-text" id="ed-cancel">取消</button>' +
      '<button class="btn btn-filled" id="ed-save">' + ic('save', 'ic-sm') + '保存</button></div>';
    document.body.appendChild(d);
    d.showModal();

    var status = 'draft';
    var post = { title: '', content: '', tags: '' };

    function close() {
      d.close();
      d.remove();
    }
    $('#ed-close', d).addEventListener('click', close);
    $('#ed-cancel', d).addEventListener('click', close);
    d.addEventListener('click', function (e) { if (e.target === d) close(); });

    $('#ed-status', d).addEventListener('click', function (e) {
      var b = e.target.closest('button[data-v]');
      if (!b) return;
      status = b.getAttribute('data-v');
      $$('#ed-status button', d).forEach(function (x) { x.classList.toggle('active', x === b); });
    });

    var pv = null;
    function preview() {
      clearTimeout(pv);
      pv = setTimeout(function () {
        var content = $('#ed-c', d).value;
        if (!content.trim()) { $('#ed-p', d).innerHTML = '<p style="color:var(--md-on-surface-variant)">预览区域</p>'; return; }
        api('/api/preview', { method: 'POST', body: { content: content } })
          .then(function (r) { if (currentRoute) $('#ed-p', d).innerHTML = r.html; })
          .catch(function () {});
      }, 350);
    }
    $('#ed-c', d).addEventListener('input', preview);

    if (id) {
      api('/api/post?id=' + id).then(function (r) {
        post = r.post;
        $('#ed-t', d).value = post.title;
        $('#ed-tags', d).value = post.tags || '';
        $('#ed-c', d).value = post.content || '';
        status = post.status === 'published' ? 'published' : 'draft';
        $$('#ed-status button', d).forEach(function (x) {
          x.classList.toggle('active', x.getAttribute('data-v') === status);
        });
        preview();
      }).catch(function (e) { snack(e.message, true); close(); });
    }

    $('#ed-save', d).addEventListener('click', function () {
      var title = $('#ed-t', d).value.trim();
      if (!title) { snack('请填写标题', true); return; }
      var btn = this;
      btn.disabled = true;
      api('/api/post', {
        method: 'POST',
        body: {
          id: id || 0,
          title: title,
          tags: $('#ed-tags', d).value.trim(),
          content: $('#ed-c', d).value,
          status: status,
        },
      }).then(function () {
        snack('已保存');
        close();
        if (currentRoute === 'posts') loadPosts();
      }).catch(function (e) {
        snack(e.message, true);
        btn.disabled = false;
      });
    });
  }

  // ---------- 备忘录 ----------
  function renderMemos() {
    view.innerHTML = '<div class="page-anim">' +
      '<div class="page-head"><h1>备忘录<span class="sub">文字与视频保存到你的 Telegram，不占用服务器磁盘</span></h1></div>' +
      '<div class="card" style="margin-bottom:16px">' +
      '<div class="pane-label" style="margin-bottom:6px">' + ic('send', 'ic-sm') + '文字备忘录</div>' +
      '<div class="field" style="margin-top:4px"><textarea id="memo-text" style="min-height:88px" maxlength="4000" placeholder=" "></textarea><label>写点什么，发送到你的 Telegram</label></div>' +
      '<div class="toolbar" style="margin:0"><button class="btn btn-filled" id="memo-send">' + ic('send', 'ic-sm') + '发送到 Telegram</button>' +
      '<span style="font-size:12.5px;color:var(--md-on-surface-variant)" id="tg-state">检查中…</span></div>' +
      '</div>' +
      '<div class="card" style="margin-bottom:18px">' +
      '<div class="pane-label" style="margin-bottom:6px">' + ic('video', 'ic-sm') + '视频备忘录（最大 50MB）</div>' +
      '<div class="toolbar" style="margin:8px 0 0">' +
      '<input type="file" id="memo-file" accept="video/*" style="max-width:100%;color:var(--md-on-surface-variant)">' +
      '<div class="field" style="flex:1;min-width:180px;margin:0"><input id="memo-cap" placeholder=" " maxlength="200"><label>备注（可选）</label></div>' +
      '<button class="btn btn-tonal" id="memo-up" disabled>' + ic('video', 'ic-sm') + '上传到 Telegram</button>' +
      '</div>' +
      '<div class="progress" id="memo-prog" style="margin-top:12px;display:none"><i style="width:0%"></i></div>' +
      '</div>' +
      '<div class="memo-grid" id="memo-list"><div class="spinner"></div></div>' +
      '<div id="memo-pager"></div></div>';

    api('/api/settings').then(function (s) {
      var st = $('#tg-state');
      if (st) st.textContent = s.tgBound ? ('已绑定：' + (s.tgChatTitle || 'Telegram')) : '未绑定 — 请先到「设置」绑定机器人';
    }).catch(function () {});

    $('#memo-send').addEventListener('click', function () {
      var text = $('#memo-text').value.trim();
      if (!text) { snack('请输入内容', true); return; }
      var btn = this;
      btn.disabled = true;
      api('/api/memo/text', { method: 'POST', body: { text: text } })
        .then(function () { snack('已发送到 Telegram'); $('#memo-text').value = ''; loadMemos(); })
        .catch(function (e) { snack(e.message, true); })
        .then(function () { btn.disabled = false; });
    });

    var fileInput = $('#memo-file');
    fileInput.addEventListener('change', function () {
      $('#memo-up').disabled = !fileInput.files.length;
    });
    $('#memo-up').addEventListener('click', function () {
      var f = fileInput.files[0];
      if (!f) return;
      if (f.size > 50 * 1024 * 1024) { snack('视频超过 50MB', true); return; }
      var btn = this;
      btn.disabled = true;
      var prog = $('#memo-prog');
      prog.style.display = 'block';
      var xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/memo/video?name=' + encodeURIComponent(f.name) + '&caption=' + encodeURIComponent($('#memo-cap').value.trim()));
      xhr.setRequestHeader('X-Requested-With', 'blog');
      xhr.upload.onprogress = function (e) {
        if (e.lengthComputable) $('#memo-prog i').style.width = Math.round((e.loaded / e.total) * 100) + '%';
      };
      xhr.onload = function () {
        prog.style.display = 'none';
        btn.disabled = false;
        var data = null;
        try { data = JSON.parse(xhr.responseText); } catch (e) { /* ignore */ }
        if (xhr.status >= 200 && xhr.status < 300 && data && data.ok) {
          snack('视频已保存到 Telegram');
          fileInput.value = '';
          $('#memo-cap').value = '';
          loadMemos();
        } else {
          snack((data && data.error) || '上传失败', true);
        }
      };
      xhr.onerror = function () {
        prog.style.display = 'none';
        btn.disabled = false;
        snack('网络错误，上传失败', true);
      };
      xhr.send(f);
    });

    loadMemos();
  }

  var memoPage = 1;
  function loadMemos() {
    var box = $('#memo-list');
    if (!box) return;
    api('/api/memos?page=' + memoPage).then(function (d) {
      if (currentRoute !== 'memos') return;
      if (!d.items.length) {
        box.innerHTML = '<div class="empty" style="grid-column:1/-1">' + ic('inbox') + '<p>还没有备忘录</p></div>';
        $('#memo-pager').innerHTML = '';
        return;
      }
      box.innerHTML = d.items.map(function (m) {
        var body = m.kind === 'video'
          ? '<video controls preload="metadata" src="/tgfile/' + m.id + '"></video>' +
            '<div style="font-size:13px;color:var(--md-on-surface-variant)">' + esc(m.name || 'video') + ' · ' + fmtSize(m.size) + '</div>'
          : '<p class="memo-text">' + (m.text
            ? esc(m.text)
            : '<span style="color:var(--md-on-surface-variant)">文字备忘录已存于 Telegram（本地不落盘）</span>') + '</p>';
        return '<div class="memo-card">' + body +
          '<div class="memo-foot"><span>' + fmtTs(m.created_at) + '</span>' +
          '<button class="icon-btn danger" data-del="' + m.id + '" title="删除">' + ic('trash', 'ic-sm') + '</button></div></div>';
      }).join('');
      var tp = Math.max(1, Math.ceil(d.total / d.pageSize));
      $('#memo-pager').innerHTML = tp > 1 ? '<div class="pager">' +
        '<button class="btn btn-tonal btn-sm" data-page="' + (d.page - 1) + '"' + (d.page <= 1 ? ' disabled' : '') + '>' + ic('left', 'ic-sm') + '上一页</button>' +
        '<span class="info">' + d.page + ' / ' + tp + '</span>' +
        '<button class="btn btn-tonal btn-sm" data-page="' + (d.page + 1) + '"' + (d.page >= tp ? ' disabled' : '') + '>下一页' + ic('right', 'ic-sm') + '</button></div>' : '';
      $$('[data-del]', box).forEach(function (b) {
        b.addEventListener('click', function () {
          confirmDlg('删除备忘录', '将同时尝试删除 Telegram 中的对应消息，确定？', true).then(function (ok) {
            if (!ok) return;
            api('/api/memo/delete', { method: 'POST', body: { id: Number(b.getAttribute('data-del')) } })
              .then(function () { snack('已删除'); loadMemos(); })
              .catch(function (e) { snack(e.message, true); });
          });
        });
      });
      $('#memo-pager').onclick = function (e) {
        var b = e.target.closest('button[data-page]');
        if (!b || b.disabled) return;
        memoPage = Number(b.getAttribute('data-page'));
        loadMemos();
      };
    }).catch(function (e) { box.innerHTML = '<div class="empty">' + ic('alert') + '<p>' + esc(e.message) + '</p></div>'; });
  }

  // ---------- 账号 ----------
  var accState = { q: '', page: 1, sel: {} };

  function renderAccounts() {
    view.innerHTML = '<div class="page-anim">' +
      '<div class="page-head"><h1>账号<span class="sub">支持批量创建、停用、启用与删除</span></h1>' +
      '<button class="btn btn-filled" id="a-new">' + ic('plus', 'ic-sm') + '批量新建</button></div>' +
      '<div class="toolbar">' +
      '<div class="searchbox">' + ic('search') + '<input id="a-q" type="search" placeholder="搜索用户名…" value="' + esc(accState.q) + '"></div>' +
      '<div class="seg" id="a-batch" style="display:none">' +
      '<button data-act="enable">' + ic('check', 'ic-sm') + ' 启用</button>' +
      '<button data-act="disable">' + ic('lock', 'ic-sm') + ' 停用</button>' +
      '<button data-act="delete" style="color:var(--md-error)">' + ic('trash', 'ic-sm') + ' 删除</button>' +
      '</div></div>' +
      '<div id="a-table"></div><div id="a-pager"></div></div>';
    $('#a-new').addEventListener('click', openAccountCreate);
    var t = null;
    $('#a-q').addEventListener('input', function (e) {
      clearTimeout(t);
      t = setTimeout(function () { accState.q = e.target.value.trim(); accState.page = 1; accState.sel = {}; loadAccounts(); }, 150);
    });
    $('#a-batch').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-act]');
      if (!b) return;
      var ids = Object.keys(accState.sel).filter(function (k) { return accState.sel[k]; }).map(Number);
      if (!ids.length) { snack('请先勾选账号', true); return; }
      var act = b.getAttribute('data-act');
      var label = act === 'enable' ? '启用' : act === 'disable' ? '停用' : '删除';
      confirmDlg('批量' + label, '将对选中的 ' + ids.length + ' 个账号执行「' + label + '」，确定？', act === 'delete')
        .then(function (ok) {
          if (!ok) return;
          api('/api/accounts/batch', { method: 'POST', body: { action: act, ids: ids } })
            .then(function (r) { snack('已' + label + ' ' + r.affected + ' 个账号'); accState.sel = {}; loadAccounts(); })
            .catch(function (e2) { snack(e2.message, true); });
        });
    });
    loadAccounts();
  }

  function openAccountCreate() {
    var d = document.createElement('dialog');
    d.className = 'md-dialog wide';
    d.innerHTML = '<h2>批量新建账号</h2>' +
      '<p style="color:var(--md-on-surface-variant);font-size:13.5px;margin:4px 0 10px">每行一个，格式：用户名:密码（也支持空格或逗号分隔），单次最多 500 个</p>' +
      '<div class="field"><textarea id="ac-txt" class="mono" style="min-height:180px" placeholder="alice:pass123456&#10;bob:pass654321"></textarea><label>账号列表</label></div>' +
      '<div class="dlg-actions"><button class="btn btn-text" id="ac-no">取消</button>' +
      '<button class="btn btn-filled" id="ac-yes">' + ic('check', 'ic-sm') + '创建</button></div>';
    document.body.appendChild(d);
    d.showModal();
    function close() { d.close(); d.remove(); }
    $('#ac-no', d).addEventListener('click', close);
    d.addEventListener('click', function (e) { if (e.target === d) close(); });
    $('#ac-yes', d).addEventListener('click', function () {
      var text = $('#ac-txt', d).value;
      if (!text.trim()) { snack('请输入账号', true); return; }
      api('/api/accounts/create', { method: 'POST', body: { text: text } })
        .then(function (r) {
          snack('已创建 ' + r.created + ' 个' + (r.errors.length ? '，' + r.errors.length + ' 条跳过' : ''));
          if (r.errors.length) console.warn(r.errors);
          close();
          loadAccounts();
        })
        .catch(function (e) { snack(e.message, true); });
    });
  }

  function loadAccounts() {
    var box = $('#a-table');
    if (!box) return;
    api('/api/accounts?q=' + encodeURIComponent(accState.q) + '&page=' + accState.page).then(function (d) {
      if (currentRoute !== 'accounts') return;
      if (!d.items.length) {
        box.innerHTML = '<div class="empty">' + ic('users') + '<p>' + (accState.q ? '没有匹配的账号' : '还没有用户账号') + '</p></div>';
        $('#a-pager').innerHTML = '';
        return;
      }
      box.innerHTML = '<div class="table-wrap"><table class="data"><thead><tr>' +
        '<th style="width:44px"><input type="checkbox" class="checkbox" id="a-all"></th><th>用户名</th><th>状态</th><th>创建时间</th><th style="text-align:right">操作</th>' +
        '</tr></thead><tbody>' +
        d.items.map(function (a) {
          return '<tr><td data-l="选择"><input type="checkbox" class="checkbox a-cb" data-id="' + a.id + '"' + (accState.sel[a.id] ? ' checked' : '') + '></td>' +
            '<td data-l="用户名" style="font-weight:600">' + esc(a.username) + '</td>' +
            '<td data-l="状态"><span class="chip ' + (a.status === 'active' ? 'success' : 'error') + '">' + (a.status === 'active' ? '正常' : '已停用') + '</span></td>' +
            '<td data-l="创建时间" class="num">' + fmtTs(a.created_at) + '</td>' +
            '<td data-l="操作"><div class="row-actions">' +
            '<button class="icon-btn tonal" data-reset="' + a.id + '" title="重置密码">' + ic('key', 'ic-sm') + '</button>' +
            '</div></td></tr>';
        }).join('') +
        '</tbody></table></div>';
      var tp = Math.max(1, Math.ceil(d.total / d.pageSize));
      $('#a-pager').innerHTML = tp > 1 ? '<div class="pager">' +
        '<button class="btn btn-tonal btn-sm" data-page="' + (d.page - 1) + '"' + (d.page <= 1 ? ' disabled' : '') + '>' + ic('left', 'ic-sm') + '上一页</button>' +
        '<span class="info">' + d.page + ' / ' + tp + ' · 共 ' + d.total + '</span>' +
        '<button class="btn btn-tonal btn-sm" data-page="' + (d.page + 1) + '"' + (d.page >= tp ? ' disabled' : '') + '>下一页' + ic('right', 'ic-sm') + '</button></div>' : '';

      $('#a-all').addEventListener('change', function (e) {
        $$('.a-cb', box).forEach(function (cb) {
          cb.checked = e.target.checked;
          accState.sel[cb.getAttribute('data-id')] = e.target.checked;
        });
        updateBatchBar();
      });
      $$('.a-cb', box).forEach(function (cb) {
        cb.addEventListener('change', function () {
          accState.sel[cb.getAttribute('data-id')] = cb.checked;
          updateBatchBar();
        });
      });
      $$('[data-reset]', box).forEach(function (b) {
        b.addEventListener('click', function () { openResetPw(Number(b.getAttribute('data-reset'))); });
      });
      $('#a-pager').onclick = function (e) {
        var b = e.target.closest('button[data-page]');
        if (!b || b.disabled) return;
        accState.page = Number(b.getAttribute('data-page'));
        accState.sel = {};
        loadAccounts();
      };
      updateBatchBar();
    }).catch(function (e) { snack(e.message, true); });
  }

  function updateBatchBar() {
    var n = Object.keys(accState.sel).filter(function (k) { return accState.sel[k]; }).length;
    var bar = $('#a-batch');
    if (bar) bar.style.display = n ? 'inline-flex' : 'none';
    if (bar && n) bar.setAttribute('title', '已选 ' + n + ' 个');
  }

  function openResetPw(id) {
    var d = document.createElement('dialog');
    d.className = 'md-dialog';
    d.innerHTML = '<h2>重置密码</h2>' +
      '<div class="field"><input id="rp-p" type="password" placeholder=" "><label>新密码（至少 6 位）</label></div>' +
      '<div class="dlg-actions"><button class="btn btn-text" id="rp-no">取消</button>' +
      '<button class="btn btn-filled" id="rp-yes">重置</button></div>';
    document.body.appendChild(d);
    d.showModal();
    function close() { d.close(); d.remove(); }
    $('#rp-no', d).addEventListener('click', close);
    d.addEventListener('click', function (e) { if (e.target === d) close(); });
    $('#rp-yes', d).addEventListener('click', function () {
      api('/api/account/reset', { method: 'POST', body: { id: id, password: $('#rp-p', d).value } })
        .then(function () { snack('密码已重置'); close(); })
        .catch(function (e) { snack(e.message, true); });
    });
  }

  // ---------- 安全 ----------
  var secState = { filter: 'all', page: 1, banPage: 1 };

  function renderSecurity() {
    view.innerHTML = '<div class="page-anim">' +
      '<div class="page-head"><h1>安全<span class="sub">IP 日志保留 48 小时；出于隐私仅显示掩码地址</span></h1></div>' +
      '<div class="card" style="margin-bottom:16px">' +
      '<div class="pane-label" style="margin-bottom:8px">' + ic('ban', 'ic-sm') + '封禁管理（支持 IPv4 / IPv6 / CIDR 段，可批量）</div>' +
      '<div class="toolbar" style="margin-bottom:8px">' +
      '<div class="field" style="flex:1;min-width:220px;margin:0"><input id="ban-in" placeholder=" "><label>IP 或 CIDR，空格/逗号/换行分隔</label></div>' +
      '<div class="field" style="width:160px;margin:0"><input id="ban-note" placeholder=" "><label>备注（可选）</label></div>' +
      '<button class="btn btn-filled" id="ban-add">' + ic('plus', 'ic-sm') + '封禁</button>' +
      '</div><div id="ban-list"></div></div>' +
      '<div class="card">' +
      '<div class="pane-label" style="margin-bottom:8px">' + ic('shield', 'ic-sm') + '访问日志（48 小时）</div>' +
      '<div class="toolbar"><div class="seg" id="log-seg">' +
      '<button data-f="all" class="' + (secState.filter === 'all' ? 'active' : '') + '">全部</button>' +
      '<button data-f="malicious" class="' + (secState.filter === 'malicious' ? 'active' : '') + '">仅恶意</button>' +
      '</div></div>' +
      '<div id="log-list"></div><div id="log-pager"></div></div></div>';

    $('#ban-add').addEventListener('click', function () {
      var input = $('#ban-in').value.trim();
      if (!input) { snack('请输入要封禁的地址', true); return; }
      api('/api/ban', { method: 'POST', body: { input: input, note: $('#ban-note').value.trim() } })
        .then(function (r) {
          snack('已封禁 ' + r.added + ' 条' + (r.invalid.length ? '，' + r.invalid.length + ' 条无效' : ''));
          $('#ban-in').value = '';
          loadBans();
        })
        .catch(function (e) { snack(e.message, true); });
    });
    $('#log-seg').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-f]');
      if (!b) return;
      secState.filter = b.getAttribute('data-f');
      secState.page = 1;
      $$('#log-seg button').forEach(function (x) { x.classList.toggle('active', x === b); });
      loadLogs();
    });
    loadBans();
    loadLogs();
  }

  function loadBans() {
    var box = $('#ban-list');
    if (!box) return;
    api('/api/bans?page=' + secState.banPage).then(function (d) {
      if (currentRoute !== 'security') return;
      if (!d.items.length) {
        box.innerHTML = '<div class="empty" style="padding:26px">' + ic('shield') + '<p>暂无封禁条目</p></div>';
        return;
      }
      box.innerHTML = '<div class="table-wrap"><table class="data"><thead><tr><th>范围</th><th>备注</th><th>时间</th><th style="text-align:right">操作</th></tr></thead><tbody>' +
        d.items.map(function (b) {
          return '<tr><td data-l="范围"><span class="ip-mask">' + esc(b.display) + '</span></td>' +
            '<td data-l="备注">' + esc(b.note || (b.hidden ? '按日志封禁' : '-')) + '</td>' +
            '<td data-l="时间" class="num">' + fmtTs(b.created) + '</td>' +
            '<td data-l="操作"><div class="row-actions"><button class="icon-btn danger" data-unban="' + b.id + '" title="解除封禁">' + ic('close', 'ic-sm') + '</button></div></td></tr>';
        }).join('') + '</tbody></table></div>';
      $$('[data-unban]', box).forEach(function (btn) {
        btn.addEventListener('click', function () {
          api('/api/ban/delete', { method: 'POST', body: { id: Number(btn.getAttribute('data-unban')) } })
            .then(function () { snack('已解除'); loadBans(); })
            .catch(function (e) { snack(e.message, true); });
        });
      });
    }).catch(function (e) { snack(e.message, true); });
  }

  function loadLogs() {
    var box = $('#log-list');
    if (!box) return;
    box.innerHTML = '<div class="progress" style="margin:8px 0"><i style="width:60%"></i></div>';
    api('/api/logs?filter=' + secState.filter + '&page=' + secState.page).then(function (d) {
      if (currentRoute !== 'security') return;
      if (!d.items.length) {
        box.innerHTML = '<div class="empty" style="padding:26px">' + ic('activity') + '<p>暂无日志</p></div>';
        $('#log-pager').innerHTML = '';
        return;
      }
      box.innerHTML = '<div class="table-wrap"><table class="data"><thead><tr>' +
        '<th>时间</th><th>地址（掩码）</th><th>请求</th><th>状态</th><th>判定</th><th style="text-align:right">操作</th>' +
        '</tr></thead><tbody>' +
        d.items.map(function (l) {
          return '<tr><td data-l="时间" class="num">' + fmtTs(l.ts) + '</td>' +
            '<td data-l="地址"><span class="ip-mask">' + esc(l.masked) + '</span></td>' +
            '<td data-l="请求"><span class="mono" style="font-size:12.5px">' + esc(l.method + ' ' + l.path) + '</span></td>' +
            '<td data-l="状态" class="num">' + Number(l.status) + '</td>' +
            '<td data-l="判定">' + (Number(l.malicious)
              ? '<span class="chip error" title="' + esc(l.reason || '') + '">' + ic('alert', 'ic-sm') + '恶意</span>'
              : '<span class="chip outlined">正常</span>') + '</td>' +
            '<td data-l="操作"><div class="row-actions"><button class="icon-btn danger" data-banlog="' + l.id + '" title="封禁该地址">' + ic('ban', 'ic-sm') + '</button></div></td></tr>';
        }).join('') + '</tbody></table></div>';
      var tp = Math.max(1, Math.ceil(d.total / d.pageSize));
      $('#log-pager').innerHTML = tp > 1 ? '<div class="pager">' +
        '<button class="btn btn-tonal btn-sm" data-page="' + (d.page - 1) + '"' + (d.page <= 1 ? ' disabled' : '') + '>' + ic('left', 'ic-sm') + '上一页</button>' +
        '<span class="info">' + d.page + ' / ' + tp + ' · 共 ' + d.total + ' 条</span>' +
        '<button class="btn btn-tonal btn-sm" data-page="' + (d.page + 1) + '"' + (d.page >= tp ? ' disabled' : '') + '>下一页' + ic('right', 'ic-sm') + '</button></div>' : '';
      $$('[data-banlog]', box).forEach(function (btn) {
        btn.addEventListener('click', function () {
          confirmDlg('封禁该地址', '将封禁该日志对应的地址（管理界面不会显示完整 IP），确定？', true).then(function (ok) {
            if (!ok) return;
            api('/api/log/ban', { method: 'POST', body: { log_id: Number(btn.getAttribute('data-banlog')) } })
              .then(function (r) { snack('已封禁 ' + (r.display || '')); loadBans(); })
              .catch(function (e) { snack(e.message, true); });
          });
        });
      });
      $('#log-pager').onclick = function (e) {
        var b = e.target.closest('button[data-page]');
        if (!b || b.disabled) return;
        secState.page = Number(b.getAttribute('data-page'));
        loadLogs();
      };
    }).catch(function (e) { snack(e.message, true); });
  }

  // ---------- 设置 ----------
  function renderSettings() {
    view.innerHTML = '<div class="page-anim">' +
      '<div class="page-head"><h1>设置</h1></div>' +
      '<div class="card" style="margin-bottom:16px">' +
      '<div class="pane-label" style="margin-bottom:10px">' + ic('send', 'ic-sm') + 'Telegram 机器人（备忘录与视频存储）</div>' +
      '<div id="tg-status" style="font-size:14px;color:var(--md-on-surface-variant);margin-bottom:10px">加载中…</div>' +
      '<div class="field"><input id="tg-token" type="password" autocomplete="off" placeholder=" "><label>Bot Token（从 @BotFather 获取）</label></div>' +
      '<div class="field"><input id="tg-chat" inputmode="numeric" placeholder=" "><label>会话 ID（可选，留空则自动读取最近消息）</label></div>' +
      '<div class="toolbar" style="margin:6px 0 0">' +
      '<button class="btn btn-filled" id="tg-bind">' + ic('link', 'ic-sm') + '绑定</button>' +
      '<button class="btn btn-tonal" id="tg-get">' + ic('refresh', 'ic-sm') + '获取会话</button>' +
      '<button class="btn btn-tonal" id="tg-test">' + ic('send', 'ic-sm') + '测试发送</button>' +
      '<button class="btn btn-text" id="tg-unbind" style="color:var(--md-error)">' + ic('close', 'ic-sm') + '解除绑定</button>' +
      '</div></div>' +
      '<div class="card" style="margin-bottom:16px">' +
      '<div class="pane-label" style="margin-bottom:10px">' + ic('image', 'ic-sm') + '图片中转</div>' +
      '<label class="switch"><input type="checkbox" id="sw-proxy"' + (window.__proxyTg !== false ? ' checked' : '') + '><span class="track"></span>' +
      '<span style="font-size:14.5px">Telegram 图片经本服务器中转（国内可正常预览）</span></label></div>' +
      '<div class="card" style="margin-bottom:16px">' +
      '<div class="pane-label" style="margin-bottom:10px">' + ic('lock', 'ic-sm') + '修改管理员密码</div>' +
      '<div class="field"><input id="pw-old" type="password" autocomplete="current-password" placeholder=" "><label>原密码</label></div>' +
      '<div class="field"><input id="pw-new" type="password" autocomplete="new-password" placeholder=" "><label>新密码（至少 8 位）</label></div>' +
      '<button class="btn btn-tonal" id="pw-save">' + ic('save', 'ic-sm') + '保存密码</button></div>' +
      '<div class="card">' +
      '<div class="pane-label" style="margin-bottom:10px">' + ic('link', 'ic-sm') + '站点地址</div>' +
      '<div class="toolbar" style="margin:0">' +
      '<div class="field" style="flex:1;min-width:200px;margin:0"><input id="url-blog" readonly value=""><label>博客（用户界面）</label></div>' +
      '<button class="icon-btn tonal" data-copy="url-blog" title="复制">' + ic('copy', 'ic-sm') + '</button></div>' +
      '<div class="toolbar" style="margin:8px 0 0">' +
      '<div class="field" style="flex:1;min-width:200px;margin:0"><input id="url-admin" readonly value=""><label>管理界面</label></div>' +
      '<button class="icon-btn tonal" data-copy="url-admin" title="复制">' + ic('copy', 'ic-sm') + '</button></div>' +
      '</div></div>';

    api('/api/settings').then(function (s) {
      window.__proxyTg = s.proxyTg;
      $('#tg-status').innerHTML = s.tgBound
        ? ic('check', 'ic-sm') + ' 已绑定：<strong>' + esc(s.tgChatTitle || 'Telegram') + '</strong>'
        : ic('alert', 'ic-sm') + ' 未绑定 — 绑定后，文字与视频备忘录保存到你的 Telegram（不占磁盘）';
      $('#tg-token').value = '';
      $('#url-blog').value = s.blogUrl;
      $('#url-admin').value = s.adminUrl;
      var sw = $('#sw-proxy');
      if (sw) sw.checked = s.proxyTg;
    }).catch(function (e) { snack(e.message, true); });

    function bindTg(withGet) {
      var token = $('#tg-token').value.trim();
      if (!token) { snack('请输入 Bot Token', true); return; }
      var chat = $('#tg-chat').value.trim();
      if (!withGet && !chat) {
        snack('点击「获取会话」自动读取，或手动填写会话 ID', true);
        return;
      }
      var btn = $('#tg-bind');
      btn.disabled = true;
      api('/api/tg/bind', { method: 'POST', body: { token: token, chat_id: withGet ? '' : chat } })
        .then(function (r) {
          snack('绑定成功' + (r.title ? '：' + r.title : ''));
          renderSettings();
        })
        .catch(function (e) { snack(e.message, true); })
        .then(function () { btn.disabled = false; });
    }
    $('#tg-bind').addEventListener('click', function () { bindTg(false); });
    $('#tg-get').addEventListener('click', function () {
      var token = $('#tg-token').value.trim();
      if (!token) { snack('请先输入 Bot Token', true); return; }
      var btn = this;
      btn.disabled = true;
      // 先临时用该 token 获取会话（未绑定也可试）
      api('/api/tg/bind', { method: 'POST', body: { token: token, chat_id: '' } })
        .then(function (r) { snack('已获取并绑定：' + (r.title || r.username || '')); renderSettings(); })
        .catch(function (e) { snack(e.message, true); })
        .then(function () { btn.disabled = false; });
    });
    $('#tg-test').addEventListener('click', function () {
      api('/api/tg/test', { method: 'POST', body: {} })
        .then(function () { snack('测试消息已发送'); })
        .catch(function (e) { snack(e.message, true); });
    });
    $('#tg-unbind').addEventListener('click', function () {
      confirmDlg('解除绑定', '解除后无法再读取已存的 Telegram 视频，确定？', true).then(function (ok) {
        if (!ok) return;
        api('/api/tg/unbind', { method: 'POST', body: {} })
          .then(function () { snack('已解除绑定'); renderSettings(); })
          .catch(function (e) { snack(e.message, true); });
      });
    });
    $('#sw-proxy').addEventListener('change', function (e) {
      api('/api/settings', { method: 'POST', body: { proxy_tg: e.target.checked ? 1 : 0 } })
        .then(function () { snack('已保存'); })
        .catch(function (err) { snack(err.message, true); });
    });
    $('#pw-save').addEventListener('click', function () {
      var n = $('#pw-new').value;
      if (n !== $('#pw-old').value && n.length < 8) { snack('新密码至少 8 位', true); return; }
      api('/api/password', { method: 'POST', body: { old_password: $('#pw-old').value, new_password: n } })
        .then(function () { snack('密码已修改'); $('#pw-old').value = ''; $('#pw-new').value = ''; })
        .catch(function (e) { snack(e.message, true); });
    });
    $$('[data-copy]').forEach(function (b) {
      b.addEventListener('click', function () {
        var input = $('#' + b.getAttribute('data-copy'));
        input.select();
        try {
          navigator.clipboard.writeText(input.value).then(function () { snack('已复制'); }, function () { document.execCommand('copy'); snack('已复制'); });
        } catch (e) { snack('请手动复制', true); }
      });
    });
  }

  // ---------- 启动 ----------
  function boot() {
    return api('/api/bootstrap').then(function (b) {
      BOOT = b;
      if (b.needSetup) { showSetup(); return; }
      if (!b.authed) { showLogin(); return; }
      router();
    }).catch(function (e) {
      view.innerHTML = authCard('<div class="logo-row">' + ic('alert', 'ic-lg') + '<h1>无法连接</h1></div><p class="sub">' + esc(e.message) + '</p>');
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    view = $('#view');
    if (!view) return;
    if (!window.__chromeReady) {
      window.__chromeReady = true;
      initChrome();
    }
    boot();
  });
})();
