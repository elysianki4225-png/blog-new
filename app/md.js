'use strict';
// 轻量 Markdown 渲染器（先转义再解析，杜绝 XSS；Telegram 图片自动走本机代理）
const { escapeHtml } = require('./util');

const TG_HOST = /(^|\.)(t\.me|telegram\.me|telesco\.pe|telegram\.org|cdn-telegram\.org)$/i;

function isTgHost(hostname) {
  return TG_HOST.test(hostname);
}

function proxyUrlFor(u) {
  return `/img-proxy?url=${encodeURIComponent(u)}`;
}

// 图片地址处理：Telegram 域名默认经 VPS 中转（国内直连 t.me 常失败）
function imgSrc(u, proxyTg) {
  const raw = String(u || '').trim();
  if (!raw) return '';
  if (raw.startsWith('data:image/')) return raw;
  try {
    const abs = new URL(raw, 'https://x.invalid');
    if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return '';
    const isAbs = /^https?:\/\//i.test(raw);
    const final = isAbs ? abs.toString() : raw;
    if (isAbs && proxyTg && isTgHost(abs.hostname)) return proxyUrlFor(final);
    return final;
  } catch {
    return '';
  }
}

function unescapeHtml(s) {
  return String(s)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function renderInline(text, opts) {
  let s = text;
  // 代码 span 先占位
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => {
    codes.push(`<code>${c}</code>`);
    return `\u0000C${codes.length - 1}\u0000`;
  });
  // 图片（在链接前处理；text 已转义，捕获组需还原后再解析 URL）
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, alt, src) => {
    const real = imgSrc(unescapeHtml(src), opts.proxyTg);
    if (!real) return alt;
    return `<img src="${escapeHtml(real)}" alt="${alt}" loading="lazy" decoding="async">`;
  });
  // 链接
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, label, href) => {
    const raw = unescapeHtml(href).trim();
    let ok = false;
    try {
      const u = new URL(raw, 'https://x.invalid');
      ok = ['http:', 'https:', 'mailto:'].includes(u.protocol);
    } catch {
      ok = false;
    }
    if (!ok) return label;
    return `<a href="${escapeHtml(raw)}" target="_blank" rel="noopener noreferrer nofollow">${label}</a>`;
  });
  // 强调
  s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  // 还原代码
  s = s.replace(/\u0000C(\d+)\u0000/g, (_, i) => codes[Number(i)]);
  return s;
}

function render(markdown, opts = {}) {
  const proxyTg = opts.proxyTg !== false;
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  let para = [];
  let listType = null; // 'ul' | 'ol'
  let quote = false;

  const flushPara = () => {
    if (para.length) {
      out.push(`<p>${renderInline(para.join('\n'), { proxyTg }).replace(/\n/g, '<br>')}</p>`);
      para = [];
    }
  };
  const flushList = () => {
    if (listType) {
      out.push(listType === 'ul' ? '</ul>' : '</ol>');
      listType = null;
    }
  };
  const flushQuote = () => {
    if (quote) {
      out.push('</blockquote>');
      quote = false;
    }
  };
  const flushAll = () => {
    flushPara();
    flushList();
    flushQuote();
  };

  while (i < lines.length) {
    const line = lines[i];

    // 代码块
    const fence = /^```(\w*)\s*$/.exec(line);
    if (fence) {
      flushAll();
      const buf = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      i++; // 跳过结束围栏
      out.push(`<pre><code>${escapeHtml(buf.join('\n'))}</code></pre>`);
      continue;
    }

    // 表格（简单支持）
    if (/^\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\|[\s:\-|]+\|\s*$/.test(lines[i + 1])) {
      flushAll();
      const cells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) {
        rows.push(cells(lines[i]));
        i++;
      }
      let t = '<table><thead><tr>' + head.map((c) => `<th>${renderInline(escapeHtml(c), { proxyTg })}</th>`).join('') + '</tr></thead><tbody>';
      for (const r of rows) {
        t += '<tr>' + r.map((c) => `<td>${renderInline(escapeHtml(c), { proxyTg })}</td>`).join('') + '</tr>';
      }
      t += '</tbody></table>';
      out.push(t);
      continue;
    }

    // 标题
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      flushAll();
      const lv = h[1].length;
      out.push(`<h${lv}>${renderInline(escapeHtml(h[2]), { proxyTg })}</h${lv}>`);
      i++;
      continue;
    }

    // 分割线
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushAll();
      out.push('<hr>');
      i++;
      continue;
    }

    // 引用
    if (/^>\s?/.test(line)) {
      flushPara();
      flushList();
      if (!quote) {
        out.push('<blockquote>');
        quote = true;
      }
      out.push(`<p>${renderInline(escapeHtml(line.replace(/^>\s?/, '')), { proxyTg })}</p>`);
      i++;
      continue;
    }

    // 无序列表
    const ul = /^[-*+]\s+(.*)$/.exec(line);
    if (ul) {
      flushPara();
      flushQuote();
      if (listType !== 'ul') {
        flushList();
        out.push('<ul>');
        listType = 'ul';
      }
      out.push(`<li>${renderInline(escapeHtml(ul[1]), { proxyTg })}</li>`);
      i++;
      continue;
    }

    // 有序列表
    const ol = /^\d+\.\s+(.*)$/.exec(line);
    if (ol) {
      flushPara();
      flushQuote();
      if (listType !== 'ol') {
        flushList();
        out.push('<ol>');
        listType = 'ol';
      }
      out.push(`<li>${renderInline(escapeHtml(ol[1]), { proxyTg })}</li>`);
      i++;
      continue;
    }

    // 空行
    if (!line.trim()) {
      flushAll();
      i++;
      continue;
    }

    // 普通段落
    flushList();
    flushQuote();
    para.push(escapeHtml(line));
    i++;
  }
  flushAll();
  return out.join('\n');
}

module.exports = { render, isTgHost, proxyUrlFor };
