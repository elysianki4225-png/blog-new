'use strict';
// Telegram Bot API 封装：文字/视频直接落 TG（不落盘），按需经本机流式中转
const { Readable } = require('node:stream');

const API = 'https://api.telegram.org';

function apiUrl(token, method) {
  return `${API}/bot${token}/${method}`;
}

async function callApi(token, method, payload) {
  const res = await fetch(apiUrl(token, method), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
    signal: AbortSignal.timeout(30_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) {
    const err = new Error(data.description || `Telegram API ${method} 失败`);
    err.code = data.error_code;
    throw err;
  }
  return data.result;
}

// 发送文字消息到管理员 TG
async function sendText(token, chatId, text, opts = {}) {
  return callApi(token, 'sendMessage', {
    chat_id: chatId,
    text: String(text).slice(0, 4000),
    disable_web_page_preview: !opts.preview,
    ...(opts.replyMarkup ? { reply_markup: opts.replyMarkup } : {}),
  });
}

async function deleteMessage(token, chatId, messageId) {
  try {
    await callApi(token, 'deleteMessage', { chat_id: chatId, message_id: messageId });
    return true;
  } catch {
    return false;
  }
}

// 取最近更新里的聊天（用于绑定管理员 TG 会话）
async function bindChat(token) {
  const updates = await callApi(token, 'getUpdates', { timeout: 0, allowed_updates: ['message'] });
  const list = Array.isArray(updates) ? updates : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i].message || list[i].channel_post;
    if (m && m.chat) {
      return { chatId: m.chat.id, title: m.chat.title || m.chat.first_name || m.chat.username || String(m.chat.id) };
    }
  }
  return null;
}

async function getMe(token) {
  return callApi(token, 'getMe', {});
}

// ---- 流式 multipart：视频从请求流直推 Telegram，全程不落盘 ----
function multipartStream(boundary, fields, fileField, fileName, contentType, fileStream) {
  const enc = new TextEncoder();
  const head = [];
  for (const [k, v] of Object.entries(fields)) {
    head.push(enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${String(v)}\r\n`));
  }
  head.push(
    enc.encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="${fileField}"; filename="${fileName}"\r\nContent-Type: ${contentType}\r\n\r\n`
    )
  );
  const tail = enc.encode(`\r\n--${boundary}--\r\n`);
  return Readable.from(
    (async function* () {
      for (const h of head) yield h;
      for await (const chunk of fileStream) yield chunk;
      yield tail;
    })()
  );
}

function headBytes(boundary, fields, fileField, fileName, contentType) {
  const enc = new TextEncoder();
  let n = 0;
  for (const [k, v] of Object.entries(fields)) {
    n += enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${String(v)}\r\n`).length;
  }
  n += enc.encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fileField}"; filename="${fileName}"\r\nContent-Type: ${contentType}\r\n\r\n`
  ).length;
  n += enc.encode(`\r\n--${boundary}--\r\n`).length;
  return n;
}

// 视频上传：req 是原始请求流；返回 TG result（含 file_id）
async function sendVideoStream(token, chatId, req, { fileName, caption, size }) {
  const boundary = '----myblog' + Date.now().toString(16) + Math.random().toString(16).slice(2, 10);
  const fields = { chat_id: String(chatId), supports_streaming: 'true' };
  if (caption) fields.caption = String(caption).slice(0, 1024);
  const contentType = 'video/mp4';
  const body = multipartStream(boundary, fields, 'video', fileName || 'video.mp4', contentType, req);
  const headers = { 'Content-Type': `multipart/form-data; boundary=${boundary}` };
  const overhead = headBytes(boundary, fields, 'video', fileName || 'video.mp4', contentType);
  if (Number.isFinite(size) && size > 0) headers['Content-Length'] = String(overhead + size);

  const res = await fetch(apiUrl(token, 'sendVideo'), {
    method: 'POST',
    headers,
    body,
    duplex: 'half',
    signal: AbortSignal.timeout(300_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) {
    const err = new Error(data.description || '视频上传到 Telegram 失败');
    err.code = data.error_code;
    throw err;
  }
  return data.result;
}

// 获取文件下载信息
async function getFile(token, fileId) {
  const f = await callApi(token, 'getFile', { file_id: fileId });
  if (!f || !f.file_path) throw new Error('Telegram 未返回 file_path');
  return f;
}

function fileUrl(token, filePath) {
  return `${API}/file/bot${token}/${filePath}`;
}

// 流式下载 TG 文件（支持 Range，直接回给浏览器，不落盘）
async function streamTgFile(token, fileId, req, res) {
  const f = await getFile(token, fileId);
  const url = fileUrl(token, f.file_path);
  const headers = {};
  if (req.headers.range) headers.Range = req.headers.range;
  const upstream = await fetch(url, { headers, signal: AbortSignal.timeout(120_000) });
  if (!upstream.ok && upstream.status !== 206) {
    res.writeHead(upstream.status === 404 ? 404 : 502, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(upstream.status === 404 ? '文件不存在或已过期' : '上游获取失败');
    return;
  }
  const out = {};
  for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
    if (upstream.headers.get(k)) out[k] = upstream.headers.get(k);
  }
  out['Cache-Control'] = 'private, max-age=3600';
  out['X-Content-Type-Options'] = 'nosniff';
  res.writeHead(upstream.status, out);
  if (!upstream.body) {
    res.end();
    return;
  }
  const stream = Readable.fromWeb(upstream.body);
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

module.exports = {
  callApi,
  sendText,
  deleteMessage,
  bindChat,
  getMe,
  sendVideoStream,
  getFile,
  streamTgFile,
};
