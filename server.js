#!/usr/bin/env node
/* ============================================================
   桂北平话语法特征项目语料库 · 自建服务器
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

function normalizeSequenceKey(value) {
  const raw = String(value == null ? '' : value).trim();
  const grouped = raw.match(/^\s*(\d+)[._-](\d+)(?:[._-](\d+))?\s*$/);
  if (grouped) {
    return grouped.slice(1).filter(Boolean).map(n => n.padStart(2, '0')).join('')
      .replace(/^0+(?=\d)/, '');
  }
  const match = raw.match(/\d+/);
  return match ? match[0].replace(/^0+(?=\d)/, '') : raw.toLowerCase().replace(/[\s_.-]+/g, '');
}

function extractSequence(name) {
  const stem = String(name || '').replace(/\.[^.]+$/, '').trim();
  const match = stem.match(/^\s*([0-9]+(?:[._-][0-9]+)*)/);
  if (match) {
    return {
      key: normalizeSequenceKey(match[1]),
      display: match[1],
      entry: stem.slice(match[0].length).replace(/^[\s_.-]+/, '').replace(/(?:^|[\s_.-])(?:audio|录音|text|文字|ipa|国际音标|音标|注音)(?=$|[\s_.-])/gi, '').trim()
    };
  }
  return {
    key: normalizeSequenceKey(stem),
    display: stem || '未命名',
    entry: stem || '未命名'
  };
}

function classifyUploadedFile(f, meta) {
  if (meta && ['audio', 'text', 'ipa', 'excel', 'other'].includes(meta.kind)) return meta.kind;
  const name = fixName(f.originalname);
  const e = fileExt(name);
  if (isAudioFile(f)) return 'audio';
  if (e === 'xlsx' || e === 'xls' || e === 'csv') return 'excel';
  if (e === 'txt' || e === 'text' || e === 'md') return IPA_NAME_RE.test(name) ? 'ipa' : 'text';
  return 'other';
}

function phonologyTypeFromText(...values) {
  const text = values.map(v => String(v || '')).join(' ');
  if (/声母/.test(text)) return '声母';
  if (/韵母/.test(text)) return '韵母';
  if (/声调/.test(text)) return '声调';
  if (/构词|名词复数|重叠|代词|数量名|定名|状语|趋向|介词|连词|处置|被动|致使|双及物|连动|语序|话题|疑问|否定|祈使|感叹|时体|情态|语气|反身|相互|比较|比拟/.test(text)) return '';
  const prefix = text.trim().match(/^(23|24|25)/);
  return prefix ? ({ '23': '声母', '24': '韵母', '25': '声调' })[prefix[1]] : '';
}

function bulkFileGroups(files, metaList, fallbackProject) {
  const metaByName = new Map();
  (Array.isArray(metaList) ? metaList : []).forEach(m => {
    if (m && m.name) metaByName.set(String(m.name) + '::' + String(m.size || ''), m);
  });
  const groups = new Map();
  files.forEach((f, index) => {
    const name = fixName(f.originalname);
    // 优先按上传顺序匹配，避免不同文件夹里同名同大小文件互相覆盖。
    const meta = (metaList && metaList[index]) || metaByName.get(name + '::' + String(f.size || '')) || null;
    const role = classifyUploadedFile(f, meta);
    const seq = extractSequence(meta && meta.sequence ? String(meta.sequence) : name);
    const key = meta && meta.key ? String(meta.key) : seq.key;
    const project = projectForUploadedFile(f, meta, fallbackProject);
    const phonology_type = phonologyTypeFromText(meta && meta.phonology_type, meta && meta.relativePath, name);
    const groupKey = String(project.code) + '::' + phonology_type + '::' + key;
    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        key,
        project_code: project.code,
        project_name: (meta && meta.project_name) || project.name,
        category: (meta && meta.category) || project.category,
        phonology_type,
        sequence: meta && meta.sequence ? String(meta.sequence) : seq.display,
        entry: seq.entry || seq.display,
        dialect_form: meta && meta.dialect_form ? String(meta.dialect_form) : '',
        corpus_text: meta && meta.corpus_text ? String(meta.corpus_text) : '',
        audio: [], text: [], ipa: [], excel: [], other: []
      });
    }
    if (groups.get(groupKey)[role]) groups.get(groupKey)[role].push(f);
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

app.get('/api/settings', (req, res) => res.json({ dialects: settings.dialects, projects: PROJECTS, speakers: settings.speakers || {} }));

app.post('/api/settings/dialects', requireAuth, (req, res) => {
  const name = String((req.body && req.body.name) || '').trim();
  if (!name) return res.status(400).json({ error: '请填写方言点名称' });
  if (settings.dialects.includes(name)) return res.status(400).json({ error: '这个方言点已经存在' });
  settings.dialects.push(name);
  saveSettings();
  res.json({ ok: true, dialects: settings.dialects });
});

app.delete('/api/settings/dialects/:name', requireAuth, (req, res) => {
  const name = normalizeDialectName(decodeURIComponent(req.params.name || ''));
  if (!settings.dialects.includes(name)) return res.status(404).json({ error: '找不到这个方言点' });
  if (materials.some(m => m.dialect === name)) return res.status(409).json({ error: '这个方言点下仍有材料，请先删除或迁移材料' });
  if (settings.dialects.length <= 1) return res.status(400).json({ error: '至少保留一个方言点' });
  settings.dialects = settings.dialects.filter(d => d !== name);
  saveSettings();
  res.json({ ok: true, dialects: settings.dialects });
});

app.delete('/api/settings/projects/:code', requireAuth, (req, res) => {
  const code = Number(req.params.code);
  const project = PROJECTS.find(p => Number(p.code) === code);
  if (!project) return res.status(404).json({ error: '找不到这个调查项目' });
  if (materials.some(m => Number(m.project_code) === code)) return res.status(409).json({ error: '这个调查项目下仍有材料，请先删除或迁移材料' });
  if (PROJECTS.length <= 1) return res.status(400).json({ error: '至少保留一个调查项目' });
  settings.projects = settings.projects.filter(p => Number(p.code) !== code);
  PROJECTS = settings.projects.slice();
  saveSettings();
  res.json({ ok: true, projects: PROJECTS });
});

app.post('/api/settings/projects', requireAuth, (req, res) => {
  const name = String((req.body && req.body.name) || '').trim();
  const category = (req.body && req.body.category) === 'phonology' ? 'phonology' : 'grammar';
  if (!name) return res.status(400).json({ error: '请填写调查项目名称' });
  if (PROJECTS.some(p => p.name === name)) return res.status(400).json({ error: '这个调查项目已经存在' });
  const code = PROJECTS.reduce((n, p) => Math.max(n, Number(p.code) || 0), 0) + 1;
  const project = { code, name, category };
  settings.projects.push(project);
  PROJECTS = settings.projects.slice();
  saveSettings();
  res.json({ ok: true, projects: PROJECTS });
});

app.post('/api/settings/speakers', requireAuth, (req, res) => {
  const dialect = normalizeDialectName((req.body && req.body.dialect) || '');
  const speaker = primarySpeaker((req.body && req.body.speaker) || '');
  if (!dialect || !settings.dialects.includes(dialect)) return res.status(400).json({ error: '找不到这个方言点' });
  if (speaker) settings.speakers[dialect] = speaker;
  else delete settings.speakers[dialect];
  saveSettings();
  if (speaker) {
    materials.forEach(m => {
      if (m.dialect === dialect && !String(m.speaker || '').trim()) {
        m.speaker = speaker;
        m.updated_at = new Date().toISOString();
      }
    });
    saveDB();
  }
  res.json({ ok: true, speakers: settings.speakers });
});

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
    dialect_form: b.dialect_form || '',
    ipa: b.ipa || '', speaker: b.speaker || dialectSpeaker(b.dialect), source: b.source || '',
    notes: b.notes || '', uploader: b.uploader || '',
    review_status: b.review_status || '待审核',
    audio, attachments, machine_draft: !!b.machine_draft
  };
  materials.push(rec);
  saveDB();
  res.json(rec);
});

let XLSX = null;
try { XLSX = require('xlsx'); } catch (e) {
  console.warn('⚠️ 未安装表格解析组件，表格上传暂不可用（请先安装依赖）');
}

/* ---------- 可扩展目录：方言点 / 调查项目 ---------- */
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');
const DEFAULT_DIALECTS = ['临桂两江', '五通义宁', '永福塘堡', '兴安高尚', '阳朔葡萄', '富川秀水', '灌阳观音阁', '全州文桥', '钟山凤翔', '桂林雁山'];
const DEFAULT_PROJECTS = [
  { code: 1, name: '构词', category: 'grammar' },
  { code: 2, name: '构词生动式', category: 'grammar' },
  { code: 3, name: '名词复数', category: 'grammar' },
  { code: 4, name: '重叠', category: 'grammar' },
  { code: 5, name: '代词', category: 'grammar' },
  { code: 6, name: '数量名结构', category: 'grammar' },
  { code: 7, name: '定名结构', category: 'grammar' },
  { code: 8, name: '状语性成分', category: 'grammar' },
  { code: 9, name: '趋向动补结构', category: 'grammar' },
  { code: 10, name: '介词与连词', category: 'grammar' },
  { code: 11, name: '处置被动致使', category: 'grammar' },
  { code: 12, name: '双及物结构', category: 'grammar' },
  { code: 15, name: '语序与话题', category: 'grammar' },
  { code: 17, name: '疑问否定', category: 'grammar' },
  { code: 18, name: '祈使感叹', category: 'grammar' },
  { code: 19, name: '时体', category: 'grammar' },
  { code: 20, name: '情态语气', category: 'grammar' },
  { code: 21, name: '反身相互', category: 'grammar' },
  { code: 22, name: '比较比拟', category: 'grammar' },
  { code: 23, name: '声韵调', category: 'phonology' }
];
const DIALECT_RENAMES = {
  '两江': '临桂两江', '义宁': '五通义宁', '永福': '永福塘堡', '兴安': '兴安高尚',
  '葡萄': '阳朔葡萄', '秀水': '富川秀水', '观音阁': '灌阳观音阁', '全州': '全州文桥',
  '钟山': '钟山凤翔', '雁山': '桂林雁山'
};
function normalizeDialectName(name) {
  const value = String(name || '').trim();
  return DIALECT_RENAMES[value] || value;
}
function primarySpeaker(value) {
  return String(value || '').split(/[、,，;；/\n]+/)[0].trim();
}
function dialectSpeaker(dialect) {
  return primarySpeaker(settings.speakers[normalizeDialectName(dialect)] || '');
}
let settings = { dialects: DEFAULT_DIALECTS.slice(), projects: DEFAULT_PROJECTS.map(p => ({ ...p })), speakers: {} };
if (fs.existsSync(SETTINGS_PATH)) {
  try {
    const saved = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8')) || {};
    if (Array.isArray(saved.dialects) && saved.dialects.length) {
      const names = new Set(saved.dialects.map(d => normalizeDialectName(d)).filter(Boolean));
      settings.dialects = DEFAULT_DIALECTS.filter(d => names.has(d))
        .concat(Array.from(names).filter(d => !DEFAULT_DIALECTS.includes(d)));
    }
    if (saved.speakers && typeof saved.speakers === 'object' && !Array.isArray(saved.speakers)) {
      settings.speakers = Object.fromEntries(Object.entries(saved.speakers)
        .map(([d, v]) => [normalizeDialectName(d), primarySpeaker(v)])
        .filter(([d, v]) => d && v));
    }
    if (Array.isArray(saved.projects) && saved.projects.length) {
      const customProjects = saved.projects.map(p => ({
        code: Number(p.code), name: String(p.name || ''), category: p.category === 'phonology' ? 'phonology' : 'grammar'
      })).filter(p => p.code > 23 && p.name)
        .sort((a, b) => Number(a.code) - Number(b.code));
      settings.projects = DEFAULT_PROJECTS.map(p => ({ ...p })).concat(customProjects);
    }
  } catch (e) { /* 用默认目录 */ }
}
function saveSettings() {
  const tmp = SETTINGS_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), 'utf8');
  fs.renameSync(tmp, SETTINGS_PATH);
}
let PROJECTS = settings.projects.slice();

function projectByCode(code) {
  return PROJECTS.find(p => Number(p.code) === Number(code)) || null;
}

// 工作表名 → 调查项目。19 个语法项目按固定目录顺序归类。
function projectFromSheet(name) {
  const sheet = String(name || '').trim();
  const legacyConstruction = PROJECTS.find(p => Number(p.code) === 23 && /构词/.test(p.name));
  if (legacyConstruction && /构词/.test(sheet)) return projectByCode(1);
  const keywordMap = [
    [/构词生动|生动式|生动形式/, 2], [/构词/, 1], [/名词复数|复数/, 3], [/重叠/, 4],
    [/代词/, 5], [/数量名/, 6], [/定名/, 7], [/状语/, 8], [/趋向/, 9],
    [/介词|连词/, 10], [/处置|被动|致使/, 11], [/双及物/, 12],
    [/语序|话题/, 15], [/疑问|否定/, 17], [/祈使|感叹/, 18],
    [/时体/, 19], [/情态|语气/, 20], [/反身|相互/, 21], [/比较|比拟/, 22]
  ];
  const hit = keywordMap.find(([re]) => re.test(sheet));
  if (hit) return projectByCode(hit[1]);
  if (phonologyTypeFromText(sheet)) return projectByCode(23);
  const custom = PROJECTS.find(p => p.code > 23 && (sheet.includes(p.name) || p.name.includes(sheet)));
  if (custom) return custom;
  const number = Number((sheet.match(/^\s*(\d+)/) || [])[1] || 0);
  const sheetCodeMap = {
    1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9,
    10: 10, 11: 11, 12: 12, 15: 15, 17: 17, 18: 18, 19: 19,
    20: 20, 21: 21, 22: 22, 23: 23, 24: 23, 25: 23
  };
  return sheetCodeMap[number] ? projectByCode(sheetCodeMap[number]) : null;
}

function canonicalSheetName(project, sheetName) {
  const sheet = String(sheetName || '');
  if (project && Number(project.code) === 1 && /^\s*23.*构词/.test(sheet)) return '01构词';
  return sheet;
}

function projectFromUploadPathServer(relativePath) {
  const parts = String(relativePath || '').split(/[\\/]+/).filter(Boolean);
  const directories = parts.slice(0, -1);
  for (let i = directories.length - 1; i >= 0; i--) {
    const project = projectFromSheet(directories[i]);
    if (project) return project;
  }
  return null;
}

// 项目归属优先级：文件夹名称 → 文件名序号前缀 → 上传元数据 → 当前归档位置。
function uploadedProjectInfo(file, meta, fallbackProject) {
  const name = fixName(file && file.originalname);
  const relativePath = String((meta && meta.relativePath) || '');
  const fromPath = projectFromUploadPathServer(relativePath);
  if (fromPath) return { project: fromPath, explicit: true };
  const seq = extractSequence(name);
  const fromName = projectFromSheet(String(seq.display || '').slice(0, 2));
  if (fromName) return { project: fromName, explicit: true };
  const fromMeta = projectByCode(meta && meta.project_code);
  if (fromMeta) return { project: fromMeta, explicit: true };
  return { project: fallbackProject || null, explicit: false };
}

function projectForUploadedFile(file, meta, fallbackProject) {
  return uploadedProjectInfo(file, meta, fallbackProject).project;
}

function sequenceKey(value) {
  return normalizeSequenceKey(value);
}

function sequenceDisplay(value) {
  const raw = String(value == null ? '' : value).trim();
  return /^\d+$/.test(raw) ? raw.padStart(4, '0') : (raw || '未命名');
}

// 解析 Excel：完整保留原句、方言说法、国际音标及表内的考察说明。
function parseWorkbook(buf) {
  if (!XLSX) throw new Error('服务器未安装表格解析组件，请先安装依赖');
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: true });
  const out = [];
  wb.SheetNames.forEach(sheetName => {
    if (/汇总|说明|对比|已录|目录|统计/.test(sheetName)) return;
    const ws = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
    if (!rows.length) return;
    const project = projectFromSheet(sheetName);
    if (!project) return;

    let headerIdx = -1;
    let cols = {};
    for (let r = 0; r < Math.min(rows.length, 10); r++) {
      const cells = rows[r].map(c => String(c == null ? '' : c).trim());
      const find = pred => cells.findIndex(pred);
      const seq = find(c => c === '序号' || c === '编号');
      const orig = find(c => /例句|例词|原句|原词|普通话/.test(c) && !/数$/.test(c));
      const form = find(c => /方言说法|方言形式|方言/.test(c));
      const ipa = find(c => (/国际音标|^音标$|^ipa$/i.test(c) && !/句中|词语/.test(c)));
      const wordIpa = find(c => /句中.*国际音标|词语国际音标|词语.*音标/.test(c));
      if (seq >= 0 && (orig >= 0 || form >= 0 || ipa >= 0 || wordIpa >= 0)) {
        headerIdx = r;
        cols = {
          seq, orig, form, ipa, wordIpa,
          investigation: find(c => /考察点|考察内容|语法点|考察项目/.test(c)),
          explanation: find(c => /说明/.test(c)),
          remarks: find(c => /备注|注释/.test(c))
        };
        break;
      }
    }
    if (headerIdx < 0) return;

    const headers = rows[headerIdx].map(c => String(c == null ? '' : c).trim());
    const knownCols = new Set(Object.values(cols).filter(i => i >= 0));
    // 02构词生动式等表格没有独立“方言说法”列，取例词后的构词形式列。
    const formEnd = cols.wordIpa >= 0 ? cols.wordIpa : (cols.remarks >= 0 ? cols.remarks : headers.length);
    const formCols = cols.form >= 0 ? [cols.form] : headers
      .map((h, i) => ({ h, i }))
      .filter(x => x.i > cols.orig && x.i < formEnd && x.h && !knownCols.has(x.i))
      .map(x => x.i);

    for (let r = headerIdx + 1; r < rows.length; r++) {
      const cells = rows[r].map(c => String(c == null ? '' : c).trim());
      const get = i => (i >= 0 ? (cells[i] || '') : '');
      const seq = get(cols.seq);
      const orig = get(cols.orig);
      const form = formCols.map(i => ({ value: get(i), header: headers[i] })).filter(x => x.value)
        .map(x => cols.form >= 0 ? x.value : (x.header ? x.header + '：' + x.value : x.value))
        .join('；');
      const primaryIpa = get(cols.ipa);
      const wordIpa = get(cols.wordIpa);
      const investigation = get(cols.investigation);
      const explanation = get(cols.explanation);
      const remarks = get(cols.remarks);
      if (!seq && !orig && !form && !primaryIpa && !wordIpa) continue;
      if (!orig && !form && !primaryIpa && !wordIpa) continue;
      out.push({
        sheet: canonicalSheetName(project, sheetName),
        project_code: project.code,
        project_name: project.name,
        category: project.category,
        phonology_type: phonologyTypeFromText(sheetName),
        sequence: sequenceDisplay(seq || String(out.length + 1)),
        sequence_key: sequenceKey(seq || String(out.length + 1)),
        corpus_text: orig,
        dialect_form: form,
        ipa: primaryIpa || wordIpa,
        word_ipa: wordIpa,
        investigation,
        explanation,
        remarks
      });
    }
  });
  return out;
}

function cleanupLegacyConstructionProject() {
  const legacy = PROJECTS.find(p => Number(p.code) === 23 && /构词/.test(p.name));
  if (!legacy) return;
  const target = projectByCode(1);
  if (target) {
    materials.forEach(m => {
      const legacyRow = Number(m.project_code) === 23 ||
        /^\s*23.*构词/.test(String(m.sheet || '')) ||
        /^\s*构词\s*$/.test(String(m.project_name || ''));
      if (!legacyRow) return;
      m.project_code = target.code;
      m.project_name = target.name;
      m.category = target.category;
      if (/^\s*23.*构词/.test(String(m.sheet || ''))) m.sheet = '01构词';
    });
  }
  settings.projects = settings.projects.filter(p => !(Number(p.code) === 23 && /构词/.test(p.name)));
  PROJECTS = settings.projects.slice();
  saveSettings();
  saveDB();
}

function backfillDialectSpeakers() {
  let changed = false;
  materials.forEach(m => {
    const speaker = dialectSpeaker(m.dialect);
    if (speaker && !String(m.speaker || '').trim()) {
      m.speaker = speaker;
      changed = true;
    }
  });
  if (changed) saveDB();
}

function migrateDialectNames() {
  let changed = false;
  materials.forEach(m => {
    const normalized = normalizeDialectName(m.dialect);
    if (normalized !== m.dialect) { m.dialect = normalized; changed = true; }
  });
  if (changed) saveDB();
}

// 修正早期 Excel 导入时所有行都落到当前项目的问题。
function migrateExistingProjects() {
  let changed = false;
  materials.forEach(m => {
    const project = projectFromSheet(m.sheet || m.project_name || '');
    if (!project) return;
    const canonicalSheet = canonicalSheetName(project, m.sheet);
    const phonologyType = project.category === 'phonology'
      ? phonologyTypeFromText(m.phonology_type, m.sheet, m.entry_name) : '';
    if (Number(m.project_code) !== project.code || m.project_name !== project.name || m.category !== project.category ||
        canonicalSheet !== m.sheet || (m.phonology_type || '') !== phonologyType) {
      m.project_code = project.code;
      m.project_name = project.name;
      m.category = project.category;
      m.sheet = canonicalSheet;
      m.phonology_type = phonologyType;
      changed = true;
    }
  });
  if (changed) saveDB();
}
migrateDialectNames();
backfillDialectSpeakers();
cleanupLegacyConstructionProject();
migrateExistingProjects();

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
        corpus_text: r.corpus_text || '', dialect_form: r.dialect_form || '', ipa: r.ipa || '',
        sequence: r.sequence || String(i + 1),
        speaker: r.speaker || b.speaker || dialectSpeaker(b.dialect), source: r.source || b.source || '',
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

  // 模式C：Excel + 音频。Excel 工作表自动归入 19 个项目，音频按文件名序号配对。
  const excelFile = files.find(f => /\.(xlsx|xls|csv)$/i.test(fixName(f.originalname)));
  if (excelFile) {
    let entries = [];
    try {
      entries = parseWorkbook(fs.readFileSync(excelFile.path));
    } catch (e) {
      return res.status(400).json({ error: '表格解析失败：' + e.message });
    }
    if (!entries.length) return res.status(400).json({ error: '表格里没找到有效条目（需含序号/原句/方言说法/国际音标列）' });
    const audioInfos = files.map((f, index) => ({ f, meta: metaList[index] || null }))
      .filter(x => isAudioFile(x.f))
      .map(info => ({ ...info, phonology_type: phonologyTypeFromText(info.meta && info.meta.phonology_type, info.meta && info.meta.relativePath, fixName(info.f.originalname)) }));
    const byProjectSeq = new Map();
    const bySeq = new Map();
    audioInfos.forEach(info => {
      const name = fixName(info.f.originalname);
      const seq = extractSequence(name);
      const key = sequenceKey(seq.display);
      const project = projectForUploadedFile(info.f, info.meta, null);
      const projectCode = project ? String(project.code) : '0';
      const projectKey = projectCode + '::' + info.phonology_type + '::' + key;
      const seqKey = info.phonology_type + '::' + key;
      if (!byProjectSeq.has(projectKey)) byProjectSeq.set(projectKey, []);
      byProjectSeq.get(projectKey).push(info);
      if (!bySeq.has(seqKey)) bySeq.set(seqKey, []);
      bySeq.get(seqKey).push(info);
    });
    const matchedAudio = new Set();
    let skippedNoAudio = 0;
    entries.forEach(e => {
      const fallbackProject = projectByCode(b.project_code) || PROJECTS[0];
      const project = projectByCode(e.project_code) || fallbackProject;
      const seqKey = String(e.sequence_key || sequenceKey(e.sequence));
      const phonologyType = e.phonology_type || phonologyTypeFromText(e.sheet);
      const exact = byProjectSeq.get(String(project.code) + '::' + phonologyType + '::' + seqKey) || [];
      const generic = bySeq.get(phonologyType + '::' + seqKey) || [];
      // 先取本项目文件夹中的音频；本项目没有音频时才使用未归属项目的通用音频。
      const audioInfosForEntry = exact.length ? exact : generic.filter(info => !uploadedProjectInfo(info.f, info.meta, null).explicit);
      const audios = audioInfosForEntry.map(info => info.f);
      if (!audios.length) { skippedNoAudio++; return; }
      audioInfosForEntry.forEach(info => matchedAudio.add(info.f));
      const notes = [
        e.investigation ? '考察点：' + e.investigation : '',
        e.explanation ? '说明：' + e.explanation : '',
        e.remarks ? '备注：' + e.remarks : ''
      ].filter(Boolean).join('\n');
      const rec = {
        id: crypto.randomUUID(), created_at: now, updated_at: now,
        dialect: b.dialect || '', project_code: project.code,
        project_name: project.name, category: project.category,
        phonology_type: phonologyType || '',
        entry_name: e.sequence + ' · ' + (e.dialect_form || e.corpus_text || e.ipa || '未命名'),
        corpus_text: e.corpus_text, dialect_form: e.dialect_form, ipa: e.ipa,
        word_ipa: e.word_ipa || '', investigation: e.investigation || '',
        explanation: e.explanation || '', remarks: e.remarks || '',
        sequence: String(e.sequence), sheet: e.sheet || '',
        speaker: b.speaker || dialectSpeaker(b.dialect), source: fixName(excelFile.originalname), notes,
        uploader: b.uploader || '', review_status: b.review_status || '待审核',
        audio: audios.map(f => fileRecord(f)), attachments: [], machine_draft: false
      };
      materials.push(rec);
      created.push(rec);
    });
    // 未匹配的音频不丢弃，按文件名序号补充为独立材料。
    audioInfos.filter(info => !matchedAudio.has(info.f)).forEach(info => {
      const f = info.f;
      const name = fixName(f.originalname);
      const seq = extractSequence(name);
      const fallbackProject = projectByCode(b.project_code) || PROJECTS[0];
      const audioProject = projectForUploadedFile(f, info.meta, fallbackProject);
      const rec = {
        id: crypto.randomUUID(), created_at: now, updated_at: now,
        dialect: b.dialect || '', project_code: audioProject.code,
        project_name: audioProject.name, category: audioProject.category,
        phonology_type: info.phonology_type || '',
        entry_name: seq.entry || name,
        corpus_text: '', dialect_form: '', ipa: '', word_ipa: '',
        investigation: '', explanation: '', remarks: '音频未匹配到表格序号',
        sequence: seq.display, sheet: '',
        speaker: b.speaker || dialectSpeaker(b.dialect), source: fixName(excelFile.originalname),
        notes: '音频未匹配到表格序号', uploader: b.uploader || '',
        review_status: '待整理', audio: [fileRecord(f)], attachments: [], machine_draft: false
      };
      materials.push(rec);
      created.push(rec);
    });
    saveDB();
    return res.json({
      ok: true,
      count: created.length,
      imported: entries.length - skippedNoAudio,
      skipped_no_audio: skippedNoAudio,
      unmatched_audio: audioInfos.filter(info => !matchedAudio.has(info.f)).length,
      items: created
    });
  }

  // 模式B：音频、文字、国际音标按序号成组上传；没有音频的组不建立材料。
  const allGroups = bulkFileGroups(files, metaList, projectByCode(b.project_code) || PROJECTS[0]);
  const groups = allGroups.filter(g => g.audio.length);
  const skippedNoAudio = allGroups.length - groups.length;
  groups.forEach(g => {
    const textRaw = g.text.length ? readFileText(g.text[0]) : '';
    const ipaRaw = g.ipa.length ? readFileText(g.ipa[0]) : '';
    const corpus_text = g.corpus_text || textRaw;
    const dialect_form = g.dialect_form || textRaw;
    const ipa = ipaRaw;
    const audio = g.audio.map(f => fileRecord(f));
    const attachments = g.other.map(f => fileRecord(f));
    const title = g.entry && g.entry !== g.sequence
      ? g.sequence + ' · ' + g.entry
      : ('序号 ' + (g.sequence || g.key));
    const rec = {
      id: crypto.randomUUID(), created_at: now, updated_at: now,
      dialect: b.dialect || '', project_code: Number(g.project_code) || Number(b.project_code) || 1,
      project_name: g.project_name || b.project_name || '', category: g.category || b.category || 'grammar',
      phonology_type: g.phonology_type || '',
      entry_name: title, corpus_text, dialect_form, ipa, sequence: String(g.sequence || g.key),
      speaker: b.speaker || dialectSpeaker(b.dialect), source: b.source || '', notes: '',
      uploader: b.uploader || '', review_status: b.review_status || '待审核',
      audio, attachments, machine_draft: false
    };
    materials.push(rec);
    created.push(rec);
  });
  saveDB();
  res.json({ ok: true, count: created.length, skipped_no_audio: skippedNoAudio, items: created });
});

app.patch('/api/materials/:id', requireAuth, (req, res) => {
  const m = materials.find(x => String(x.id) === String(req.params.id));
  if (!m) return res.status(404).json({ error: 'not found' });
  const b = req.body || {};
  ['dialect', 'project_code', 'project_name', 'category', 'entry_name', 'corpus_text',
    'dialect_form', 'ipa', 'word_ipa', 'investigation', 'explanation', 'remarks',
    'phonology_type', 'speaker', 'source', 'notes', 'uploader', 'review_status'].forEach(f => {
    if (b[f] !== undefined) m[f] = (f === 'project_code') ? Number(b[f]) : String(b[f]);
  });
  if (b.machine_draft !== undefined) m.machine_draft = !!b.machine_draft;
  m.updated_at = new Date().toISOString();
  saveDB();
  res.json(m);
});

function deleteMaterialFiles(m) {
  const lists = [].concat(filesOfRecord(m, 'audio'), filesOfRecord(m, 'attachments'));
  lists.forEach(f => {
    const rel = String(f && f.path || '');
    if (!rel || rel.includes('..')) return;
    const fp = path.resolve(UPLOAD_DIR, rel);
    if (!fp.startsWith(path.resolve(UPLOAD_DIR) + path.sep)) return;
    try { if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch (e) { /* 文件已不存在时忽略 */ }
  });
}
function filesOfRecord(m, key) {
  const value = m && m[key];
  if (Array.isArray(value)) return value;
  try { return JSON.parse(value || '[]'); } catch (e) { return []; }
}

app.post('/api/materials/bulk-review', requireAuth, (req, res) => {
  const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids.map(String) : [];
  const status = String((req.body && req.body.status) || '已审核');
  if (!ids.length) return res.status(400).json({ error: '请选择要审核的材料' });
  const idSet = new Set(ids);
  let updated = 0;
  materials.forEach(m => {
    if (!idSet.has(String(m.id))) return;
    m.review_status = status;
    m.updated_at = new Date().toISOString();
    updated++;
  });
  saveDB();
  res.json({ ok: true, updated, status });
});

app.post('/api/materials/bulk-delete', requireAuth, (req, res) => {
  const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids.map(String) : [];
  if (!ids.length) return res.status(400).json({ error: '请选择要删除的材料' });
  const idSet = new Set(ids);
  const removed = materials.filter(m => idSet.has(String(m.id)));
  removed.forEach(deleteMaterialFiles);
  materials = materials.filter(m => !idSet.has(String(m.id)));
  saveDB();
  res.json({ ok: true, deleted: removed.length });
});

app.delete('/api/materials/:id', requireAuth, (req, res) => {
  const i = materials.findIndex(x => String(x.id) === String(req.params.id));
  if (i >= 0) {
    deleteMaterialFiles(materials[i]);
    materials.splice(i, 1);
    saveDB();
  }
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
    const msg = err.code === 'LIMIT_FILE_SIZE' ? '文件超过 200 兆限制'
      : err.code === 'LIMIT_FILE_COUNT' ? '一次上传文件数过多'
      : (err.message || '上传出错');
    return res.status(400).json({ error: msg });
  }
  next();
});

app.listen(PORT, () => {
  console.log('========================================');
  console.log('  [桂北平话语法特征项目语料库] 服务已启动');
  console.log('  端口: ' + PORT);
  console.log('  数据: ' + DATA_DIR);
  console.log('  材料: ' + materials.length + ' 条');
  console.log('========================================');
});
