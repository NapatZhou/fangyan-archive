#!/usr/bin/env node
/* ============================================================
   方言档案馆 · 自建服务器
   - SQLite 数据库（better-sqlite3）
   - 音频/附件存本地磁盘
   - 上传用管理员口令登录（无邮箱验证）
   - 专家免登录只读 + 在线播放
   ============================================================ */
'use strict';

const express = require('express');
const multer = require('multer');
const Database = require('better-sqlite3');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_PATH = path.join(DATA_DIR, 'corpus.db');
const PUBLIC_DIR = fs.existsSync(path.join(__dirname, 'public', 'index.html'))
  ? path.join(__dirname, 'public')
  : __dirname;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(path.join(UPLOAD_DIR, 'audio'), { recursive: true });
fs.mkdirSync(path.join(UPLOAD_DIR, 'attachment'), { recursive: true });

/* ---------- 配置：管理员口令 ---------- */
const configPath = path.join(DATA_DIR, 'config.json');
let config = { adminPassword: process.env.ADMIN_PASSWORD || 'fangyan', tokenSecret: crypto.randomBytes(32).toString('hex') };
if (fs.existsSync(configPath)) {
  try { config = Object.assign(config, JSON.parse(fs.readFileSync(configPath, 'utf8'))); } catch (e) { /* 用默认 */ }
}
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');

function hashPassword(pw) { return crypto.createHash('sha256').update('fangyan-salt::' + pw).digest('hex'); }
const adminHash = hashPassword(config.adminPassword);
const sessions = new Map(); // token -> expire

function makeToken() {
  const t = crypto.randomBytes(24).toString('hex');
  sessions.set(t, Date.now() + 1000 * 60 * 60 * 24 * 30); // 30 天
  return t;
}
function isAuthed(req) {
  const t = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  return t && sessions.has(t) && sessions.get(t) > Date.now();
}
function requireAuth(req, res, next) {
  if (!isAuthed(req)) return res.status(401).json({ error: '请先登录管理入口' });
  next();
}

/* ---------- 数据库 ---------- */
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS materials (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  dialect TEXT NOT NULL,
  project_code INTEGER NOT NULL,
  project_name TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  entry_name TEXT NOT NULL DEFAULT '',
  corpus_text TEXT NOT NULL DEFAULT '',
  ipa TEXT NOT NULL DEFAULT '',
  speaker TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  uploader TEXT NOT NULL DEFAULT '',
  review_status TEXT NOT NULL DEFAULT '待审核',
  audio TEXT NOT NULL DEFAULT '[]',
  attachments TEXT NOT NULL DEFAULT '[]',
  machine_draft INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_m_dialect ON materials(dialect);
CREATE INDEX IF NOT EXISTS idx_m_project ON materials(dialect, project_code);
CREATE INDEX IF NOT EXISTS idx_m_created ON materials(created_at DESC);
`);

const rowToObj = r => {
  if (!r) return r;
  return Object.assign({}, r, {
    audio: JSON.parse(r.audio || '[]'),
    attachments: JSON.parse(r.attachments || '[]'),
    machine_draft: !!r.machine_draft
  });
};

/* ---------- 上传 ---------- */
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const kind = (file.fieldname === 'audio') ? 'audio' : 'attachment';
    cb(null, path.join(UPLOAD_DIR, kind));
  },
  filename: (req, file, cb) => {
    const ext = (path.extname(file.originalname) || '').toLowerCase().slice(0, 12);
    const safe = Date.now().toString(36) + '_' + crypto.randomBytes(4).toString('hex') + ext;
    cb(null, safe);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 1024 * 1024 * 200 } // 200MB 单文件
});

/* ---------- 应用 ---------- */
const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.static(PUBLIC_DIR));

app.get('/api/health', (req, res) => res.json({ ok: true, time: Date.now() }));

/* 登录：只认口令 */
app.post('/api/login', (req, res) => {
  const { password } = req.body || {};
  if (!password || hashPassword(String(password)) !== adminHash) {
    return res.status(401).json({ error: '口令不正确' });
  }
  res.json({ token: makeToken() });
});

app.get('/api/me', (req, res) => res.json({ authed: isAuthed(req) }));

/* 全部材料（公开只读） */
app.get('/api/materials', (req, res) => {
  const rows = db.prepare('SELECT * FROM materials ORDER BY created_at DESC LIMIT 5000').all();
  res.json(rows.map(rowToObj));
});

/* 单条 */
app.get('/api/materials/:id', (req, res) => {
  const r = db.prepare('SELECT * FROM materials WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ error: 'not found' });
  res.json(rowToObj(r));
});

/* 新建（登录 + 可带文件） */
app.post('/api/materials', requireAuth, upload.fields([
  { name: 'audio', maxCount: 20 },
  { name: 'attachment', maxCount: 20 }
]), (req, res) => {
  const b = req.body || {};
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const audio = (req.files && req.files.audio ? req.files.audio : []).map(f => ({
    name: f.originalname, path: 'audio/' + f.filename, size: f.size, type: f.mimetype,
    duration: Number(b['duration_' + f.originalname]) || 0
  }));
  const attachments = (req.files && req.files.attachment ? req.files.attachment : []).map(f => ({
    name: f.originalname, path: 'attachment/' + f.filename, size: f.size, type: f.mimetype
  }));
  db.prepare(`INSERT INTO materials
    (id, created_at, updated_at, dialect, project_code, project_name, category,
     entry_name, corpus_text, ipa, speaker, source, notes, uploader, review_status,
     audio, attachments, machine_draft)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, now, now,
    b.dialect || '', Number(b.project_code) || 1, b.project_name || '', b.category || 'grammar',
    b.entry_name || '', b.corpus_text || '', b.ipa || '', b.speaker || '', b.source || '',
    b.notes || '', b.uploader || '', b.review_status || '待审核',
    JSON.stringify(audio), JSON.stringify(attachments), b.machine_draft ? 1 : 0
  );
  res.json(rowToObj(db.prepare('SELECT * FROM materials WHERE id = ?').get(id)));
});

/* 更新（登录） */
app.patch('/api/materials/:id', requireAuth, (req, res) => {
  const r = db.prepare('SELECT * FROM materials WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ error: 'not found' });
  const b = req.body || {};
  const fields = ['dialect','project_code','project_name','category','entry_name','corpus_text',
    'ipa','speaker','source','notes','uploader','review_status'];
  const sets = [], vals = [];
  fields.forEach(f => {
    if (b[f] !== undefined) { sets.push(f + ' = ?'); vals.push(f === 'project_code' ? Number(b[f]) : String(b[f])); }
  });
  if (b.machine_draft !== undefined) { sets.push('machine_draft = ?'); vals.push(b.machine_draft ? 1 : 0); }
  if (sets.length) {
    sets.push('updated_at = ?'); vals.push(new Date().toISOString());
    vals.push(req.params.id);
    db.prepare('UPDATE materials SET ' + sets.join(', ') + ' WHERE id = ?').run(...vals);
  }
  res.json(rowToObj(db.prepare('SELECT * FROM materials WHERE id = ?').get(req.params.id)));
});

/* 删除（登录） */
app.delete('/api/materials/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM materials WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

/* 文件访问（公开，供在线播放） */
app.get('/api/file/:kind/:name', (req, res) => {
  const kind = req.params.kind === 'audio' ? 'audio' : 'attachment';
  const name = path.basename(req.params.name);
  const fp = path.join(UPLOAD_DIR, kind, name);
  if (!fs.existsSync(fp)) return res.status(404).end();
  res.sendFile(fp);
});

app.listen(PORT, () => {
  console.log(`[方言档案馆] 服务已启动 http://localhost:${PORT}`);
  console.log(`[数据目录] ${DATA_DIR}`);
});
