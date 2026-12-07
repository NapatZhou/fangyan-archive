#!/usr/bin/env node
/* ============================================================
   方言档案馆 · 自建服务器
   - 纯 JS JSON 存储（零原生依赖，任何 Node 版本都能跑）
   - 音频/附件存本地磁盘
   - 上传用管理员口令登录（无邮箱验证）
   - 专家免登录只读 + 在线播放
   ============================================================ */
'use strict';

const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_PATH = path.join(DATA_DIR, 'corpus.json');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(path.join(UPLOAD_DIR, 'audio'), { recursive: true });
fs.mkdirSync(path.join(UPLOAD_DIR, 'attachment'), { recursive: true });

/* ---------- 配置：管理员口令 ---------- */
const configPath = path.join(DATA_DIR, 'config.json');
let config = {
  adminPassword: process.env.ADMIN_PASSWORD || 'fangyan',
  tokenSecret: crypto.randomBytes(32).toString('hex')
};
if (fs.existsSync(configPath)) {
  try { config = Object.assign(config, JSON.parse(fs.readFileSync(configPath, 'utf8'))); } catch (e) { /* 用默认 */ }
}
fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');

function hashPassword(pw) {
  return crypto.createHash('sha256').update('fangyan-salt::' + pw).digest('hex');
}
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

/* ---------- JSON 存储 ---------- */
let materials = [];
if (fs.existsSync(DB_PATH)) {
  try { materials = JSON.parse(fs.readFileSync(DB_PATH, 'utf8')) || []; } catch (e) { materials = []; }
}
function saveDB() {
  const tmp = DB_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(materials, null, 2), 'utf8');
  fs.renameSync(tmp, DB_PATH);
}

/* ---------- 上传 ---------- */
const AUDIO_EXTS = new Set(['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'amr']);
const IPA_NAME_RE = /ipa|国际音标|音标|注音/i;

function fileExt(name) {
  return path.extname(String(name || '')).toLowerCase().replace(/^\./, '');
}
function isAudioFile(file) {
  return file && (file.fieldname === 'audio' || AUDIO_EXTS.has(fileExt(file.originalname)) || String(file.mimetype || '').startsWith('audio/'));
}
function storedKind(file) {
  return isAudioFile(file) ? 'audio' : 'attachment';
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, path.join(UPLOAD_DIR, storedKind(file)));
  },
  filename: (req, file, cb) => {
    const ext = (path.extname(file.originalname) || '').toLowerCase().slice(0, 12);
    cb(null, Date.now().toString(36) + '_' + crypto.randomBytes(4).toString('hex') + ext);
  }
});
const upload = multer({ storage, limits: { fileSize: 1024 * 1024 * 200, files: 1000 } });

// 修复 multer 把中文文件名当 latin1 解码的 bug
function fixName(n) {
  if (!n) return n;
  if (!/[\u0080-\uFFFF]/.test(n)) return n;
  try {
    const s = Buffer.from(n, 'latin1').toString('utf8');
    return /[\u0080-\uFFFF]/.test(s) ? s : n;
  } catch (e) { return n; }
}

function fileRecord(f, extra) {
  const name = fixName(f.originalname);
  const kind = storedKind(f);
  return Object.assign({
    name,
    path: kind + '/' + f.filename,
    size: f.size,
    type: f.mimetype
  }, extra || {});
}

function readFileText(f) {
  try {
    return fs.readFileSync(f.path, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  } catch (e) {
    return '';
  }
}

function extractSequence(name) {
  const stem = String(name || '').replace(/\.[^.]+$/, '').trim();
  const match = stem.match(/^\s*([0-9]+(?:[._-][0-9]+)*)/);
  if (match) {
    return {
      key: match[1].replace(/^0+(?=\d)/, ''),
      display: match[1],
      entry: stem.slice(match[0].length).replace(/^[\s_.-]+/, '').replace(/(?:^|[\s_.-])(?:audio|录音|text|文字|ipa|国际音标|音标|注音)(?=$|[\s_.-])/gi, '').trim()
    };
  }
  return {
    key: stem.toLowerCase().replace(/[\s_.-]+/g, ''),
    display: stem || '未命名',
    entry: stem || '未命名'
  };
}

function classifyUploadedFile(f, meta) {
  if (meta && ['audio', 'text', 'ipa', 'other'].includes(meta.kind)) return meta.kind;
  const name = fixName(f.originalname);
  const e = fileExt(name);
  if (isAudioFile(f)) return 'audio';
  if (e === 'txt' || e === 'text' || e === 'md') return IPA_NAME_RE.test(name) ? 'ipa' : 'text';
  return 'other';
}

function bulkFileGroups(files, metaList) {
  const metaByName = new Map();
  (Array.isArray(metaList) ? metaList : []).forEach(m => {
    if (m && m.name) metaByName.set(String(m.name) + '::' + String(m.size || ''), m);
  });
  const groups = new Map();
  files.forEach((f, index) => {
    const name = fixName(f.originalname);
    const meta = metaByName.get(name + '::' + String(f.size || '')) || (metaList && metaList[index]) || null;
    const role = classifyUploadedFile(f, meta);
    const seq = extractSequence(meta && meta.sequence ? String(meta.sequence) : name);
    const key = meta && meta.key ? String(meta.key) : seq.key;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        sequence: meta && meta.sequence ? String(meta.sequence) : seq.display,
        entry: seq.entry || seq.display,
        audio: [], text: [], ipa: [], other: []
      });
    }
    groups.get(key)[role].push(f);
  });
  return Array.from(groups.values()).sort((a, b) => String(a.sequence).localeCompare(String(b.sequence), 'zh', { numeric: true }));
}

/* ---------- 应用 ---------- */
const app = express();
app.use(express.json({ limit: '10mb' }));

// 网页文件：优先 public/，否则根目录
const PUBLIC_DIR = fs.existsSync(path.join(__dirname, 'public', 'index.html'))
  ? path.join(__dirname, 'public')
  : __dirname;
app.use(express.static(PUBLIC_DIR));

app.get('/api/health', (req, res) => res.json({ ok: true, time: Date.now(), count: materials.length }));

app.post('/api/login', (req, res) => {
  const { password } = req.body || {};
  if (!password || hashPassword(String(password)) !== adminHash) {
    return res.status(401).json({ error: '口令不正确' });
  }
  res.json({ token: makeToken() });
});

app.get('/api/me', (req, res) => res.json({ authed: isAuthed(req) }));

app.get('/api/materials', (req, res) => {
  res.json(materials.slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))));
});

app.get('/api/materials/:id', (req, res) => {
  const m = materials.find(x => String(x.id) === String(req.params.id));
  if (!m) return res.status(404).json({ error: 'not found' });
  res.json(m);
});

app.post('/api/materials', requireAuth, upload.any(), (req, res) => {
  const b = req.body || {};
  const now = new Date().toISOString();
  const all = req.files || [];
  const audio = all.filter(isAudioFile).map(f => {
    const name = fixName(f.originalname);
    return fileRecord(f, { duration: Number(b['duration_' + name]) || 0 });
  });
  const attachments = all.filter(f => !isAudioFile(f)).map(f => fileRecord(f));
  const rec = {
    id: crypto.randomUUID(), created_at: now, updated_at: now,
    dialect: b.dialect || '', project_code: Number(b.project_code) || 1,
    project_name: b.project_name || '', category: b.category || 'grammar',
    entry_name: b.entry_name || '', corpus_text: b.corpus_text || '',
    ipa: b.ipa || '', speaker: b.speaker || '', source: b.source || '',
    notes: b.notes || '', uploader: b.uploader || '',
    review_status: b.review_status || '待审核',
    audio, attachments, machine_draft: !!b.machine_draft
  };
  materials.push(rec);
  saveDB();
  res.json(rec);
});

app.post('/api/materials/bulk', requireAuth, upload.any(), (req, res) => {
  const b = req.body || {};
  let rows = [];
  let metaList = [];
  try { rows = JSON.parse(b.rows || '[]'); } catch (e) { rows = []; }
  try { metaList = JSON.parse(b.file_meta || '[]'); } catch (e) { metaList = []; }
  const files = req.files || [];
  const now = new Date().toISOString();
  const created = [];

  // 模式A：显式 rows（保留兼容）
  if (Array.isArray(rows) && rows.length) {
    const audioFiles = files.filter(isAudioFile);
    rows.forEach((r, i) => {
      const f = audioFiles[i];
      const audio = f ? [fileRecord(f, { duration: Number(b['duration_' + i]) || 0 })] : [];
      const rec = {
        id: crypto.randomUUID(), created_at: now, updated_at: now,
        dialect: b.dialect || '', project_code: Number(b.project_code) || 1,
        project_name: b.project_name || '', category: b.category || 'grammar',
        entry_name: r.entry_name || r.corpus_text || ('条目 ' + (i + 1)),
        corpus_text: r.corpus_text || '', ipa: r.ipa || '',
        sequence: r.sequence || String(i + 1),
        speaker: r.speaker || b.speaker || '', source: r.source || b.source || '',
        notes: r.notes || '', uploader: b.uploader || '',
        review_status: b.review_status || '待审核',
        audio, attachments: [], machine_draft: false
      };
      materials.push(rec);
      created.push(rec);
    });
    saveDB();
    return res.json({ ok: true, count: created.length, items: created });
  }

  // 模式B：音频、文字、国际音标按序号成组上传
  const groups = bulkFileGroups(files, metaList);
  groups.forEach(g => {
    const textRaw = g.text.length ? readFileText(g.text[0]) : '';
    const ipaRaw = g.ipa.length ? readFileText(g.ipa[0]) : '';
    const corpus_text = textRaw;
    const ipa = ipaRaw;
    const audio = g.audio.map(f => fileRecord(f));
    const attachments = g.other.map(f => fileRecord(f));
    const title = g.entry && g.entry !== g.sequence
      ? g.sequence + ' · ' + g.entry
      : ('序号 ' + (g.sequence || g.key));
    const rec = {
      id: crypto.randomUUID(), created_at: now, updated_at: now,
      dialect: b.dialect || '', project_code: Number(b.project_code) || 1,
      project_name: b.project_name || '', category: b.category || 'grammar',
      entry_name: title, corpus_text, ipa, sequence: String(g.sequence || g.key),
      speaker: b.speaker || '', source: b.source || '', notes: '',
      uploader: b.uploader || '', review_status: b.review_status || '待审核',
      audio, attachments, machine_draft: false
    };
    materials.push(rec);
    created.push(rec);
  });
  saveDB();
  res.json({ ok: true, count: created.length, items: created });
});

app.patch('/api/materials/:id', requireAuth, (req, res) => {
  const m = materials.find(x => String(x.id) === String(req.params.id));
  if (!m) return res.status(404).json({ error: 'not found' });
  const b = req.body || {};
  ['dialect', 'project_code', 'project_name', 'category', 'entry_name', 'corpus_text',
    'ipa', 'speaker', 'source', 'notes', 'uploader', 'review_status'].forEach(f => {
    if (b[f] !== undefined) m[f] = (f === 'project_code') ? Number(b[f]) : String(b[f]);
  });
  if (b.machine_draft !== undefined) m.machine_draft = !!b.machine_draft;
  m.updated_at = new Date().toISOString();
  saveDB();
  res.json(m);
});

app.delete('/api/materials/:id', requireAuth, (req, res) => {
  const i = materials.findIndex(x => String(x.id) === String(req.params.id));
  if (i >= 0) { materials.splice(i, 1); saveDB(); }
  res.json({ ok: true });
});

app.get('/api/file/:kind/:name', (req, res) => {
  const kind = req.params.kind === 'audio' ? 'audio' : 'attachment';
  const name = path.basename(req.params.name);
  const fp = path.join(UPLOAD_DIR, kind, name);
  if (!fs.existsSync(fp)) return res.status(404).end();
  res.sendFile(fp);
});

// 统一错误处理：返回干净的 JSON，不要 HTML 堆栈
app.use((err, req, res, next) => {
  if (err) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? '文件超过 200MB 限制'
      : err.code === 'LIMIT_FILE_COUNT' ? '一次上传文件数过多'
      : (err.message || '上传出错');
    return res.status(400).json({ error: msg });
  }
  next();
});

app.listen(PORT, () => {
  console.log('========================================');
  console.log('  [方言档案馆] 服务已启动');
  console.log('  端口: ' + PORT);
  console.log('  数据: ' + DATA_DIR);
  console.log('  材料: ' + materials.length + ' 条');
  console.log('========================================');
});
