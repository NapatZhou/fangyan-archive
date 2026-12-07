/* ============================================================
   方言档案馆 · 前端主程序
   数据全部通过 Supabase REST API 读写；localStorage 只保存
   「连接参数 / 登录令牌 / 界面位置」，绝不保存语料本身。
   ============================================================ */
'use strict';

/* ---------- 常量：10 个方言点 ---------- */
const DIALECTS = ['两江', '义宁', '葡萄', '兴安', '永福', '雁山', '秀水', '观音阁', '全州', '钟山'];

/* ---------- 常量：22 个调查项目（19 语法 + 3 语音） ---------- */
const PROJECTS = [
  { code: 1,  name: '构词 · 构词生动形式', cat: 'grammar' },
  { code: 2,  name: '名词复数',           cat: 'grammar' },
  { code: 3,  name: '重叠',               cat: 'grammar' },
  { code: 4,  name: '代词',               cat: 'grammar' },
  { code: 5,  name: '数量名结构',         cat: 'grammar' },
  { code: 6,  name: '定名结构',           cat: 'grammar' },
  { code: 7,  name: '状语性成分',         cat: 'grammar' },
  { code: 8,  name: '趋向动补结构',       cat: 'grammar' },
  { code: 9,  name: '介词与连词',         cat: 'grammar' },
  { code: 10, name: '处置被动致使',       cat: 'grammar' },
  { code: 11, name: '双及物结构',         cat: 'grammar' },
  { code: 12, name: '连动结构',           cat: 'grammar' },
  { code: 13, name: '处所存现领有判断',   cat: 'grammar' },
  { code: 14, name: '语序与话题',         cat: 'grammar' },
  { code: 15, name: '复杂句与复合句',     cat: 'grammar' },
  { code: 16, name: '疑问否定',           cat: 'grammar' },
  { code: 17, name: '祈使感叹',           cat: 'grammar' },
  { code: 18, name: '时体 · 情态语气',    cat: 'grammar' },
  { code: 19, name: '反身相互 · 比较比拟', cat: 'grammar' },
  { code: 20, name: '声母',               cat: 'phonology' },
  { code: 21, name: '韵母',               cat: 'phonology' },
  { code: 22, name: '声调',               cat: 'phonology' }
];
const PROJ_MAP = Object.fromEntries(PROJECTS.map(p => [p.code, p]));
const STATUSES = ['待整理', '待审核', '已审核', '需修改', '已完成'];
const STATUS_CLASS = { '待整理': 's0', '待审核': 's1', '已审核': 's2', '需修改': 's3', '已完成': 's4' };

const AUDIO_EXT  = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'amr'];
const OTHER_EXT  = ['mp4', 'mov', 'webm', 'doc', 'docx', 'pdf', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'eaf', 'textgrid', 'txtb'];
const ALLOWED_EXT = AUDIO_EXT.concat(OTHER_EXT);
const MAX_BYTES = 50 * 1024 * 1024;

/* ---------- 配置 ---------- */
let cfg = Object.assign({}, window.CORPUS_CONFIG || {});
try {
  const local = JSON.parse(localStorage.getItem('corpus_cloud_cfg') || 'null');
  if (local && local.supabaseUrl && local.supabaseAnonKey) cfg = Object.assign(cfg, local);
} catch (e) { /* 忽略损坏的本机配置 */ }

const state = {
  materials: [], loading: false, error: '', loaded: false,
  q: '', filters: { cat: '', status: '', hasAudio: false, dialect: '', project: '', from: '', to: '' },
  token: localStorage.getItem('corpus_token') || '',
  user: '', demo: sessionStorage.getItem('corpus_demo') === '1',
  currentTracks: [], lastDialect: localStorage.getItem('corpus_last_dialect') || '',
  lastProject: localStorage.getItem('corpus_last_project') || ''
};

/* ---------- 小工具 ---------- */
const $  = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ext = name => String(name || '').split('.').pop().toLowerCase();
const safeName = s => String(s || '').replace(/[\\/:*?"<>|\r\n\t]/g, '_').slice(0, 60).trim() || '未命名';
const fmtSize = n => n == null ? '—' : (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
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
let toastTimer;
function toast(msg, bad) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.toggle('bad', !!bad);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}
function fileNames(m) {
  const out = [];
  ['audio', 'attachments'].forEach(k => {
    try {
      const arr = typeof m[k] === 'string' ? JSON.parse(m[k] || '[]') : (m[k] || []);
      arr.forEach(f => out.push(f.name || f.path || ''));
    } catch (e) { /* 忽略单条损坏的文件记录 */ }
  });
  return out;
}
function filesOf(m, key) {
  try {
    const v = m[key];
    return typeof v === 'string' ? JSON.parse(v || '[]') : (Array.isArray(v) ? v : []);
  } catch (e) { return []; }
}
function setSync(text, cls) {
  const el = $('#sync-state');
  if (el) { el.textContent = text; el.className = 'sync-state ' + (cls || ''); }
}

/* ---------- 云端访问层（纯 fetch / XHR，无外部依赖） ---------- */
const Cloud = {
  base() { return String(cfg.supabaseUrl || '').replace(/\/+$/, ''); },
  ready() { return !!(cfg.supabaseUrl && cfg.supabaseAnonKey) && !state.demo; },
  headers(extra) {
    const h = Object.assign({ 'apikey': cfg.supabaseAnonKey || '' }, extra || {});
    if (state.token) h.Authorization = 'Bearer ' + state.token;
    return h;
  },
  async req(path, opts) {
    if (!this.ready()) throw new Error('尚未连接云端');
    const res = await fetch(this.base() + path, opts);
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
    if (!res.ok) {
      const msg = (data && (data.message || data.msg || data.error_description)) || ('请求失败 (' + res.status + ')');
      const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
      err.status = res.status;
      throw err;
    }
    return data;
  },
  publicUrl(bucket, path) {
    return this.base() + '/storage/v1/object/public/' + bucket + '/' + String(path).split('/').map(encodeURIComponent).join('/');
  }
};

async function fetchMaterials(force) {
  if (state.demo) { state.materials = DEMO_MATERIALS.slice(); state.loaded = true; return state.materials; }
  if (!Cloud.ready()) throw new Error('尚未连接云端');
  if (state.loaded && !force) return state.materials;
  const rows = await Cloud.req('/rest/v1/materials?select=*&order=created_at.desc&limit=5000', { headers: Cloud.headers() });
  state.materials = Array.isArray(rows) ? rows : [];
  state.loaded = true;
  return state.materials;
}
async function reload(force) {
  state.loading = true; state.error = '';
  renderSidebar();
  try {
    await fetchMaterials(!!force);
    setSync(state.demo ? '演示数据 · 未连接云端' : '云端已连接 · ' + state.materials.length + ' 条', state.demo ? '' : 'ok');
    render();
  } catch (e) {
    state.error = e.message || '加载失败';
    setSync('云端连接失败', 'err');
    render();
    toast('读取失败：' + state.error, true);
  } finally { state.loading = false; }
}

/* ---------- 登录 ---------- */
async function restoreSession() {
  if (!state.token || state.demo) return;
  try {
    const u = await Cloud.req('/auth/v1/user', { headers: Cloud.headers() });
    state.user = u.email || String(u.id || '').slice(0, 8);
  } catch (e) {
    state.token = ''; state.user = '';
    localStorage.removeItem('corpus_token');
  }
}
function showAuthModal() {
  if (state.demo) { toast('演示模式不提供登录'); return; }
  if (!Cloud.ready()) { toast('请先连接云端', true); return; }
  if (state.user) {
    openModal('管理会话', '<p class="desc">当前以 <b>' + esc(state.user) + '</b> 登录，可上传、编辑与修改状态。专家阅读链接无需登录。</p>' +
      '<div class="actions"><button class="btn btn-danger" id="do-logout">退出登录</button><button class="btn btn-primary" data-close>关闭</button></div>', root => {
      $('#do-logout', root).onclick = () => {
        state.token = ''; state.user = '';
        localStorage.removeItem('corpus_token');
        closeModal(); updateAuthButton(); render();
        toast('已退出管理会话');
      };
    });
    return;
  }
  openModal('管理入口', '<p class="desc">上传与编辑需要登录。审核专家无需登录，直接用阅读链接即可查看与试听。</p>' +
    '<div class="form-grid"><div class="full"><label class="field-label">邮箱</label><input id="lg-email" type="text" autocomplete="username" placeholder="teacher@example.com"></div>' +
    '<div class="full"><label class="field-label">密码</label><input id="lg-pass" type="password" autocomplete="current-password"></div></div>' +
    '<p class="hint" style="margin-top:12px">账号由项目负责人在 Supabase 控制台创建；没有账号请联系负责人。</p>' +
    '<div class="actions"><button class="btn btn-primary" id="do-login">登录</button><button class="btn btn-ghost" data-close>取消</button></div>', root => {
    $('#do-login', root).onclick = async () => {
      const email = $('#lg-email', root).value.trim(), password = $('#lg-pass', root).value;
      if (!email || !password) { toast('请填写邮箱和密码', true); return; }
      const btn = $('#do-login', root); btn.disabled = true; btn.textContent = '登录中…';
      try {
        const r = await Cloud.req('/auth/v1/token?grant_type=password', {
          method: 'POST',
          headers: { 'apikey': cfg.supabaseAnonKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password })
        });
        state.token = r.access_token;
        state.user = (r.user && r.user.email) || email;
        localStorage.setItem('corpus_token', state.token);
        closeModal(); updateAuthButton(); render();
        toast('已登录管理会话');
      } catch (e) {
        toast('登录失败：' + e.message, true);
        btn.disabled = false; btn.textContent = '登录';
      }
    };
  });
}
function updateAuthButton() {
  const b = $('#auth-btn');
  if (b) { b.textContent = state.user ? '已登录 · ' + state.user.slice(0, 12) : '管理入口'; b.classList.toggle('logged', !!state.user); }
}
function canEdit() { return !!state.user || state.demo; }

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
function statsFor(dialect) {
  const list = dialect ? state.materials.filter(m => m.dialect === dialect) : state.materials;
  const withAudio = list.filter(m => playCount(m) > 0).length;
  const done = list.filter(m => m.review_status === '已审核' || m.review_status === '已完成').length;
  const projects = new Set(list.filter(m => PROJ_MAP[m.project_code]).map(m => m.dialect + '#' + m.project_code)).size;
  return { total: list.length, audio: withAudio, done: done, projects: projects,
           pct: list.length ? Math.round(done / list.length * 100) : 0 };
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
    const active = route().a === d || route().page === 'dialect' && route().a === d;
    return '<a class="dlink' + (active ? ' active' : '') + '" href="#/dialect/' + encodeURIComponent(d) + '">' +
      '<span class="idx">' + String(i + 1).padStart(2, '0') + '</span>' +
      '<span class="dname">' + esc(d) + '</span>' +
      '<span class="dmeta">' + (s.total ? s.total + ' 条' : '') + '</span></a>';
  }).join('');
}

/* ---------- 页面：首页 ---------- */
function renderHome() {
  const s = statsFor('');
  const audioTotal = state.materials.reduce((n, m) => n + playCount(m), 0);
  const last = state.lastDialect
    ? '<p class="hint">上次浏览：<a href="#/dialect/' + encodeURIComponent(state.lastDialect) + '" style="color:var(--teal)">' + esc(state.lastDialect) + '</a>' +
      (state.lastProject ? ' · <a href="#/project/' + encodeURIComponent(state.lastDialect) + '/' + state.lastProject + '" style="color:var(--teal)">第 ' + state.lastProject + ' 项</a>' : '') + '</p>'
    : '';
  const banner = state.demo
    ? '<div class="no-audio" style="text-align:left;margin-bottom:18px">当前为<b>演示数据（仅存于本次会话）</b>，尚未连接云端，上传内容不会共享给他人。<button class="btn btn-sm btn-primary" id="config-cloud" style="margin-left:10px">连接云端</button></div>'
    : (state.error ? '<div class="player-err">' + esc(state.error) + '<button class="btn btn-sm" id="retry-load">重试</button></div>' : '');
  return '<div class="page-head"><p class="eyebrow">Corpus Archive · 桂北与桂东方言</p>' +
    '<h1>方言档案馆</h1><div class="rule"></div>' +
    '<p class="sub">10 个方言点 · 每点 22 个调查项目。文字、国际音标与录音按条对应归档，打开网址即可检索与在线试听。</p></div>' +
    banner +
    '<div class="stat-row stat-three">' +
      stat(s.total, '语料条目') + stat(audioTotal, '录音段数') + stat(s.projects, '已建档项目') +
    '</div>' + last +
    '<div class="sec-title"><span class="num">壹 · 拾</span><h2>方言点</h2><span class="line"></span><span class="badge">点击任一方言点进入 22 项调查</span></div>' +
    '<div class="grid-dialects">' + DIALECTS.map((d, i) => {
      const x = statsFor(d);
      return '<a class="dcard" href="#/dialect/' + encodeURIComponent(d) + '" style="animation-delay:' + (i * 25) + 'ms">' +
        '<div class="top"><div><span class="num">NO. ' + String(i + 1).padStart(2, '0') + '</span><h3>' + esc(d) + '</h3></div><span class="stamp">档案</span></div>' +
        '<div class="figures"><div><b>' + x.total + '</b>语料条目</div><div><b>' + x.projects + '</b>建档项目</div><div><b>' + x.audio + '</b>录音</div></div>' +
        '<div class="dcard-go">进入方言点 →</div></a>';
    }).join('') + '</div>';
}
function stat(n, l) { return '<div class="stat"><div class="n">' + esc(n) + '</div><div class="l">' + esc(l) + '</div></div>'; }

/* ---------- 页面：方言点 ---------- */
function renderDialect(d) {
  if (!DIALECTS.includes(d)) return emptyPage('未找到该方言点');
  state.lastDialect = d; localStorage.setItem('corpus_last_dialect', d);
  const s = statsFor(d);
  const list = state.materials.filter(m => m.dialect === d);
  const group = cat => {
    const ps = PROJECTS.filter(p => p.cat === cat);
    return ps.map((p, i) => {
      const items = list.filter(m => Number(m.project_code) === p.code);
      const withAudio = items.filter(m => playCount(m) > 0).length;
      return '<a class="pcard' + (cat === 'phonology' ? ' phon' : '') + '" href="#/project/' + encodeURIComponent(d) + '/' + p.code + '" style="animation-delay:' + (i * 18) + 'ms">' +
        '<div class="row"><span class="code">' + String(p.code).padStart(2, '0') + '</span><span class="chip ' + (cat === 'grammar' ? 'g' : 'p') + '">' + (cat === 'grammar' ? '语法条目' : '语音条目') + '</span></div>' +
        '<h3>' + esc(p.name) + '</h3>' +
        '<div class="foot"><span>' + items.length + ' 条材料 · ' + withAudio + ' 段录音</span><span>进入 →</span></div></a>';
    }).join('');
  };
  return '<div class="crumbs"><a href="#/">首页</a><span>›</span>' + esc(d) + '</div>' +
    '<div class="page-head"><p class="eyebrow">Dialect Point</p><h1>' + esc(d) + '</h1><div class="rule"></div>' +
    '<p class="sub">共 22 个调查项目：语法条目 19 项，语音条目 3 项。</p></div>' +
    '<div class="stat-row stat-three">' + stat(s.total, '本点语料') + stat(s.projects, '已建档项目') + stat(s.audio, '录音段数') + '</div>' +
    '<div class="sec-title"><span class="num">Ⅰ</span><h2>语法条目</h2><span class="line"></span><span class="badge">19 项</span></div>' +
    '<div class="grid-projects">' + group('grammar') + '</div>' +
    '<div class="sec-title"><span class="num">Ⅱ</span><h2>语音条目</h2><span class="line"></span><span class="badge">3 项 · 声韵调</span></div>' +
    '<div class="grid-projects">' + group('phonology') + '</div>';
}

/* ---------- 页面：项目（材料列表） ---------- */
function renderProject(d, codeStr) {
  const code = Number(codeStr), p = PROJ_MAP[code];
  if (!DIALECTS.includes(d) || !p) return emptyPage('未找到该项目');
  state.lastDialect = d; state.lastProject = String(code);
  localStorage.setItem('corpus_last_dialect', d);
  localStorage.setItem('corpus_last_project', String(code));
  const list = state.materials.filter(m => m.dialect === d && Number(m.project_code) === code);
  const f = state.filters;
  const shown = list.filter(m => {
    if (f.status && m.review_status !== f.status) return false;
    if (f.cat && m.category !== f.cat) return false;
    if (f.hasAudio && playCount(m) === 0) return false;
    if (f.from && String(m.created_at || '').slice(0, 10) < f.from) return false;
    if (f.to && String(m.created_at || '').slice(0, 10) > f.to) return false;
    return true;
  });
  const head = '<div class="crumbs"><a href="#/">首页</a><span>›</span><a href="#/dialect/' + encodeURIComponent(d) + '">' + esc(d) + '</a><span>›</span>第 ' + code + ' 项</div>' +
    '<div class="page-head"><div style="display:flex;justify-content:space-between;align-items:flex-end;gap:14px;flex-wrap:wrap">' +
    '<div><p class="eyebrow">' + (p.cat === 'grammar' ? 'Grammar Item' : 'Phonology Item') + ' · NO. ' + String(code).padStart(2, '0') + '</p>' +
    '<h1>' + esc(p.name) + '</h1><div class="rule"></div><p class="sub">' + esc(d) + ' · 共 ' + list.length + ' 条材料，' + list.reduce((n, m) => n + playCount(m), 0) + ' 段录音</p></div>' +
    '<button class="btn btn-primary" id="go-upload" ' + (canEdit() ? '' : 'title="请从管理入口登录"') + '>＋ 上传材料</button></div></div>';
  const toolbar = '<div class="toolbar">' +
    '<select class="filter-select" id="f-status"><option value="">全部状态</option>' + STATUSES.map(x => '<option ' + (f.status === x ? 'selected' : '') + '>' + x + '</option>').join('') + '</select>' +
    '<select class="filter-select" id="f-cat"><option value="">语法 / 语音</option><option value="grammar" ' + (f.cat === 'grammar' ? 'selected' : '') + '>只看语法条目</option><option value="phonology" ' + (f.cat === 'phonology' ? 'selected' : '') + '>只看语音条目</option></select>' +
    '<button class="chip-toggle ' + (f.hasAudio ? 'on' : '') + '" id="f-audio">只看有音频</button>' +
    '<input class="filter-input" type="date" id="f-from" value="' + esc(f.from) + '" aria-label="起始日期">' +
    '<span class="hint">至</span>' +
    '<input class="filter-input" type="date" id="f-to" value="' + esc(f.to) + '" aria-label="结束日期">' +
    (f.status || f.cat || f.hasAudio || f.from || f.to ? '<button class="btn btn-sm btn-ghost" id="f-clear">清除筛选</button>' : '') +
    '</div>';
  const body = shown.length
    ? '<div class="mlist">' + shown.map((m, i) => materialRow(m, i)).join('') + '</div>'
    : '<div class="empty"><div class="stamp">空</div><h3>' + (list.length ? '没有符合条件的材料' : '这一项还没有材料') + '</h3>' +
      '<p>' + (list.length ? '换个筛选条件试试' : '材料上传后会出现在这里') + '</p>' +
      (canEdit() ? '<button class="btn btn-primary" id="empty-upload">上传第一份材料</button>' : '') + '</div>';
  return head + toolbar + body;
}
function materialRow(m, i) {
  const p = PROJ_MAP[m.project_code];
  const audios = filesOf(m, 'audio');
  const seconds = audios.reduce((n, f) => n + (Number(f.duration) || 0), 0);
  const summary = (m.corpus_text || m.entry_name || '').replace(/\s+/g, ' ').slice(0, 60);
  const ipa = m.ipa ? ' · ' + String(m.ipa).slice(0, 30) : '';
  return '<a class="mrow ' + (m.category === 'phonology' ? 'phon' : '') + '" href="#/material/' + encodeURIComponent(m.id) + '" style="animation-delay:' + Math.min(i * 20, 300) + 'ms">' +
    '<span class="thumb">' + (m.category === 'phonology' ? '声' : '文') + '</span>' +
    '<span class="body"><h4>' + esc(m.entry_name || '未命名条目') + (m.machine_draft ? '<span class="tag">机器草稿</span>' : '') + '</h4>' +
    '<p>' + esc((m.dialect || '') + ' · ' + (p ? p.name : '第 ' + m.project_code + ' 项') + ' · ' + summary + ipa) + '</p></span>' +
    '<span class="side"><span>' + (audios.length ? '♪ ' + audios.length + ' 段 · ' + fmtTime(seconds) : '无录音') + '</span>' +
    '<span>' + fmtDate(m.created_at) + '</span>' +
    '<span class="status ' + (STATUS_CLASS[m.review_status] || 's0') + '">' + esc(m.review_status || '待审核') + '</span></span></a>';
}

/* ---------- 页面：搜索 ---------- */
function renderSearch() {
  const q = state.q.trim();
  let list = state.materials;
  if (q) {
    const low = q.toLowerCase();
    list = list.filter(m => [m.dialect, m.project_name, m.entry_name, m.corpus_text, m.ipa, m.speaker, m.uploader, m.notes]
      .concat(fileNames(m)).join(' ').toLowerCase().includes(low));
  }
  const f = state.filters;
  if (f.dialect) list = list.filter(m => m.dialect === f.dialect);
  if (f.project) list = list.filter(m => String(m.project_code) === f.project);
  if (f.cat) list = list.filter(m => m.category === f.cat);
  if (f.status) list = list.filter(m => m.review_status === f.status);
  if (f.hasAudio) list = list.filter(m => playCount(m) > 0);
  return '<div class="page-head"><p class="eyebrow">Search</p><h1>检索结果</h1><div class="rule"></div>' +
    '<p class="sub">' + (q ? '关键词「' + esc(q) + '」' : '显示全部材料') + ' · 找到 ' + list.length + ' 条</p></div>' +
    '<div class="toolbar">' +
      '<select class="filter-select" id="s-dialect"><option value="">全部方言点</option>' + DIALECTS.map(d => '<option ' + (f.dialect === d ? 'selected' : '') + '>' + esc(d) + '</option>').join('') + '</select>' +
      '<select class="filter-select" id="s-project"><option value="">全部调查项目</option>' + PROJECTS.map(p => '<option value="' + p.code + '" ' + (f.project === String(p.code) ? 'selected' : '') + '>第 ' + p.code + ' 项 · ' + esc(p.name) + '</option>').join('') + '</select>' +
      '<select class="filter-select" id="s-cat"><option value="">语法 / 语音</option><option value="grammar" ' + (f.cat === 'grammar' ? 'selected' : '') + '>只看语法条目</option><option value="phonology" ' + (f.cat === 'phonology' ? 'selected' : '') + '>只看语音条目</option></select>' +
      '<select class="filter-select" id="s-status"><option value="">全部状态</option>' + STATUSES.map(x => '<option ' + (f.status === x ? 'selected' : '') + '>' + x + '</option>').join('') + '</select>' +
      '<button class="chip-toggle ' + (f.hasAudio ? 'on' : '') + '" id="s-audio">只看有音频</button>' +
    '</div>' +
    (list.length ? '<div class="mlist">' + list.map((m, i) => materialRow(m, i)).join('') + '</div>' :
      '<div class="empty"><div class="stamp">寻</div><h3>没有找到相关材料</h3><p>试试更短的关键词，或清除筛选条件</p></div>');
}

/* ---------- 播放器 ---------- */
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
    '<audio preload="metadata">' + tracks.map((t, i) => '<source src="' + esc(t.url) + '" type="' + esc(mimeOf(t.name)) + '"' + (i ? ' disabled' : '') + '>').join('') + '</audio>' +
    list + '<div class="player-err" hidden><span>录音加载失败，请检查网络后重试。</span><button class="btn btn-sm" data-retry>重试</button></div>' +
    '</div>';
}
function mimeOf(name) {
  const e = ext(name);
  return ({ mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', amr: 'audio/amr' })[e] || 'audio/mpeg';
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
    audio.src = tracks[i].url;
    audio.load();
    audio.volume = Number(vol.value);
    ptrack.textContent = '第 ' + (i + 1) + ' / ' + tracks.length + ' 段';
    play.textContent = '▶';
    errBox.hidden = true;
    $$('[data-track]', p).forEach((b, n) => b.classList.toggle('on', n === i));
  };
  play.onclick = async () => {
    errBox.hidden = true;
    if (audio.paused) {
      try { await audio.play(); } catch (e) { showErr(); }
    } else audio.pause();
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
  // 预读元数据，不预下载整段音频
  audio.src = tracks[0].url;
  audio.load();
}

/* ---------- 页面：材料详情 ---------- */
function renderMaterial(id) {
  const m = state.materials.find(x => String(x.id) === String(id));
  if (!m) return '<div class="crumbs"><a href="#/">首页</a></div>' + emptyPage('材料不存在或尚未加载');
  const p = PROJ_MAP[m.project_code];
  const audios = filesOf(m, 'audio').map(f => Object.assign({}, f, { url: f.url || Cloud.publicUrl('audio', f.path) }));
  const atts = filesOf(m, 'attachments').map(f => Object.assign({}, f, { url: f.url || Cloud.publicUrl('attachments', f.path) }));
  state.currentTracks = audios;
  const kv = (k, v) => '<div class="kv"><dt>' + k + '</dt><dd>' + (v || '—') + '</dd></div>';
  const editBtn = canEdit() ? '<button class="btn btn-sm" id="edit-mat">编辑</button><button class="btn btn-sm btn-danger" id="del-mat">删除</button>' : '';
  return '<div class="crumbs"><a href="#/">首页</a><span>›</span><a href="#/dialect/' + encodeURIComponent(m.dialect) + '">' + esc(m.dialect) + '</a><span>›</span>' +
    '<a href="#/project/' + encodeURIComponent(m.dialect) + '/' + m.project_code + '">' + esc(p ? p.name : '第 ' + m.project_code + ' 项') + '</a><span>›</span>材料</div>' +
    '<div class="detail"><div class="detail-head">' +
      '<div class="meta"><span class="chip ' + (m.category === 'phonology' ? 'p' : 'g') + '">' + (m.category === 'phonology' ? '语音条目' : '语法条目') + '</span>' +
      '<span class="status ' + (STATUS_CLASS[m.review_status] || 's0') + '">' + esc(m.review_status || '待审核') + '</span>' +
      '<span>第 ' + m.project_code + ' 项 · ' + esc(p ? p.name : '') + '</span><span>· ' + fmtDate(m.created_at) + '</span></div>' +
      '<h2>' + esc(m.entry_name || '未命名条目') + '</h2></div>' +
    '<div class="detail-grid"><div class="detail-main">' +
      playerHTML(audios) +
      '<div class="field"><div class="lbl">语料文字</div><div class="val">' + (m.corpus_text ? esc(m.corpus_text) : '<span class="pending">待补充</span>') + '</div></div>' +
      '<div class="field"><div class="lbl">国际音标 ' + (m.machine_draft ? '<span class="tag">机器草稿，需人工复核</span>' : '') + '</div>' +
        (m.ipa ? '<div class="val ipa">' + esc(m.ipa) + '</div>' : '<div class="pending">待标注</div>') + '</div>' +
      (canEdit() && cfg.aiEndpoint ? '<button class="btn btn-sm" id="ai-ipa">生成音标草稿</button>' : '') +
      '<div class="field" style="margin-top:22px"><div class="lbl">备注</div><div class="val">' + (m.notes ? esc(m.notes) : '<span class="pending">无</span>') + '</div></div>' +
    '</div><div class="detail-side">' +
      '<div class="lbl" style="font-size:11px;letter-spacing:2px;color:var(--gold);margin-bottom:12px">档案信息</div>' +
      kv('方言点', esc(m.dialect)) + kv('调查项目', esc(p ? p.name : m.project_code)) +
      kv('发音人', esc(m.speaker)) + kv('来源', esc(m.source)) +
      kv('上传人', esc(m.uploader)) + kv('上传时间', esc(m.created_at ? new Date(m.created_at).toLocaleString('zh-CN') : '')) +
      '<div class="lbl" style="font-size:11px;letter-spacing:2px;color:var(--gold);margin:20px 0 10px">附件 · ' + atts.length + '</div>' +
      (atts.length ? '<div class="file-links">' + atts.map(f => '<a class="file-link" href="' + esc(f.url) + '" target="_blank" rel="noopener">' +
        '<span>' + esc(f.name || '附件') + '</span><small>' + esc(fmtSize(f.size)) + '</small></a>').join('') + '</div>' : '<p class="hint">暂无附件</p>') +
      (canEdit() ? '<div style="margin-top:22px;display:flex;gap:8px;flex-wrap:wrap">' + editBtn + '</div>' : '') +
    '</div></div></div>';
}

/* ---------- 空状态 ---------- */
function emptyPage(msg) {
  return '<div class="empty"><div class="stamp">空</div><h3>' + esc(msg) + '</h3><p>请从左侧目录选择一个方言点</p><a class="btn btn-primary" href="#/">返回首页</a></div>';
}

/* ---------- 上传页 ---------- */
let uploadFiles = [];
function renderUpload(d, codeStr) {
  const code = Number(codeStr), p = PROJ_MAP[code];
  if (!DIALECTS.includes(d) || !p) return emptyPage('未找到该项目');
  if (!canEdit()) return '<div class="empty"><div class="stamp">权</div><h3>需要管理权限</h3><p>请从右上角「管理入口」登录后上传</p><button class="btn btn-primary" id="need-login">登录</button></div>';
  uploadFiles = [];
  return '<div class="crumbs"><a href="#/">首页</a><span>›</span><a href="#/dialect/' + encodeURIComponent(d) + '">' + esc(d) + '</a><span>›</span>' +
    '<a href="#/project/' + encodeURIComponent(d) + '/' + code + '">' + esc(p.name) + '</a><span>›</span>上传</div>' +
    '<div class="page-head"><p class="eyebrow">New Entry</p><h1>上传材料</h1><div class="rule"></div><p class="sub">文字、国际音标、录音与备注将保存在同一条记录中。</p></div>' +
    '<div class="upload-card"><div class="form-grid">' +
      fld('方言点', '<select id="u-dialect">' + DIALECTS.map(x => '<option ' + (x === d ? 'selected' : '') + '>' + esc(x) + '</option>').join('') + '</select>') +
      fld('调查项目', '<select id="u-project">' + PROJECTS.map(x => '<option value="' + x.code + '" ' + (x.code === code ? 'selected' : '') + '>第 ' + x.code + ' 项 · ' + esc(x.name) + '</option>').join('') + '</select>') +
      fld('条目名称 / 例句名称', '<input id="u-name" type="text" maxlength="120" placeholder="例如：椅子下面有一个盒子">', true) +
      fld('审核状态', '<select id="u-status">' + STATUSES.map(x => '<option ' + (x === '待审核' ? 'selected' : '') + '>' + x + '</option>').join('') + '</select>') +
      fld('语料文字', '<textarea id="u-text" rows="4" placeholder="填写方言例句或调查文字"></textarea>', true, true) +
      fld('国际音标', '<textarea id="u-ipa" rows="2" placeholder="没有可留空，界面会显示“待标注”"></textarea>', false, true) +
      fld('发音人', '<input id="u-speaker" type="text" placeholder="姓名 / 代号">') +
      fld('来源', '<input id="u-source" type="text" placeholder="调查出处或书目">') +
      fld('上传人', '<input id="u-uploader" type="text" placeholder="姓名" value="' + esc(state.user || '') + '">') +
      fld('备注', '<textarea id="u-notes" rows="3" placeholder="其他说明"></textarea>', false, true) +
      '<div class="full"><label class="field-label">音频与附件</label>' +
        '<div class="dropzone" id="dropzone"><div class="dz-icon">⇪</div><p>把文件拖到这里，或点击选择文件</p>' +
        '<small>可一次选择多个文件 · 音频 MP3/WAV/M4A/AAC/FLAC/OGG/AMR · 文档 PDF/DOCX/XLSX/TXT · 图片 PNG/JPG/WEBP · 单个不超过 50 MB</small></div>' +
        '<input id="file-input" type="file" multiple hidden>' +
        '<div class="file-list" id="file-list"></div></div>' +
    '</div><div class="upload-foot"><button class="btn btn-primary" id="do-upload">保存到云端</button>' +
      '<button class="btn btn-ghost" id="cancel-upload">取消</button>' +
      '<span class="hint">重名文件会自动加序号，不会覆盖已有材料。</span></div></div>';
}
function fld(label, control, req, full) {
  return '<div class="' + (full ? 'full' : '') + '"><label class="field-label">' + label + (req ? ' <span class="req">*</span>' : '') + '</label>' + control + '</div>';
}
function renderFileList() {
  const box = $('#file-list');
  if (!box) return;
  box.innerHTML = uploadFiles.map((f, i) => '<div class="file-item' + (f.bad ? ' bad' : '') + '">' +
    '<span>' + (f.kind === 'audio' ? '♪' : '▤') + '</span><span class="fname" title="' + esc(f.file.name) + '">' + esc(f.file.name) + '</span>' +
    '<small>' + fmtSize(f.file.size) + '</small>' +
    (f.bad ? '<small>' + esc(f.bad) + '</small>' : '<span class="fbar"><i style="width:' + Math.round(f.progress || 0) + '%"></i></span>') +
    '<button class="rm" data-rm="' + i + '" aria-label="移除">×</button></div>').join('');
  $$('[data-rm]', box).forEach(b => b.onclick = () => { uploadFiles.splice(Number(b.dataset.rm), 1); renderFileList(); });
}
function readDuration(file, target) {
  try {
    const url = URL.createObjectURL(file), a = new Audio();
    a.preload = 'metadata';
    a.onloadedmetadata = () => { target.duration = isFinite(a.duration) ? a.duration : 0; URL.revokeObjectURL(url); };
    a.onerror = () => URL.revokeObjectURL(url);
    a.src = url;
  } catch (e) { /* 读取失败不影响上传 */ }
}
function addFiles(list) {
  Array.from(list).forEach(file => {
    const e = ext(file.name);
    if (!ALLOWED_EXT.includes(e)) { uploadFiles.push({ file, kind: 'bad', bad: '格式不支持' }); return; }
    if (file.size > MAX_BYTES) { uploadFiles.push({ file, kind: 'bad', bad: '超过 50 MB' }); return; }
    const item = { file, kind: AUDIO_EXT.includes(e) ? 'audio' : 'attachment', progress: 0, duration: 0 };
    uploadFiles.push(item);
    if (item.kind === 'audio') readDuration(file, item);
  });
  renderFileList();
  const bad = uploadFiles.filter(f => f.bad).length;
  if (bad) toast(bad + ' 个文件不符合要求，已标红', true);
}
function storagePath(meta, f, idx) {
  const e = ext(f.file.name);
  const base = [safeName(meta.dialect), 'P' + String(meta.code).padStart(2, '0'), safeName(meta.name) + '_' + (idx + 1)].join('_');
  return [meta.dialect, String(meta.code), base + '.' + e].join('/');
}
async function xhrUpload(bucket, path, file, onProgress) {
  const url = Cloud.base() + '/storage/v1/object/' + bucket + '/' + path.split('/').map(encodeURIComponent).join('/');
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.setRequestHeader('apikey', cfg.supabaseAnonKey);
    xhr.setRequestHeader('Authorization', 'Bearer ' + state.token);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(Math.round(e.loaded / e.total * 100)); };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let msg = xhr.responseText || ('HTTP ' + xhr.status);
      try { const o = JSON.parse(msg); msg = o.message || o.error || msg; } catch (e) { /* 原样 */ }
      const err = new Error(String(msg)); err.status = xhr.status; reject(err);
    };
    xhr.onerror = () => reject(new Error('网络中断，请重试'));
    xhr.ontimeout = () => reject(new Error('上传超时，请重试'));
    xhr.send(file);
  });
}
async function uploadOne(bucket, path, file, onProgress) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const candidate = attempt === 0 ? path : path.replace(/(\.[^.]+)$/, '_' + (attempt + 1) + '$1');
    try { await xhrUpload(bucket, candidate, file, onProgress); return candidate; }
    catch (e) {
      const collision = e.status === 409 || /exist|duplicate|conflict/i.test(e.message);
      if (!collision) throw e;
    }
  }
  throw new Error('文件名重复次数过多');
}
async function doUpload() {
  const btn = $('#do-upload');
  const name = $('#u-name').value.trim(), text = $('#u-text').value.trim();
  if (!name || !text) { toast('请填写条目名称和语料文字', true); return; }
  const good = uploadFiles.filter(f => !f.bad);
  if (!good.length && !confirm('没有选择文件，仍要只保存文字材料吗？')) return;
  const meta = {
    dialect: $('#u-dialect').value,
    code: Number($('#u-project').value),
    name: name
  };
  const p = PROJ_MAP[meta.code];
  btn.disabled = true; btn.textContent = '上传中…';
  const audio = [], attachments = [];
  try {
    if (state.demo) {
      for (let i = 0; i < good.length; i++) {
        await new Promise(r => setTimeout(r, 160));
        good[i].progress = 100; renderFileList();
        const target = good[i].kind === 'audio' ? audio : attachments;
        target.push({ name: good[i].file.name, path: storagePath(meta, good[i], i), size: good[i].file.size, type: good[i].file.type, duration: good[i].duration || 0, url: '' });
      }
    } else {
      for (let i = 0; i < good.length; i++) {
        const f = good[i];
        const bucket = f.kind === 'audio' ? 'audio' : 'attachments';
        const path = await uploadOne(bucket, storagePath(meta, f, i), f.file, n => { f.progress = n; renderFileList(); });
        const item = { name: f.file.name, path: path, size: f.file.size, type: f.file.type, duration: f.duration || 0, url: Cloud.publicUrl(bucket, path) };
        (f.kind === 'audio' ? audio : attachments).push(item);
      }
    }
    const row = {
      dialect: meta.dialect, project_code: meta.code, project_name: p.name, category: p.cat,
      entry_name: name, corpus_text: text, ipa: $('#u-ipa').value.trim(),
      speaker: $('#u-speaker').value.trim(), source: $('#u-source').value.trim(),
      notes: $('#u-notes').value.trim(), uploader: $('#u-uploader').value.trim(),
      review_status: $('#u-status').value, audio: audio, attachments: attachments, machine_draft: false
    };
    if (state.demo) {
      row.id = 'demo-' + Date.now(); row.created_at = new Date().toISOString();
      DEMO_MATERIALS.unshift(row); state.materials = DEMO_MATERIALS.slice();
    } else {
      await Cloud.req('/rest/v1/materials', {
        method: 'POST',
        headers: Cloud.headers({ 'Content-Type': 'application/json', 'Prefer': 'return=minimal' }),
        body: JSON.stringify(row)
      });
      state.loaded = false;
    }
    toast('材料已保存');
    go('#/project/' + encodeURIComponent(meta.dialect) + '/' + meta.code);
    await reload(true);
  } catch (e) {
    toast('上传失败：' + e.message + '（文件仍在本页，可重试）', true);
    btn.disabled = false; btn.textContent = '重试保存';
  }
}

/* ---------- 编辑 / 删除 / 状态 ---------- */
function editMaterial(m) {
  const input = (id, label, val, area) => '<div class="full"><label class="field-label">' + label + '</label>' +
    (area ? '<textarea id="' + id + '" rows="3">' + esc(val) + '</textarea>' : '<input id="' + id + '" type="text" value="' + esc(val) + '">') + '</div>';
  openModal('编辑材料', '<div class="form-grid">' +
    input('e-name', '条目名称', m.entry_name) +
    input('e-status', '审核状态（可输入：' + STATUSES.join(' / ') + '）', m.review_status) +
    input('e-text', '语料文字', m.corpus_text, true) +
    input('e-ipa', '国际音标', m.ipa, true) +
    input('e-speaker', '发音人', m.speaker) +
    input('e-source', '来源', m.source) +
    input('e-uploader', '上传人', m.uploader) +
    input('e-notes', '备注', m.notes, true) + '</div>' +
    '<div class="actions"><button class="btn btn-primary" id="e-save">保存修改</button><button class="btn btn-ghost" data-close>取消</button></div>', root => {
    $('#e-save', root).onclick = async () => {
      const status = $('#e-status', root).value.trim();
      if (!STATUSES.includes(status)) { toast('审核状态请填写：' + STATUSES.join(' / '), true); return; }
      const patch = {
        entry_name: $('#e-name', root).value.trim(), review_status: status,
        corpus_text: $('#e-text', root).value.trim(), ipa: $('#e-ipa', root).value.trim(),
        speaker: $('#e-speaker', root).value.trim(), source: $('#e-source', root).value.trim(),
        uploader: $('#e-uploader', root).value.trim(), notes: $('#e-notes', root).value.trim()
      };
      try {
        if (!state.demo) {
          await Cloud.req('/rest/v1/materials?id=eq.' + encodeURIComponent(m.id), {
            method: 'PATCH', headers: Cloud.headers({ 'Content-Type': 'application/json', 'Prefer': 'return=minimal' }),
            body: JSON.stringify(patch)
          });
          state.loaded = false;
        } else Object.assign(m, patch);
        closeModal(); toast('已保存'); await reload(true);
      } catch (e) { toast('保存失败：' + e.message, true); }
    };
  });
}
function deleteMaterial(m) {
  openModal('删除材料', '<p class="desc">确定删除「' + esc(m.entry_name || '未命名条目') + '」及其记录吗？已上传到云端的文件不会被物理删除，以免误删影响其他记录。</p>' +
    '<div class="actions"><button class="btn btn-danger" id="d-yes">确认删除</button><button class="btn btn-ghost" data-close>取消</button></div>', root => {
    $('#d-yes', root).onclick = async () => {
      try {
        if (!state.demo) {
          await Cloud.req('/rest/v1/materials?id=eq.' + encodeURIComponent(m.id), { method: 'DELETE', headers: Cloud.headers() });
          state.loaded = false;
        } else { const i = DEMO_MATERIALS.indexOf(m); if (i >= 0) DEMO_MATERIALS.splice(i, 1); }
        closeModal(); toast('已删除'); go('#/project/' + encodeURIComponent(m.dialect) + '/' + m.project_code);
        await reload(true);
      } catch (e) { toast('删除失败：' + e.message, true); }
    };
  });
}

/* ---------- 演示数据 ---------- */
function demoWav() {
  const n = 16000, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  w(36, 'data'); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128 + Math.round(35 * Math.sin(2 * Math.PI * 440 * i / 8000)));
  let s = '', u = new Uint8Array(buf);
  for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192));
  return 'data:audio/wav;base64,' + btoa(s);
}
const DEMO_URL = demoWav();
const DEMO_MATERIALS = [
  { id: 'd1', created_at: '2026-11-28T10:20:00Z', dialect: '两江', project_code: 13, project_name: '处所存现领有判断', category: 'grammar', entry_name: '椅子下面有一个盒子', corpus_text: '椅子下面有一个盒子。', ipa: '', speaker: '样例发音人', source: '调查示例', notes: '演示数据，用于预览界面。', uploader: '演示', review_status: '已审核', machine_draft: false, audio: [{ name: '示例录音.wav', path: '', url: DEMO_URL, size: 16044 }], attachments: [] },
  { id: 'd2', created_at: '2026-11-27T09:10:00Z', dialect: '两江', project_code: 5, project_name: '数量名结构', category: 'grammar', entry_name: '桌子上三本书', corpus_text: '桌子上三本书。', ipa: 'ʈʂau˥˧ tsaŋ˨˩ saŋ˧˧ pu˨˩ ɕyŋ˧˧', speaker: '样例发音人', source: '调查示例', notes: '', uploader: '演示', review_status: '待审核', machine_draft: false, audio: [], attachments: [] },
  { id: 'd3', created_at: '2026-11-26T14:05:00Z', dialect: '义宁', project_code: 20, project_name: '声母', category: 'phonology', entry_name: '声母例字', corpus_text: '波、坡、磨、多。', ipa: 'po, pʰo, mo, to', speaker: '样例发音人', source: '调查示例', notes: '', uploader: '演示', review_status: '已完成', machine_draft: false, audio: [{ name: '声母示例.wav', path: '', url: DEMO_URL, size: 16044 }], attachments: [] },
  { id: 'd4', created_at: '2026-11-25T16:30:00Z', dialect: '全州', project_code: 16, project_name: '疑问否定', category: 'grammar', entry_name: '你去不去', corpus_text: '你去不去？', ipa: '', speaker: '样例发音人', source: '调查示例', notes: '', uploader: '演示', review_status: '需修改', machine_draft: false, audio: [], attachments: [] }
];

/* ---------- 渲染总控 ---------- */
function render() {
  const r = route();
  let html = '';
  if (r.page === 'home') html = renderHome();
  else if (r.page === 'dialect') html = renderDialect(decodeURIComponent(r.a));
  else if (r.page === 'project') html = renderProject(decodeURIComponent(r.a), r.b);
  else if (r.page === 'material') html = renderMaterial(decodeURIComponent(r.a));
  else if (r.page === 'upload') html = renderUpload(decodeURIComponent(r.a), r.b);
  else if (r.page === 'search') html = renderSearch();
  else html = emptyPage('页面不存在');
  $('#main').innerHTML = html;
  renderSidebar();
  bindPage(r);
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}
function bindPage(r) {
  const root = $('#main');
  if (r.page === 'material') bindPlayer(root);
  if (r.page === 'home') {
    const rt = $('#retry-load', root); if (rt) rt.onclick = () => reload(true);
    const cc = $('#config-cloud', root); if (cc) cc.onclick = () => showSetup(false);
  }
  if (r.page === 'project') {
    const byId = (id, fn) => { const el = $('#' + id, root); if (el) el.onclick = fn; };
    byId('go-upload', () => canEdit() ? go('#/upload/' + encodeURIComponent(r.a) + '/' + r.b) : showAuthModal());
    byId('empty-upload', () => go('#/upload/' + encodeURIComponent(r.a) + '/' + r.b));
    const fs = $('#f-status', root); if (fs) fs.onchange = () => { state.filters.status = fs.value; render(); };
    const fc = $('#f-cat', root); if (fc) fc.onchange = () => { state.filters.cat = fc.value; render(); };
    const fa = $('#f-audio', root); if (fa) fa.onclick = () => { state.filters.hasAudio = !state.filters.hasAudio; render(); };
    const ff = $('#f-from', root); if (ff) ff.onchange = () => { state.filters.from = ff.value; render(); };
    const ft = $('#f-to', root); if (ft) ft.onchange = () => { state.filters.to = ft.value; render(); };
    byId('f-clear', () => { state.filters = { cat: '', status: '', hasAudio: false, dialect: '', project: '', from: '', to: '' }; render(); });
  }
  if (r.page === 'search') {
    const bind = (id, key) => { const el = $('#' + id, root); if (el) el.onchange = () => { state.filters[key] = el.value; render(); }; };
    bind('s-dialect', 'dialect'); bind('s-project', 'project'); bind('s-cat', 'cat'); bind('s-status', 'status');
    const sa = $('#s-audio', root); if (sa) sa.onclick = () => { state.filters.hasAudio = !state.filters.hasAudio; render(); };
  }
  if (r.page === 'material') {
    const id = decodeURIComponent(r.a);
    const m = state.materials.find(x => String(x.id) === id);
    if (m) {
      const ed = $('#edit-mat', root); if (ed) ed.onclick = () => editMaterial(m);
      const dl = $('#del-mat', root); if (dl) dl.onclick = () => deleteMaterial(m);
      const ai = $('#ai-ipa', root);
      if (ai) ai.onclick = async () => {
        btnBusy(ai, true, '生成中…');
        try {
          const res = await fetch(cfg.aiEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: m.corpus_text, dialect: m.dialect, speaker: m.speaker, audioUrl: (state.currentTracks[0] || {}).url || '' }) });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const data = await res.json();
          if (!data.ipa) throw new Error('接口未返回音标');
          await Cloud.req('/rest/v1/materials?id=eq.' + encodeURIComponent(m.id), {
            method: 'PATCH', headers: Cloud.headers({ 'Content-Type': 'application/json', 'Prefer': 'return=minimal' }),
            body: JSON.stringify({ ipa: data.ipa, machine_draft: true })
          });
          state.loaded = false; toast('音标草稿已保存，请人工复核'); await reload(true);
        } catch (e) { toast('生成失败：' + e.message, true); btnBusy(ai, false, '生成音标草稿'); }
      };
    }
  }
  if (r.page === 'upload') {
    const byId = (id, fn) => { const el = $('#' + id, root); if (el) el.onclick = fn; };
    byId('need-login', showAuthModal);
    byId('cancel-upload', () => go('#/project/' + encodeURIComponent(r.a) + '/' + r.b));
    const dz = $('#dropzone', root), fi = $('#file-input', root);
    if (dz && fi) {
      dz.onclick = () => fi.click();
      fi.onchange = () => { addFiles(fi.files); fi.value = ''; };
      ['dragenter', 'dragover'].forEach(t => dz.addEventListener(t, e => { e.preventDefault(); dz.classList.add('drag'); }));
      ['dragleave', 'drop'].forEach(t => dz.addEventListener(t, e => { e.preventDefault(); dz.classList.remove('drag'); }));
      dz.addEventListener('drop', e => { if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files); });
      window.addEventListener('dragover', e => e.preventDefault());
      window.addEventListener('drop', e => e.preventDefault());
    }
    byId('do-upload', doUpload);
    const ud = $('#u-dialect', root), up = $('#u-project', root);
    if (ud) ud.onchange = () => go('#/upload/' + encodeURIComponent(ud.value) + '/' + up.value);
    if (up) up.onchange = () => go('#/upload/' + encodeURIComponent(ud.value) + '/' + up.value);
  }
}
function btnBusy(btn, busy, text) {
  if (!btn) return;
  btn.disabled = busy;
  btn.textContent = busy ? text : text;
}

/* ---------- 初始化 ---------- */
function showGlobalUpload() {
  if (!canEdit()) { toast('请先点右上角「管理入口」登录后再上传', true); showAuthModal(); return; }
  openModal('上传材料 · 选择位置',
    '<p class="desc">先选方言点和调查项目，再填写语料与录音。</p>' +
    '<div class="form-grid">' +
      '<div><label class="field-label">方言点</label><select id="gu-dialect">' + DIALECTS.map(d => '<option>' + esc(d) + '</option>').join('') + '</select></div>' +
      '<div><label class="field-label">调查项目</label><select id="gu-project">' + PROJECTS.map(p => '<option value="' + p.code + '">' + String(p.code).padStart(2, '0') + ' · ' + esc(p.name) + '</option>').join('') + '</select></div>' +
    '</div>' +
    '<div class="actions"><button class="btn btn-primary" id="gu-go">下一步：填写材料</button><button class="btn btn-ghost" data-close>取消</button></div>', root => {
      const d = $('#gu-dialect', root), p = $('#gu-project', root);
      d.value = state.lastDialect || DIALECTS[0];
      if (state.lastProject) p.value = state.lastProject;
      $('#gu-go', root).onclick = () => go('#/upload/' + encodeURIComponent(d.value) + '/' + p.value);
    });
}
function wireGlobal() {
  $('#menu-toggle').onclick = () => { $('#sidebar').classList.add('open'); $('#scrim').hidden = false; };
  $('#sidebar-close').onclick = closeSidebar;
  $('#scrim').onclick = closeSidebar;
  $('#auth-btn').onclick = showAuthModal;
  $('#global-upload').onclick = showGlobalUpload;
  $('#refresh-btn').onclick = () => reload(true);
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
  window.addEventListener('hashchange', () => { closeSidebar(); render(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeModal(); closeSidebar(); } });
}
function startApp() {
  $('#setup').hidden = true;
  $('#app').hidden = false;
  wireGlobal();
  updateAuthButton();
  render();
  reload(false).then(() => restoreSession().then(updateAuthButton));
}
function showSetup(save) {
  $('#app').hidden = true;
  $('#setup').hidden = false;
  $('#setup-url').value = cfg.supabaseUrl || '';
  $('#setup-key').value = cfg.supabaseAnonKey || '';
  const btn = $('#setup-save');
  btn.onclick = () => {
    const url = $('#setup-url').value.trim(), key = $('#setup-key').value.trim();
    if (!/^https:\/\/.+\.supabase\.co\/?$/.test(url)) { toast('请填写正确的 Supabase Project URL', true); return; }
    if (!key.startsWith('sb_publishable_') && key.length < 40) { toast('请填写 Publishable key 或 anon public key', true); return; }
    cfg.supabaseUrl = url; cfg.supabaseAnonKey = key;
    localStorage.setItem('corpus_cloud_cfg', JSON.stringify({ supabaseUrl: url, supabaseAnonKey: key }));
    state.demo = false; sessionStorage.removeItem('corpus_demo');
    state.loaded = false; state.materials = [];
    startApp();
  };
  $('#setup-preview').onclick = () => {
    state.demo = true; sessionStorage.setItem('corpus_demo', '1');
    startApp();
  };
  if (save) toast('连接参数已更新');
}
(function init() {
  if (Cloud.ready()) startApp();
  else {
    // 未配置云端时进入明确标注的演示模式，界面仍可完整预览；不把演示数据伪装成共享资料。
    state.demo = true;
    sessionStorage.setItem('corpus_demo', '1');
    startApp();
  }
})();
