'use strict';
// 数据层：SQLite (node:sqlite, 零第三方依赖)
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const { hashPassword } = require('./util');

function open(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'blog.db'));
  db.exec('PRAGMA journal_mode=WAL');
  db.exec('PRAGMA synchronous=NORMAL');
  db.exec('PRAGMA foreign_keys=ON');
  migrate(db);
  seed(db);
  return db;
}

function migrate(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS settings(
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE IF NOT EXISTS sessions(
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  username TEXT DEFAULT '',
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  ip TEXT
);
CREATE TABLE IF NOT EXISTS posts(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  excerpt TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  views INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_posts_status ON posts(status, updated_at DESC);
CREATE TABLE IF NOT EXISTS post_fts_rowid(
  id INTEGER PRIMARY KEY,
  title_tok TEXT,
  content_tok TEXT
);
CREATE VIRTUAL TABLE IF NOT EXISTS post_fts USING fts5(
  title_tok,
  content_tok,
  content='post_fts_rowid',
  content_rowid='id'
);
CREATE TABLE IF NOT EXISTS accounts(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS memos(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  text TEXT,
  file_id TEXT,
  tg_msg_id INTEGER,
  chat_id TEXT,
  name TEXT,
  size INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bans(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cidr TEXT NOT NULL,
  ver INTEGER NOT NULL,
  start TEXT NOT NULL,
  end TEXT NOT NULL,
  note TEXT DEFAULT '',
  hidden INTEGER DEFAULT 0,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ip_logs(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  ip TEXT NOT NULL,
  masked TEXT NOT NULL,
  host TEXT DEFAULT '',
  method TEXT DEFAULT '',
  path TEXT DEFAULT '',
  status INTEGER DEFAULT 0,
  malicious INTEGER DEFAULT 0,
  reason TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_logs_ts ON ip_logs(ts);
CREATE INDEX IF NOT EXISTS idx_logs_mal ON ip_logs(malicious, ts DESC);
CREATE TABLE IF NOT EXISTS counters(
  key TEXT PRIMARY KEY,
  val INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS visits_daily(
  day TEXT PRIMARY KEY,
  val INTEGER NOT NULL DEFAULT 0
);
`);
}

function seed(db) {
  const rows = db.prepare('SELECT key FROM counters').all();
  const keys = new Set(rows.map((r) => r.key));
  const ins = db.prepare('INSERT OR IGNORE INTO counters(key, val) VALUES(?, 0)');
  for (const k of ['visits_total', 'posts_created', 'posts_deleted']) {
    if (!keys.has(k)) ins.run(k);
  }
  // 首次启动：如未初始化管理员，则生成随机初始密码（后台 setup 页可重设，不打印密码）
  if (!getSetting(db, 'admin_user')) {
    // 留空表示需要首次进入管理员界面时设置账号密码
    setSetting(db, 'admin_user', '');
    setSetting(db, 'admin_hash', '');
  }
  if (!getSetting(db, 'secret')) {
    setSetting(db, 'secret', require('crypto').randomBytes(24).toString('hex'));
  }
  if (!getSetting(db, 'proxy_tg_images')) setSetting(db, 'proxy_tg_images', '1');
}

function getSetting(db, key) {
  const r = db.prepare('SELECT value FROM settings WHERE key=?').get(key);
  return r ? r.value : null;
}

function setSetting(db, key, value) {
  db.prepare(
    'INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value'
  ).run(key, String(value == null ? '' : value));
}

function getCounter(db, key) {
  const r = db.prepare('SELECT val FROM counters WHERE key=?').get(key);
  return r ? Number(r.val) : 0;
}

function bumpCounter(db, key, by = 1) {
  db.prepare(
    'INSERT INTO counters(key, val) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET val=val+excluded.val'
  ).run(key, by);
  return getCounter(db, key);
}

module.exports = { open, getSetting, setSetting, getCounter, bumpCounter, hashPassword };
