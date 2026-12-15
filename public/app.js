/* ============================================================
   桂北平话语法特征项目语料库 · 前端（对接自建后端）
   数据全部通过 /api/* 读写；localStorage 只存登录令牌
   ============================================================ */
'use strict';

const DIALECTS = ['临桂两江', '五通义宁', '永福塘堡', '兴安高尚', '阳朔葡萄', '富川秀水', '灌阳观音阁', '全州文桥', '钟山凤翔', '桂林雁山'];
const DIALECT_RENAMES = {
  '两江': '临桂两江', '义宁': '五通义宁', '永福': '永福塘堡', '兴安': '兴安高尚',
  '葡萄': '阳朔葡萄', '秀水': '富川秀水', '观音阁': '灌阳观音阁', '全州': '全州文桥',
  '钟山': '钟山凤翔', '雁山': '桂林雁山'
};
function normalizeDialectClient(name) {
  return DIALECT_RENAMES[String(name || '').trim()] || String(name || '').trim();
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
const PROJECTS = [
  { code: 1,  name: '构词',           cat: 'grammar' },
  { code: 2,  name: '构词生动式',     cat: 'grammar' },
  { code: 3,  name: '名词复数',       cat: 'grammar' },
  { code: 4,  name: '重叠',           cat: 'grammar' },
  { code: 5,  name: '代词',           cat: 'grammar' },
  { code: 6,  name: '数量名结构',     cat: 'grammar' },
  { code: 7,  name: '定名结构',       cat: 'grammar' },
  { code: 8,  name: '状语性成分',     cat: 'grammar' },
  { code: 9,  name: '趋向动补结构',   cat: 'grammar' },
  { code: 10, name: '介词与连词',     cat: 'grammar' },
  { code: 11, name: '处置被动致使',   cat: 'grammar' },
  { code: 12, name: '双及物结构',     cat: 'grammar' },
  { code: 15, name: '语序与话题',     cat: 'grammar' },
  { code: 17, name: '疑问否定',       cat: 'grammar' },
  { code: 18, name: '祈使感叹',       cat: 'grammar' },
  { code: 19, name: '时体',           cat: 'grammar' },
  { code: 20, name: '情态语气',       cat: 'grammar' },
  { code: 21, name: '反身相互',       cat: 'grammar' },
  { code: 22, name: '比较比拟',       cat: 'grammar' },
  { code: 23, name: '声韵调',         cat: 'phonology' }
];
const PROJ_MAP = Object.fromEntries(PROJECTS.map(p => [p.code, p]));
function rebuildProjectMap() {
  Object.keys(PROJ_MAP).forEach(k => delete PROJ_MAP[k]);
  PROJECTS.forEach(p => { PROJ_MAP[p.code] = p; });
}
const STATUSES = ['待整理', '待审核', '已审核', '需修改', '已完成'];
const STATUS_CLASS = { '待整理': 's0', '待审核': 's1', '已审核': 's2', '需修改': 's3', '已完成': 's4' };

const AUDIO_EXT  = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'amr'];
const OTHER_EXT  = ['mp4', 'mov', 'webm', 'doc', 'docx', 'pdf', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'eaf', 'textgrid', 'txtb'];
const ALLOWED_EXT = AUDIO_EXT.concat(OTHER_EXT);
const MAX_BYTES = 200 * 1024 * 1024;

const state = {
  materials: [], loading: false, error: '', loaded: false,
  q: '', filters: { cat: '', phonology: '', status: '', hasAudio: false, dialect: '', project: '', from: '', to: '' },
  token: localStorage.getItem('corpus_token') || '',
  authed: false,
  currentTracks: [],
  selectedIds: new Set(),
  selectionScope: '',
  speakers: {},
  lastDialect: localStorage.getItem('corpus_last_dialect') || '',
  lastProject: localStorage.getItem('corpus_last_project') || ''
};

const $  = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => {
  const map = {};
  map['&'] = String.fromCharCode(38) + 'amp;';
  map['<'] = String.fromCharCode(38) + 'lt;';
  map['>'] = String.fromCharCode(38) + 'gt;';
  map['"'] = String.fromCharCode(38) + 'quot;';
  map[String.fromCharCode(39)] = String.fromCharCode(38) + '#' + '39;';
  return map[c];
});
const ext = name => String(name || '').split('.').pop().toLowerCase();
const safeName = s => String(s || '').replace(/[\\/:*?"<>|\r\n\t]/g, '_').slice(0, 60).trim() || '未命名';
const fmtSize = n => n == null ? '—' : (n > 1048576 ? (n / 1048576).toFixed(1) + ' 兆' : Math.max(1, Math.round(n / 1024)) + ' 千字节');
function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return m + ':' + String(s).padStart(2, '0');
}
function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
}
function displaySheetName(sheet) {
  return String(sheet || '').replace(/^\s*\d+\s*/, '').trim() || String(sheet || '');
}
function displayEntryName(m) {
  const raw = String(m && (m.entry_name || m.corpus_text || m.dialect_form || '')).trim();
  return raw.replace(/^\s*\d+(?:[._-]\d+)*\s*(?:[·・:：\-–—]\s*)?/, '').trim() || raw || '未命名条目';
}
function visibleMaterials() {
  return state.materials.filter(m => playCount(m) > 0);
}
function uniqueCorpusCount(list) {
  const values = (list || visibleMaterials()).map(m => String(m.corpus_text || m.dialect_form || m.entry_name || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  return new Set(values).size;
}
let toastTimer;
function toast(msg, bad) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.toggle('bad', !!bad);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}
function filesOf(m, key) {
  const v = m[key];
  return Array.isArray(v) ? v : (typeof v === 'string' ? JSON.parse(v || '[]') : []);
}
function fileUrl(f) { return f.url || ('/api/file/' + (f.path || '')); }
function setSync(text, cls) {
  const el = $('#sync-state');
  if (el) { el.textContent = text; el.className = 'sync-state ' + (cls || ''); }
}

/* ---------- API ---------- */
async function api(path, opts = {}) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
  if (state.token) headers.Authorization = 'Bearer ' + state.token;
  const res = await fetch(path, Object.assign({}, opts, { headers }));
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  if (!res.ok) {
    const msg = (data && (data.error || data.message)) || ('请求失败 (' + res.status + ')');
    const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    err.status = res.status;
    throw err;
  }
  return data;
}

async function loadSettings() {
  const settings = await api('/api/settings');
  const dialects = Array.isArray(settings && settings.dialects) ? settings.dialects : DIALECTS.slice();
  const projects = Array.isArray(settings && settings.projects) ? settings.projects : PROJECTS.slice();
  DIALECTS.splice(0, DIALECTS.length, ...dialects.map(String).filter(Boolean));
  if (state.lastDialect) {
    state.lastDialect = DIALECTS.includes(state.lastDialect) ? state.lastDialect : (DIALECTS.includes(normalizeDialectClient(state.lastDialect)) ? normalizeDialectClient(state.lastDialect) : '');
    if (state.lastDialect) localStorage.setItem('corpus_last_dialect', state.lastDialect);
    else localStorage.removeItem('corpus_last_dialect');
  }
  PROJECTS.splice(0, PROJECTS.length, ...projects.map(p => ({
    code: Number(p.code), name: String(p.name || ''), cat: (p.category || p.cat) === 'phonology' ? 'phonology' : 'grammar'
  })).filter(p => p.code && p.name));
  state.speakers = settings.speakers && typeof settings.speakers === 'object' ? settings.speakers : {};
  rebuildProjectMap();
}

async function fetchMaterials(force) {
  if (state.loaded && !force) return state.materials;
  state.materials = await api('/api/materials');
  state.loaded = true;
  return state.materials;
}
async function reload(force) {
  state.loading = true; state.error = '';
  renderSidebar();
  try {
    await fetchMaterials(!!force);
    setSync('已连接 · ' + state.materials.length + ' 条', 'ok');
    render();
  } catch (e) {
    state.error = e.message || '加载失败';
    setSync('连接失败', 'err');
    render();
    toast('读取失败：' + state.error, true);
  } finally { state.loading = false; }
}

/* ---------- 登录 ---------- */
function canEdit() { return state.authed; }
function updateAuthButton() {
  const b = $('#auth-btn');
  if (b) { b.textContent = state.authed ? '已登录' : '管理入口'; b.classList.toggle('logged', state.authed); }
  const catalog = $('#manage-catalog');
  if (catalog) catalog.hidden = !state.authed;
}
function showAuthModal() {
  if (state.authed) {
    openModal('管理会话', '<p class="desc">当前已登录管理权限，可以上传、编辑与修改状态。专家阅读无需登录。</p>' +
      '<div class="actions"><button class="btn btn-danger" id="do-logout">退出登录</button><button class="btn btn-primary" data-close>关闭</button></div>', root => {
      $('#do-logout', root).onclick = () => {
        state.authed = false; state.token = '';
        localStorage.removeItem('corpus_token');
        closeModal(); updateAuthButton(); render();
        toast('已退出管理会话');
      };
    });
    return;
  }
  openModal('管理入口', '<p class="desc">上传与编辑需要输入管理口令。审核专家无需登录，直接查看与试听即可。</p>' +
    '<div class="form-grid"><div class="full"><label class="field-label">管理口令</label>' +
    '<input id="lg-pass" type="password" autocomplete="current-password" placeholder="请输入口令"></div></div>' +
    '<div class="actions"><button class="btn btn-primary" id="do-login">登录</button><button class="btn btn-ghost" data-close>取消</button></div>', root => {
    const input = $('#lg-pass', root);
    input.focus();
    const submit = async () => {
      const password = input.value;
      if (!password) { toast('请输入管理口令', true); return; }
      const btn = $('#do-login', root); btn.disabled = true; btn.textContent = '登录中…';
      try {
        const r = await api('/api/login', { method: 'POST', body: JSON.stringify({ password }) });
        state.token = r.token; state.authed = true;
        localStorage.setItem('corpus_token', r.token);
        closeModal(); updateAuthButton(); render();
        toast('已登录管理权限');
      } catch (e) {
        toast('登录失败：' + e.message, true);
        btn.disabled = false; btn.textContent = '登录';
      }
    };
    $('#do-login', root).onclick = submit;
    input.onkeydown = e => { if (e.key === 'Enter') submit(); };
  });
}
async function restoreSession() {
  if (!state.token) { state.authed = false; updateAuthButton(); return; }
  try {
    const r = await api('/api/me');
    state.authed = !!r.authed;
    if (!r.authed) { state.token = ''; localStorage.removeItem('corpus_token'); }
  } catch (e) { state.authed = false; }
  updateAuthButton();
}

/* ---------- 弹窗 ---------- */
function openModal(title, body, after) {
  const root = $('#modal-root');
  root.innerHTML = '<div class="modal-wrap"><div class="modal" role="dialog" aria-modal="true"><button class="modal-close" aria-label="关闭">×</button>' +
    '<h3>' + esc(title) + '</h3>' + body + '</div></div>';
  const modal = $('.modal', root);
  $('.modal-close', root).onclick = closeModal;
  $('.modal-wrap', root).addEventListener('mousedown', e => { if (e.target === $('.modal-wrap', root)) closeModal(); });
  $$('[data-close]', root).forEach(b => b.onclick = closeModal);
  if (after) after(modal);
}
function closeModal() { $('#modal-root').innerHTML = ''; }

/* ---------- 统计 ---------- */
function playCount(m) { return filesOf(m, 'audio').length; }
function displaySpeaker(m) {
  return String((m && m.speaker) || state.speakers[(m && m.dialect) || ''] || '').trim();
}
function statsFor(dialect) {
  const list = (dialect ? state.materials.filter(m => m.dialect === dialect) : state.materials).filter(m => playCount(m) > 0);
  const withAudio = list.length;
  const projects = new Set(list.filter(m => PROJ_MAP[m.project_code]).map(m => m.dialect + '#' + m.project_code)).size;
  return { total: list.length, audio: withAudio, projects: projects };
}

/* ---------- 路由 ---------- */
function route() {
  const raw = location.hash.replace(/^#\/?/, '');
  const parts = raw.split('/').filter(Boolean);
  return { page: parts[0] || 'home', a: parts[1] || '', b: parts[2] || '' };
}
function go(hash) { location.hash = hash; }
function closeSidebar() { $('#sidebar').classList.remove('open'); $('#scrim').hidden = true; }

/* ---------- 侧边栏 ---------- */
function renderSidebar() {
  const nav = $('#dialect-nav');
  if (!nav) return;
  nav.innerHTML = DIALECTS.map((d, i) => {
    const s = statsFor(d);
    const active = route().a === d && route().page === 'dialect';
    return '<a class="dlink' + (active ? ' active' : '') + '" href="#/dialect/' + encodeURIComponent(d) + '">' +
      '<span class="idx">' + String(i + 1).padStart(2, '0') + '</span>' +
      '<span class="dname">' + esc(d) + '</span>' +
      '<span class="dmeta">' + (s.total ? s.total + ' 条' : '') + '</span></a>';
  }).join('');
}

/* ---------- 首页 ---------- */
function renderHome() {
  const published = visibleMaterials();
  const audioTotal = published.reduce((n, m) => n + playCount(m), 0);
  const activeDialects = new Set(published.map(m => m.dialect).filter(Boolean)).size;
  const last = state.lastDialect
    ? '<p class="hint">上次浏览：<a href="#/dialect/' + encodeURIComponent(state.lastDialect) + '" style="color:var(--teal)">' + esc(state.lastDialect) + '</a></p>'
    : '';
  const banner = state.error
    ? '<div class="player-err">' + esc(state.error) + '<button class="btn btn-sm" id="retry-load">重试</button></div>' : '';
  return '<div class="page-head"><p class="eyebrow project-grant"><span>2022年广西哲学社会科学规划研究课题</span><span>基于语料库的桂北平话语法地图编制与研究（编号：22BYY007）</span></p>' +
    '<h1>桂北平话语法特征项目语料库</h1><div class="rule"></div>' +
    '<p class="sub">把田野里的声与字收进时光的档案，让乡音有迹可循，让方言在记忆里继续生长。</p></div>' +
    banner +
    '<div class="home-search-panel"><div><span class="field-label">语料检索</span><p>按方言点、文字、国际音标、发音人或项目查找</p></div>' +
      '<div class="home-search-box"><span aria-hidden="true">⌕</span><input id="home-search" type="search" placeholder="输入关键词开始检索…" value="' + esc(state.q) + '" autocomplete="off">' +
      '<button id="home-search-clear" class="search-clear" aria-label="清除搜索" ' + (state.q ? '' : 'hidden') + '>×</button><button id="home-search-go" class="btn btn-primary btn-sm">检索</button></div></div>' +
    '<div class="home-facts"><span><b>' + uniqueCorpusCount(published) + '</b> 条去重语料</span><span><b>' + audioTotal + '</b> 段录音</span><span><b>' + activeDialects + '</b> 个已上传方言点</span></div>' +
    last +
    '<div class="sec-title"><span class="num">方言</span><h2>方言点</h2><span class="line"></span><span class="badge">按实际已上传项目展示</span></div>' +
    '<div class="grid-dialects">' + DIALECTS.map((d, i) => {
      const x = statsFor(d);
      const speaker = state.speakers[d] || '';
      return '<a class="dcard" href="#/dialect/' + encodeURIComponent(d) + '" style="animation-delay:' + (i * 25) + 'ms">' +
        '<div class="top"><div><span class="num">田野语料</span><h3>' + esc(d) + '</h3></div><span class="stamp">档案</span></div>' +
        '<div class="dcard-speaker">发音人：<b>' + esc(speaker || '待补充') + '</b></div>' +
        '<div class="figures"><div><b>' + x.total + '</b>语料条目</div><div><b>' + x.projects + '</b>建档项目</div><div><b>' + x.audio + '</b>录音</div></div>' +
        '<div class="dcard-go">进入方言点 →</div></a>';
    }).join('') + '</div>';
}
function stat(n, l) { return '<div class="stat"><div class="n">' + esc(n) + '</div><div class="l">' + esc(l) + '</div></div>'; }

/* ---------- 方言点 ---------- */
function renderDialect(rawDialect) {
  const d = normalizeDialectClient(rawDialect);
  if (d !== rawDialect && DIALECTS.includes(d)) {
    go('#/dialect/' + encodeURIComponent(d));
    return '';
  }
  if (!DIALECTS.includes(d)) return emptyPage('未找到该方言点');
  state.lastDialect = d; localStorage.setItem('corpus_last_dialect', d);
  const s = statsFor(d);
  const list = visibleMaterials().filter(m => m.dialect === d);
  const speaker = state.speakers[d] || '';
  const speakerPanel = '<div class="speaker-panel"><div><span class="field-label">发音人</span>' +
    (canEdit()
      ? '<div class="speaker-edit"><input id="dialect-speaker" type="text" value="' + esc(speaker) + '" placeholder="填写该方言点发音人"><button class="btn btn-primary btn-sm" id="save-speaker">保存</button></div>'
      : '<div class="speaker-value">' + esc(speaker || '待补充') + '</div>') +
    '</div><p class="hint">保存后，本方言点已有和后续上传的材料都会使用该发音人。</p></div>';
  const catalog = PROJECTS.slice().sort((a, b) => Number(a.code) - Number(b.code));
  const projectCard = (p, i, category) => {
    const items = list.filter(m => Number(m.project_code) === p.code);
    const withAudio = items.filter(m => playCount(m) > 0).length;
    const hasContent = items.length > 0;
    const emptyText = category === 'phonology' ? '暂未见声韵调语料' : '暂未见此类说法';
    return '<a class="pcard' + (hasContent ? '' : ' empty-project') + '" href="#/project/' + encodeURIComponent(d) + '/' + p.code + '" style="animation-delay:' + (i * 18) + 'ms">' +
      '<div class="row"><span class="chip ' + (category === 'phonology' ? 'p' : 'g') + '">' + (category === 'phonology' ? '语音条目' : '语法条目') + '</span>' +
      (hasContent ? '' : '<span class="pending-tag">待补查</span>') + '</div>' +
      '<h3>' + esc(p.name) + '</h3>' +
      (category === 'phonology' ? '<div class="project-sub">声母 · 韵母 · 声调自动归类</div>' : '') +
      '<div class="foot"><span>' + (hasContent ? items.length + ' 条材料 · ' + withAudio + ' 段录音' : emptyText) + '</span><span>' + (hasContent ? '进入 →' : '进入补录 →') + '</span></div></a>';
  };
  const grammar = catalog.filter(p => p.cat !== 'phonology');
  const phonology = catalog.filter(p => p.cat === 'phonology');
  const grammarCards = grammar.map((p, i) => projectCard(p, i, 'grammar')).join('');
  const phonologyCards = phonology.map((p, i) => projectCard(p, i, 'phonology')).join('');
  return '<div class="crumbs"><a href="#/">首页</a><span>›</span>' + esc(d) + '</div>' +
    '<div class="page-head"><p class="eyebrow">方言点</p><h1>' + esc(d) + '</h1><div class="rule"></div>' +
    '<p class="sub">语法条目与语音条目分类呈现；未上传项目保留位置，便于后续补查。</p></div>' +
    '<div class="stat-row stat-three">' + stat(s.total, '本点语料') + stat(s.projects, '已有语料项目') + stat(s.audio, '录音段数') + '</div>' +
    speakerPanel +
    '<div class="sec-title"><span class="num">语法</span><h2>语法条目</h2><span class="line"></span><span class="badge">' + grammar.length + ' 项</span></div>' +
    '<div class="grid-projects unified-projects">' + grammarCards + '</div>' +
    (phonology.length ? '<div class="sec-title"><span class="num">语音</span><h2>语音条目</h2><span class="line"></span><span class="badge">' + phonology.length + ' 项</span></div>' +
      '<div class="grid-projects unified-projects">' + phonologyCards + '</div>' : '');
}
/* ---------- 项目（材料列表） ---------- */
function renderProject(rawDialect, codeStr) {
  const d = normalizeDialectClient(rawDialect);
  if (d !== rawDialect && DIALECTS.includes(d)) {
    go('#/project/' + encodeURIComponent(d) + '/' + codeStr);
    return '';
  }
  const code = Number(codeStr), p = PROJ_MAP[code];
  if (!DIALECTS.includes(d) || !p) return emptyPage('未找到该项目');
  state.lastDialect = d; state.lastProject = String(code);
  localStorage.setItem('corpus_last_dialect', d);
  localStorage.setItem('corpus_last_project', String(code));
  const scope = d + ':' + code;
  if (state.selectionScope !== scope) {
    state.selectionScope = scope;
    state.selectedIds = new Set();
  }
  const list = visibleMaterials().filter(m => m.dialect === d && Number(m.project_code) === code);
  const f = state.filters;
  const shown = list.filter(m => {
    if (f.status && m.review_status !== f.status) return false;
    if (f.cat && m.category !== f.cat) return false;
    if (p.cat === 'phonology' && f.phonology && String(m.phonology_type || '') !== f.phonology) return false;
    if (f.hasAudio && playCount(m) === 0) return false;
    if (f.from && String(m.created_at || '').slice(0, 10) < f.from) return false;
    if (f.to && String(m.created_at || '').slice(0, 10) > f.to) return false;
    return true;
  });
  const head = '<div class="crumbs"><a href="#/">首页</a><span>›</span><a href="#/dialect/' + encodeURIComponent(d) + '">' + esc(d) + '</a><span>›</span>' + esc(p.name) + '</div>' +
    '<div class="page-head"><div style="display:flex;justify-content:space-between;align-items:flex-end;gap:14px;flex-wrap:wrap">' +
    '<div><p class="eyebrow">' + (p.cat === 'phonology' ? '语音项目' : '语法项目') + '</p>' +
    '<h1>' + esc(p.name) + '</h1><div class="rule"></div><p class="sub">' + esc(d) + (list.length ? ' · 共 ' + list.length + ' 条可听语料，' + list.reduce((n, m) => n + playCount(m), 0) + ' 段录音' : (p.cat === 'phonology' ? ' · 暂未见声韵调语料' : ' · 暂未见此类说法')) + '</p></div>' +
    '<div class="head-actions"><button class="btn btn-upload" id="go-bulk">⇪ 上传材料</button></div></div></div>';
  const batchTools = canEdit()
    ? '<div class="batch-tools"><label class="batch-check"><input type="checkbox" id="select-all"> 全选当前结果</label>' +
      '<button class="btn btn-sm btn-primary" id="review-all">一键审核</button><button class="btn btn-sm btn-danger" id="batch-delete">批量删除</button></div>'
    : '';
  const phonologyFilters = p.cat === 'phonology'
    ? '<div class="phon-filter">' + ['', '声母', '韵母', '声调'].map(v =>
        '<button class="chip-toggle ' + ((f.phonology || '') === v ? 'on' : '') + '" data-phonology="' + esc(v) + '">' + (v || '全部') + '</button>').join('') + '</div>'
    : '';
  const toolbar = list.length ? '<div class="toolbar">' + batchTools + phonologyFilters +
    '<select class="filter-select" id="f-status"><option value="">全部状态</option>' + STATUSES.map(x => '<option ' + (f.status === x ? 'selected' : '') + '>' + x + '</option>').join('') + '</select>' +
    '<button class="chip-toggle ' + (f.hasAudio ? 'on' : '') + '" id="f-audio">只看有音频</button>' +
    '<input class="filter-input" type="date" id="f-from" value="' + esc(f.from) + '" aria-label="起始日期"><span class="hint">至</span>' +
    '<input class="filter-input" type="date" id="f-to" value="' + esc(f.to) + '" aria-label="结束日期">' +
    (f.status || f.cat || f.phonology || f.hasAudio || f.from || f.to ? '<button class="btn btn-sm btn-ghost" id="f-clear">清除筛选</button>' : '') +
    '</div>' : '';
  const body = shown.length
    ? '<div class="mlist">' + shown.map((m, i) => materialRow(m, i)).join('') + '</div>'
    : '<div class="empty"><div class="stamp">空</div><h3>' + (list.length ? '没有符合条件的可听语料' : (p.cat === 'phonology' ? '暂未见声韵调语料' : '暂未见此类说法')) + '</h3>' +
      '<p>' + (list.length ? '换个筛选条件试试' : '该方言点目前没有可听语料，待补查后在此呈现') + '</p>' +
      '<button class="btn btn-primary" id="empty-upload">补录材料</button></div>';
  return head + toolbar + body;
}
function materialRow(m, i) {
  const audios = filesOf(m, 'audio');
  const hasAudio = audios.length > 0;
  const orig = (m.corpus_text || m.entry_name || '').replace(/\s+/g, ' ').trim();
  const form = (m.dialect_form || '').replace(/\s+/g, ' ').trim();
  const ipa = (m.ipa || '').trim();
  const explanation = (m.explanation || '').replace(/\s+/g, ' ').trim();
  const speaker = displaySpeaker(m);
  const playBtn = hasAudio
    ? '<button class="crow-play" data-play="' + esc(m.id) + '" aria-label="播放录音">▶</button>'
    : '<span class="crow-play none" title="暂无录音">·</span>';
  const selectBox = canEdit() && route().page === 'project'
    ? '<label class="crow-select" aria-label="选择材料"><input type="checkbox" data-select="' + esc(m.id) + '" ' + (state.selectedIds.has(String(m.id)) ? 'checked' : '') + '></label>'
    : '';
  return '<div class="crow ' + (m.category === 'phonology' ? 'phon' : '') + '" style="animation-delay:' + Math.min(i * 14, 240) + 'ms">' +
    selectBox + playBtn +
    '<a class="crow-body" href="#/material/' + encodeURIComponent(m.id) + '">' +
      (orig ? '<div class="crow-orig"><span class="lbl">语料</span>' + esc(orig) + '</div>' : '') +
      (form ? '<div class="crow-text"><span class="lbl">方言说法</span>' + esc(form) + '</div>' : '') +
      (ipa ? '<div class="crow-ipa"><span class="lbl">国际音标</span>' + esc(ipa) + '</div>' : '') +
      (explanation ? '<div class="crow-note"><span class="lbl">说明</span>' + esc(explanation) + '</div>' : '') +
    '</a>' +
    '<div class="crow-side">' +
      (speaker ? '<span class="crow-speaker">发音人 ' + esc(speaker) + '</span>' : '') +
      (m.phonology_type ? '<span class="phon-type">' + esc(m.phonology_type) + '</span>' : '') +
      (hasAudio ? '<span class="crow-audio">♪ ' + audios.length + '</span>' : '') +
      '<span class="status ' + (STATUS_CLASS[m.review_status] || 's0') + '">' + esc(m.review_status || '待审核') + '</span>' +
      (canEdit() ? '<button class="crow-del" data-del="' + esc(m.id) + '" aria-label="删除">删除</button>' : '') +
    '</div></div>';
}

/* 行内播放器（列表里直接试听，不用进详情） */
let inlinePlayer = null, inlinePlayingId = null;
function toggleInlinePlay(id) {
  const m = state.materials.find(x => String(x.id) === String(id));
  const audios = m ? filesOf(m, 'audio') : [];
  if (!audios.length) return;
  const btn = $('[data-play="' + id + '"]');
  if (inlinePlayingId === String(id) && inlinePlayer && !inlinePlayer.paused) {
    inlinePlayer.pause();
    if (btn) btn.textContent = '▶';
    return;
  }
  if (inlinePlayer) { try { inlinePlayer.pause(); } catch (e) {} }
  $$('[data-play]').forEach(b => b.textContent = '▶');
  inlinePlayer = new Audio(fileUrl(audios[0]));
  inlinePlayingId = String(id);
  if (btn) btn.textContent = '❚❚';
  inlinePlayer.onended = () => { if (btn) btn.textContent = '▶'; inlinePlayingId = null; };
  inlinePlayer.onerror = () => { if (btn) btn.textContent = '▶'; toast('音频加载失败', true); };
  inlinePlayer.play().catch(() => { if (btn) btn.textContent = '▶'; });
}

/* ---------- 搜索 ---------- */
function renderSearch() {
  const q = state.q.trim();
  let list = visibleMaterials();
  if (q) {
    const low = q.toLowerCase();
    list = list.filter(m => [m.dialect, m.project_name, m.entry_name, m.corpus_text, m.dialect_form, m.ipa, m.explanation, displaySpeaker(m), m.uploader]
      .concat(filesOf(m, 'audio').map(f => f.name), filesOf(m, 'attachments').map(f => f.name))
      .join(' ').toLowerCase().includes(low));
  }
  const f = state.filters;
  if (f.dialect) list = list.filter(m => m.dialect === f.dialect);
  if (f.project) list = list.filter(m => String(m.project_code) === f.project);
  if (f.cat) list = list.filter(m => m.category === f.cat);
  if (f.status) list = list.filter(m => m.review_status === f.status);
  if (f.hasAudio) list = list.filter(m => playCount(m) > 0);
  return '<div class="page-head"><p class="eyebrow">语料检索</p><h1>检索结果</h1><div class="rule"></div>' +
    '<p class="sub">' + (q ? '关键词「' + esc(q) + '」' : '显示全部材料') + ' · 找到 ' + list.length + ' 条</p></div>' +
    '<div class="toolbar">' +
      '<select class="filter-select" id="s-dialect"><option value="">全部方言点</option>' + DIALECTS.map(d => '<option ' + (f.dialect === d ? 'selected' : '') + '>' + esc(d) + '</option>').join('') + '</select>' +
      '<select class="filter-select" id="s-project"><option value="">全部调查项目</option>' + PROJECTS.filter(p => visibleMaterials().some(m => Number(m.project_code) === p.code)).map(p => '<option value="' + p.code + '" ' + (f.project === String(p.code) ? 'selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select>' +
      '<select class="filter-select" id="s-status"><option value="">全部状态</option>' + STATUSES.map(x => '<option ' + (f.status === x ? 'selected' : '') + '>' + x + '</option>').join('') + '</select>' +
      '<button class="chip-toggle ' + (f.hasAudio ? 'on' : '') + '" id="s-audio">只看有音频</button>' +
    '</div>' +
    (list.length ? '<div class="mlist">' + list.map((m, i) => materialRow(m, i)).join('') + '</div>' :
      '<div class="empty"><div class="stamp">寻</div><h3>没有找到相关材料</h3><p>试试更短的关键词，或清除筛选条件</p></div>');
}

/* ---------- 播放器 ---------- */
function mimeOf(name) {
  const e = ext(name);
  return ({ mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', amr: 'audio/amr' })[e] || 'audio/mpeg';
}
function playerHTML(tracks) {
  if (!tracks || !tracks.length) return '<div class="no-audio">暂无录音</div>';
  const list = tracks.length > 1
    ? '<div class="tracklist">' + tracks.map((t, i) => '<button data-track="' + i + '" class="' + (i === 0 ? 'on' : '') + '">第 ' + (i + 1) + ' 段 · ' + esc(t.name || '录音') + '</button>').join('') + '</div>'
    : '';
  return '<div class="player" data-player>' +
    '<div class="player-head"><span>录音 · 共 ' + tracks.length + ' 段</span><span class="ptrack">第 1 / ' + tracks.length + ' 段</span></div>' +
    '<div class="player-row"><button class="play-btn" aria-label="播放或暂停">▶</button>' +
    '<div class="track"><input class="seek" type="range" min="0" max="100" step="0.1" value="0" aria-label="播放进度">' +
    '<div class="time-line"><span class="cur">0:00</span><span class="dur">--:--</span></div></div>' +
    '<div class="vol"><span aria-hidden="true">♪</span><input class="volume" type="range" min="0" max="1" step="0.05" value="0.9" aria-label="音量"></div></div>' +
    '<audio preload="metadata"></audio>' + list +
    '<div class="player-err" hidden><span>录音加载失败，请检查网络后重试。</span><button class="btn btn-sm" data-retry>重试</button></div>' +
    '</div>';
}
function bindPlayer(root) {
  const p = $('[data-player]', root);
  if (!p) return;
  const tracks = state.currentTracks || [];
  if (!tracks.length) return;
  const audio = $('audio', p), play = $('.play-btn', p), seek = $('.seek', p);
  const cur = $('.cur', p), dur = $('.dur', p), vol = $('.volume', p);
  const errBox = $('.player-err', p), ptrack = $('.ptrack', p);
  let idx = 0;
  audio.volume = 0.9;
  const showErr = () => { errBox.hidden = false; play.textContent = '▶'; };
  const load = i => {
    idx = i;
    audio.src = fileUrl(tracks[i]);
    audio.load();
    audio.volume = Number(vol.value);
    ptrack.textContent = '第 ' + (i + 1) + ' / ' + tracks.length + ' 段';
    play.textContent = '▶';
    errBox.hidden = true;
    $$('[data-track]', p).forEach((b, n) => b.classList.toggle('on', n === i));
  };
  play.onclick = async () => {
    errBox.hidden = true;
    if (audio.paused) { try { await audio.play(); } catch (e) { showErr(); } } else audio.pause();
  };
  audio.onplay = () => { play.textContent = '❚❚'; };
  audio.onpause = () => { play.textContent = '▶'; };
  audio.onended = () => { if (idx < tracks.length - 1) { load(idx + 1); audio.play().catch(showErr); } else play.textContent = '▶'; };
  audio.onloadedmetadata = () => { dur.textContent = fmtTime(audio.duration); };
  audio.ontimeupdate = () => {
    if (audio.duration) {
      seek.value = (audio.currentTime / audio.duration * 100).toFixed(2);
      cur.textContent = fmtTime(audio.currentTime);
    }
  };
  audio.onerror = () => { if (audio.src) showErr(); };
  seek.oninput = () => { if (audio.duration) { audio.currentTime = Number(seek.value) / 100 * audio.duration; cur.textContent = fmtTime(audio.currentTime); } };
  vol.oninput = () => { audio.volume = Number(vol.value); };
  $('[data-retry]', p).onclick = () => { load(idx); audio.play().catch(showErr); };
  $$('[data-track]', p).forEach(b => b.onclick = () => { load(Number(b.dataset.track)); audio.play().catch(showErr); });
  load(0);
}

/* ---------- 材料详情 ---------- */
function renderMaterial(id) {
  const m = state.materials.find(x => String(x.id) === String(id));
  if (!m) return '<div class="crumbs"><a href="#/">首页</a></div>' + emptyPage('材料不存在或尚未加载');
  if (playCount(m) === 0) return '<div class="crumbs"><a href="#/">首页</a></div>' + emptyPage('暂未见此类说法');
  const p = PROJ_MAP[m.project_code];
  const audios = filesOf(m, 'audio');
  const atts = filesOf(m, 'attachments');
  state.currentTracks = audios;
  const kv = (k, v) => '<div class="kv"><dt>' + k + '</dt><dd>' + (v || '—') + '</dd></div>';
  const field = (label, value, cls) => '<div class="field"><div class="lbl">' + label + '</div>' +
    (value ? '<div class="val ' + (cls || '') + '">' + esc(value) + '</div>' : '<div class="pending">待补充</div>') + '</div>';
  const editBtn = canEdit() ? '<button class="btn btn-sm" id="edit-mat">编辑</button><button class="btn btn-sm btn-danger" id="del-mat">删除</button>' : '';
  return '<div class="crumbs"><a href="#/">首页</a><span>›</span><a href="#/dialect/' + encodeURIComponent(m.dialect) + '">' + esc(m.dialect) + '</a><span>›</span>' +
    '<a href="#/project/' + encodeURIComponent(m.dialect) + '/' + m.project_code + '">' + esc(p ? p.name : '调查项目') + '</a><span>›</span>材料</div>' +
    '<div class="detail"><div class="detail-head">' +
      '<div class="meta"><span class="chip ' + (m.category === 'phonology' ? 'p' : 'g') + '">' + (m.category === 'phonology' ? '语音条目' : '语法条目') + '</span>' +
      '<span class="status ' + (STATUS_CLASS[m.review_status] || 's0') + '">' + esc(m.review_status || '待审核') + '</span>' +
      '<span>' + esc(projectDisplayLabel(p, m.phonology_type)) + '</span><span>· ' + fmtDate(m.created_at) + '</span>' +
      (m.sheet ? '<span>来自 ' + esc(displaySheetName(m.sheet)) + '</span>' : '') + '</div>' +
      '<h2>' + esc(displayEntryName(m)) + '</h2></div>' +
    '<div class="detail-grid"><div class="detail-main">' +
      playerHTML(audios) +
      field('语料', m.corpus_text) +
      field('方言说法', m.dialect_form) +
      '<div class="field"><div class="lbl">国际音标 ' + (m.machine_draft ? '<span class="tag">机器草稿，需人工复核</span>' : '') + '</div>' +
        (m.ipa ? '<div class="val ipa">' + esc(m.ipa) + '</div>' : '<div class="pending">待标注</div>') + '</div>' +
      field('说明', m.explanation) +
    '</div><div class="detail-side">' +
      '<div class="lbl" style="font-size:11px;letter-spacing:2px;color:var(--gold);margin-bottom:12px">档案信息</div>' +
      kv('方言点', esc(m.dialect)) + kv('调查项目', esc(projectDisplayLabel(p, m.phonology_type))) +
      kv('发音人', esc(displaySpeaker(m))) + kv('来源', esc(m.source)) +
      kv('上传人', esc(m.uploader)) + kv('上传时间', esc(m.created_at ? new Date(m.created_at).toLocaleString('zh-CN') : '')) +
      '<div class="lbl" style="font-size:11px;letter-spacing:2px;color:var(--gold);margin:20px 0 10px">附件 · ' + atts.length + '</div>' +
      (atts.length ? '<div class="file-links">' + atts.map(f => '<a class="file-link" href="' + esc(fileUrl(f)) + '" target="_blank" rel="noopener">' +
        '<span>' + esc(f.name || '附件') + '</span><small>' + esc(fmtSize(f.size)) + '</small></a>').join('') + '</div>' : '<p class="hint">暂无附件</p>') +
      (canEdit() ? '<div style="margin-top:22px;display:flex;gap:8px;flex-wrap:wrap">' + editBtn + '</div>' : '') +
    '</div></div></div>';
}

function emptyPage(msg) {
  return '<div class="empty"><div class="stamp">空</div><h3>' + esc(msg) + '</h3><p>请从左侧目录选择一个方言点</p><a class="btn btn-primary" href="#/">返回首页</a></div>';
}

/* ---------- 上传：音频 + 文字 + 国际音标按序号成组 ---------- */
let bulkFiles = [];
let bulkWorkbookRows = [];
let bulkWorkbookName = '';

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

function extractSequence(filename) {
  const stem = String(filename || '').replace(/\.[^.]+$/, '').trim();
  const match = stem.match(/^\s*([0-9]+(?:[._-][0-9]+)*)/);
  if (match) {
    return {
      key: normalizeSequenceKey(match[1]),
      sequence: match[1],
      entry: stem.slice(match[0].length).replace(/^[\s_.-]+/, '')
        .replace(/(?:^|[\s_.-])(?:audio|录音|record|text|文字|ipa|国际音标|音标|注音)(?=$|[\s_.-])/gi, '')
        .replace(/[\s_.-]+/g, ' ').trim()
    };
  }
  return {
    key: normalizeSequenceKey(stem),
    sequence: stem || '未命名',
    entry: stem || '未命名'
  };
}
function classifyUploadFile(file) {
  const name = String(file.name || '');
  const e = ext(name);
  const lower = name.toLowerCase();
  if (AUDIO_EXT.includes(e) || (file.type || '').indexOf('audio/') === 0) return 'audio';
  if (e === 'xlsx' || e === 'xls' || e === 'csv') return 'excel';
  if (e === 'txt' || e === 'text' || e === 'md') {
    return /ipa|国际音标|音标|注音/i.test(lower) ? 'ipa' : 'text';
  }
  return 'other';
}
function uploadKindLabel(kind) {
  return { audio: '音频', text: '文字', ipa: '国际音标', excel: '表格', other: '附件' }[kind] || '文件';
}
function uploadKindIcon(kind) {
  return { audio: '♪', text: '文', ipa: '音', excel: '表', other: '▤' }[kind] || '▤';
}
function markUploadRelativePath(file, relativePath) {
  try { Object.defineProperty(file, '__relativePath', { value: relativePath, configurable: true }); }
  catch (e) { try { file.__relativePath = relativePath; } catch (e2) {} }
  return file;
}

async function filesFromDataTransfer(dataTransfer) {
  const items = Array.from((dataTransfer && dataTransfer.items) || []);
  const entries = items.map(item => item.webkitGetAsEntry ? item.webkitGetAsEntry() : null).filter(Boolean);
  if (!entries.length) return Array.from((dataTransfer && dataTransfer.files) || []);
  const out = [];
  async function walk(entry, prefix) {
    if (entry.isFile) {
      await new Promise(resolve => entry.file(file => {
        out.push(markUploadRelativePath(file, prefix + entry.name));
        resolve();
      }, resolve));
      return;
    }
    if (!entry.isDirectory) return;
    const reader = entry.createReader();
    let batch;
    do {
      batch = await new Promise(resolve => reader.readEntries(resolve, () => resolve([])));
      for (const child of batch) await walk(child, prefix + entry.name + '/');
    } while (batch && batch.length);
  }
  await Promise.all(entries.map(entry => walk(entry, '')));
  return out;
}

function uploadFileAsText(file) {
  return new Promise(resolve => {
    if (typeof file.text === 'function') {
      file.text().then(v => resolve(String(v || '').replace(/^\uFEFF/, '').trim())).catch(() => resolve(''));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').replace(/^\uFEFF/, '').trim());
    reader.onerror = () => resolve('');
    reader.readAsText(file);
  });
}
function hydrateUploadTexts(items) {
  items.filter(item => item.kind === 'text' || item.kind === 'ipa').forEach(item => {
    uploadFileAsText(item.file).then(content => {
      item.content = content;
      renderBulkPreview();
    });
  });
}
function projectFromUploadPath(relativePath) {
  const parts = String(relativePath || '').split(/[\\/]+/).filter(Boolean);
  const directories = parts.slice(0, -1);
  for (let i = directories.length - 1; i >= 0; i--) {
    const project = projectFromSheetClient(directories[i]);
    if (project) return project;
  }
  return null;
}
function uploadItemKey(item) {
  return String(item.relativePath || item.name || '') + '::' + String(item.size || '');
}
function makeUploadItem(file) {
  const kind = classifyUploadFile(file);
  const relativePath = String(file.__relativePath || file.webkitRelativePath || file.name || '');
  const seq = extractSequence(file.name);
  const routeProject = PROJ_MAP[Number(route().b)] || PROJ_MAP[Number(state.lastProject)] || PROJ_MAP[1];
  const project = projectFromUploadPath(relativePath) ||
    projectFromSheetClient(String(seq.display || '').slice(0, 2)) || routeProject;
  return {
    file, name: file.name, relativePath, size: file.size, type: file.type, kind,
    key: seq.key, sequence: seq.sequence, entry: seq.entry, content: '', bad: '',
    project_code: project.code, project_name: project.name, category: project.cat,
    phonology_type: phonologyTypeFromText(relativePath, file.name)
  };
}
function groupUploadFiles() {
  const map = new Map();
  bulkFiles.forEach(item => {
    if (item.bad) return;
    const groupKey = String(item.project_code || 1) + '::' + String(item.phonology_type || '') + '::' + item.key;
    if (!map.has(groupKey)) {
      map.set(groupKey, {
        key: item.key,
        project_code: item.project_code || 1,
        project_name: item.project_name || '',
        category: item.category || 'grammar',
        phonology_type: item.phonology_type || '',
        sequence: item.sequence,
        entry: item.entry,
        audio: [], text: [], ipa: [], excel: [], other: []
      });
    }
    if (map.get(groupKey)[item.kind]) map.get(groupKey)[item.kind].push(item);
  });
  return Array.from(map.values()).sort((a, b) =>
    String(a.project_code).localeCompare(String(b.project_code), 'zh', { numeric: true }) ||
    String(a.phonology_type || '').localeCompare(String(b.phonology_type || ''), 'zh') ||
    String(a.sequence).localeCompare(String(b.sequence), 'zh', { numeric: true }));
}
function projectOrderLabel(p) {
  return String((p && (p.name || p.project_name)) || '');
}
function projectDisplayLabel(p, phonologyType) {
  return projectOrderLabel(p) + (phonologyType ? ' · ' + phonologyType : '');
}
function targetSummary(d, p) {
  const speaker = state.speakers[d] || '';
  return '<div class="bulk-target"><span class="target-label">归档位置</span>' +
    '<span class="chip g">' + esc(d) + '</span>' +
    (speaker ? '<span class="chip">发音人：' + esc(speaker) + '</span>' : '') +
    (p ? '<span class="chip p">' + esc(projectOrderLabel(p)) + '</span>' : '') +
    '<b>项目按统一目录顺序自动归档</b>' +
    '<button class="btn btn-sm btn-ghost" id="bulk-change">更换方言点</button></div>';
}
function projectOrderList() {
  const items = PROJECTS.slice().sort((a, b) => Number(a.code) - Number(b.code)).map(p =>
    '<span>' + esc(p.name) + '</span>').join('');
  return '<details class="project-order"><summary>查看统一项目顺序</summary><div class="project-order-grid">' + items + '</div></details>';
}
function renderUploadWorkspace(rawDialect, codeStr) {
  const d = normalizeDialectClient(rawDialect);
  if (d !== rawDialect && DIALECTS.includes(d)) {
    go('#/bulk/' + encodeURIComponent(d) + (codeStr ? '/' + codeStr : ''));
    return '';
  }
  if (!DIALECTS.includes(d)) return emptyPage('未找到该方言点');
  if (!canEdit()) return '<div class="empty"><div class="stamp">权</div><h3>需要管理权限</h3><p>请从右上角「管理入口」登录后上传</p><button class="btn btn-primary" id="need-login">登录</button></div>';
  const code = Number(codeStr) || 0;
  const p = PROJ_MAP[code];
  bulkFiles = [];
  bulkWorkbookRows = [];
  bulkWorkbookName = '';
  state.lastDialect = d;
  localStorage.setItem('corpus_last_dialect', d);
  if (p) {
    state.lastProject = String(code);
    localStorage.setItem('corpus_last_project', String(code));
  }
  const projectCrumb = p ? '<span>›</span><a href="#/project/' + encodeURIComponent(d) + '/' + code + '">' + esc(p.name) + '</a>' : '';
  return '<div class="crumbs"><a href="#/">首页</a><span>›</span><a href="#/dialect/' + encodeURIComponent(d) + '">' + esc(d) + '</a>' + projectCrumb + '<span>›</span>上传</div>' +
    '<div class="page-head"><p class="eyebrow">语料导入</p><h1>批量导入材料</h1><div class="rule"></div>' +
    '<p class="sub">一次拖入表格文件和全部录音，或选择对应项目的文件夹；文字、国际音标与音频按序号自动对应。</p></div>' +
    '<div class="upload-card">' + targetSummary(d, p) + projectOrderList() +
      '<div class="dropzone" id="bulk-drop"><div class="dz-icon">⇪</div><p>拖入表格、音频，或选择项目文件夹</p>' +
      '<small>表格每行生成一条材料；音频文件名以序号开头，如 0101.wav、0201录音.mp3</small></div>' +
      '<div class="upload-actions"><button class="btn btn-ghost" id="bulk-folder-btn">选择项目文件夹</button>' +
      '<span class="hint">文件夹名称含项目名时，系统自动分配项目</span></div>' +
      '<input id="bulk-file-input" type="file" multiple hidden accept=".xls,.xlsx,.csv,audio/*,.txt,.text,.md">' +
      '<input id="bulk-folder-input" type="file" multiple hidden webkitdirectory directory>' +
      '<div class="file-list" id="bulk-file-list"></div>' +
      '<div class="section-label">导入预览</div><div id="bulk-preview" class="bulk-preview"></div>' +
      '<div class="upload-foot"><button class="btn btn-primary" id="bulk-submit">保存并建立材料</button>' +
      '<button class="btn btn-ghost" id="bulk-clear">清空</button>' +
      '<button class="btn btn-ghost" id="bulk-cancel">' + (p ? '返回项目' : '返回方言点') + '</button>' +
      '<span class="hint" id="bulk-status">表格工作表、项目文件夹名称会自动归入对应调查项目。</span></div>' +
    '</div>';
}
function renderUpload(d, codeStr) { return renderUploadWorkspace(d, codeStr); }
function renderBulk(d, codeStr) { return renderUploadWorkspace(d, codeStr); }

function renderBulkFileList() {
  const box = $('#bulk-file-list');
  if (!box) return;
  if (!bulkFiles.length) { box.innerHTML = ''; return; }
  box.innerHTML = '<div class="file-list-head"><span>已选择 ' + bulkFiles.length + ' 个文件</span><small>可移除误选文件</small></div>' +
    bulkFiles.map((f, i) => '<div class="file-item' + (f.bad ? ' bad' : '') + '"><span class="file-kind ' + esc(f.kind) + '">' + uploadKindIcon(f.kind) + '</span>' +
      '<span class="fname" title="' + esc(f.relativePath || f.name) + '">' + esc(f.name) + '</span>' +
      '<small class="kind-label">' + uploadKindLabel(f.kind) + '</small><small>' + fmtSize(f.size) + '</small>' +
      '<small class="path-label">' + esc(f.relativePath || '') + '</small>' +
      '<span class="chip ' + (f.category === 'phonology' ? 'p' : 'g') + '">' + esc(projectDisplayLabel(PROJ_MAP[f.project_code] || { code: f.project_code, name: f.project_name }, f.phonology_type)) + '</span>' +
      (f.bad ? '<small class="bad-msg">' + esc(f.bad) + '</small>' : '') +
      '<button class="rm" data-rm="' + i + '" aria-label="移除">×</button></div>').join('');
  $$('[data-rm]', box).forEach(b => b.onclick = () => {
    bulkFiles.splice(Number(b.dataset.rm), 1);
    renderBulkFileList();
    renderBulkPreview();
  });
}

function projectFromSheetClient(name) {
  const sheet = String(name || '').trim();
  const legacyConstruction = PROJECTS.find(p => Number(p.code) === 23 && /构词/.test(p.name));
  if (legacyConstruction && /构词/.test(sheet)) return PROJ_MAP[1];
  const keywords = [
    [/构词生动|生动式|生动形式/, 2], [/构词/, 1], [/名词复数|复数/, 3], [/重叠/, 4], [/代词/, 5],
    [/数量名/, 6], [/定名/, 7], [/状语/, 8], [/趋向/, 9], [/介词|连词/, 10],
    [/处置|被动|致使/, 11], [/双及物/, 12], [/语序|话题/, 15], [/疑问|否定/, 17],
    [/祈使|感叹/, 18], [/时体/, 19], [/情态|语气/, 20], [/反身|相互/, 21], [/比较|比拟/, 22]
  ];
  const hit = keywords.find(([re]) => re.test(sheet));
  if (hit) return PROJ_MAP[hit[1]];
  if (phonologyTypeFromText(sheet)) return PROJ_MAP[23];
  const custom = PROJECTS.find(p => p.code > 23 && (sheet.includes(p.name) || p.name.includes(sheet)));
  if (custom) return custom;
  const n = Number((sheet.match(/^\s*(\d+)/) || [])[1] || 0);
  const codeMap = {
    1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9,
    10: 10, 11: 11, 12: 12, 15: 15, 17: 17, 18: 18, 19: 19,
    20: 20, 21: 21, 22: 22, 23: 23, 24: 23, 25: 23
  };
  return codeMap[n] ? PROJ_MAP[codeMap[n]] : null;
}

function canonicalSheetNameClient(project, sheetName) {
  const sheet = String(sheetName || '');
  if (project && Number(project.code) === 1 && /^\s*23.*构词/.test(sheet)) return '01构词';
  return sheet;
}

async function parseWorkbookClient(file) {
  if (!window.XLSX) throw new Error('表格解析组件未加载');
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: true });
  const out = [];
  wb.SheetNames.forEach(sheetName => {
    if (/汇总|说明|对比|已录|目录|统计/.test(sheetName)) return;
    const project = projectFromSheetClient(sheetName);
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: '', raw: false });
    if (!rows.length || !project) return;
    let headerIdx = -1, cols = {};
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
    const known = new Set(Object.values(cols).filter(i => i >= 0));
    const formEnd = cols.wordIpa >= 0 ? cols.wordIpa : (cols.remarks >= 0 ? cols.remarks : headers.length);
    const formCols = cols.form >= 0 ? [cols.form] : headers
      .map((h, i) => ({ h, i }))
      .filter(x => x.i > cols.orig && x.i < formEnd && x.h && !known.has(x.i))
      .map(x => x.i);
    for (let r = headerIdx + 1; r < rows.length; r++) {
      const cells = rows[r].map(c => String(c == null ? '' : c).trim());
      const get = i => i >= 0 ? (cells[i] || '') : '';
      const seq = get(cols.seq);
      const corpus = get(cols.orig);
      const form = formCols.map(i => ({ value: get(i), header: headers[i] })).filter(x => x.value)
        .map(x => cols.form >= 0 ? x.value : (x.header ? x.header + '：' + x.value : x.value)).join('；');
      const primaryIpa = get(cols.ipa);
      const wordIpa = get(cols.wordIpa);
      if (!seq && !corpus && !form && !primaryIpa && !wordIpa) continue;
      if (!corpus && !form && !primaryIpa && !wordIpa) continue;
      out.push({
        sheet: canonicalSheetNameClient(project, sheetName),
        project_code: project.code,
        project_name: project.name,
        category: project.cat,
        phonology_type: phonologyTypeFromText(sheetName),
        sequence: /^\d+$/.test(String(seq).trim()) ? String(seq).trim().padStart(4, '0') : (seq || String(out.length + 1)),
        key: /^\d+$/.test(String(seq).trim()) ? String(Number(seq)) : extractSequence(seq || String(out.length + 1)).key,
        corpus_text: corpus,
        dialect_form: form,
        ipa: primaryIpa || wordIpa,
        word_ipa: wordIpa,
        investigation: get(cols.investigation),
        explanation: get(cols.explanation),
        remarks: get(cols.remarks)
      });
    }
  });
  return out;
}

function bulkAudioMap() {
  const map = new Map();
  bulkFiles.filter(f => f.kind === 'audio').forEach(item => {
    const key = String(item.project_code || 0) + '::' + String(item.phonology_type || '') + '::' + (item.key || extractSequence(item.name).key);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  });
  return map;
}

function renderBulkPreview() {
  const box = $('#bulk-preview');
  if (!box) return;
  if (bulkWorkbookRows.length) {
    const audioMap = bulkAudioMap();
    const matched = new Set();
    let html = '<table class="bulk-table"><thead><tr><th>序号</th><th>调查项目</th><th>语料</th><th>方言说法</th><th>国际音标</th><th>说明</th><th>音频</th></tr></thead><tbody>';
    bulkWorkbookRows.forEach(row => {
      const audios = audioMap.get(String(row.project_code || 0) + '::' + String(row.phonology_type || '') + '::' + row.key) || [];
      audios.forEach(item => matched.add(item));
      html += '<tr class="' + (audios.length ? '' : 'skip') + '">' +
        '<td><b class="seq">' + esc(row.sequence) + '</b><small>' + esc(displaySheetName(row.sheet)) + '</small></td>' +
        '<td><span class="chip ' + (row.category === 'phonology' ? 'p' : 'g') + '">' + esc(projectDisplayLabel(PROJ_MAP[row.project_code] || { code: row.project_code, name: row.project_name }, row.phonology_type)) + '</span></td>' +
        '<td>' + esc(row.corpus_text || '—') + '</td><td>' + esc(row.dialect_form || '—') + '</td>' +
        '<td><span class="preview-ipa">' + esc(row.ipa || '待标注') + '</span></td>' +
        '<td>' + esc(row.explanation || '—') + '</td>' +
        '<td>' + (audios.length
          ? audios.map(a => '<div class="preview-file"><b>' + esc(a.name) + '</b></div>').join('')
          : '<span class="missing">缺音频，不上传</span>') + '</td></tr>';
    });
    bulkFiles.filter(f => f.kind === 'audio' && !matched.has(f)).forEach(item => {
      html += '<tr class="warn"><td><b class="seq">' + esc(item.sequence) + '</b></td><td>未匹配</td><td colspan="3">音频序号未在表格中找到</td>' +
        '<td><div class="preview-file"><b>' + esc(item.name) + '</b></div></td></tr>';
    });
    const skippedRows = bulkWorkbookRows.filter(row => !(audioMap.get(String(row.project_code || 0) + '::' + row.key) || []).length).length;
    const uploadableRows = bulkWorkbookRows.length - skippedRows;
    html += '</tbody></table><div class="preview-foot"><span>将上传 ' + uploadableRows + ' 条表格记录</span>' +
      '<span>' + bulkFiles.filter(f => f.kind === 'audio').length + ' 段录音</span>' +
      (skippedRows ? '<span class="warn-tag">' + skippedRows + ' 条缺音频，不上传</span>' : '<span class="ok-tag">音频对应完整</span>') +
      (bulkWorkbookName ? '<span>表格：' + esc(bulkWorkbookName) + '</span>' : '') +
      '<span class="ok-tag">按序号自动对应</span></div>';
    box.innerHTML = html;
    return;
  }
  const groups = groupUploadFiles();
  if (!groups.length) {
    box.innerHTML = '<div class="preview-empty"><span class="stamp">待</span><div><b>等待文件</b><p>选择或拖入文件后，这里会显示序号对应的文字、国际音标和音频。</p></div></div>';
    return;
  }
  const valueHTML = (items, placeholder, withContent) => {
    if (!items.length) return '<span class="missing">' + placeholder + '</span>';
    return items.map(item => '<div class="preview-file"><b>' + esc(item.name) + '</b>' +
      (withContent && item.content ? '<span class="preview-copy">' + esc(item.content.slice(0, 180)) + (item.content.length > 180 ? '…' : '') + '</span>' : '') +
      '</div>').join('');
  };
  let html = '<table class="bulk-table"><thead><tr><th>序号</th><th>调查项目</th><th>语料</th><th>国际音标</th><th>音频</th><th>匹配状态</th></tr></thead><tbody>';
  groups.forEach(g => {
    const missing = [];
    if (!g.text.length) missing.push('文字');
    if (!g.ipa.length) missing.push('国际音标');
    if (!g.audio.length) missing.push('音频');
    html += '<tr class="' + (missing.length ? 'warn' : '') + '">' +
      '<td><b class="seq">' + esc(g.sequence) + '</b><small>' + esc(g.entry || '') + '</small></td>' +
      '<td><span class="chip ' + (g.category === 'phonology' ? 'p' : 'g') + '">' + esc(projectDisplayLabel(PROJ_MAP[g.project_code] || { code: g.project_code, name: g.project_name }, g.phonology_type)) + '</span></td>' +
      '<td>' + valueHTML(g.text, '缺文字文件', true) + '</td>' +
      '<td>' + valueHTML(g.ipa, '缺国际音标文件', true) + '</td>' +
      '<td>' + valueHTML(g.audio, '缺音频', false) + '</td>' +
      '<td>' + (missing.length ? '<span class="warn-tag">缺' + esc(missing.join('、')) + (g.audio.length ? '' : '，不上传') + '</span>' : '<span class="ok-tag">完整</span>') + '</td></tr>';
  });
  html += '</tbody></table>';
  const uploadable = groups.filter(g => g.audio.length).length;
  const skipped = groups.length - uploadable;
  html += '<div class="preview-foot"><span>将上传 ' + uploadable + ' 组</span>' +
    (skipped ? '<span class="warn-tag">' + skipped + ' 组缺音频，不上传</span>' : '<span class="ok-tag">音频对应完整</span>') + '</div>';
  box.innerHTML = html;
}
async function addBulkFiles(list) {
  const incoming = Array.from(list).map(makeUploadItem);
  if (!incoming.length) return;
  const excelItems = incoming.filter(item => item.kind === 'excel');
  if (excelItems.length) {
    const chosen = excelItems[excelItems.length - 1];
    bulkFiles = bulkFiles.filter(item => item.kind !== 'excel');
    bulkFiles.push(chosen);
    bulkWorkbookRows = [];
    bulkWorkbookName = chosen.name;
    try {
      bulkWorkbookRows = await parseWorkbookClient(chosen.file);
      if (!bulkWorkbookRows.length) throw new Error('未识别到有效表格条目');
      toast('表格已解析：' + bulkWorkbookRows.length + ' 条记录');
    } catch (e) {
      bulkWorkbookRows = [];
      chosen.bad = '表格解析失败：' + e.message;
      toast(chosen.bad, true);
    }
    incoming.filter(item => item.kind !== 'excel').forEach(item => {
      const key = uploadItemKey(item);
      if (!bulkFiles.some(f => uploadItemKey(f) === key)) bulkFiles.push(item);
    });
  } else {
    const keys = new Set(bulkFiles.map(uploadItemKey));
    incoming.forEach(item => {
      const key = uploadItemKey(item);
      if (!keys.has(key)) { bulkFiles.push(item); keys.add(key); }
    });
  }
  bulkFiles.sort((a, b) => a.name.localeCompare(b.name, 'zh', { numeric: true }));
  renderBulkFileList();
  renderBulkPreview();
  hydrateUploadTexts(incoming.filter(item => item.kind === 'text' || item.kind === 'ipa'));
}

function clearBulkFiles() {
  bulkFiles = [];
  bulkWorkbookRows = [];
  bulkWorkbookName = '';
  renderBulkFileList();
  renderBulkPreview();
}
function submitBulk() {
  const r = route();
  const d = decodeURIComponent(r.a), code = Number(r.b) || 1;
  const p = PROJ_MAP[code];
  if (!DIALECTS.includes(d) || !p) { toast('上传位置无效', true); return; }
  if (!bulkFiles.length) { toast('请先选择表格和音频文件', true); return; }
  const invalid = bulkFiles.filter(f => f.bad);
  if (invalid.length) { toast(invalid[0].bad, true); return; }
  const excelCount = bulkFiles.filter(f => f.kind === 'excel').length;
  if (excelCount > 1) { toast('只能选择 1 个表格文件', true); return; }
  if (excelCount && !bulkWorkbookRows.length) { toast('表格还没有解析出有效记录', true); return; }
  if (!excelCount && !groupUploadFiles().length) { toast('请先选择文件', true); return; }
  const audioCount = bulkFiles.filter(f => f.kind === 'audio').length;
  if (!audioCount) { toast('请至少选择音频；没有音频的表格条目不会上传', true); return; }
  const btn = $('#bulk-submit');
  btn.disabled = true; btn.textContent = '上传中…';
  const fd = new FormData();
  fd.append('dialect', d);
  fd.append('project_code', String(code));
  fd.append('project_name', p.name);
  fd.append('category', p.cat);
  fd.append('file_meta', JSON.stringify(bulkFiles.map(f => ({
    name: f.name, size: f.size, kind: f.kind, key: f.key, sequence: f.sequence,
    relativePath: f.relativePath || '', project_code: f.project_code || 1,
    project_name: f.project_name || '', category: f.category || 'grammar',
    phonology_type: f.phonology_type || ''
  }))));
  bulkFiles.forEach(f => fd.append('files', f.file, f.name));
  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/materials/bulk');
  xhr.setRequestHeader('Authorization', 'Bearer ' + state.token);
  xhr.upload.onprogress = e => {
    if (e.lengthComputable) btn.textContent = '上传中… ' + Math.round(e.loaded / e.total * 100) + '%';
  };
  xhr.onload = () => {
    if (xhr.status >= 200 && xhr.status < 300) {
      let result = {};
      try { result = JSON.parse(xhr.responseText) || {}; } catch (e) {}
      const unmatched = Number(result.unmatched_audio || 0);
      const skipped = Number(result.skipped_no_audio || 0);
      toast('已建立 ' + (result.count || 0) + ' 条材料' +
        (skipped ? '，' + skipped + ' 条缺音频未上传' : '') +
        (unmatched ? '，' + unmatched + ' 段音频待整理' : ''));
      state.loaded = false;
      go(r.b ? '#/project/' + encodeURIComponent(d) + '/' + code : '#/dialect/' + encodeURIComponent(d));
      reload(true);
    } else {
      let msg = xhr.responseText;
      try { msg = JSON.parse(xhr.responseText).error || msg; } catch (e) {}
      toast('上传失败：' + msg, true);
      btn.disabled = false; btn.textContent = '重试保存';
    }
  };
  xhr.onerror = () => {
    toast('网络中断，上传失败（文件仍在本页，可重试）', true);
    btn.disabled = false; btn.textContent = '重试保存';
  };
  xhr.send(fd);
}

function doUpload() { submitBulk(); }

/* ---------- 编辑 / 删除 ---------- */
function editMaterial(m) {
  const input = (id, label, val, area) => '<div class="full"><label class="field-label">' + label + '</label>' +
    (area ? '<textarea id="' + id + '" rows="3">' + esc(val) + '</textarea>' : '<input id="' + id + '" type="text" value="' + esc(val) + '">') + '</div>';
  const phonologyEdit = m.category === 'phonology'
    ? '<div class="full"><label class="field-label">语音归类</label><select id="e-phonology">' +
      ['', '声母', '韵母', '声调'].map(v => '<option value="' + esc(v) + '" ' + ((m.phonology_type || '') === v ? 'selected' : '') + '>' + (v || '未归类') + '</option>').join('') +
      '</select></div>'
    : '';
  openModal('编辑材料', '<div class="form-grid">' +
    input('e-name', '条目名称', m.entry_name) +
    input('e-status', '审核状态（可输入：' + STATUSES.join(' / ') + '）', m.review_status) +
    input('e-text', '语料', m.corpus_text, true) +
    input('e-form', '方言说法', m.dialect_form, true) +
    input('e-ipa', '国际音标', m.ipa, true) +
    input('e-explanation', '说明', m.explanation, true) +
    phonologyEdit +
    input('e-speaker', '发音人', m.speaker) +
    input('e-source', '来源', m.source) +
    input('e-uploader', '上传人', m.uploader) + '</div>' +
    '<div class="actions"><button class="btn btn-primary" id="e-save">保存修改</button><button class="btn btn-ghost" data-close>取消</button></div>', root => {
    $('#e-save', root).onclick = async () => {
      const status = $('#e-status', root).value.trim();
      if (!STATUSES.includes(status)) { toast('审核状态请填写：' + STATUSES.join(' / '), true); return; }
      const phonologyEl = $('#e-phonology', root);
      try {
        await api('/api/materials/' + encodeURIComponent(m.id), {
          method: 'PATCH',
          body: JSON.stringify({
            entry_name: $('#e-name', root).value.trim(), review_status: status,
            corpus_text: $('#e-text', root).value.trim(), dialect_form: $('#e-form', root).value.trim(),
            ipa: $('#e-ipa', root).value.trim(), explanation: $('#e-explanation', root).value.trim(),
            phonology_type: phonologyEl ? phonologyEl.value : (m.phonology_type || ''),
            speaker: $('#e-speaker', root).value.trim(),
            source: $('#e-source', root).value.trim(), uploader: $('#e-uploader', root).value.trim()
          })
        });
        closeModal(); toast('已保存'); state.loaded = false; await reload(true);
      } catch (e) { toast('保存失败：' + e.message, true); }
    };
  });
}

function batchReviewMaterials(root) {
  const boxes = $$('[data-select]', root);
  const selectedIds = boxes.filter(el => el.checked).map(el => String(el.dataset.select));
  const ids = selectedIds.length ? selectedIds : boxes.map(el => String(el.dataset.select));
  if (!ids.length) { toast('当前没有可审核的材料', true); return; }
  const scope = selectedIds.length ? '已选 ' + ids.length + ' 条' : '当前显示的 ' + ids.length + ' 条';
  openModal('一键审核', '<p class="desc">确定将' + scope + '材料标记为「已审核」吗？</p>' +
    '<div class="actions"><button class="btn btn-primary" id="review-yes">确认审核</button><button class="btn btn-ghost" data-close>取消</button></div>', modalRoot => {
    $('#review-yes', modalRoot).onclick = async () => {
      try {
        const result = await api('/api/materials/bulk-review', {
          method: 'POST',
          body: JSON.stringify({ ids, status: '已审核' })
        });
        closeModal(); state.selectedIds.clear(); state.loaded = false; await reload(true);
        toast('已审核 ' + (result.updated || ids.length) + ' 条材料');
      } catch (e) { toast('审核失败：' + e.message, true); }
    };
  });
}

function batchDeleteMaterials(root) {
  const ids = $$('[data-select]:checked', root).map(el => String(el.dataset.select));
  if (!ids.length) { toast('请先勾选要删除的材料', true); return; }
  openModal('批量删除材料', '<p class="desc">确定删除已勾选的 ' + ids.length + ' 条材料吗？对应记录和已上传文件会一并删除，此操作不可撤销。</p>' +
    '<div class="actions"><button class="btn btn-danger" id="bd-yes">确认删除 ' + ids.length + ' 条</button><button class="btn btn-ghost" data-close>取消</button></div>', modalRoot => {
    $('#bd-yes', modalRoot).onclick = async () => {
      try {
        const result = await api('/api/materials/bulk-delete', {
          method: 'POST',
          body: JSON.stringify({ ids })
        });
        closeModal();
        state.selectedIds.clear();
        state.loaded = false;
        await reload(true);
        toast('已删除 ' + (result.deleted || ids.length) + ' 条材料');
      } catch (e) { toast('批量删除失败：' + e.message, true); }
    };
  });
}

function deleteMaterial(m) {
  openModal('删除材料', '<p class="desc">确定删除「' + esc(m.entry_name || '未命名条目') + '」及其记录吗？已上传的文件也会一并删除。</p>' +
    '<div class="actions"><button class="btn btn-danger" id="d-yes">确认删除</button><button class="btn btn-ghost" data-close>取消</button></div>', root => {
    $('#d-yes', root).onclick = async () => {
      try {
        await api('/api/materials/' + encodeURIComponent(m.id), { method: 'DELETE' });
        closeModal(); toast('已删除');
        go('#/project/' + encodeURIComponent(m.dialect) + '/' + m.project_code);
        state.loaded = false; await reload(true);
      } catch (e) { toast('删除失败：' + e.message, true); }
    };
  });
}

/* ---------- 全局上传入口：只选择一次归档位置 ---------- */
function showGlobalUpload() {
  if (!canEdit()) { toast('请先点右上角「管理入口」登录后再上传', true); showAuthModal(); return; }
  openModal('选择方言点',
    '<p class="desc">选择方言点后直接批量导入，调查项目按表格工作表自动归档。</p>' +
    '<div class="form-grid"><div class="full"><label class="field-label">方言点</label><select id="gu-dialect">' +
      DIALECTS.map(d => '<option>' + esc(d) + '</option>').join('') + '</select></div></div>' +
    '<div class="actions"><button class="btn btn-primary" id="gu-go">进入批量导入</button><button class="btn btn-ghost" data-close>取消</button></div>', root => {
      const d = $('#gu-dialect', root);
      d.value = state.lastDialect || DIALECTS[0];
      $('#gu-go', root).onclick = () => {
        const targetD = d.value;
        state.lastDialect = targetD;
        localStorage.setItem('corpus_last_dialect', targetD);
        closeModal();
        go('#/bulk/' + encodeURIComponent(targetD));
      };
    });
}

function refreshCatalog() {
  return loadSettings().then(() => {
    state.loaded = false;
    return reload(true);
  }).then(() => showCatalogModal());
}
function deleteCatalogDialect(name) {
  openModal('删除方言点', '<p class="desc">确定删除「' + esc(name) + '」吗？只有在该方言点下没有材料时才能删除。</p>' +
    '<div class="actions"><button class="btn btn-danger" id="catalog-del-yes">确认删除</button><button class="btn btn-ghost" data-close>取消</button></div>', root => {
    $('#catalog-del-yes', root).onclick = async () => {
      try {
        await api('/api/settings/dialects/' + encodeURIComponent(name), { method: 'DELETE' });
        closeModal(); await refreshCatalog(); toast('已删除方言点');
      } catch (e) { toast('删除失败：' + e.message, true); }
    };
  });
}
function deleteCatalogProject(code, name) {
  openModal('删除调查项目', '<p class="desc">确定删除「' + esc(name) + '」吗？只有在该项目下没有材料时才能删除。</p>' +
    '<div class="actions"><button class="btn btn-danger" id="catalog-del-yes">确认删除</button><button class="btn btn-ghost" data-close>取消</button></div>', root => {
    $('#catalog-del-yes', root).onclick = async () => {
      try {
        await api('/api/settings/projects/' + encodeURIComponent(String(code)), { method: 'DELETE' });
        closeModal(); await refreshCatalog(); toast('已删除调查项目');
      } catch (e) { toast('删除失败：' + e.message, true); }
    };
  });
}
function showCatalogModal() {
  if (!canEdit()) { showAuthModal(); return; }
  const dialectList = DIALECTS.map(d => '<span class="catalog-item"><span class="chip">' + esc(d) + '</span>' +
    '<button class="catalog-remove" data-remove-dialect="' + esc(d) + '" aria-label="删除方言点">删除</button></span>').join('');
  const projectList = PROJECTS.slice().sort((a, b) => Number(a.code) - Number(b.code)).map(p =>
    '<span class="catalog-item"><span class="chip ' + (p.cat === 'phonology' ? 'p' : 'g') + '">' + esc(projectOrderLabel(p)) + '</span>' +
    '<button class="catalog-remove" data-remove-project="' + esc(p.code) + '" aria-label="删除调查项目">删除</button></span>').join('');
  openModal('目录管理',
    '<p class="desc">添加或删除方言点、调查项目。目录顺序固定，上传时按项目序号统一归档。</p>' +
    '<div class="catalog-add"><div><label class="field-label">新增方言点</label><div class="inline-add">' +
      '<input id="cat-dialect" type="text" placeholder="例如：资源中峰"><button class="btn btn-primary btn-sm" id="cat-dialect-add">添加</button></div></div>' +
      '<div><label class="field-label">新增调查项目</label><div class="inline-add">' +
      '<input id="cat-project" type="text" placeholder="填写项目名称"><select id="cat-project-type"><option value="grammar">语法条目</option><option value="phonology">语音条目</option></select>' +
      '<button class="btn btn-primary btn-sm" id="cat-project-add">添加</button></div></div></div>' +
    '<div class="catalog-list"><div class="field-label">当前方言点</div><div class="chip-wrap">' + dialectList + '</div>' +
    '<div class="field-label" style="margin-top:18px">当前调查项目</div><div class="chip-wrap">' + projectList + '</div></div>' +
    '<div class="actions"><button class="btn btn-ghost" data-close>完成</button></div>', root => {
    $('#cat-dialect-add', root).onclick = async () => {
      const input = $('#cat-dialect', root), name = input.value.trim();
      if (!name) { toast('请填写方言点名称', true); return; }
      try {
        await api('/api/settings/dialects', { method: 'POST', body: JSON.stringify({ name }) });
        await refreshCatalog(); toast('已添加方言点');
      } catch (e) { toast('添加失败：' + e.message, true); }
    };
    $('#cat-project-add', root).onclick = async () => {
      const input = $('#cat-project', root), name = input.value.trim();
      if (!name) { toast('请填写调查项目名称', true); return; }
      try {
        await api('/api/settings/projects', { method: 'POST', body: JSON.stringify({ name, category: $('#cat-project-type', root).value }) });
        await refreshCatalog(); toast('已添加调查项目');
      } catch (e) { toast('添加失败：' + e.message, true); }
    };
    $$('[data-remove-dialect]', root).forEach(btn => btn.onclick = () => deleteCatalogDialect(btn.dataset.removeDialect));
    $$('[data-remove-project]', root).forEach(btn => btn.onclick = () => {
      const code = Number(btn.dataset.removeProject);
      const project = PROJECTS.find(p => Number(p.code) === code);
      deleteCatalogProject(code, project ? project.name : '');
    });
  });
}

/* ---------- 渲染总控 ---------- */
function render() {
  const r = route();
  let html = '';
  if (r.page === 'home') html = renderHome();
  else if (r.page === 'dialect') html = renderDialect(decodeURIComponent(r.a));
  else if (r.page === 'project') html = renderProject(decodeURIComponent(r.a), r.b);
  else if (r.page === 'material') html = renderMaterial(decodeURIComponent(r.a));
  else if (r.page === 'upload') html = renderUpload(decodeURIComponent(r.a), r.b);
  else if (r.page === 'bulk') html = renderBulk(decodeURIComponent(r.a), r.b);
  else if (r.page === 'search') html = renderSearch();
  else html = emptyPage('页面不存在');
  $('#main').innerHTML = html;
  const topSearch = $('#top-search');
  if (topSearch) topSearch.hidden = r.page === 'home';
  renderSidebar();
  bindPage(r);
  window.scrollTo({ top: 0 });
}
function bindHomeSearch(root) {
  const input = $('#home-search', root);
  if (!input) return;
  const clear = $('#home-search-clear', root);
  const run = () => {
    state.q = input.value;
    if (state.q.trim()) go('#/search');
  };
  input.onkeydown = e => { if (e.key === 'Enter') run(); };
  const goBtn = $('#home-search-go', root);
  if (goBtn) goBtn.onclick = run;
  if (clear) clear.onclick = () => {
    input.value = ''; state.q = ''; clear.hidden = true; render();
  };
  input.oninput = () => { if (clear) clear.hidden = !input.value; };
}

function bindPage(r) {
  const root = $('#main');
  if (r.page === 'home') bindHomeSearch(root);
  if (r.page === 'material') bindPlayer(root);
  // 行内播放按钮（列表页直接试听）
  $$('[data-play]', root).forEach(b => b.onclick = e => { e.preventDefault(); e.stopPropagation(); toggleInlinePlay(b.dataset.play); });
  $$('[data-del]', root).forEach(b => b.onclick = e => {
    e.preventDefault(); e.stopPropagation();
    const m = state.materials.find(x => String(x.id) === String(b.dataset.del));
    if (m) deleteMaterial(m);
  });
  $$('[data-select]', root).forEach(box => box.onchange = () => {
    const id = String(box.dataset.select);
    if (box.checked) state.selectedIds.add(id); else state.selectedIds.delete(id);
    const all = $('#select-all', root);
    if (all) {
      const boxes = $$('[data-select]', root);
      all.checked = boxes.length > 0 && boxes.every(x => x.checked);
      all.indeterminate = boxes.some(x => x.checked) && !all.checked;
    }
  });
  if (r.page === 'home') {
    const rt = $('#retry-load', root); if (rt) rt.onclick = () => reload(true);
  }
  if (r.page === 'dialect') {
    const saveSpeaker = $('#save-speaker', root);
    if (saveSpeaker) saveSpeaker.onclick = async () => {
      const value = $('#dialect-speaker', root).value.trim();
      try {
        const result = await api('/api/settings/speakers', {
          method: 'POST',
          body: JSON.stringify({ dialect: decodeURIComponent(r.a), speaker: value })
        });
        state.speakers = result.speakers || {};
        state.loaded = false; await reload(true);
        toast(value ? '发音人已保存' : '发音人已清空');
      } catch (e) { toast('保存失败：' + e.message, true); }
    };
  }
  if (r.page === 'project') {
    const byId = (id, fn) => { const el = $('#' + id, root); if (el) el.onclick = fn; };
    byId('go-bulk', () => canEdit() ? go('#/bulk/' + encodeURIComponent(r.a) + '/' + r.b) : showAuthModal());
    byId('empty-upload', () => canEdit() ? go('#/bulk/' + encodeURIComponent(r.a) + '/' + r.b) : showAuthModal());
    const fs = $('#f-status', root); if (fs) fs.onchange = () => { state.filters.status = fs.value; render(); };
    const fc = $('#f-cat', root); if (fc) fc.onchange = () => { state.filters.cat = fc.value; render(); };
    const fa = $('#f-audio', root); if (fa) fa.onclick = () => { state.filters.hasAudio = !state.filters.hasAudio; render(); };
    const ff = $('#f-from', root); if (ff) ff.onchange = () => { state.filters.from = ff.value; render(); };
    const ft = $('#f-to', root); if (ft) ft.onchange = () => { state.filters.to = ft.value; render(); };
    byId('f-clear', () => { state.filters = { cat: '', phonology: '', status: '', hasAudio: false, dialect: '', project: '', from: '', to: '' }; render(); });
    $$('[data-phonology]', root).forEach(btn => btn.onclick = () => { state.filters.phonology = btn.dataset.phonology || ''; render(); });
    byId('review-all', () => batchReviewMaterials(root));
    byId('batch-delete', () => batchDeleteMaterials(root));
    const selectAll = $('#select-all', root);
    if (selectAll) {
      const boxes = $$('[data-select]', root);
      selectAll.checked = boxes.length > 0 && boxes.every(x => x.checked);
      selectAll.indeterminate = boxes.some(x => x.checked) && !selectAll.checked;
      selectAll.onchange = () => {
      $$('[data-select]', root).forEach(box => {
        box.checked = selectAll.checked;
        const id = String(box.dataset.select);
        if (box.checked) state.selectedIds.add(id); else state.selectedIds.delete(id);
        });
        selectAll.indeterminate = false;
      };
    }
  }
  if (r.page === 'search') {
    const bind = (id, key) => { const el = $('#' + id, root); if (el) el.onchange = () => { state.filters[key] = el.value; render(); }; };
    bind('s-dialect', 'dialect'); bind('s-project', 'project'); bind('s-status', 'status');
    const sa = $('#s-audio', root); if (sa) sa.onclick = () => { state.filters.hasAudio = !state.filters.hasAudio; render(); };
  }
  if (r.page === 'material') {
    const id = decodeURIComponent(r.a);
    const m = state.materials.find(x => String(x.id) === id);
    if (m) {
      const ed = $('#edit-mat', root); if (ed) ed.onclick = () => editMaterial(m);
      const dl = $('#del-mat', root); if (dl) dl.onclick = () => deleteMaterial(m);
    }
  }
  if (r.page === 'bulk' || r.page === 'upload') {
    const byId = (id, fn) => { const el = $('#' + id, root); if (el) el.onclick = fn; };
    byId('need-login', showAuthModal);
    byId('bulk-cancel', () => go(r.b ? '#/project/' + encodeURIComponent(r.a) + '/' + r.b : '#/dialect/' + encodeURIComponent(r.a)));
    byId('bulk-change', showGlobalUpload);
    byId('bulk-clear', clearBulkFiles);
    byId('bulk-submit', submitBulk);
    const dz = $('#bulk-drop', root), fi = $('#bulk-file-input', root), folderInput = $('#bulk-folder-input', root);
    const folderBtn = $('#bulk-folder-btn', root);
    if (folderBtn && folderInput) {
      folderBtn.onclick = () => folderInput.click();
      folderInput.onchange = () => { addBulkFiles(folderInput.files); folderInput.value = ''; };
    }
    if (dz && fi) {
      dz.onclick = () => fi.click();
      fi.onchange = () => { addBulkFiles(fi.files); fi.value = ''; };
      ['dragenter', 'dragover'].forEach(t => dz.addEventListener(t, e => { e.preventDefault(); e.stopPropagation(); dz.classList.add('drag'); }));
      ['dragleave', 'drop'].forEach(t => dz.addEventListener(t, e => { e.preventDefault(); e.stopPropagation(); dz.classList.remove('drag'); }));
      dz.addEventListener('drop', async e => {
        if (!e.dataTransfer) return;
        const dropped = await filesFromDataTransfer(e.dataTransfer);
        if (dropped.length) addBulkFiles(dropped);
      });
    }
    renderBulkFileList();
    renderBulkPreview();
  }
}

/* ---------- 初始化 ---------- */
function wireGlobal() {
  $('#menu-toggle').onclick = () => { $('#sidebar').classList.add('open'); $('#scrim').hidden = false; };
  $('#sidebar-close').onclick = closeSidebar;
  $('#scrim').onclick = closeSidebar;
  $('#auth-btn').onclick = showAuthModal;
  $('#manage-catalog').onclick = showCatalogModal;
  $('#global-upload').onclick = showGlobalUpload;
  $('#refresh-btn').onclick = () => reload(true);
  const noteEl = $('#top-note-text');
  if (noteEl) {
    const notes = ['乡音有痕 · 让每一声都被记住', '田野有路 · 方言有声', '听见地方 · 留住时间', '一句乡音 · 一方水土'];
    let noteIndex = 0;
    setInterval(() => {
      noteIndex = (noteIndex + 1) % notes.length;
      noteEl.textContent = notes[noteIndex];
    }, 4200);
  }
  const si = $('#global-search');
  si.value = state.q;
  $('#search-clear').hidden = !state.q;
  let timer;
  si.oninput = () => {
    clearTimeout(timer);
    $('#search-clear').hidden = !si.value;
    timer = setTimeout(() => {
      state.q = si.value;
      if (state.q.trim()) { if (route().page !== 'search') go('#/search'); else render(); }
    }, 260);
  };
  si.onkeydown = e => { if (e.key === 'Enter') { clearTimeout(timer); state.q = si.value; go('#/search'); } };
  $('#search-clear').onclick = () => { si.value = ''; state.q = ''; $('#search-clear').hidden = true; go('#/'); };
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => e.preventDefault());
  window.addEventListener('hashchange', () => { closeSidebar(); render(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeModal(); closeSidebar(); } });
}
async function startApp() {
  wireGlobal();
  updateAuthButton();
  try { await loadSettings(); } catch (e) { /* 使用内置目录 */ }
  render();
  await reload(false);
  await restoreSession();
  updateAuthButton();
  render();
}
startApp();
