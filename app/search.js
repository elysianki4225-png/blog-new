'use strict';
// 全文检索：自研分词 + SQLite FTS5（中文按字切分、短语匹配，拉丁词前缀匹配）
// 支持成千上万篇文章毫秒级搜索

function isCjk(ch) {
  const c = ch.codePointAt(0);
  return (
    (c >= 0x4e00 && c <= 0x9fff) || // CJK 统一汉字
    (c >= 0x3400 && c <= 0x4dbf) || // 扩展 A
    (c >= 0xf900 && c <= 0xfaff) || // 兼容表意
    (c >= 0x3040 && c <= 0x30ff) || // 假名
    (c >= 0xac00 && c <= 0xd7af) // 韩文
  );
}

// 索引分词：拉丁/数字保留为词，CJK 逐字用空格隔开（供短语匹配）
function tokenizeForIndex(text) {
  const s = String(text || '').toLowerCase();
  const out = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    const ch = s[i];
    if (/[a-z0-9_+#]/.test(ch)) {
      let j = i;
      while (j < n && /[a-z0-9_+#]/.test(s[j])) j++;
      out.push(s.slice(i, j));
      i = j;
    } else if (isCjk(ch)) {
      let j = i;
      while (j < n && isCjk(s[j])) j++;
      out.push(s.slice(i, j).split('').join(' '));
      i = j;
    } else {
      i++;
    }
  }
  return out.join(' ');
}

// 查询分词 → FTS5 MATCH 表达式
function queryToMatch(query) {
  const s = String(query || '').toLowerCase().trim();
  if (!s) return null;
  const groups = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    const ch = s[i];
    if (/[a-z0-9_+#]/.test(ch)) {
      let j = i;
      while (j < n && /[a-z0-9_+#]/.test(s[j])) j++;
      const word = s.slice(i, j);
      // 末尾词允许前缀匹配（边打边搜）
      groups.push(j >= n ? `${word}*` : word);
      i = j;
    } else if (isCjk(ch)) {
      let j = i;
      while (j < n && isCjk(s[j])) j++;
      const chars = s.slice(i, j).split('');
      groups.push(`"${chars.join(' ')}"`);
      i = j;
    } else {
      i++;
    }
  }
  if (!groups.length) return null;
  return groups.join(' AND ');
}

function rebuildAll(db) {
  const rows = db.prepare('SELECT id, title, content FROM posts').all();
  const del = db.prepare(
    "INSERT INTO post_fts(post_fts, rowid, title_tok, content_tok) VALUES('delete', ?, ?, ?)"
  );
  const ins = db.prepare('INSERT INTO post_fts(rowid, title_tok, content_tok) VALUES(?, ?, ?)');
  const wipe = db.prepare('DELETE FROM post_fts_rowid');
  const wipeFts = db.prepare(
    "INSERT INTO post_fts(post_fts) VALUES('delete-all')"
  );
  const tx = db.prepare('BEGIN IMMEDIATE');
  const tx1 = db.prepare('COMMIT');
  tx.run();
  try {
    wipeFts.run();
    wipe.run();
    const insRow = db.prepare('INSERT OR REPLACE INTO post_fts_rowid(id, title_tok, content_tok) VALUES(?,?,?)');
    for (const r of rows) {
      const t = tokenizeForIndex(r.title);
      const c = tokenizeForIndex(r.content);
      insRow.run(r.id, t, c);
      ins.run(r.id, t, c);
    }
    tx1.run();
  } catch (e) {
    try {
      db.prepare('ROLLBACK').run();
    } catch {
      /* ignore */
    }
    throw e;
  }
}

// 保存文章后同步索引（先删旧值再插新值，避免外部内容表损坏）
function indexPost(db, post, old) {
  if (old) {
    db.prepare(
      "INSERT INTO post_fts(post_fts, rowid, title_tok, content_tok) VALUES('delete', ?, ?, ?)"
    ).run(old.id, tokenizeForIndex(old.title), tokenizeForIndex(old.content));
    db.prepare('DELETE FROM post_fts_rowid WHERE id=?').run(old.id);
  }
  const t = tokenizeForIndex(post.title);
  const c = tokenizeForIndex(post.content);
  db.prepare('INSERT OR REPLACE INTO post_fts_rowid(id, title_tok, content_tok) VALUES(?,?,?)').run(post.id, t, c);
  db.prepare('INSERT INTO post_fts(rowid, title_tok, content_tok) VALUES(?, ?, ?)').run(post.id, t, c);
}

function removePost(db, old) {
  db.prepare(
    "INSERT INTO post_fts(post_fts, rowid, title_tok, content_tok) VALUES('delete', ?, ?, ?)"
  ).run(old.id, tokenizeForIndex(old.title), tokenizeForIndex(old.content));
  db.prepare('DELETE FROM post_fts_rowid WHERE id=?').run(old.id);
}

function ensureIndex(db) {
  // 启动时校验索引行数与文章数一致，不一致则重建
  try {
    const a = db.prepare('SELECT COUNT(*) c FROM posts').get().c;
    const b = db.prepare('SELECT COUNT(*) c FROM post_fts_rowid').get().c;
    if (Number(a) !== Number(b)) rebuildAll(db);
  } catch {
    rebuildAll(db);
  }
}

// 搜索：status = 'published' | 'all'
function search(db, query, { limit = 50, status = 'published' } = {}) {
  const match = queryToMatch(query);
  if (!match) return [];
  const sql = `
    SELECT p.id, p.title, p.excerpt, p.tags, p.status, p.updated_at, p.views,
           bm25(post_fts, 10.0, 1.0) AS rank
    FROM post_fts
    JOIN posts p ON p.id = post_fts.rowid
    WHERE post_fts MATCH ?
      AND (? = 'all' OR p.status = ?)
    ORDER BY rank
    LIMIT ?`;
  try {
    return db.prepare(sql).all(match, status, status, limit);
  } catch {
    return [];
  }
}

function count(db, query, { status = 'published' } = {}) {
  const match = queryToMatch(query);
  if (!match) return 0;
  try {
    const r = db
      .prepare(
        `SELECT COUNT(*) c FROM post_fts JOIN posts p ON p.id = post_fts.rowid
         WHERE post_fts MATCH ? AND (? = 'all' OR p.status = ?)`
      )
      .get(match, status, status);
    return Number(r.c || 0);
  } catch {
    return 0;
  }
}

module.exports = {
  tokenizeForIndex,
  queryToMatch,
  indexPost,
  removePost,
  ensureIndex,
  rebuildAll,
  search,
  count,
};
