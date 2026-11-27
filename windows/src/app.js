'use strict';

const C = window.ReimburCore;
const API = window.reimbur || createBrowserFallback();
const STATUS_COLORS = { '未报销': '#f39a3f', '待审批': '#3f96ff', '已归档': '#35ad78' };
const STATUS_ICONS = { '未报销': 'clock', '待审批': 'hourglass', '已归档': 'sealCheck' };
const EXPENSE_ICONS = { '出差补助': 'banknote', '火车': 'train', '飞机': 'plane', '打车': 'car', '住宿': 'bed', '餐补': 'calendar', '补助': 'banknote' };
const CLAIM_ICONS = { '出差': 'briefcase', '餐补': 'calendar', '补助': 'banknote' };
const TRIP_CITIES = ['北京', '上海', '广州', '深圳', '杭州', '宁波', '南京', '苏州', '成都', '重庆', '武汉', '西安', '长沙', '郑州', '天津', '青岛', '厦门', '福州', '合肥', '济南', '昆明'];
const EXPENSE_TABLE_COLUMNS = {
  '出差补助': [['sequence', '序号', 48], ['person', '报销人', 120], ['days', '天数', 88], ['price', '单价（元 / 天）', 132], ['total', '合计（元）', 116], ['note', '备注', 280], ['operations', '操作', 108]],
  '火车': [['sequence', '序号', 48], ['person', '报销人', 100], ['departure', '出发日期', 120], ['origin', '起始地', 104], ['arrival', '到达日期', 120], ['destination', '目的地', 104], ['number', '发票号码', 180], ['invoice', '发票', 280], ['amount', '发票金额（元）', 116], ['operations', '操作', 108]],
  '飞机': [['sequence', '序号', 48], ['person', '报销人', 100], ['origin', '起始地', 104], ['destination', '目的地', 104], ['number', '发票号码', 180], ['invoice', '发票', 280], ['amount', '发票金额（元）', 116], ['operations', '操作', 108]],
  '打车': [['sequence', '序号', 48], ['person', '报销人', 100], ['number', '发票号码', 180], ['invoice', '发票', 276], ['itinerary', '行程单', 276], ['amount', '发票金额（元）', 116], ['operations', '操作', 108]],
  '住宿': [['sequence', '序号', 48], ['person', '报销人', 100], ['days', '入住晚数', 100], ['number', '发票号码', 180], ['invoice', '发票', 280], ['amount', '发票金额（元）', 116], ['operations', '操作', 108]]
};
const LEDGER_COLUMNS = [['sequence', '序号', 48], ['date', '日期', 144], ['person', '报销人', 100], ['number', '发票号码', 180], ['invoice', '发票', 280], ['amount', '发票金额（元）', 116], ['reimbursement', '报销单金额（元）', 132], ['detail', '明细', 140], ['purpose', '用途', 110], ['operations', '操作', 108]];
const LEDGER_MINIMUMS = { sequence: 44, date: 140, person: 88, number: 160, invoice: 190, amount: 110, reimbursement: 124, detail: 100, purpose: 88 };
const state = {
  claims: [], selectedId: null, view: 'home', kindFilter: null, status: '', recordYear: 0, recordMonth: 0,
  homeYear: 0, homeMonth: 0, search: '',
  batch: false, checked: new Set(), menuCollapsed: false, recordsCollapsed: false, allRecords: false,
  selectedExpenseType: '出差补助', calendarMonth: new Date(), ledgerSort: { column: '', ascending: null },
  settings: loadSettings(), dataPath: null, appVersion: '1.0.0', busy: false, personTab: '总览',
  pagination: {}, expenseBatch: false, checkedExpenses: new Set(), ledgerBatch: false, checkedLedger: new Set(),
  recordGroups: { '未报销': true, '待审批': false, '已归档': false }, expenseSort: {}, tableWidths: loadTableWidths()
};
state.menuCollapsed = state.settings.menuCollapsed === true;
const pendingSaves = new Map();
const activeSaves = new Map();
const failedSaves = new Set();
let toastTimer = null;
let previewState = null;
let modalSummaryTab = '总览';
let contextMenu = null;

function createBrowserFallback() {
  const key = 'reimbur-browser-claims';
  let files = {};
  const get = () => JSON.parse(localStorage.getItem(key) || '[]');
  return {
    listClaims: async () => get(),
    saveClaim: async claim => {
      const claims = get().filter(item => item.id !== claim.id);
      claims.unshift(claim); localStorage.setItem(key, JSON.stringify(claims)); return claim;
    },
    deleteClaims: async ids => localStorage.setItem(key, JSON.stringify(get().filter(item => !ids.includes(item.id)))),
    dataPath: async () => ({ root: '浏览器预览模式', database: 'localStorage', attachments: '' }),
    openDataDir: async () => true, copyText: async text => navigator.clipboard?.writeText(text),
    openExternal: async url => window.open(url, '_blank'), importAttachments: async () => [],
    readAttachment: async () => { throw new Error('浏览器预览模式不支持本地附件'); }, recognizeImages: async () => '',
    duplicateAttachment: async () => { throw new Error('浏览器预览模式不支持复制附件'); }, copyAttachmentFile: async () => true,
    deleteAttachment: async () => true, exportAttachmentZip: async () => null,
    exportLedger: async () => null, exportPrintDocx: async () => null, appVersion: async () => '1.0.0-dev',
    onNew: () => {}, onHome: () => {}, onSettings: () => {}
  };
}

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char]));
}
function attr(value) { return escapeHTML(value).replaceAll('\n', '&#10;'); }
const UI_ICON_PATHS = {
  house: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9 21v-7h6v7"/>',
  inbox: '<path d="M4 5h16v14H4z"/><path d="M4 13h4l2 3h4l2-3h4"/>',
  briefcase: '<rect x="2.5" y="7" width="19" height="14" rx="2"/><path d="M8 7V5.5A1.5 1.5 0 0 1 9.5 4h5A1.5 1.5 0 0 1 16 5.5V7"/><path d="M2.5 12h19"/><path d="M10 12v2h4v-2"/>',
  utensils: '<path d="M4 3v7a3 3 0 0 0 6 0V3"/><path d="M7 3v18"/><path d="M17 3c-2 2-3 4-3 7v4h6v-4c0-3-1-5-3-7Z"/><path d="M17 14v7"/>',
  banknote: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M6 9h.01M18 15h.01"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z"/>',
  panelLeft: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronLeft: '<path d="m15 18-6-6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>',
  fileText: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
  edit: '<path d="m14 6 4 4M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1Z"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M3 14h18M9 9v11m6-11v11"/>',
  filePlus: '<path d="M6 3h8l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2m7 0v5h5M9 14h6m-3-3v6"/>',
  tools: '<path d="M13.5 6.5a5 5 0 0 0-6-5l3 3-1 3-3 1-3-3a5 5 0 0 0 5 6l8 8a2.1 2.1 0 0 0 3-3l-8-8Zm1 4 5.5-5.5M17 4l3-2 2 2-2 3M8 14l-5.5 5.5a1.4 1.4 0 0 0 2 2L10 16"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 20h16"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  printer: '<path d="M7 8V3h10v5"/><rect x="3" y="8" width="18" height="9" rx="2"/><path d="M7 14h10v7H7z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  selectAll: '<path d="M3 8V4h4m10 0h4v4m0 8v4h-4M7 20H3v-4M3 11v2m18-2v2M10 4h4m-4 16h4m-5-5 3-6 3 6m-5-2h4"/>',
  grip: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke-width="3.5"/>',
  trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="m6 7 1 14h10l1-14"/><path d="M10 11v6M14 11v6"/>',
  upload: '<path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M4 20h16"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  zoomOut: '<circle cx="10" cy="10" r="6"/><path d="m14.5 14.5 5 5M7.5 10h5"/>',
  zoomIn: '<circle cx="10" cy="10" r="6"/><path d="m14.5 14.5 5 5M7.5 10h5M10 7.5v5"/>',
  fit: '<path d="m4 4 6 6m-6 0h6V4m10 16-6-6m0 6v-6h6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  hourglass: '<path d="M6 3h12M6 21h12M7 3v3c0 2 2 4 5 6-3 2-5 4-5 6v3M17 3v3c0 2-2 4-5 6 3 2 5 4 5 6v3"/>',
  sealCheck: '<path d="m12 2 2.5 2.4 3.5-.1 1 3.3 2.9 2-1.2 3.3 1.2 3.3-2.9 2-1 3.3-3.5-.1L12 22l-2.5-2.4-3.5.1-1-3.3-2.9-2 1.2-3.3L2.1 8.8l2.9-2 1-3.3 3.5.1Z"/><path d="m8.5 12 2.3 2.3 4.7-4.7"/>',
  shield: '<path d="M12 3 4.5 6v5.7c0 4.4 3 7.3 7.5 9.3 4.5-2 7.5-4.9 7.5-9.3V6Z"/><path d="m9 12 2 2 4-4"/>',
  stack: '<rect x="8" y="3" width="11" height="14" rx="2"/><path d="M5 7v12a2 2 0 0 0 2 2h9"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  train: '<rect x="5" y="3" width="14" height="15" rx="3"/><path d="M8 7h8M8 11h8"/><path d="m8 18-2 3M16 18l2 3M9 21h6"/>',
  plane: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2Z"/>',
  car: '<path d="M5 17h14v-5l-2-5H7l-2 5Z"/><path d="M5 12h14"/><circle cx="8" cy="17" r="2"/><circle cx="16" cy="17" r="2"/>',
  bed: '<path d="M3 20V9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v11"/><path d="M5 13h14M7 7V5h4v2M13 7V5h4v2"/><path d="M3 17h18"/><path d="M3 20v-3M21 20v-3"/>'
};
function uiIcon(name, className = '') {
  const paths = UI_ICON_PATHS[name] || UI_ICON_PATHS.fileText;
  return `<svg class="ui-icon ${className}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${paths}</svg>`;
}
function iconLabel(name, label) { return `${uiIcon(name)}<span>${label}</span>`; }
function hydrateStaticIcons() {
  document.querySelectorAll('[data-ui-icon]').forEach(element => {
    element.innerHTML = uiIcon(element.dataset.uiIcon);
    element.removeAttribute('data-ui-icon');
  });
}
function getClaim() { return state.claims.find(claim => claim.id === state.selectedId) || null; }
function loadSettings() {
  try {
    const settings = { ...C.defaultSettings(), ...JSON.parse(localStorage.getItem('reimbur-windows-settings') || '{}') };
    if (settings.startup === 'last') settings.startup = 'records';
    if (!['home', 'records'].includes(settings.startup)) settings.startup = 'home';
    delete settings.confirmOnClose;
    return settings;
  }
  catch (_) { return C.defaultSettings(); }
}
function saveSettings() { localStorage.setItem('reimbur-windows-settings', JSON.stringify(state.settings)); }
function loadTableWidths() {
  try { return JSON.parse(localStorage.getItem('reimbur-trip-column-widths') || '{}') || {}; }
  catch { return {}; }
}

function persistTableWidths(key) {
  const stored = loadTableWidths();
  if (state.tableWidths[key]) stored[key] = state.tableWidths[key];
  else delete stored[key];
  localStorage.setItem('reimbur-trip-column-widths', JSON.stringify(stored));
}
function pdfDocumentOptions(data) {
  return {
    data,
    isEvalSupported: false,
    cMapUrl: new URL('vendor/cmaps/', location.href).href,
    cMapPacked: true,
    standardFontDataUrl: new URL('vendor/standard_fonts/', location.href).href
  };
}

function extractPdfText(content) {
  const rows = [];
  for (const item of content.items || []) {
    const value = String(item.str || '').trim();
    if (!value) continue;
    const transform = item.transform || [];
    const x = Number(transform[4]) || 0;
    const y = Number(transform[5]) || 0;
    const fontSize = Math.abs(Number(transform[3]) || Number(item.height) || 10);
    const tolerance = Math.max(1.5, fontSize * .55);
    let row = rows.find(candidate => Math.abs(candidate.y - y) <= tolerance);
    if (!row) { row = { y, items: [] }; rows.push(row); }
    row.y = (row.y * row.items.length + y) / (row.items.length + 1);
    row.items.push({ x, value });
  }
  return rows
    .sort((left, right) => right.y - left.y)
    .map(row => row.items.sort((left, right) => left.x - right.x).map(item => item.value).join('').trim())
    .filter(Boolean)
    .join('\n');
}

function setByPath(object, path, value) {
  const parts = path.split('.');
  let target = object;
  for (let index = 0; index < parts.length - 1; index++) {
    const part = parts[index];
    if (!(part in target)) target[part] = {};
    target = target[part];
  }
  target[parts[parts.length - 1]] = value;
}

function pageData(key, total) {
  const value = state.pagination[key] || (state.pagination[key] = { page: 1, size: 5 });
  value.size = Math.max(1, Math.min(500, Number(value.size) || 5));
  const count = Math.max(1, Math.ceil(total / value.size));
  value.page = Math.max(1, Math.min(count, Number(value.page) || 1));
  return { ...value, count, offset: (value.page - 1) * value.size };
}
function paginationControls(key, total) {
  const page = pageData(key, total);
  const sizes = [...new Set([5, 10, 20, 50, 100, page.size])].sort((a, b) => a - b);
  return `<div class="table-footer pagination-footer"><span>共 ${total} 条</span><span>每页 <select class="cell-select page-size-select" data-page-size-key="${attr(key)}" aria-label="选择每页数量">${sizes.map(size => `<option ${page.size === size ? 'selected' : ''}>${size}</option>`).join('')}</select> 条</span><input type="number" min="1" max="500" step="1" class="cell-input page-size-input" data-page-size-key="${attr(key)}" value="${page.size}" aria-label="输入每页数量" title="输入每页数量（1-500）"><button class="btn icon-only" data-action="page-prev" data-page-key="${attr(key)}" aria-label="上一页" ${page.page <= 1 ? 'disabled' : ''}>${uiIcon('chevronLeft')}</button><span>第 ${page.page} / ${page.count} 页</span><button class="btn icon-only" data-action="page-next" data-page-key="${attr(key)}" aria-label="下一页" ${page.page >= page.count ? 'disabled' : ''}>${uiIcon('chevronRight')}</button></div>`;
}

function showToast(message, error = false) {
  const element = document.getElementById('toast');
  element.textContent = message;
  element.classList.toggle('error', error);
  element.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.add('hidden'), error ? 4800 : 2600);
}

function showError(error) {
  console.error(error);
  showToast(error?.message || String(error), true);
}

function queueSave({ sidebar = false, main = false } = {}) {
  const claim = getClaim();
  if (!claim) return;
  claim.updatedAt = new Date().toISOString();
  C.normalize(claim);
  clearTimeout(pendingSaves.get(claim.id)?.timer);
  const save = async () => {
    pendingSaves.delete(claim.id);
    const previous = activeSaves.get(claim.id) || Promise.resolve();
    const writing = previous.catch(() => {}).then(() => API.saveClaim(claim));
    activeSaves.set(claim.id, writing);
    try {
      await writing;
      failedSaves.delete(claim.id);
      if (sidebar) renderSidebar();
      if (main && getClaim()?.id === claim.id && !state.busy) renderMain();
    } catch (error) {
      failedSaves.add(claim.id);
      throw error;
    } finally {
      if (activeSaves.get(claim.id) === writing) activeSaves.delete(claim.id);
      if (getClaim()?.id === claim.id) updateClaimHeader(claim);
    }
  };
  const timer = setTimeout(() => save().catch(showError), 260);
  pendingSaves.set(claim.id, { save, timer });
  updateClaimHeader(claim);
}

async function flushClaimSave(id) {
  const pending = pendingSaves.get(id);
  if (pending) {
    clearTimeout(pending.timer);
    await pending.save();
  } else {
    await activeSaves.get(id);
  }
  if (failedSaves.has(id)) throw new Error('请先重试保存报销记录。');
}

async function saveNow() {
  const claim = getClaim();
  if (!claim) return;
  await flushClaimSave(claim.id);
  claim.updatedAt = new Date().toISOString();
  const saved = await API.saveClaim(claim);
  Object.assign(claim, saved);
}

async function init() {
  document.getElementById('main-content').innerHTML = '<div class="loading-screen"><div><div class="spinner" style="margin:0 auto 12px"></div>正在载入本地数据…</div></div>';
  try {
    [state.claims, state.dataPath, state.appVersion] = await Promise.all([
      API.listClaims(), API.dataPath(), API.appVersion()
    ]);
    saveSettings();
    state.claims.forEach(C.normalize);
    document.getElementById('tagline').textContent = state.settings.caption;
    bindGlobalEvents();
    if (state.settings.startup === 'records' || state.settings.startup === 'last') showRecords();
    else renderAll();
  } catch (error) {
    showError(error);
    document.getElementById('main-content').innerHTML = `<div class="empty-state"><div><div class="empty-icon">!</div><h1>数据加载失败</h1><p class="subtitle">${escapeHTML(error.message || error)}</p></div></div>`;
  }
}

function bindGlobalEvents() {
  document.body.addEventListener('click', handleClick);
  document.body.addEventListener('contextmenu', handleContextMenu);
  document.body.addEventListener('change', handleChange);
  document.body.addEventListener('input', handleInput);
  document.body.addEventListener('keydown', handleKeydown);
  document.addEventListener('mousedown', event => {
    if (contextMenu && !contextMenu.contains(event.target) && !event.target.closest('.record-item')) closeContextMenu();
  });
  window.addEventListener('pointerup', finishCalendarSweep);
  document.addEventListener('scroll', hideAttachmentHover, true);
  document.getElementById('modal-backdrop').addEventListener('click', closeModal);
  document.getElementById('record-search').addEventListener('input', event => { state.search = event.target.value; renderSidebar(); });
  document.getElementById('record-year-filter').addEventListener('change', event => { state.recordYear = Number(event.target.value); renderSidebar(); });
  document.getElementById('record-month-filter').addEventListener('change', event => { state.recordMonth = Number(event.target.value); renderSidebar(); });
  API.onNew(kind => createClaim(kind));
  API.onHome(() => showHome());
  API.onSettings(() => showSettings());
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !document.getElementById('close-confirmation').open) {
      closeContextMenu(); closeModal();
    }
  });
}

function renderAll() { renderSidebar(); renderMain(); }

function filteredRecords() {
  return C.filterClaims(state.claims, { kind: state.kindFilter, status: '', search: state.search }).filter(claim => {
    const date = C.claimPeriodDate(claim);
    return (!state.recordYear || Number(date.slice(0, 4)) === state.recordYear) &&
      (!state.recordMonth || Number(date.slice(5, 7)) === state.recordMonth);
  });
}

function renderSidebar() {
  const records = filteredRecords();
  document.getElementById('count-all').textContent = state.claims.length;
  document.getElementById('count-出差').textContent = state.claims.filter(c => c.kind === '出差').length;
  document.getElementById('count-餐补').textContent = state.claims.filter(c => c.kind === '餐补').length;
  document.getElementById('count-补助').textContent = state.claims.filter(c => c.kind === '补助').length;
  document.getElementById('record-summary').textContent = `${records.length} 条记录`;
  document.getElementById('record-new').disabled = state.dataPath?.ready === false;
  document.getElementById('batch-toggle').disabled = state.dataPath?.ready === false;
  const heading = document.querySelector('.record-heading strong');
  if (heading) heading.textContent = state.allRecords || !state.kindFilter ? '全部记录' : `${C.displayKind(state.kindFilter)}报销`;
  const activeNav = state.view === 'claim' ? (state.allRecords ? 'records' : `kind:${state.kindFilter || ''}`) : state.view;
  document.querySelectorAll('.nav-item[data-view], .nav-item[data-kind]').forEach(button => {
    const key = button.dataset.view || (button.dataset.kind ? `kind:${button.dataset.kind}` : '');
    button.classList.toggle('active', key === activeNav);
  });
  document.getElementById('settings-button').classList.toggle('active', state.view === 'settings');
  document.getElementById('sidebar').classList.toggle('collapsed', state.menuCollapsed);
  const recordSection = document.getElementById('record-section');
  const showRecords = state.view === 'claim';
  const recordPanelToggle = document.getElementById('records-panel-toggle');
  document.querySelector('.workspace').classList.toggle('claim-view', showRecords);
  recordSection.classList.toggle('hidden', !showRecords);
  recordSection.classList.toggle('collapsed', state.recordsCollapsed);
  recordSection.inert = !showRecords || state.recordsCollapsed;
  recordPanelToggle.classList.toggle('hidden', !showRecords);
  recordPanelToggle.setAttribute('aria-expanded', String(!state.recordsCollapsed));
  recordPanelToggle.title = state.recordsCollapsed ? '展开报销记录列表' : '收起报销记录列表';
  recordPanelToggle.setAttribute('aria-label', recordPanelToggle.title);
  const collapseButton = document.getElementById('collapse-button');
  collapseButton.querySelector('[data-icon-rendered], .ui-icon')?.remove();
  collapseButton.querySelector('span:first-child').innerHTML = uiIcon(state.menuCollapsed ? 'chevronRight' : 'chevronLeft');
  collapseButton.querySelector('.nav-text').textContent = state.menuCollapsed ? '展开菜单栏' : '收起';
  collapseButton.title = collapseButton.querySelector('.nav-text').textContent;
  document.querySelectorAll('.nav-item, #settings-button').forEach(button => {
    const name = button.querySelector('.nav-text')?.textContent;
    if (name) { button.title = name; button.setAttribute('aria-label', name); }
  });
  document.getElementById('batch-bar').classList.toggle('hidden', !state.batch);
  const visibleIds = new Set(records.filter(claim => state.recordGroups[claim.savedStatus]).map(claim => claim.id));
  for (const id of state.checked) if (!visibleIds.has(id)) state.checked.delete(id);
  updateRecordBatchActions(visibleIds.size);
  document.getElementById('tagline').textContent = state.settings.caption;

  const years = [...new Set([new Date().getFullYear(), ...state.claims.map(claim => Number(C.claimPeriodDate(claim).slice(0, 4)))])].sort((a, b) => b - a);
  document.getElementById('record-year-filter').innerHTML = `<option value="0">所有年份</option>${years.map(year => `<option value="${year}">${year} 年</option>`).join('')}`;
  document.getElementById('record-year-filter').value = String(state.recordYear);
  document.getElementById('record-month-filter').innerHTML = monthOptions(state.recordMonth);
  const list = document.getElementById('record-list');
  list.innerHTML = C.STATUSES.map(status => {
    const group = records.filter(claim => claim.savedStatus === status);
    const expanded = state.recordGroups[status] !== false;
    return `<div class="record-group">
      <button class="record-group-heading" data-action="toggle-record-group" data-status="${attr(status)}" data-ui-color="${attr(status)}" aria-expanded="${expanded}">
        <span class="record-group-chevron ${expanded ? 'expanded' : ''}">${uiIcon('chevronRight')}</span><span class="record-group-icon">${uiIcon(STATUS_ICONS[status])}</span><strong>${status}</strong><span>${group.length} 条</span>
      </button>
      ${expanded ? `<div class="record-group-items">${group.length ? group.map(claim => `
        <div class="record-item ${claim.id === state.selectedId && state.view === 'claim' ? 'active' : ''}" data-action="open-record" data-id="${attr(claim.id)}" data-status="${attr(claim.savedStatus)}" tabindex="0">
          <div class="record-heading-line"><span class="record-kind-icon">${uiIcon(CLAIM_ICONS[claim.kind])}<span>${escapeHTML(C.displayKind(claim.kind))}</span></span><span class="record-date">${escapeHTML(C.claimPeriodDate(claim))}</span></div>
          <div class="record-title">${escapeHTML(claim.title?.trim() || '未命名报销')}</div>
          <div class="record-amount">${C.formatMoney(C.claimTotal(claim))}</div>
          <div class="record-footer">${state.batch ? `<input class="record-check" type="checkbox" data-action="check-record" data-id="${attr(claim.id)}" aria-label="选择报销记录" ${state.checked.has(claim.id) ? 'checked' : ''}>` : ''}<span class="record-meta">${escapeHTML(C.recordListDetail(claim))}</span><button class="record-status-button" data-action="record-status-menu" data-id="${attr(claim.id)}" data-status="${attr(claim.savedStatus)}" title="切换报销状态" aria-label="报销状态：${attr(claim.savedStatus)}"><span></span></button></div>
        </div>`).join('') : '<div class="record-group-empty">此分类暂无记录</div>'}</div>` : ''}
    </div>`;
  }).join('');
  list.querySelectorAll('.record-item').forEach(item => item.addEventListener('click', event => {
    if (event.target.closest('[data-action="check-record"], [data-action="record-status-menu"]')) return;
    event.stopPropagation();
    if (state.batch) {
      if (state.checked.has(item.dataset.id)) state.checked.delete(item.dataset.id); else state.checked.add(item.dataset.id);
      renderSidebar();
    } else selectRecord(item.dataset.id);
  }));
}

function updateRecordBatchActions(visibleCount = filteredRecords().filter(claim => state.recordGroups[claim.savedStatus]).length) {
  if (!state.batch) return;
  const all = document.getElementById('select-all');
  all.disabled = !visibleCount;
  all.textContent = visibleCount > 0 && state.checked.size === visibleCount ? '取消全选' : '全选';
  const remove = document.getElementById('delete-checked');
  remove.textContent = `删除 ${state.checked.size} 条`;
  remove.disabled = !state.checked.size;
}

function selectRecord(id) {
  const claim = state.claims.find(item => item.id === id);
  if (!claim) return;
  closeContextMenu();
  state.selectedId = id;
  state.view = 'claim';
  state.kindFilter = state.allRecords ? null : claim.kind;
  state.selectedExpenseType = claim.kind === '出差' ? (state.selectedExpenseType || '出差补助') : claim.kind === '餐补' ? '餐补' : '补助';
  const date = C.claimPeriodDate(claim);
  state.calendarMonth = new Date(`${date}T12:00:00`);
  renderAll();
}

function showHome() {
  state.batch = false; state.checked.clear();
  state.view = 'home'; state.kindFilter = null; state.allRecords = false; renderAll();
}
function showKind(kind) {
  state.batch = false; state.checked.clear();
  state.kindFilter = kind;
  state.allRecords = false;
  const current = getClaim();
  if (!current || current.kind !== kind) {
    const first = state.claims.find(claim => claim.kind === kind);
    if (first) return selectRecord(first.id);
    state.selectedId = null;
  }
  state.view = 'claim';
  renderAll();
}
function showRecords() {
  state.batch = false; state.checked.clear();
  state.allRecords = true;
  state.view = 'claim';
  const claim = getClaim() || state.claims.find(item => item.id === state.selectedId) || state.claims[0];
  state.kindFilter = null;
  if (claim) return selectRecord(claim.id);
  state.selectedId = null;
  renderAll();
}
function showSettings() { state.batch = false; state.checked.clear(); state.view = 'settings'; renderAll(); }

async function createClaim(kind = state.kindFilter) {
  if (state.dataPath?.ready === false || state.busy) return;
  if (!kind) { openKindPicker(); return; }
  try {
    closeModal();
    await saveNow();
    const claim = C.normalize(C.createClaim(kind, state.settings));
    const saved = await API.saveClaim(claim);
    state.claims.unshift(saved);
    state.allRecords = false;
    state.selectedExpenseType = kind === '出差' ? '出差补助' : (kind === '餐补' ? '餐补' : '补助');
    selectRecord(saved.id);
  } catch (error) { showError(error); }
}

function openKindPicker() {
  openModal(`
    <div class="modal-card small">
      <div class="modal-header"><div><h2>新建报销</h2><p>选择本次要创建的报销类型</p></div><button class="btn icon-only" data-action="close-modal">${uiIcon('close')}</button></div>
      <div class="modal-body" style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px">
        ${C.KINDS.map(kind => `<button class="card btn create-kind" data-action="create-kind" data-kind="${kind}"><span class="create-kind-icon">${uiIcon(CLAIM_ICONS[kind])}</span><strong>${escapeHTML(C.displayKind(kind))}报销</strong></button>`).join('')}
      </div>
    </div>`);
}

function renderMain() {
  hideTooltip();
  if (state.view !== 'claim' || !getClaim()) {
    document.getElementById('main-content')?.classList.remove('claim-editor-page', 'trip-editor-page');
  }
  if (state.view === 'settings') renderSettings();
  else if (state.view === 'utilities') renderUtilities();
  else if (state.view === 'claim' && getClaim()) renderClaim();
  else if (state.view === 'claim' && state.kindFilter) renderEmptyKind();
  else if (state.view === 'claim' && state.allRecords) renderEmptyRecords();
  else renderHome();
}

function pageHeader({ eyebrow, title, subtitle = '', actions = '' }) {
  return `<div class="page-header"><div class="page-heading">${eyebrow ? `<div class="eyebrow">${escapeHTML(eyebrow)}</div>` : ''}<h1>${escapeHTML(title)}</h1>${subtitle ? `<p class="subtitle">${escapeHTML(subtitle)}</p>` : ''}</div><div class="header-actions">${actions}</div></div>`;
}

function renderEmptyKind() {
  const kind = state.kindFilter;
  document.getElementById('main-content').innerHTML = `${pageHeader({ eyebrow: `${C.displayKind(kind)}报销`, title: `${C.displayKind(kind)}报销记录`, actions: `<button class="btn primary" data-action="new-claim" ${state.dataPath?.ready === false ? 'disabled' : ''}>+ 新建${escapeHTML(C.displayKind(kind))}报销</button>` })}
    <div class="card empty-state"><div><div class="empty-icon">${uiIcon(CLAIM_ICONS[kind])}</div><h2>还没有${escapeHTML(C.displayKind(kind))}报销记录</h2><p class="subtitle">点击右上角按钮创建第一条记录。</p></div></div>`;
}
function renderEmptyRecords() {
  document.getElementById('main-content').innerHTML = `${pageHeader({ eyebrow: '全部记录', title: '全部记录', actions: `<button class="btn primary" data-action="record-new" ${state.dataPath?.ready === false ? 'disabled' : ''}>+ 新建报销</button>` })}<div class="card empty-state"><div><div class="empty-icon">${uiIcon('fileText')}</div><h2>选择一条报销记录，或新建开始记录</h2></div></div>`;
}

function renderHome() {
  hideTooltip();
  const result = C.stats(homeFilteredClaims(), '');
  const records = result.records;
  const months = monthSeries(records);
  const groups = C.STATUSES.map(status => ({ status, records: records.filter(claim => claim.savedStatus === status) }));
  const statusCounts = groups.map(group => group.records.length);
  let current = 0;
  const segments = groups.map(({ status, records: items }, index) => {
    if (!items.length) return '';
    const ratio = items.length / records.length;
    const offset = current;
    current += ratio;
    // Overlap neighboring arcs slightly to cover antialiased seams.
    const overlap = Math.min(.002, ratio / 4, (1 - ratio) / 2);
    const dash = ratio === 1 ? '' : `pathLength="1" stroke-dasharray="${ratio + overlap} ${1 - ratio - overlap}" stroke-dashoffset="${overlap / 2 - offset}"`;
    const label = `${status}，${items.length} 条记录`;
    return `<circle class="pie-segment" data-status-index="${index}" tabindex="0" aria-label="${label}" cx="100" cy="100" r="78" stroke="${STATUS_COLORS[status]}" ${dash}/>`;
  }).join('');
  document.getElementById('main-content').innerHTML = `
    <div class="dashboard-heading">${pageHeader({
      title: '报销概览', subtitle: '报销金额、发票与分类统计一目了然。',
      actions: `<select id="home-year" aria-label="年份">${homeYearOptions()}</select><select id="home-month" aria-label="月份">${monthOptions(state.homeMonth)}</select>`
    })}</div>
    <section class="stats-grid">
      ${statCard('报销天数', result.days, '天', '按每条记录最大出差天数计算', 'calendar')}
      ${statCard('报销总额', C.formatMoney(result.total), '', `${records.length} 条有效记录`, 'banknote')}
      ${statCard('发票总额', C.formatMoney(result.invoiceTotal), '', '仅统计发票票面金额', 'fileText')}
      ${statCard('发票数量', result.invoiceCount, '份', '行程单与报销单不计入', 'stack')}
    </section>
    <section class="dashboard-grid">
      <div class="card"><div class="card-header"><div><h2>月度报销金额</h2><p>${state.homeYear ? `${state.homeYear} 年 · 按月汇总` : '以最近一笔记录所在月为末月，展示近 12 个月'}</p></div></div><div class="card-body"><div class="chart-frame"><div class="bar-chart">${renderBars(months)}</div></div></div></div>
      <div class="card"><div class="card-header"><div><h2>报销状态分布</h2><p>按记录数统计</p></div></div><div class="card-body">${records.length ? `<div class="pie-layout"><div class="pie-chart"><svg viewBox="0 0 200 200">${segments}</svg><span><strong>${records.length}</strong><small>条报销记录</small></span></div><div class="pie-legend">${C.STATUSES.map((status, index) => `<div class="legend-row"><span class="legend-dot" style="background:${STATUS_COLORS[status]}"></span><span>${status}</span><strong>${statusCounts[index]}</strong></div>`).join('')}</div></div>` : '<div class="empty-state" style="min-height:245px"><div>有报销记录后展示状态分布</div></div>'}</div></div>
    </section>
    <section class="card dashboard-category-card"><div class="card-header"><div><h2>分类统计</h2><p>出差、计日按首个报销日；抵扣及未选日期的记录按创建日</p></div></div><div class="card-body"><div class="category-list">${C.KINDS.map(kind => { const subset = records.filter(c => c.kind === kind); const amount = subset.reduce((sum, claim) => sum + C.claimTotal(claim), 0); return `<div class="category-row"><span class="category-label">${uiIcon(CLAIM_ICONS[kind])}<strong>${escapeHTML(C.displayKind(kind))}报销</strong></span><span class="category-count">${subset.length} 条记录</span><span class="category-amount">${C.formatMoney(amount)}</span></div>`; }).join('')}</div></div></section>`;
  document.getElementById('home-year').addEventListener('change', event => { state.homeYear = Number(event.target.value); renderHome(); });
  document.getElementById('home-month').addEventListener('change', event => { state.homeMonth = Number(event.target.value); renderHome(); });
  document.querySelectorAll('.bar-column[data-month]').forEach((mark, index) => {
    const { key, items } = months[index];
    const show = event => showChartTooltip(event, mark, key, items);
    mark.addEventListener('pointerenter', show);
    mark.addEventListener('focus', show);
    mark.addEventListener('pointermove', event => moveTooltip(event, mark));
    mark.addEventListener('pointerleave', hideTooltip);
    mark.addEventListener('blur', hideTooltip);
  });
  const pie = document.querySelector('.pie-chart');
  if (!pie) return;
  const slices = [...pie.querySelectorAll('.pie-segment')].map(mark => {
    const index = Number(mark.dataset.statusIndex);
    const { status, records: items } = groups[index];
    mark.addEventListener('focus', event => showChartTooltip(event, mark, status, items));
    mark.addEventListener('blur', () => { if (mark.classList.contains('chart-active')) hideTooltip(); });
    return { mark, status, items, end: statusCounts.slice(0, index + 1).reduce((sum, count) => sum + count, 0) };
  });
  const trackPointer = event => {
    const rect = pie.getBoundingClientRect();
    const x = (event.clientX - rect.left) * 200 / rect.width - 100;
    const y = (event.clientY - rect.top) * 200 / rect.height - 100;
    const radius = Math.hypot(x, y);
    if (radius < 59 || radius > 97) return hideTooltip();
    const turn = (Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1;
    const slice = slices.find(item => item.end > turn * records.length);
    if (!slice) return;
    if (slice.mark.classList.contains('chart-active')) moveTooltip(event, slice.mark);
    else showChartTooltip(event, slice.mark, slice.status, slice.items);
  };
  pie.addEventListener('pointerenter', trackPointer);
  pie.addEventListener('pointermove', trackPointer);
  pie.addEventListener('pointerleave', hideTooltip);
  pie.addEventListener('mousedown', event => {
    if (event.button === 0) event.preventDefault();
  });
}
function statCard(label, value, unit, hint, icon) { return `<div class="stat-card"><span class="stat-icon">${uiIcon(icon)}</span><div class="label">${escapeHTML(label)}</div><div class="value">${escapeHTML(value)}<span style="font-size:12px;font-weight:500;margin-left:3px">${escapeHTML(unit)}</span></div><div class="hint">${escapeHTML(hint)}</div></div>`; }
function monthSeries(records) {
  const latest = records.map(C.claimPeriodDate).sort().at(-1);
  const now = state.homeYear ? new Date(state.homeYear, 11, 1) : latest ? new Date(`${latest}T12:00:00`) : new Date(); const points = [];
  for (let offset = 11; offset >= 0; offset--) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1); const key = `${date.getFullYear()}-${C.pad(date.getMonth() + 1)}`;
    const items = records.filter(claim => C.claimPeriodDate(claim).startsWith(key));
    points.push({ key, date, items, amount: items.reduce((sum, claim) => sum + C.claimTotal(claim), 0) });
  }
  return points;
}
function renderBars(points) {
  const max = Math.max(1, ...points.map(point => point.amount));
  return points.map(point => `<div class="bar-column" data-month="${point.key}" tabindex="0" aria-label="${point.key}，${C.formatMoney(point.amount)}"><div class="bar-fill" style="height:${Math.max(2, point.amount / max * 82)}%"></div><span>${point.date.getMonth() + 1}月</span></div>`).join('');
}
function homeFilteredClaims() {
  return state.claims.filter(claim => {
    const date = C.claimPeriodDate(claim);
    return (!state.homeYear || Number(date.slice(0, 4)) === state.homeYear) &&
      (!state.homeMonth || Number(date.slice(5, 7)) === state.homeMonth);
  });
}
function homeYearOptions() {
  const years = new Set([new Date().getFullYear(), ...state.claims.map(claim => Number(C.claimPeriodDate(claim).slice(0, 4)))]);
  return `<option value="0">所有年份</option>${[...years].sort((a, b) => b - a).map(year => `<option value="${year}" ${state.homeYear === year ? 'selected' : ''}>${year} 年</option>`).join('')}`;
}
function monthOptions(selected) {
  return `<option value="0">所有月份</option>${Array.from({ length: 12 }, (_, index) => index + 1).map(month => `<option value="${month}" ${selected === month ? 'selected' : ''}>${month} 月</option>`).join('')}`;
}
function showChartTooltip(event, mark, title, records) {
  hideTooltip();
  mark.classList.add('chart-active');
  mark.closest('.bar-chart, .pie-chart').classList.add('chart-has-active');
  const { total, days, invoiceCount, invoiceTotal } = C.stats(records);
  const dayText = records.some(claim => claim.kind !== '补助') ? ` · ${days} 天` : '';
  const tooltip = document.createElement('div'); tooltip.id = 'chart-tooltip'; tooltip.className = 'chart-tooltip';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.innerHTML = `<strong>${escapeHTML(title)}</strong><br>报销总额 ${C.formatMoney(total)}<br>${records.length} 条记录${dayText} · ${invoiceCount} 份发票<br>发票总额 ${C.formatMoney(invoiceTotal)}`;
  document.body.appendChild(tooltip);
  moveTooltip(event, mark);
}
function moveTooltip(event, mark) {
  const tooltip = document.getElementById('chart-tooltip'); if (!tooltip) return;
  const rect = (mark.closest('.pie-chart') || mark.querySelector('.bar-fill') || mark).getBoundingClientRect();
  const x = event.clientX ?? rect.right, y = event.clientY ?? rect.top;
  const width = tooltip.offsetWidth, height = tooltip.offsetHeight;
  const right = Math.max(x + 14, rect.right + 8);
  const left = right + width <= innerWidth - 12 ? right : Math.min(x - 14, rect.left - 8) - width;
  const top = Math.min(innerHeight - height - 12, y + 14);
  tooltip.style.left = `${Math.max(12, left)}px`; tooltip.style.top = `${Math.max(12, top)}px`;
}
function hideTooltip() {
  if (typeof document === 'undefined') return;
  document.getElementById('chart-tooltip')?.remove();
  document.querySelector('.chart-active')?.classList.remove('chart-active');
  document.querySelector('.chart-has-active')?.classList.remove('chart-has-active');
}

function renderClaim() {
  const claim = getClaim();
  if (!claim) { renderHome(); return; }
  C.normalize(claim);
  const main = document.getElementById('main-content');
  const trip = claim.kind === '出差';
  const tableScrolls = new Map([...main.querySelectorAll('.claim-editor-page .table-shell')].map(shell => [
    shell.querySelector('table')?.dataset.tableKey, { left: shell.scrollLeft, top: shell.scrollTop }
  ]));
  {
    const expenseIds = new Set(claim.expenses.map(expense => expense.id));
    const ledgerIds = new Set(claim.invoiceLedgerEntries.map(row => row.id));
    for (const id of state.checkedExpenses) if (!expenseIds.has(id)) state.checkedExpenses.delete(id);
    for (const id of state.checkedLedger) if (!ledgerIds.has(id)) state.checkedLedger.delete(id);
  }
  main.classList.add('claim-editor-page');
  main.classList.toggle('trip-editor-page', trip);
  main.innerHTML = `
    <div class="claim-editor-header">${pageHeader({
      eyebrow: trip ? '出差报销 / 费用工作台' : `${C.displayKind(claim.kind)}报销 / 报销清单`,
      title: '', subtitle: '',
      actions: `
        <span class="save-state" data-claim-save-state>${uiIcon('check')}已自动保存</span>
        <button class="btn import-invoices" data-action="import-ledger" ${state.busy ? 'disabled' : ''}>${iconLabel('download', '导入发票')}</button>
        <button class="btn export-invoices" data-action="export-invoices">${iconLabel('folder', '导出发票')}</button>
        <button class="btn soft" data-action="export-print">${iconLabel('printer', '打印发票')}</button>`
    }).replace('<h1></h1>', `<input class="title-input" data-field="title" value="${attr(claim.title)}" aria-label="报销名称" placeholder="报销名称">`) }</div>
    <div class="editor-layout">
      ${renderClaimMetrics(claim)}
      ${claim.kind === '补助' ? renderBasicCard(claim) : `<div class="info-calendar-row">${renderBasicCard(claim)}${renderCalendarCard(claim)}</div>`}
      ${renderCoverCard(claim)}
      ${renderLedgerCard(claim)}
      ${claim.kind === '出差' ? renderPersonDetailCard(claim) : ''}
      ${claim.kind === '出差' ? renderTripEditor(claim) : ''}
      <div class="editor-save-note">${uiIcon('shield')}<span>修改自动保存至本机 · 发票金额自动识别，可手动修改 · 发票数量按文件计</span></div>
    </div>`;
  bindClaimViewEvents();
  {
    for (const table of main.querySelectorAll('table[data-table-key]')) {
      const previous = tableScrolls.get(table.dataset.tableKey);
      if (previous) table.closest('.table-shell').scrollTo(previous);
    }
  }
  updateClaimHeader(claim);
  updateBatchActions();
}

function updateClaimHeader(claim) {
  if (typeof document === 'undefined' || getClaim()?.id !== claim.id) return;
  const header = document.querySelector('.claim-editor-header');
  if (!header) return;
  const pending = pendingSaves.has(claim.id) || activeSaves.has(claim.id);
  const failed = failedSaves.has(claim.id);
  const status = header.querySelector('[data-claim-save-state]');
  document.querySelector('.claim-editor-page .editor-layout').inert = state.busy;
  header.querySelector('.title-input').readOnly = state.busy;
  status.innerHTML = pending ? '正在保存…' : failed
    ? '<button class="danger-text" data-action="retry-claim-save">重试保存</button>'
    : `${uiIcon('check')}已自动保存`;
  header.querySelector('[data-action="import-ledger"]').disabled = state.busy || pending || failed;
  const cannotExport = state.busy || pending || failed || !C.invoiceCount(claim);
  header.querySelector('[data-action="export-invoices"]').disabled = cannotExport;
  header.querySelector('[data-action="export-print"]').disabled = cannotExport;
}

function updateBatchActions() {
  for (const [scope, ids] of [['expenses', state.checkedExpenses], ['ledger', state.checkedLedger]]) {
    const assign = document.querySelector(`[data-action="assign-checked-${scope}"]`);
    const remove = document.querySelector(`[data-action="delete-checked-${scope}"]`);
    const suffix = ids.size ? ` ${ids.size}` : '';
    if (assign) {
      assign.textContent = `变更报销人${suffix}`;
      assign.disabled = !ids.size;
    }
    if (remove) {
      remove.innerHTML = iconLabel('trash', `批量删除${suffix}`);
      remove.disabled = !ids.size;
    }
    const checks = [...document.querySelectorAll(`[data-action="check-${scope === 'expenses' ? 'expense' : 'ledger'}"]`)];
    const header = document.querySelector(`[data-action="select-all-${scope}"]`);
    if (header) {
      const count = checks.filter(check => check.checked).length;
      header.checked = count > 0 && count === checks.length;
      header.indeterminate = count > 0 && count < checks.length;
    }
  }
}

function renderClaimMetrics(claim) {
  const days = claim.kind === '补助' ? null : C.reimbursementDayCount(claim);
  const count = days == null ? 3 : 4;
  const missing = claim.kind === '出差' ? 0 : C.difference(claim);
  return `<section class="claim-metrics" style="--metric-count:${count}">
    ${days == null ? '' : metricCard('报销天数', `${days} 天`, 'calendar', 'days')}
    ${metricCard('报销总额', C.formatMoney(C.claimTotal(claim)), 'banknote', 'total')}
    ${metricCard('发票总额', C.formatMoney(C.invoiceTotal(claim)), 'fileText', 'invoice-total', missing > 0 ? `缺少 ${C.formatMoney(missing)}` : '')}
    ${metricCard('发票数量', `${C.invoiceCount(claim)} 份`, 'stack', 'invoice-count')}
  </section>`;
}
function metricCard(label, value, icon, tone, shortfall = '') {
  return `<div class="metric-card metric-card-${tone}"><div><span class="metric-label">${escapeHTML(label)}</span><strong>${escapeHTML(value)}</strong></div>${shortfall ? `<span class="metric-shortfall">${escapeHTML(shortfall)}</span>` : uiIcon(icon)}</div>`;
}

function renderMealRates(claim) {
  if (!claim.expenses.length) return '<div class="field span-12"><button class="btn" data-action="add-meal-rate">设置每日单价</button></div>';
  return claim.expenses.map((expense, index) => {
    const label = claim.expenses.length > 1 ? `每日单价 ${index + 1}` : '每日单价（元）';
    return `<div class="field span-12 meal-rate"><label for="rate-${attr(expense.id)}">${label}</label>
      <input id="rate-${attr(expense.id)}" data-expense-money="${attr(expense.id)}" data-property="unitPrice" inputmode="decimal" value="${C.inputMoney(expense.unitPrice)}">
      <span>${C.expenseDays(expense, claim)} 天 × ${C.formatMoney(expense.unitPrice)} = ${C.formatMoney(C.expenseTotal(expense, claim))}</span></div>`;
  }).join('');
}

function renderBasicCard(claim) {
  const purpose = C.ledgerPurpose(claim);
  return `<section class="card claim-basic-card claim-basic-card-${claim.kind === '出差' ? 'trip' : claim.kind === '餐补' ? 'meal' : 'allowance'}">
    <div class="card-header"><div><h2>基本信息</h2><p>${claim.kind === '补助' ? '报销人与用途' : '日期、报销人与费用自动关联'}</p></div></div>
    <div class="card-body">
      <div class="field-grid">
        <div class="field span-12"><label>报销人 · ${claim.travelerNames?.length || claim.travelers || 0} 人</label>${travelerTagInput(claim)}${claim.kind === '出差' ? '<small class="field-hint">首位报销人将作为主报销人</small>' : ''}</div>
        <div class="field ${claim.kind === '出差' ? 'span-4' : 'span-12'}"><label>部门</label><input data-field="department" value="${attr(claim.department)}" placeholder="填写部门"></div>
        ${claim.kind === '出差' ? `<div class="field span-8"><label>出差事由</label><input data-field="tripPurpose" value="${attr(purpose)}" placeholder="填写出差事由"></div>` : ''}
        ${claim.kind === '补助' ? `<div class="field span-3"><label>报销总额（元）</label><input data-money-field="allowanceAmount" inputmode="decimal" value="${C.inputMoney(C.claimTotal(claim))}"></div>` : ''}
        ${claim.kind === '餐补' ? renderMealRates(claim) : ''}
        ${claim.kind === '补助' ? `<div class="field span-9" style="align-content:end"><div class="settings-help">单独填写，与清单金额独立</div></div>` : ''}
        ${claim.kind !== '出差' ? `<div class="field span-12"><label>用途</label><input data-field="reimbursementPurpose" value="${attr(purpose)}" placeholder="${claim.kind === '餐补' ? '填写计日用途' : '填写用途，应用至清单每一行'}"></div>` : ''}
        <div class="field span-12 ${claim.kind === '出差' ? 'trip-note-field' : ''}"><label>${claim.kind === '出差' ? '备注' : '备注 / 报销事由'}</label><textarea data-field="note" placeholder="填写备注信息">${escapeHTML(claim.note)}</textarea></div>
        ${claim.kind !== '补助' ? `<div class="field span-12 claim-date-summary"><strong>${iconLabel('calendar', `共 ${claim.dates.length} 个报销日`)}</strong><small>${claim.dates.length ? `${claim.dates[0]}${claim.dates.length > 1 ? ` 至 ${claim.dates.at(-1)}` : ''} · ${claim.dates.length} 天` : '尚未选择日期'}</small></div>` : ''}
      </div>
    </div>
  </section>`;
}

function renderCalendarCard(claim) {
  return `<section class="card calendar-panel"><div class="card-header"><div><h2>报销日期</h2><p>点击多选，按下即可拖动扫选；可跨月</p></div></div><div class="card-body">${renderCalendar(claim)}</div></section>`;
}

function travelerTagInput(claim) {
  return `<div class="tag-input-shell" id="traveler-input-shell">
    ${(claim.travelerNames || []).map(name => `<span class="tag"><span data-edit-traveler="${attr(name)}" title="双击修改姓名">${escapeHTML(name)}</span><button type="button" data-action="remove-traveler" data-name="${attr(name)}" title="移除${attr(name)}">${uiIcon('close')}</button></span>`).join('')}
    <input id="traveler-input" placeholder="输入姓名，回车确认" aria-label="新增报销人" autocomplete="off">
  </div>`;
}

function renderCalendar(claim) {
  const selected = new Set(claim.dates || []);
  const first = new Date(state.calendarMonth.getFullYear(), state.calendarMonth.getMonth(), 1);
  const firstWeekday = (first.getDay() + 6) % 7;
  const start = new Date(first); start.setDate(1 - firstWeekday);
  const days = [];
  for (let index = 0; index < 42; index++) {
    const date = new Date(start); date.setDate(start.getDate() + index); const key = C.dayKey(date);
    days.push({ date, key, current: date.getMonth() === first.getMonth(), selected: selected.has(key) });
  }
  const summary = claim.dates.length ? `${claim.dates.length} 天 · ${claim.dates[0]}${claim.dates.length > 1 ? ` 至 ${claim.dates[claim.dates.length - 1]}` : ''}` : '尚未选择日期';
  return `<div class="calendar-card">
    <div class="calendar-head"><button type="button" class="btn icon-only" data-action="calendar-prev" aria-label="上个月">${uiIcon('chevronLeft')}</button><strong>${first.getFullYear()} 年 ${first.getMonth() + 1} 月</strong><button type="button" class="btn icon-only" data-action="calendar-today">今天</button><button type="button" class="btn icon-only" data-action="calendar-next" aria-label="下个月">${uiIcon('chevronRight')}</button></div>
    <div class="calendar-grid" id="calendar-grid">
      ${['一','二','三','四','五','六','日'].map(day => `<div class="calendar-weekday">${day}</div>`).join('')}
      ${days.map(day => `<button type="button" class="calendar-day ${day.current ? '' : 'other'} ${day.selected ? 'selected' : ''} ${day.key === C.dayKey() ? 'today' : ''}" data-calendar-day="${day.key}" title="${day.key} · 点击或拖动选择" aria-label="${day.key}" aria-pressed="${day.selected}">${day.date.getDate()}</button>`).join('')}
    </div>
    <div class="date-summary-row"><span class="date-summary">已选：${escapeHTML(summary)}</span><select class="calendar-quick-select" data-calendar-quick aria-label="快捷选择日期"><option value="">快捷选择</option><option value="workdays">选择本月工作日</option><option value="month">选择整月</option><option value="clear">清空所有日期</option></select></div>
  </div>`;
}

function renderTripEditor(claim) {
  const expenseKinds = C.expenseTypeOrder(claim).filter(kind => claim.expenses.some(expense => expense.kind === kind));
  const active = expenseKinds.includes(state.selectedExpenseType) ? state.selectedExpenseType : expenseKinds[0] || state.selectedExpenseType;
  state.selectedExpenseType = active;
  const batchActions = !expenseKinds.length ? '' : state.expenseBatch
    ? `${claim.travelerNames?.length ? '<button class="btn" data-action="assign-checked-expenses">变更报销人</button>' : ''}<button class="btn danger" data-action="delete-checked-expenses">${iconLabel('trash', `批量删除${state.checkedExpenses.size ? `（${state.checkedExpenses.size}）` : ''}`)}</button><button class="btn" data-action="toggle-expense-batch">完成</button>`
    : `<button class="btn" data-action="toggle-expense-batch">批量操作</button>`;
  return `<section class="card">
    <div class="card-header"><div><h2>费用明细</h2><p>费用、发票与金额在同一清单核对和管理</p></div><div class="header-actions">${batchActions}<button class="btn soft" data-action="add-expense">${iconLabel('plus', '添加费用')}</button></div></div>
    <div class="card-body">
      ${expenseKinds.length ? `<div class="expense-types" id="expense-types">${expenseKinds.map((kind, index) => { const group = claim.expenses.filter(e => e.kind === kind); const groupTotal = group.reduce((sum, expense) => sum + C.expenseTotal(expense, claim), 0); const invoices = group.reduce((sum, expense) => sum + (expense.invoices || []).length, 0); return `<button class="expense-tab ${active === kind ? 'active' : ''}" draggable="true" data-expense-tab="${kind}" data-index="${index}"><span class="expense-tab-title">${uiIcon(EXPENSE_ICONS[kind])}<span>${escapeHTML(kind)}</span><span class="tab-count">${group.length} 笔</span></span><strong>${C.formatMoney(groupTotal)}</strong><small>${kind === '出差补助' ? '无需发票' : `${invoices} 份发票`}</small></button>`; }).join('')}</div>${renderTripExpenseTable(claim, active)}<datalist id="trip-city-options">${TRIP_CITIES.map(city => `<option value="${city}"></option>`).join('')}</datalist>` : `<div class="empty-state" style="min-height:160px"><div><div class="empty-icon">${uiIcon('fileText')}</div><h3>还没有费用项目</h3><p class="subtitle">点击“添加费用”，开始记录补助、交通或住宿。</p></div></div>`}
      ${expenseKinds.length ? (() => { const group = claim.expenses.filter(e => e.kind === active); const invoices = group.reduce((sum, e) => sum + (e.invoices || []).length, 0); const total = group.reduce((sum, e) => sum + C.expenseTotal(e, claim), 0); return `<div class="selected-expense-summary"><div><strong>${escapeHTML(active)} · ${group.length} 笔</strong><span>合计 ${C.formatMoney(total)}${active === '出差补助' ? ' · 无需发票' : ` · ${invoices} 份发票 · 票面合计 ${C.formatMoney(group.flatMap(expense => expense.invoices).reduce((sum, invoice) => sum + Number(invoice.amount || 0), 0))}`}</span></div><button class="btn" data-action="add-another-expense">${iconLabel('plus', '再加一笔')}</button></div>`; })() : ''}
    </div>
  </section>`;
}

function renderTripExpenseTable(claim, kind) {
  const items = sortedExpenseItems(claim, kind);
  if (!items.length) return `<div class="table-shell"><div class="empty-state" style="min-height:180px"><div><div class="empty-icon">${uiIcon(EXPENSE_ICONS[kind])}</div><h3>还没有费用项目</h3><p class="subtitle">点击“添加费用”，或使用右上角“导入发票”。</p></div></div></div>`;
  const key = `expense.${claim.id}.${kind}`, page = pageData(key, items.length), visible = items.slice(page.offset, page.offset + page.size);
  let table;
  if (kind === '出差补助') table = renderSubsidyTable(claim, visible, page.offset);
  else if (kind === '火车' || kind === '飞机') table = renderTransportTable(claim, visible, kind, page.offset);
  else if (kind === '打车') table = renderTaxiTable(claim, visible, page.offset);
  else table = renderHotelTable(claim, visible, page.offset);
  return table + paginationControls(key, items.length) + '<div class="table-interaction-hint">拖动实线调整相邻列宽 · 点击表头排序 · 悬浮查看完整内容</div>';
}

function sortedExpenseItems(claim, kind) {
  const items = claim.expenses.filter(expense => expense.kind === kind);
  const sort = state.expenseSort[kind];
  if (!sort?.column || sort.ascending == null) return kind === '火车' ? [...items].sort((a, b) => (a.departureTime || '9999').localeCompare(b.departureTime || '9999')) : items;
  const value = expense => {
    const invoice = (expense.invoices || [])[0];
    const itinerary = (expense.itineraries || [])[0];
    switch (sort.column) {
      case 'person': return expense.claimant || '';
      case 'days': return C.expenseDays(expense, claim);
      case 'price': return Number(expense.unitPrice || 0);
      case 'total': return C.expenseTotal(expense, claim);
      case 'note': return expense.note || '';
      case 'departure': return expense.departureTime || '';
      case 'arrival': return expense.arrivalTime || '';
      case 'origin': return expense.origin || '';
      case 'destination': return expense.destination || '';
      case 'number': return invoice?.number || '';
      case 'invoice': return invoice?.name || '';
      case 'itinerary': return itinerary?.name || '';
      case 'amount': return Number(invoice?.amount || C.expenseTotal(expense, claim));
      default: return '';
    }
  };
  return [...items].sort((a, b) => {
    const av = value(a), bv = value(b);
    const result = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv), 'zh-CN');
    return sort.ascending ? result : -result;
  });
}

function expenseColumns(kind) { return EXPENSE_TABLE_COLUMNS[kind] || []; }
function expenseColumnGroup(claim, kind) {
  const key = `expense.${claim.id}.${kind}`;
  const overrides = state.tableWidths[key] || {};
  return `<colgroup>${expenseColumns(kind).map(([id, , width]) => `<col data-col-id="${id}" style="width:${overrides[id] || width}px">`).join('')}</colgroup>`;
}
function expenseHeader(kind, id, title, sortable = true) {
  if (!sortable) return `<th class="no-sort"><span class="column-title">${title}</span><span class="column-resizer" data-column-resizer="${id}"></span></th>`;
  const sort = state.expenseSort[kind], active = sort?.column === id;
  const arrow = active ? (sort.ascending ? '▲' : sort.ascending === false ? '▼' : '↕') : '↕';
  return `<th class="sortable-header"><button class="sort-header-button" data-action="expense-sort" data-expense-kind="${attr(kind)}" data-column="${id}">${title}<span class="sort-arrow ${active ? 'active' : ''}">${arrow}</span></button><span class="column-resizer" data-column-resizer="${id}"></span></th>`;
}
function expenseTableStart(claim, kind) {
  const key = `expense.${claim.id}.${kind}`;
  const widths = expenseColumns(kind).map(([id, , width]) => Number((state.tableWidths[key] || {})[id] || width));
  const minimum = widths.reduce((sum, width) => sum + width, 0);
  return `<div class="table-shell"><table class="data-table expense-table" data-table-key="${attr(key)}" style="min-width:${minimum}px">${expenseColumnGroup(claim, kind)}`;
}

function batchSequenceHeader(items) {
  const checked = items.length > 0 && items.every(item => state.checkedExpenses.has(item.id));
  return `<th class="no-sort sequence-select-header"><span class="column-title"><input type="checkbox" data-action="select-all-expenses" ${checked ? 'checked' : ''} title="全选当前页" aria-label="全选当前页"></span><span class="column-resizer" data-column-resizer="sequence"></span></th>`;
}

function expenseSequenceCell(expense, number) {
  if (!state.expenseBatch) return `<td>${number}</td>`;
  return `<td><input type="checkbox" data-action="check-expense" data-expense-id="${attr(expense.id)}" ${state.checkedExpenses.has(expense.id) ? 'checked' : ''} aria-label="选择第${number}行"></td>`;
}

function expenseField(expense, property, type = 'text', extra = '') {
  const value = expense[property] ?? '';
  return `<input class="cell-input" data-expense-id="${attr(expense.id)}" data-property="${property}" ${extra} value="${attr(value)}">`;
}

function personSelect(claim, expense) {
  return `<select class="cell-select" data-expense-id="${attr(expense.id)}" data-property="claimant"><option value="">未分配</option>${(claim.travelerNames || []).map(name => `<option ${expense.claimant === name ? 'selected' : ''}>${escapeHTML(name)}</option>`).join('')}</select>`;
}

function invoiceNumberStack(expense) {
  if (!expense.invoices.length) return '—';
  return `<div class="stacked-cell">${expense.invoices.map(invoice => `<input class="cell-input" data-invoice-id="${attr(invoice.id)}" data-invoice-property="number" value="${attr(invoice.number || '')}" aria-label="发票号码">`).join('')}</div>`;
}
function invoiceFileStack(expense) {
  if (!expense.invoices.length) return '—';
  return `<div class="stacked-cell">${expense.invoices.map(invoice => fileChip(invoice, ['invoice', expense.id, invoice.id])).join('')}</div>`;
}
function invoiceAmountStack(expense, property = 'unitPrice') {
  if (!expense.invoices.length) return `<input class="cell-input cell-money" data-expense-money="${attr(expense.id)}" data-property="${property}" value="${C.inputMoney(property === 'totalAmount' ? C.expenseTotal(expense, getClaim()) : expense.unitPrice)}" aria-label="费用金额">`;
  return `<div class="stacked-cell">${expense.invoices.map(invoice => `<input class="cell-input cell-money" inputmode="decimal" data-invoice-money="${attr(invoice.id)}" value="${C.inputMoney(invoice.amount)}" aria-label="发票金额">`).join('')}</div>`;
}
function itinerarySlots(expense) {
  const itineraries = [...(expense.itineraries || [])];
  const used = new Set();
  const slots = expense.invoices.map(invoice => {
    const number = C.invoiceKey(invoice.number);
    const match = itineraries.find(file => number && C.invoiceKey(file.referenceInvoiceNumber || file.number) === number && !used.has(file.id));
    if (!match) return null;
    used.add(match.id); return match;
  });
  for (const file of itineraries) {
    if (used.has(file.id)) continue;
    const index = slots.indexOf(null);
    if (index < 0) slots.push(file); else slots[index] = file;
  }
  return slots.length ? slots : [null];
}
function itineraryStack(expense) {
  if (!(expense.itineraries || []).length) return '—';
  return `<div class="stacked-cell">${itinerarySlots(expense).map(file => file
    ? fileChip(file, ['itinerary', expense.id, file.id])
    : '—'
  ).join('')}</div>`;
}

function renderSubsidyTable(claim, items, offset) {
  return `${expenseTableStart(claim, '出差补助')}<thead><tr>${state.expenseBatch ? batchSequenceHeader(items) : expenseHeader('出差补助', 'sequence', '序号', false)}${expenseHeader('出差补助', 'person', '报销人')}${expenseHeader('出差补助', 'days', '天数')}${expenseHeader('出差补助', 'price', '单价（元 / 天）')}${expenseHeader('出差补助', 'total', '合计（元）')}${expenseHeader('出差补助', 'note', '备注')}${expenseHeader('出差补助', 'operations', '操作', false)}</tr></thead><tbody>
    ${items.map((expense, index) => `<tr>${expenseSequenceCell(expense, offset + index + 1)}<td>${personSelect(claim, expense)}</td><td>${expenseDatesButton(expense, claim)}</td><td><input class="cell-input cell-money" data-expense-money="${attr(expense.id)}" data-property="unitPrice" value="${C.inputMoney(expense.unitPrice)}"></td><td><strong>${C.formatMoney(C.expenseTotal(expense, claim))}</strong></td><td>${expenseField(expense, 'note')}</td><td>${rowActions(expense, false, false)}</td></tr>`).join('')}
  </tbody></table></div>`;
}

function renderTransportTable(claim, items, kind, offset) {
  const train = kind === '火车';
  return `${expenseTableStart(claim, kind)}<thead><tr>${state.expenseBatch ? batchSequenceHeader(items) : expenseHeader(kind, 'sequence', '序号', false)}${expenseHeader(kind, 'person', '报销人')}${train ? expenseHeader(kind, 'departure', '出发日期') : ''}${expenseHeader(kind, 'origin', '起始地')}${train ? expenseHeader(kind, 'arrival', '到达日期') : ''}${expenseHeader(kind, 'destination', '目的地')}${expenseHeader(kind, 'number', '发票号码')}${expenseHeader(kind, 'invoice', '发票')}${expenseHeader(kind, 'amount', '发票金额（元）')}${expenseHeader(kind, 'operations', '操作', false)}</tr></thead><tbody>
    ${items.map((expense, index) => { return `<tr>
      ${expenseSequenceCell(expense, offset + index + 1)}<td>${personSelect(claim, expense)}</td>
      ${train ? `<td><input class="cell-input" type="date" data-expense-id="${attr(expense.id)}" data-property="departureTime" value="${attr((expense.departureTime || '').slice(0,10))}"></td>` : ''}
      <td>${expenseField(expense, 'origin', 'text', 'list="trip-city-options" placeholder="起始地" aria-label="起始地"')}</td>
      ${train ? `<td><input class="cell-input" type="date" data-expense-id="${attr(expense.id)}" data-property="arrivalTime" value="${attr((expense.arrivalTime || expense.departureTime || '').slice(0,10))}"></td>` : ''}
      <td>${expenseField(expense, 'destination', 'text', 'list="trip-city-options" placeholder="目的地" aria-label="目的地"')}</td>
      <td>${invoiceNumberStack(expense)}</td>
      <td>${invoiceFileStack(expense)}</td>
      <td>${invoiceAmountStack(expense)}</td>
      <td>${rowActions(expense, false)}</td></tr>`; }).join('')}
  </tbody></table></div>`;
}

function renderTaxiTable(claim, items, offset) {
  return `${expenseTableStart(claim, '打车')}<thead><tr>${state.expenseBatch ? batchSequenceHeader(items) : expenseHeader('打车', 'sequence', '序号', false)}${expenseHeader('打车', 'person', '报销人')}${expenseHeader('打车', 'number', '发票号码')}${expenseHeader('打车', 'invoice', '发票')}${expenseHeader('打车', 'itinerary', '行程单')}${expenseHeader('打车', 'amount', '发票金额（元）')}${expenseHeader('打车', 'operations', '操作', false)}</tr></thead><tbody>
    ${items.map((expense, index) => { return `<tr>
      ${expenseSequenceCell(expense, offset + index + 1)}<td>${personSelect(claim, expense)}</td>
      <td>${invoiceNumberStack(expense)}</td>
      <td>${invoiceFileStack(expense)}</td>
      <td>${itineraryStack(expense)}</td>
      <td>${invoiceAmountStack(expense)}</td>
      <td>${rowActions(expense, true)}</td></tr>`; }).join('')}
  </tbody></table></div>`;
}

function renderHotelTable(claim, items, offset) {
  return `${expenseTableStart(claim, '住宿')}<thead><tr>${state.expenseBatch ? batchSequenceHeader(items) : expenseHeader('住宿', 'sequence', '序号', false)}${expenseHeader('住宿', 'person', '报销人')}${expenseHeader('住宿', 'days', '入住晚数')}${expenseHeader('住宿', 'number', '发票号码')}${expenseHeader('住宿', 'invoice', '发票')}${expenseHeader('住宿', 'amount', '发票金额（元）')}${expenseHeader('住宿', 'operations', '操作', false)}</tr></thead><tbody>
    ${items.map((expense, index) => { return `<tr>${expenseSequenceCell(expense, offset + index + 1)}<td>${personSelect(claim, expense)}</td><td>${expenseDatesButton(expense, claim)}</td>
      <td>${invoiceNumberStack(expense)}</td>
      <td>${invoiceFileStack(expense)}</td>
      <td>${invoiceAmountStack(expense, 'totalAmount')}</td>
      <td>${rowActions(expense, false)}</td></tr>`; }).join('')}
  </tbody></table></div>`;
}

function rowActions(expense, itinerary, acceptsInvoices = true) {
  return `<div class="row-actions">
    <button class="row-action" data-action="copy-expense" data-expense-id="${attr(expense.id)}" title="复制行">${uiIcon('copy')}</button>
    ${acceptsInvoices ? `<button class="row-action expense-file-actions" data-action="expense-file-actions" data-expense-id="${attr(expense.id)}" title="附件操作" aria-label="附件操作">${uiIcon('upload')}</button>` : ''}
    <button class="row-action danger" data-action="delete-expense" data-expense-id="${attr(expense.id)}" title="删除行">${uiIcon('trash')}</button>
  </div>`;
}

function fileChip(file, dataset) {
  const attributes = `data-scope="${attr(dataset[0])}" data-expense-id="${attr(dataset[1])}" data-file-id="${attr(dataset[2])}"`;
  if (dataset[0] !== 'cover') {
    const ext = file.name.match(/\.[^.]+$/)?.[0] || '';
    const stem = ext ? file.name.slice(0, -ext.length) : file.name;
    return `<div class="trip-file-cell" title="${attr(file.name)}"><button class="file-chip" data-action="preview-file" ${attributes} aria-label="预览 ${attr(file.name)}">${uiIcon('fileText')}</button>
      <input class="cell-input" data-file-name ${attributes} aria-label="附件文件名" value="${attr(stem)}"><small>${escapeHTML(ext)}</small></div>`;
  }
  const thumbnail = dataset[0] === 'cover' && file.mime?.startsWith('image/') ? ' data-cover-thumbnail' : '';
  return `<button class="file-chip" data-action="preview-file" ${attributes}${thumbnail} title="${attr(file.name)}">${uiIcon('fileText')}<span>${escapeHTML(file.name)}</span></button>`;
}

function sortedLedgerRows(claim) {
  let rows = C.ledgerRows(claim, state.ledgerSort.ascending == null);
  if (!state.ledgerSort.column || state.ledgerSort.ascending == null) return rows;
  const getValue = row => {
    switch (state.ledgerSort.column) {
      case 'date': return row.date || '';
      case 'person': return row.claimant || '';
      case 'number': return row.invoice?.number || '';
      case 'invoice': return row.invoice?.name || '';
      case 'amount': return Number(row.invoice?.amount || 0);
      case 'reimbursement': return Number(row.reimbursementAmount || 0);
      case 'detail': return row.detail || '';
      case 'purpose': return row.purpose || '';
      default: return '';
    }
  };
  return [...rows].sort((a, b) => {
    const av = getValue(a), bv = getValue(b); const result = typeof av === 'number' ? av - bv : String(av).localeCompare(String(bv), 'zh-CN');
    return state.ledgerSort.ascending ? result : -result;
  });
}

function ledgerHeader(id, title) {
  const active = state.ledgerSort.column === id;
  const arrow = active ? (state.ledgerSort.ascending === true ? '▲' : state.ledgerSort.ascending === false ? '▼' : '↕') : '';
  if (id === 'sequence') return `<th class="no-sort"><span class="column-title">${title}</span><span class="column-resizer" data-column-resizer="${id}"></span></th>`;
  return `<th class="sortable-header"><button class="sort-header-button" data-action="ledger-sort" data-column="${id}">${title}<span class="sort-arrow ${active ? 'active' : ''}">${arrow || '↕'}</span></button><span class="column-resizer" data-column-resizer="${id}"></span></th>`;
}

function renderLedgerCard(claim) {
  const rows = sortedLedgerRows(claim);
  const key = `ledger.${claim.id}`, page = pageData(key, rows.length), visibleRows = rows.slice(page.offset, page.offset + page.size);
  const overrides = state.tableWidths[key] || {};
  const columns = LEDGER_COLUMNS;
  const colgroup = `<colgroup>${columns.map(([id, , width]) => `<col data-col-id="${id}" style="width:${overrides[id] || width}px">`).join('')}</colgroup>`;
  const minimum = columns.reduce((sum, [id, , width]) => sum + (overrides[id] || width), 0);
  const ledgerSequenceHeader = state.ledgerBatch
    ? `<th class="no-sort sequence-select-header"><span class="column-title"><input type="checkbox" data-action="select-all-ledger" ${visibleRows.length && visibleRows.every(row => state.checkedLedger.has(row.id)) ? 'checked' : ''} title="全选当前页" aria-label="全选当前页"></span><span class="column-resizer" data-column-resizer="sequence"></span></th>`
    : ledgerHeader('sequence', '序号');
  const batchActions = state.ledgerBatch
    ? `${claim.travelerNames?.length ? '<button class="btn" data-action="assign-checked-ledger">变更报销人</button>' : ''}<button class="btn danger" data-action="delete-checked-ledger">${iconLabel('trash', `批量删除${state.checkedLedger.size ? `（${state.checkedLedger.size}）` : ''}`)}</button><button class="btn" data-action="toggle-ledger-batch">完成</button>`
    : `<button class="btn" data-action="toggle-ledger-batch">批量操作</button>`;
  return `<section class="card" id="ledger-card">
    <div class="card-header"><div><h2>报销清单</h2><p>${claim.kind === '出差' ? '发票与费用逐行核对' : '发票与费用逐行核对，报销总额与发票金额独立统计'}</p></div><div class="ledger-tools">${batchActions}<button class="btn" data-action="export-ledger">${iconLabel('download', '导出')}</button></div></div>
    <div class="card-body">${rows.length ? `<div class="table-shell"><table class="data-table ledger-table" data-table-key="${attr(key)}" style="min-width:${minimum}px">${colgroup}<thead><tr>${ledgerSequenceHeader}${ledgerHeader('date', '日期')}${ledgerHeader('person', '报销人')}${ledgerHeader('number', '发票号码')}${ledgerHeader('invoice', '发票')}${ledgerHeader('amount', '发票金额（元）')}${ledgerHeader('reimbursement', '报销单金额（元）')}${ledgerHeader('detail', '明细')}${ledgerHeader('purpose', '用途')}<th class="no-sort"><span class="column-title">操作</span><span class="column-resizer" data-column-resizer="operations"></span></th></tr></thead><tbody>
      ${visibleRows.map((row, index) => `<tr>
        ${ledgerSequenceCell(row, page.offset + index + 1)}<td><input class="cell-input" type="date" data-ledger-id="${attr(row.id)}" data-ledger-property="date" value="${attr(row.date || '')}"></td>
        <td><select class="cell-select" data-ledger-id="${attr(row.id)}" data-ledger-property="claimant"><option value="">未填写</option>${C.uniqueNames([...(claim.travelerNames || []), row.claimant].filter(Boolean)).map(name => `<option ${row.claimant === name ? 'selected' : ''}>${escapeHTML(name)}</option>`).join('')}</select></td>
        <td><input class="cell-input" data-invoice-id="${attr(row.invoice?.id)}" data-invoice-property="number" value="${attr(row.invoice?.number || '')}"></td>
        <td>${row.invoice ? fileChip(row.invoice, ['invoice', row.expenseID, row.invoice.id]) : '—'}</td>
        <td><input class="cell-input cell-money" inputmode="decimal" data-invoice-money="${attr(row.invoice?.id)}" value="${C.inputMoney(row.invoice?.amount || 0)}"></td>
        <td><input class="cell-input cell-money" inputmode="decimal" data-ledger-money="${attr(row.id)}" value="${C.inputMoney(row.reimbursementAmount || 0)}"></td>
        <td><input class="cell-input" data-ledger-id="${attr(row.id)}" data-ledger-property="detail" value="${attr(row.detail || '')}"></td>
        <td><span title="${attr(row.purpose)}">${escapeHTML(row.purpose || '未填写')}</span></td>
        <td><div class="row-actions"><button class="row-action" data-action="copy-ledger" data-ledger-id="${attr(row.id)}" title="复制行">${uiIcon('copy')}</button><button class="row-action" data-action="replace-ledger" data-ledger-id="${attr(row.id)}" title="上传发票">${uiIcon('upload')}</button><button class="row-action danger" data-action="delete-ledger" data-ledger-id="${attr(row.id)}" title="删除行">${uiIcon('trash')}</button></div></td>
      </tr>`).join('')}</tbody></table></div>` : `<div class="empty-state" style="min-height:170px"><div><div class="empty-icon">${uiIcon('fileText')}</div><h3>暂无发票</h3><p class="subtitle">点击右上角“导入发票”，支持一次选择多个 PDF。</p></div></div>`}
      <div class="table-footer"><span>${rows.length} 行 · ${C.invoiceCount(claim)} 份发票</span><span>票面合计 <strong>${C.formatMoney(C.invoiceTotal(claim))}</strong></span><span class="ledger-reimbursement">报销单金额合计 <strong>${C.formatMoney(rows.reduce((sum, row) => sum + Number(row.reimbursementAmount || 0), 0))}</strong></span></div>
      <div class="table-footer ledger-difference"><span>差额（报销总额 − 发票总额） <strong>${C.formatMoney(C.difference(claim))}</strong></span><span>${claim.kind === '出差' ? '用途自动取出差事由，报销总额按费用明细计算。' : claim.kind === '餐补' ? '报销总额按天数 × 单价计算，与清单金额独立。' : '报销总额在基本信息中填写，与清单金额独立。'}</span></div>
      ${rows.length ? paginationControls(key, rows.length) : ''}
    </div>
  </section>`;
}

function ledgerSequenceCell(row, number) {
  return state.ledgerBatch
    ? `<td><input type="checkbox" data-action="check-ledger" data-ledger-id="${attr(row.id)}" ${state.checkedLedger.has(row.id) ? 'checked' : ''} aria-label="选择第${number}行"></td>`
    : `<td>${number}</td>`;
}

function renderPersonDetailCard(claim) {
  const names = C.personNames(claim);
  return `<section class="card"><div class="card-header"><div><h2>个人明细</h2><p>每笔费用归属一位报销人；个人合计与整体总额同步</p></div><button class="btn soft" data-action="preview-summary">${iconLabel('eye', '预览清单')}</button></div><div class="card-body">
    <div class="person-summary-row">${names.map(name => {
      const expenses = C.personExpenses(claim, name);
      const amount = expenses.reduce((sum, expense) => sum + C.expenseTotal(expense, claim), 0);
      const days = C.personDays(claim, name);
      const invoices = expenses.reduce((sum, expense) => sum + (expense.invoices || []).length, 0);
      return `<button class="person-summary-card" data-action="preview-person" data-person="${attr(name ?? '未分配')}"><span class="person-summary-name">${uiIcon('user')}${escapeHTML(name ?? '未分配')}</span><strong>${C.formatMoney(amount)}</strong><small>${days} 天 · ${expenses.length} 笔 · ${invoices} 份发票</small></button>`;
    }).join('')}</div>
  </div></section>`;
}

function renderCoverCard(claim) {
  const subtitle = claim.kind === '出差' ? '出差报销单按所有出差人合并预览' : '填写日期、用途、大写金额、制单及领款人';
  const help = '支持 PNG、JPEG、HEIC、TIFF、BMP、GIF，按上传顺序打印。';
  return `<section class="card"><div class="card-header"><div><h2>报销单</h2><p>${subtitle}；打印时排在本记录发票上方</p></div><div class="header-actions"><button class="btn" data-action="preview-form">${iconLabel('fileText', '预览报销单')}</button><button class="btn soft" data-action="upload-cover">${iconLabel('upload', '上传图片')}</button></div></div><div class="card-body">
    ${(claim.covers || []).length ? claim.covers.map(file => `<div class="cover-row">${fileChip(file, ['cover', '', file.id])}<button class="row-action danger" data-action="delete-cover" data-file-id="${attr(file.id)}" title="删除报销单">${uiIcon('trash')}</button></div>`).join('') : `<div class="settings-help">${help}</div>`}
  </div></section>`;
}

function renderSettings() {
  const path = state.dataPath || {};
  const databaseStatus = path.ready === false ? `数据库异常：${path.error || '无法载入数据'}` : '数据库就绪';
  document.getElementById('main-content').innerHTML = `${pageHeader({ title: '设置', subtitle: '偏好修改自动保存到这台电脑。' })}
    <div class="settings-layout">
      <section class="card"><div class="card-header"><div><h2>通用</h2><p>选择下次打开软件时显示的页面</p></div></div><div class="card-body"><div class="field"><label>启动页面</label><select data-setting="startup"><option value="home" ${state.settings.startup === 'home' ? 'selected' : ''}>首页</option><option value="records" ${state.settings.startup === 'records' ? 'selected' : ''}>全部记录</option></select></div></div></section>
      <section class="card"><div class="card-header"><div><h2>界面文字</h2><p>显示在左下角设置按钮上方，最多 14 字</p></div></div><div class="card-body">${settingField('设置按钮上方文字', 'caption', '轻记每一笔，安心每一天')}</div></section>
      <section class="card"><div class="card-header"><div><h2>默认值</h2><p>用于新建记录或添加费用；已有记录保留当前设置</p></div></div><div class="card-body"><div class="settings-grid">
        ${settingField('报销人', 'traveler', '多个姓名用逗号分隔')}${settingField('出差补助 / 人天', 'subsidyPrice', '例如 50.00', 'money')}${settingField('计日 / 天', 'mealPrice', '例如 30.00', 'money')}${settingField('部门', 'department', '默认部门')}${settingField('出差事由', 'tripPurpose', '默认出差事由')}${settingField('计日用途', 'mealPurpose', '例如 招待费')}
      </div></div></section>
      <section class="card"><div class="card-header"><div><h2>附件命名</h2><p>上传后自动重命名，重复时自动添加 _1、_2 等后缀</p></div></div><div class="card-body"><div class="settings-grid">${settingField('发票命名格式', 'invoiceFormat', '{报销人}{发票号码}')}${settingField('行程单命名格式', 'itineraryFormat', '{报销人}{行程单号}')}</div><div class="settings-help" style="margin-top:10px">可用字段：{报销人}、{发票号码}、{行程单号}、{报销名称}、{费用类型}、{原文件名}、{日期}</div></div></section>
      <section class="card"><div class="card-header"><div><h2>打印发票</h2><p>仅导出报销单、发票与行程单，不添加文字说明</p></div></div><div class="card-body"><div class="settings-help">每页上下各一张，火车票连续打印两份；行程单自动裁切底部空白，PDF 的全部页面均保留。</div><div class="header-actions" style="margin-top:12px"><span class="settings-help">共 ${state.claims.length} 条记录 · ${state.claims.reduce((sum, claim) => sum + C.invoiceCount(claim), 0)} 份发票</span><button class="btn primary" data-action="print-all" ${state.claims.length ? '' : 'disabled'}>${iconLabel('printer', '打印全部发票')}</button><button class="btn" data-action="export-all-invoices" ${state.claims.length ? '' : 'disabled'}>${iconLabel('folder', '导出发票')}</button></div></div></section>
      <section class="card"><div class="card-header"><div><h2>数据与存储</h2><p>SQLite 本地数据库；发票、行程单与报销单保留独立副本</p></div></div><div class="card-body"><div class="field"><label>数据存储路径</label><div class="mono">${escapeHTML(path.root || '')}</div></div><div class="field" style="margin-top:10px"><label>数据库文件</label><div class="mono">${escapeHTML(path.database || '')}</div><small class="field-hint" role="status">${escapeHTML(databaseStatus)}</small></div><div class="header-actions" style="margin-top:12px"><button class="btn" data-action="copy-data-path">${iconLabel('copy', '复制路径')}</button><button class="btn" data-action="open-data-dir">${iconLabel('folder', '打开数据目录')}</button></div><div class="settings-help" style="margin-top:10px">备份时先退出软件，再复制整个数据文件夹；恢复时整体还原。</div></div></section>
      <section class="card"><div class="card-header"><div><h2>关于 Reimbur</h2><p>版本 ${escapeHTML(state.appVersion)} · Windows 软件</p></div></div><div class="card-body"><div style="display:flex;justify-content:space-between;gap:12px;align-items:center"><div><strong>支持 Windows 10/11 · Electron / SQLite / PDF.js</strong><p class="settings-help">数据仅保存在本机，修改自动保存。票面金额自动识别并支持手动修改，未识别时请补填；行程单不计入发票统计。</p></div><button class="btn soft" data-action="github">GitHub · SherlockerSun/Reimbur</button></div></div></section>
    </div>`;
}
function settingField(label, key, placeholder, type = '') {
  return `<div class="field"><label>${escapeHTML(label)}</label><input ${type === 'money' ? 'inputmode="decimal"' : ''} data-setting="${key}" value="${attr(state.settings[key] || '')}" placeholder="${attr(placeholder)}"></div>`;
}

function bindClaimViewEvents() {
  const claim = getClaim(); if (!claim) return;
  const grid = document.getElementById('calendar-grid');
  if (grid) {
    grid.addEventListener('pointerdown', beginCalendarSweep);
    grid.addEventListener('pointerover', moveCalendarSweep);
    grid.addEventListener('click', event => {
      const button = event.target.closest('[data-calendar-day]');
      if (event.detail !== 0 || !button) return;
      const dates = new Set(claim.dates);
      const date = button.dataset.calendarDay;
      if (dates.has(date)) dates.delete(date); else dates.add(date);
      claim.dates = [...dates].sort();
      queueSave({ sidebar: true });
      renderClaim();
    });
  }
  const traveler = document.getElementById('traveler-input');
  if (traveler) {
    traveler.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); commitTravelerInput(); } });
    traveler.addEventListener('blur', commitTravelerInput);
  }
  document.querySelectorAll('[data-edit-traveler]').forEach(label => {
    label.addEventListener('dblclick', () => editTravelerTag(label));
  });
  document.querySelectorAll('[data-expense-tab]').forEach(tab => {
    tab.addEventListener('dragstart', event => { event.dataTransfer.setData('text/plain', tab.dataset.expenseTab); tab.classList.add('dragging'); });
    tab.addEventListener('dragend', () => tab.classList.remove('dragging'));
    tab.addEventListener('dragover', event => event.preventDefault());
    tab.addEventListener('drop', event => { event.preventDefault(); reorderExpenseType(event.dataTransfer.getData('text/plain'), tab.dataset.expenseTab); });
  });
  document.querySelectorAll('.file-chip').forEach(chip => {
    const track = event => {
      if (hoverChip === chip) moveAttachmentHover(event);
      else scheduleAttachmentHover(chip, event);
    };
    chip.addEventListener('pointerenter', track);
    chip.addEventListener('pointermove', track);
    chip.addEventListener('pointerleave', hideAttachmentHover);
    chip.addEventListener('pointerdown', hideAttachmentHover);
  });
  document.querySelectorAll('[data-cover-thumbnail]').forEach(async button => {
    const file = claim.covers.find(item => item.id === button.dataset.fileId);
    try {
      const data = await API.readAttachment(file.storedName);
      const image = document.createElement('img');
      image.alt = '';
      image.src = data.previewDataUrl || await renderImageData(new Uint8Array(data.data), data.mime);
      if (button.isConnected) button.querySelector('.ui-icon')?.replaceWith(image);
    } catch { /* Full preview reports the attachment error when opened. */ }
  });
  // Keep file pickers responsive even when a native button swallows the
  // delegated body click in Electron/Windows.
  document.querySelectorAll('[data-action="import-ledger"]').forEach(button => button.addEventListener('click', event => {
    event.stopPropagation(); importIntoLedger(button);
  }));
  document.querySelectorAll('[data-action="upload-expense"]').forEach(button => button.addEventListener('click', event => {
    event.stopPropagation(); importIntoExpense(button.dataset.expenseId, 'invoice');
  }));
  document.querySelectorAll('[data-action="upload-itinerary"]').forEach(button => button.addEventListener('click', event => {
    event.stopPropagation(); importIntoExpense(button.dataset.expenseId, 'itinerary');
  }));
  document.querySelectorAll('[data-action="upload-cover"]').forEach(button => button.addEventListener('click', event => {
    event.stopPropagation(); importCover();
  }));
  bindTableResizers();
}

function bindTableResizers() {
  document.querySelectorAll('.data-table[data-table-key]').forEach(table => {
    const columns = [...table.querySelectorAll('colgroup col')];
    table.querySelectorAll('[data-column-resizer]').forEach(handle => {
      handle.addEventListener('pointerdown', event => {
        event.preventDefault(); event.stopPropagation();
        const columnId = handle.dataset.columnResizer;
        const index = columns.findIndex(column => column.dataset.colId === columnId);
        if (index < 0) return;
        const startX = event.clientX;
        const firstWidth = columns[index].getBoundingClientRect().width;
        let next = columns[index + 1];
        if (next?.dataset.colId === 'operations') next = null;
        if (!next) return;
        const nextWidth = next?.getBoundingClientRect().width || 0;
        const tableKey = table.dataset.tableKey;
        const move = moveEvent => {
          const delta = moveEvent.clientX - startX;
          const minimum = id => table.classList.contains('ledger-table') ? LEDGER_MINIMUMS[id] : (id === 'sequence' ? 44 : 56);
          const maxWidth = next ? firstWidth + nextWidth - minimum(next.dataset.colId) : Infinity;
          const width = Math.min(maxWidth, Math.max(minimum(columnId), firstWidth + delta));
          const applied = width - firstWidth;
          columns[index].style.width = `${width}px`;
          if (next) next.style.width = `${nextWidth - applied}px`;
        };
        const finish = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', finish);
          window.removeEventListener('pointercancel', finish);
          document.body.classList.remove('resizing-column');
          state.tableWidths[tableKey] = state.tableWidths[tableKey] || {};
          state.tableWidths[tableKey][columnId] = Number.parseFloat(columns[index].style.width) || firstWidth;
          if (next?.dataset.colId) state.tableWidths[tableKey][next.dataset.colId] = Number.parseFloat(next.style.width) || nextWidth;
          persistTableWidths(tableKey);
        };
        document.body.classList.add('resizing-column');
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', finish, { once: true });
        window.addEventListener('pointercancel', finish, { once: true });
      });
    });
  });
}

async function handleClick(event) {
  const actionElement = event.target.closest('[data-action]');
  if (actionElement) {
    const action = actionElement.dataset.action;
    if (action === 'open-utility') { openUtility(actionElement.dataset.tool, actionElement); return; }
    if (action === 'open-record') {
      if (event.target.matches('[data-action="check-record"]') || event.target.closest('[data-action="record-status-menu"]')) return;
      selectRecord(actionElement.dataset.id); return;
    }
    if (action === 'check-record') {
      event.stopPropagation();
      const id = actionElement.dataset.id;
      actionElement.checked ? state.checked.add(id) : state.checked.delete(id);
      updateRecordBatchActions();
      return;
    }
    if (action === 'toggle-record-group') {
      state.recordGroups[actionElement.dataset.status] = state.recordGroups[actionElement.dataset.status] === false;
      renderSidebar(); return;
    }
    if (action === 'record-status-menu') {
      event.stopPropagation();
      const rect = actionElement.getBoundingClientRect();
      openRecordStatusMenu(actionElement.dataset.id, rect.left, rect.bottom + 4); return;
    }
    if (action === 'new-claim') return createClaim(state.kindFilter);
    if (action === 'record-new') return state.allRecords || !state.kindFilter ? openKindPicker() : createClaim(state.kindFilter);
    if (action === 'create-kind') return createClaim(actionElement.dataset.kind);
    if (action === 'close-modal') return closeModal();
    if (action === 'retry-claim-save') { queueSave({ sidebar: true, main: true }); return; }
    if (action === 'add-meal-rate') {
      const claim = getClaim();
      if (claim?.kind === '餐补' && !claim.expenses.length) {
        claim.expenses.push(C.makeExpense('餐补', state.settings.mealPrice, claim.travelerNames[0] || null));
        queueSave({ sidebar: true, main: true });
        renderClaim();
      }
      return;
    }
    if (action === 'toggle-records') { toggleRecordsPanel(); return; }
    if (action === 'expense-file-actions') { openExpenseFileActions(actionElement); return; }
    if (action === 'toggle-expense-batch') { state.expenseBatch = !state.expenseBatch; state.checkedExpenses.clear(); renderClaim(); return; }
    if (action === 'check-expense') {
      event.stopPropagation();
      actionElement.checked ? state.checkedExpenses.add(actionElement.dataset.expenseId) : state.checkedExpenses.delete(actionElement.dataset.expenseId);
      updateBatchActions();
      return;
    }
    if (action === 'select-all-expenses') {
      const claim = getClaim();
      if (!claim) return;
      const items = sortedExpenseItems(claim, state.selectedExpenseType);
      const page = pageData(`expense.${claim.id}.${state.selectedExpenseType}`, items.length);
      const visible = items.slice(page.offset, page.offset + page.size);
      const allSelected = visible.length > 0 && visible.every(expense => state.checkedExpenses.has(expense.id));
      if (allSelected) visible.forEach(expense => state.checkedExpenses.delete(expense.id));
      else visible.forEach(expense => state.checkedExpenses.add(expense.id));
      renderClaim(); return;
    }
    if (action === 'delete-checked-expenses') { return deleteCheckedExpenses(); }
    if (action === 'assign-checked-expenses') { return assignCheckedExpenses(); }
    if (action === 'toggle-ledger-batch') { state.ledgerBatch = !state.ledgerBatch; state.checkedLedger.clear(); renderClaim(); return; }
    if (action === 'check-ledger') {
      event.stopPropagation();
      actionElement.checked ? state.checkedLedger.add(actionElement.dataset.ledgerId) : state.checkedLedger.delete(actionElement.dataset.ledgerId);
      updateBatchActions();
      return;
    }
    if (action === 'select-all-ledger') {
      const claim = getClaim();
      if (!claim) return;
      const rows = sortedLedgerRows(claim);
      const page = pageData(`ledger.${claim.id}`, rows.length);
      const visible = rows.slice(page.offset, page.offset + page.size);
      const allSelected = visible.length > 0 && visible.every(row => state.checkedLedger.has(row.id));
      if (allSelected) visible.forEach(row => state.checkedLedger.delete(row.id));
      else visible.forEach(row => state.checkedLedger.add(row.id));
      renderClaim(); return;
    }
    if (action === 'delete-checked-ledger') { return deleteCheckedLedger(); }
    if (action === 'assign-checked-ledger') { return assignCheckedLedger(); }
    if (action === 'toggle-batch') { state.batch = !state.batch; state.checked.clear(); renderSidebar(); return; }
    if (action === 'delete-checked') return deleteChecked();
    if (action === 'select-all') {
      const visible = filteredRecords().filter(claim => state.recordGroups[claim.savedStatus]);
      if (visible.length === state.checked.size) state.checked.clear();
      else state.checked = new Set(visible.map(claim => claim.id));
      renderSidebar();
      return;
    }
    if (action === 'show-all-trip') { showRecords(); return; }
    if (action === 'settings') { showSettings(); return; }
    if (action === 'github') { API.openExternal('https://github.com/SherlockerSun/Reimbur'); return; }
    if (action === 'copy-data-path') { API.copyText(state.dataPath?.root || ''); showToast('数据路径已复制'); return; }
    if (action === 'open-data-dir') { API.openDataDir(); return; }
    if (action === 'calendar-prev' || action === 'calendar-next') {
      const offset = action === 'calendar-prev' ? -1 : 1;
      state.calendarMonth = new Date(state.calendarMonth.getFullYear(), state.calendarMonth.getMonth() + offset, 1);
      renderClaim(); return;
    }
    if (action === 'calendar-today') { state.calendarMonth = new Date(); renderClaim(); return; }
    if (action === 'remove-traveler') { removeTraveler(actionElement.dataset.name); return; }
    if (action === 'add-expense') { openExpenseKindMenu(actionElement); return; }
    if (action === 'add-another-expense') { addTripExpenses(); return; }
    if (action === 'expense-dates') { openExpenseDates(actionElement.dataset.expenseId); return; }
    if (action === 'import-ledger') { return importIntoLedger(actionElement); }
    if (action === 'upload-expense') { return importIntoExpense(actionElement.dataset.expenseId, 'invoice'); }
    if (action === 'upload-itinerary') { return importIntoExpense(actionElement.dataset.expenseId, 'itinerary'); }
    if (action === 'preview-file') { return previewFile(actionElement.dataset.scope, actionElement.dataset.expenseId, actionElement.dataset.fileId); }
    if (action === 'delete-expense') { return deleteExpense(actionElement.dataset.expenseId); }
    if (action === 'copy-expense') { return copyExpense(actionElement.dataset.expenseId); }
    if (action === 'delete-ledger') { return deleteLedgerRow(actionElement.dataset.ledgerId); }
    if (action === 'copy-ledger') { return copyLedgerRow(actionElement.dataset.ledgerId); }
    if (action === 'replace-ledger') { return replaceLedgerRow(actionElement.dataset.ledgerId); }
    if (action === 'preview-summary') { return openSummaryModal(); }
    if (action === 'preview-person') { return openSummaryModal(actionElement.dataset.person); }
    if (action === 'preview-form') { return openFormPreview(); }
    if (action === 'upload-cover') { return importCover(); }
    if (action === 'delete-cover') { return deleteCover(actionElement.dataset.fileId); }
    if (action === 'copy-preview') { if (previewState) { try { await API.copyAttachmentFile(previewState.entries[previewState.index].file.storedName); showToast('附件已复制，可直接粘贴'); } catch (error) { showError(error); } } return; }
    if (action === 'person-tab') { state.personTab = actionElement.dataset.person; renderClaim(); return; }
    if (action === 'ledger-sort') { return toggleLedgerSort(actionElement.dataset.column); }
    if (action === 'expense-sort') {
      const kind = actionElement.dataset.expenseKind, column = actionElement.dataset.column;
      const current = state.expenseSort[kind];
      state.expenseSort[kind] = current?.column !== column ? { column, ascending: true } : current.ascending ? { column, ascending: false } : { column: '', ascending: null };
      const page = state.pagination[`expense.${getClaim()?.id}.${kind}`];
      if (page) page.page = 1;
      renderClaim(); return;
    }
    if (action === 'export-ledger') { return exportLedger(); }
    if (action === 'export-invoices') { return exportInvoices(getClaim()); }
    if (action === 'export-print') { return exportPrint(getClaim()); }
    if (action === 'export-all-invoices') { return exportInvoicesAll(); }
    if (action === 'print-all') { return exportPrintAll(); }
    if (action === 'copy-summary') {
      try {
        await API.copyText(actionElement.dataset.text || '');
        if (actionElement.classList.contains('summary-copy')) actionElement.innerHTML = iconLabel('check', '已复制');
        else showToast('报销清单已复制');
      } catch (error) { showError(error); }
      return;
    }
    if (action === 'download-preview') { downloadPreview(); return; }
    if (action === 'preview-previous') { navigatePreview(-1); return; }
    if (action === 'preview-next') { navigatePreview(1); return; }
    if (action === 'preview-page') { navigatePreviewPage(Number(actionElement.dataset.direction)); return; }
    if (action === 'page-prev' || action === 'page-next') {
      const key = actionElement.dataset.pageKey;
      const page = state.pagination[key] || (state.pagination[key] = { page: 1, size: 5 });
      page.page += action === 'page-prev' ? -1 : 1;
      renderClaim(); return;
    }
  }
  const nav = event.target.closest('.nav-item');
  if (nav) {
    if (nav.dataset.view === 'home') showHome();
    if (nav.dataset.view === 'records') showRecords();
    if (nav.dataset.view === 'utilities') {
      state.batch = false;
      state.checked.clear();
      state.view = 'utilities';
      renderAll();
    }
    if (nav.dataset.kind) showKind(nav.dataset.kind);
    return;
  }
  if (event.target.closest('#settings-button')) { showSettings(); return; }
  if (event.target.closest('#collapse-button')) {
    state.menuCollapsed = !state.menuCollapsed;
    state.settings.menuCollapsed = state.menuCollapsed;
    saveSettings();
    renderAll();
    return;
  }
  if (event.target.closest('#records-panel-toggle')) { toggleRecordsPanel(); return; }
  if (event.target.closest('#batch-toggle')) { state.batch = !state.batch; state.checked.clear(); renderSidebar(); return; }
  const tab = event.target.closest('[data-expense-tab]');
  if (tab) { state.selectedExpenseType = tab.dataset.expenseTab; renderClaim(); }
}

function toggleRecordsPanel() {
  state.recordsCollapsed = !state.recordsCollapsed;
  state.batch = false;
  state.checked.clear();
  renderSidebar();
}

function openExpenseFileActions(button) {
  const claim = getClaim();
  const expense = claim?.expenses.find(item => item.id === button.dataset.expenseId);
  if (!claim || !expense) return;
  closeContextMenu();
  const invoice = (expense.invoices || [])[0];
  const itinerary = expense.kind === '打车' ? (expense.itineraries || [])[0] : null;
  contextMenu = document.createElement('div');
  contextMenu.className = 'context-menu expense-file-menu';
  contextMenu.innerHTML = `
    <button data-file-context="upload-invoice">上传发票</button>
    ${expense.kind === '打车' ? '<button data-file-context="upload-itinerary">上传行程单</button>' : ''}
    ${invoice || itinerary ? '<div class="context-separator" role="separator"></div>' : ''}
    ${invoice ? '<button class="danger" data-file-context="remove-invoice">移除发票</button>' : ''}
    ${itinerary ? '<button class="danger" data-file-context="remove-itinerary">移除行程单</button>' : ''}`;
  contextMenu.addEventListener('click', async event => {
    const item = event.target.closest('[data-file-context]');
    if (!item) return;
    const action = item.dataset.fileContext;
    closeContextMenu();
    try {
      if (action === 'upload-invoice') await importIntoExpense(expense.id, 'invoice');
      if (action === 'upload-itinerary') await importIntoExpense(expense.id, 'itinerary');
      if (action === 'remove-invoice') await removeExpenseAttachment(expense.id, 'invoices');
      if (action === 'remove-itinerary') await removeExpenseAttachment(expense.id, 'itineraries');
    } catch (error) { showError(error); }
  });
  document.body.appendChild(contextMenu);
  const rect = button.getBoundingClientRect();
  positionContextMenu({ clientX: rect.right - 176, clientY: rect.bottom + 5 });
}

async function removeExpenseAttachment(expenseId, property) {
  const claim = getClaim();
  await editClaimAttachments(claim, updated => {
    const expense = updated.expenses.find(item => item.id === expenseId);
    const file = expense?.[property]?.shift();
    if (!file) return [];
    if (property === 'invoices' && (expense.invoiceTotalLinked || expense.invoices.length)) C.synchronizeInvoiceTotal(expense);
    return [file];
  });
}

async function editClaimAttachments(claim, edit) {
  if (!claim || state.busy) return;
  state.busy = true;
  updateClaimHeader(claim);
  try {
    await flushClaimSave(claim.id);
    const updated = C.clone(claim);
    const discarded = await edit(updated);
    C.normalize(updated);
    const saved = await API.saveClaim(updated);
    Object.assign(claim, saved);
    await discardAttachments(discarded || []);
    return true;
  } catch (error) {
    showError(error);
    return false;
  } finally {
    state.busy = false;
    renderAll();
  }
}

function handleInput(event) {
  const element = event.target;
  if (element.id === 'traveler-input' || element.id === 'record-search' || element.id === 'home-year' || element.id === 'home-month') return;
  if (element.dataset.field === 'title') {
    const claim = getClaim(); if (!claim) return;
    claim.title = element.value;
    const record = document.querySelector(`.record-item[data-id="${CSS.escape(claim.id)}"] .record-title`); if (record) record.textContent = claim.title.trim() || '未命名报销';
    queueSave();
  }
}

function handleChange(event) {
  const element = event.target;
  if (element.hasAttribute?.('data-file-name')) {
    const found = findAttachmentByDOM(element);
    if (!found) return;
    const ext = found.file.name.match(/\.[^.]+$/)?.[0] || '';
    const stem = element.value.trim();
    if (!stem) {
      element.value = ext ? found.file.name.slice(0, -ext.length) : found.file.name;
      showToast('文件名不能为空', true);
      return;
    }
    setAttachmentName(found, stem, ext);
    element.value = ext ? found.file.name.slice(0, -ext.length) : found.file.name;
    return;
  }
  if (element.dataset.calendarQuick !== undefined) {
    const claim = getClaim();
    if (claim && element.value) {
      const first = new Date(state.calendarMonth.getFullYear(), state.calendarMonth.getMonth(), 1);
      const days = [];
      const cursor = new Date(first);
      while (cursor.getMonth() === first.getMonth()) {
        const key = C.dayKey(cursor);
        if (element.value !== 'workdays' || ![0, 6].includes(cursor.getDay())) days.push(key);
        cursor.setDate(cursor.getDate() + 1);
      }
      const existing = new Set(claim.dates || []);
      if (element.value === 'clear') existing.clear();
      else days.forEach(day => existing.add(day));
      claim.dates = [...existing].sort();
      queueSave({ sidebar: true, main: true });
    }
    element.value = '';
    return;
  }
  if (element.dataset.recordStatus) {
    const claim = state.claims.find(item => item.id === element.dataset.recordStatus);
    if (!claim) return;
    claim.savedStatus = element.value;
    C.normalize(claim);
    API.saveClaim(claim).then(() => renderAll()).catch(showError);
    return;
  }
  if (element.dataset.pageSizeKey) {
    const value = Math.max(1, Math.min(500, Number.parseInt(element.value, 10) || 5));
    const page = state.pagination[element.dataset.pageSizeKey] || (state.pagination[element.dataset.pageSizeKey] = { page: 1, size: 5 });
    page.size = value; page.page = 1; renderClaim(); return;
  }
  if (element.dataset.moneyField) {
    const claim = getClaim();
    const cents = C.parseCents(element.value);
    if (!claim) return;
    if (cents == null) { showToast('请输入有效金额', true); element.value = C.inputMoney(claim[element.dataset.moneyField] || 0); return; }
    claim[element.dataset.moneyField] = cents;
    queueSave({ sidebar: true, main: true }); return;
  }
  if (element.matches('[data-action="select-all"]')) return;
  if (element.dataset.field) {
    const claim = getClaim(); if (!claim) return;
    claim[element.dataset.field] = element.value;
    queueSave({ sidebar: true, main: true }); return;
  }
  if (element.dataset.setting) {
    const value = element.type === 'checkbox'
      ? Boolean(element.checked)
      : (element.dataset.setting === 'caption' ? element.value.slice(0, 14) : element.value);
    state.settings[element.dataset.setting] = value;
    if (element.type !== 'checkbox') element.value = value;
    saveSettings();
    renderSidebar();
    return;
  }
  if (element.dataset.expenseId && element.dataset.property) {
    const claim = getClaim(), expense = claim?.expenses.find(item => item.id === element.dataset.expenseId); if (!expense) return;
    const property = element.dataset.property;
    expense[property] = property === 'arrivalTime' && element.value === expense.departureTime ? '' : element.value;
    if (['origin', 'destination'].includes(property)) {
      expense[property] = element.value.trim();
      expense[`${property}IsCustom`] = Boolean(expense[property] && !TRIP_CITIES.includes(expense[property]));
    }
    if (property === 'departureTime') {
      expense.dates = element.value ? [element.value] : null;
      if (expense.arrivalTime === element.value) expense.arrivalTime = '';
    }
    if (element.dataset.property === 'date') expense.dates = element.value ? [element.value] : null;
    if (element.dataset.property === 'claimant') {
      for (const entry of claim.invoiceLedgerEntries || []) if (entry.expenseID === expense.id) entry.claimant = element.value;
    }
    queueSave({ main: true }); return;
  }
  if (element.dataset.expenseMoney) {
    const claim = getClaim(), expense = claim?.expenses.find(item => item.id === element.dataset.expenseMoney); if (!expense) return;
    const cents = C.parseCents(element.value);
    if (cents == null) { showToast('请输入有效金额', true); element.value = C.inputMoney(expense[element.dataset.property] || 0); return; }
    expense[element.dataset.property] = cents;
    if (element.dataset.property === 'totalAmount') { expense.totalAmount = cents; expense.invoiceTotalLinked = false; }
    queueSave({ sidebar: true, main: true }); return;
  }
  if (element.dataset.invoiceId && element.dataset.invoiceProperty) {
    const found = findInvoice(element.dataset.invoiceId);
    if (found) { found.invoice[element.dataset.invoiceProperty] = element.value; queueSave({ main: true }); }
    return;
  }
  if (element.dataset.invoiceMoney) {
    const found = findInvoice(element.dataset.invoiceMoney); const cents = C.parseCents(element.value);
    if (!found) return;
    if (cents == null) { showToast('请输入有效金额', true); element.value = C.inputMoney(found.invoice.amount); return; }
    found.invoice.amount = cents;
    C.synchronizeInvoiceTotal(found.expense);
    queueSave({ sidebar: true, main: true }); return;
  }
  if (element.dataset.ledgerId && element.dataset.ledgerProperty) {
    const claim = getClaim(), entry = claim?.invoiceLedgerEntries?.find(item => item.id === element.dataset.ledgerId); if (!entry) return;
    entry[element.dataset.ledgerProperty] = element.value; queueSave({ main: true }); return;
  }
  if (element.dataset.ledgerMoney) {
    const claim = getClaim(), entry = claim?.invoiceLedgerEntries?.find(item => item.id === element.dataset.ledgerMoney);
    const cents = C.parseCents(element.value); if (!entry) return;
    if (cents == null) { showToast('请输入有效金额', true); element.value = C.inputMoney(entry.reimbursementAmount); return; }
    entry.reimbursementAmount = cents; queueSave({ main: true }); return;
  }
}

function handleKeydown(event) {
  if (event.target.closest('#close-confirmation')) return;
  if (previewState && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault();
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') navigatePreviewPage(event.key === 'ArrowUp' ? -1 : 1);
    else navigatePreview(event.key === 'ArrowLeft' ? -1 : 1);
    return;
  }
  if (event.target.hasAttribute?.('data-file-name') && !event.isComposing && ['Enter', 'Escape'].includes(event.key)) {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') event.target.value = event.target.defaultValue;
    event.target.blur();
    return;
  }
  if (event.target.matches('.record-item') && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    event.target.click();
  }
  if (event.target.id === 'traveler-input' && event.key === 'Enter') {
    event.preventDefault(); commitTravelerInput();
  }
}

function openRecordStatusMenu(id, x, y) {
  const claim = state.claims.find(item => item.id === id);
  if (!claim) return;
  closeContextMenu();
  contextMenu = document.createElement('div');
  contextMenu.className = 'context-menu status-menu';
  contextMenu.innerHTML = C.STATUSES.map(status => `<button data-status-value="${attr(status)}" class="${claim.savedStatus === status ? 'selected' : ''}"><span class="status-menu-dot" data-menu-status="${attr(status)}"></span>${status}${claim.savedStatus === status ? '<span class="status-menu-check">✓</span>' : ''}</button>`).join('');
  contextMenu.addEventListener('click', async event => {
    const item = event.target.closest('[data-status-value]');
    if (!item) return;
    claim.savedStatus = item.dataset.statusValue;
    C.normalize(claim);
    await API.saveClaim(claim);
    closeContextMenu(); renderAll();
  });
  document.body.appendChild(contextMenu);
  positionContextMenu({ clientX: x, clientY: y });
}

function activateClaimForContext(id) {
  const claim = state.claims.find(item => item.id === id);
  if (!claim) return null;
  state.selectedId = id;
  state.view = 'claim';
  state.kindFilter = state.allRecords ? null : claim.kind;
  state.selectedExpenseType = claim.kind === '出差' ? (state.selectedExpenseType || '出差补助') : claim.kind === '餐补' ? '餐补' : '补助';
  const date = C.claimPeriodDate(claim);
  state.calendarMonth = new Date(`${date}T12:00:00`);
  return claim;
}

function handleContextMenu(event) {
  const record = event.target.closest('.record-item');
  const file = event.target.closest('[data-action="preview-file"], [data-file-name]') ||
    event.target.closest('.trip-file-cell')?.querySelector('[data-action="preview-file"]');
  if (event.target.closest('#ledger-card .card-header h2')) {
    event.preventDefault();
    closeContextMenu();
    contextMenu = document.createElement('div');
    contextMenu.className = 'context-menu';
    contextMenu.innerHTML = '<button>导出报销清单（XLSX）</button>';
    contextMenu.addEventListener('click', () => { closeContextMenu(); exportLedger(); });
    document.body.appendChild(contextMenu);
    positionContextMenu(event);
    return;
  }
  const tripTable = event.target.closest('table[data-table-key]');
  if (!record && !file && tripTable) {
    event.preventDefault();
    closeContextMenu();
    contextMenu = document.createElement('div');
    contextMenu.className = 'context-menu';
    contextMenu.innerHTML = '<button>恢复默认列宽</button>';
    contextMenu.addEventListener('click', () => {
      const key = tripTable.dataset.tableKey;
      delete state.tableWidths[key];
      persistTableWidths(key);
      tripTable.closest('.table-shell').scrollLeft = 0;
      closeContextMenu();
      renderClaim();
    });
    document.body.appendChild(contextMenu);
    positionContextMenu(event);
    return;
  }
  if (!record && !file) return;
  event.preventDefault(); closeContextMenu();
  if (record) {
    const id = record.dataset.id, claim = state.claims.find(item => item.id === id);
    if (!claim) return;
    const hasInvoices = C.invoiceCount(claim) > 0;
    contextMenu = document.createElement('div');
    contextMenu.className = 'context-menu record-context-menu';
    contextMenu.innerHTML = `
      <button data-context="preview-summary">${iconLabel('eye', '预览清单')}</button>
      <button data-context="preview-form">${iconLabel('fileText', '预览报销单')}</button>
      <button data-context="import-invoices" ${state.busy ? 'disabled' : ''}>${iconLabel('download', '导入发票')}</button>
      <button data-context="export-invoices" ${hasInvoices ? '' : 'disabled title="当前记录没有发票"'}>${iconLabel('folder', '导出发票')}</button>
      <button data-context="print-invoices" ${hasInvoices ? '' : 'disabled title="当前记录没有发票"'}>${iconLabel('printer', '打印发票')}</button>
      <div class="context-menu-submenu">
        <button data-context="toggle-status" aria-haspopup="menu">${iconLabel('check', '切换状态')}<span class="context-menu-chevron">${uiIcon('chevronRight')}</span></button>
        <div class="context-submenu" role="menu">
          ${C.STATUSES.map(status => `<button data-context="status" data-value="${attr(status)}" class="${claim.savedStatus === status ? 'selected' : ''}" role="menuitem"><span class="status-menu-dot" data-menu-status="${attr(status)}"></span><span>${status}</span>${claim.savedStatus === status ? '<span class="status-menu-check">✓</span>' : ''}</button>`).join('')}
        </div>
      </div>
      <button data-context="rename">${iconLabel('fileText', '重命名')}</button>
      <button class="danger" data-context="delete">${iconLabel('trash', '删除记录')}</button>`;
    contextMenu.addEventListener('click', async click => {
      const item = click.target.closest('button'); if (!item) return;
      const action = item.dataset.context;
      if (action === 'toggle-status') {
        contextMenu.classList.toggle('status-open');
        item.setAttribute('aria-expanded', contextMenu.classList.contains('status-open') ? 'true' : 'false');
        return;
      }
      if (item.disabled) return;
      const current = state.claims.find(candidate => candidate.id === id);
      if (!current) { closeContextMenu(); return; }
      if (action === 'preview-summary') {
        activateClaimForContext(id); closeContextMenu(); openSummaryModal(); return;
      }
      if (action === 'preview-form') {
        activateClaimForContext(id); closeContextMenu(); openFormPreview(); return;
      }
      if (action === 'import-invoices') {
        closeContextMenu();
        selectRecord(id);
        const trigger = document.querySelector(`.record-item[data-id="${CSS.escape(id)}"]`);
        importIntoLedger(trigger);
        return;
      }
      if (action === 'export-invoices') { closeContextMenu(); await exportInvoices(current); return; }
      if (action === 'print-invoices') { closeContextMenu(); await exportPrint(current); return; }
      if (action === 'status') {
        current.savedStatus = item.dataset.value;
        C.normalize(current);
        await API.saveClaim(current);
        closeContextMenu(); renderAll(); return;
      }
      if (action === 'rename') { closeContextMenu(); await renameRecord(id); return; }
      if (action === 'delete') { closeContextMenu(); await deleteIds([id]); }
    });
    document.body.appendChild(contextMenu); positionContextMenu(event);
  } else if (file) {
    contextMenu = document.createElement('div'); contextMenu.className = 'context-menu';
    contextMenu.innerHTML = '<button data-context="open">打开预览</button><button data-context="rename">重命名</button><button data-context="copy">复制文件</button><button data-context="download">下载文件</button><button class="danger" data-context="delete">删除文件</button>';
    contextMenu.addEventListener('click', async click => {
      const item = click.target.closest('button'); if (!item) return; const action = item.dataset.context; closeContextMenu();
      const found = findAttachmentByDOM(file);
      if (!found) return;
      if (action === 'open') previewFile(file.dataset.scope, file.dataset.expenseId, file.dataset.fileId);
      if (action === 'rename') renameAttachment(found);
      if (action === 'copy') copyAttachment(found);
      if (action === 'download') downloadAttachment(found.file);
      if (action === 'delete') deleteAttachment(found);
    });
    document.body.appendChild(contextMenu); positionContextMenu(event);
  }
}
function positionContextMenu(event) {
  if (!contextMenu) return;
  const left = Math.min(event.clientX, innerWidth - contextMenu.offsetWidth - 8), top = Math.min(event.clientY, innerHeight - contextMenu.offsetHeight - 8);
  contextMenu.style.left = `${Math.max(6, left)}px`; contextMenu.style.top = `${Math.max(6, top)}px`;
}
function closeContextMenu() { contextMenu?.remove(); contextMenu = null; }

function commitTravelerInput() {
  const input = document.getElementById('traveler-input'), claim = getClaim();
  if (!input || !claim) return;
  const names = input.value.split(/[，,、\s]+/).map(value => value.trim()).filter(Boolean);
  if (!names.length) return;
  const combined = C.uniqueNames([...(claim.travelerNames || []), ...names]);
  input.value = '';
  if (combined.length === claim.travelerNames.length) return showToast('姓名不能为空或与其他报销人重复', true);
  if (claim.kind === '出差') {
    C.setTripTravelers(claim, combined, state.settings.subsidyPrice);
  } else {
    claim.travelerNames = combined;
    claim.travelers = combined.length;
    for (const expense of claim.expenses) expense.claimant ||= combined[0];
  }
  queueSave({ sidebar: true });
  renderClaim();
}

function editTravelerTag(label) {
  const claim = getClaim(), oldName = label.dataset.editTraveler;
  if (!claim || !claim.travelerNames.includes(oldName) || !label.isConnected) return;
  const input = document.createElement('input');
  input.className = 'traveler-rename';
  input.placeholder = '修改姓名';
  input.value = oldName;
  input.setAttribute('aria-label', '修改报销人姓名');
  label.replaceWith(input);
  let finished = false;
  const finish = commit => {
    if (finished) return;
    finished = true;
    const name = input.value.trim();
    input.replaceWith(label);
    if (!commit || name === oldName) return;
    if (!name || claim.travelerNames.includes(name)) return showToast('姓名不能为空或与其他报销人重复', true);
    claim.travelerNames = claim.travelerNames.map(person => person === oldName ? name : person);
    const expenses = claim.expenses.filter(expense => expense.claimant === oldName);
    const renamedRows = claim.invoiceLedgerEntries.filter(entry => entry.claimant === oldName);
    if (claim.kind === '出差') {
      assignExpenseClaimants(claim, expenses.map(expense => expense.id), name, oldName);
      for (const entry of renamedRows) entry.claimant = name;
    } else {
      assignLedgerClaimants(claim, renamedRows, name);
      for (const expense of expenses) expense.claimant = name;
    }
    queueSave({ sidebar: true });
    renderClaim();
  };
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('keydown', event => {
    if (event.isComposing || !['Enter', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    finish(event.key === 'Enter');
  });
  input.focus();
  input.select();
}

function removeTraveler(name) {
  const claim = getClaim(); if (!claim) return;
  if (claim.kind === '出差') {
    C.setTripTravelers(claim, claim.travelerNames.filter(person => person !== name), state.settings.subsidyPrice);
    queueSave({ sidebar: true });
    renderClaim();
    return;
  }
  claim.travelerNames = (claim.travelerNames || []).filter(value => value !== name);
  claim.travelers = claim.travelerNames.length;
  const replacement = claim.travelerNames[0] || null;
  for (const expense of claim.expenses) if (expense.claimant === name) expense.claimant = replacement;
  assignLedgerClaimants(claim, claim.invoiceLedgerEntries.filter(entry => entry.claimant === name), replacement);
  queueSave({ sidebar: true });
  renderClaim();
}

function openExpenseKindMenu(button) {
  closeContextMenu();
  contextMenu = document.createElement('div');
  contextMenu.className = 'context-menu';
  const option = kind => `<button data-add-expense-kind="${kind}">${iconLabel(EXPENSE_ICONS[kind], kind)}</button>`;
  contextMenu.innerHTML = option('出差补助') + '<div class="context-menu-label">交通</div>' +
    ['火车', '飞机', '打车'].map(option).join('') + '<div class="context-separator"></div>' + option('住宿');
  contextMenu.addEventListener('click', event => {
    const kind = event.target.closest('[data-add-expense-kind]')?.dataset.addExpenseKind;
    if (!kind) return;
    closeContextMenu();
    addTripExpenses(kind);
  });
  document.body.appendChild(contextMenu);
  const rect = button.getBoundingClientRect();
  positionContextMenu({ clientX: rect.left, clientY: rect.bottom + 4 });
}

function addTripExpenses(kind = state.selectedExpenseType) {
  const claim = getClaim(); if (!claim) return;
  state.selectedExpenseType = kind;
  if (kind === '出差补助') {
    const names = claim.travelerNames?.length ? claim.travelerNames : [null];
    const price = C.parseCents(state.settings.subsidyPrice) ?? 0;
    const groupId = C.uuid();
    names.forEach(name => {
      const expense = C.makeExpense(kind, price, name);
      expense.subsidyGroupID = groupId;
      claim.expenses.push(expense);
    });
  } else {
    claim.expenses.push(C.makeExpense(kind, '0', claim.travelerNames?.[0] || null));
  }
  queueSave(); renderClaim();
}

function expenseDatesButton(expense, claim) {
  const unit = expense.kind === '住宿' ? '晚' : '天';
  const dates = C.expenseDates(expense, claim);
  return `<button type="button" class="btn expense-dates-button" data-action="expense-dates" data-expense-id="${attr(expense.id)}" title="${attr(dates.join('、') || '设置日期')}">${iconLabel('calendar', `${dates.length} ${unit}`)}</button>`;
}

function openExpenseDates(id) {
  const claim = getClaim(), expense = claim?.expenses.find(item => item.id === id);
  if (!expense) return;
  const title = expense.kind === '住宿' ? '入住日期' : '补助日期';
  const inherited = C.expenseDates({ ...expense, dates: null }, claim);
  let independent = expense.dates != null;
  const dates = new Set(expense.dates ?? inherited);
  const start = dates.values().next().value;
  let month = start ? new Date(`${start}T12:00:00`) : state.calendarMonth;
  openModal(`<div class="modal-card small expense-dates-modal"><div class="modal-header"><div><h2>${title}</h2></div><button class="btn icon-only" data-action="close-modal" aria-label="关闭">${uiIcon('close')}</button></div><div class="modal-body">
    <div id="expense-dates-picker"></div><div class="confirmation-actions"><button class="btn" data-follow-claim-dates>跟随报销日期</button><button class="btn" data-action="close-modal">取消</button><button class="btn primary" id="save-expense-dates">确定</button></div>
  </div></div>`);
  const modal = document.querySelector('.expense-dates-modal');
  const picker = modal.querySelector('#expense-dates-picker');
  const follow = modal.querySelector('[data-follow-claim-dates]');
  const draw = () => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const cursor = new Date(first);
    cursor.setDate(1 - (first.getDay() + 6) % 7);
    follow.disabled = !independent;
    const days = [];
    for (let i = 0; i < 42; i++) {
      const key = C.dayKey(cursor), selected = dates.has(key);
      days.push(`<button type="button" class="calendar-day ${cursor.getMonth() === first.getMonth() ? '' : 'other'} ${selected ? 'selected' : ''}" data-expense-day="${key}" aria-label="${key}" aria-pressed="${selected}">${cursor.getDate()}</button>`);
      cursor.setDate(cursor.getDate() + 1);
    }
    picker.innerHTML = `<div class="calendar-card"><div class="calendar-head"><button class="btn icon-only" data-expense-month="-1" aria-label="上月">${uiIcon('chevronLeft')}</button><strong>${first.getFullYear()} 年 ${first.getMonth() + 1} 月</strong><button class="btn icon-only" data-expense-month="1" aria-label="下月">${uiIcon('chevronRight')}</button></div>
    <div class="calendar-grid">${[...'一二三四五六日'].map(day => `<span class="calendar-weekday">${day}</span>`).join('')}${days.join('')}</div>
    <p class="date-summary">${independent ? '已选' : '跟随报销日期'} · ${dates.size} ${expense.kind === '住宿' ? '晚' : '天'}</p></div>`;
  };
  picker.addEventListener('click', event => {
    const direction = event.target.closest('[data-expense-month]')?.dataset.expenseMonth;
    if (direction) month = new Date(month.getFullYear(), month.getMonth() + Number(direction), 1);
    const day = event.target.closest('[data-expense-day]')?.dataset.expenseDay;
    if (day) {
      independent = true;
      if (dates.has(day)) dates.delete(day); else dates.add(day);
    }
    if (direction || day) {
      draw();
      (day ? picker.querySelector(`[data-expense-day="${day}"]`) : picker.querySelector(`[data-expense-month="${direction}"]`))?.focus();
    }
  });
  follow.addEventListener('click', () => {
    independent = false;
    dates.clear();
    inherited.forEach(day => dates.add(day));
    draw();
    modal.querySelector('#save-expense-dates').focus();
  });
  modal.querySelector('#save-expense-dates').addEventListener('click', () => {
    expense.dates = independent ? [...dates].sort() : null;
    closeModal();
    queueSave({ sidebar: true });
    renderClaim();
  });
  draw();
}

function reorderExpenseType(source, target) {
  if (!source || !target || source === target) return;
  const claim = getClaim(); if (!claim) return;
  const order = C.expenseTypeOrder(claim).filter(kind => kind !== source);
  order.splice(order.indexOf(target), 0, source);
  claim.expenseOrder = order; queueSave(); renderClaim();
}

function beginCalendarSweep(event) {
  const day = event.target.closest('[data-calendar-day]'); if (!day) return;
  event.preventDefault();
  const claim = getClaim(); if (!claim) return;
  calendarSweep = { start: day.dataset.calendarDay, initial: new Set(claim.dates || []), mode: (claim.dates || []).includes(day.dataset.calendarDay) ? 'remove' : 'add' };
  applyCalendarSweep(day.dataset.calendarDay);
}
let calendarSweep = null;
function moveCalendarSweep(event) {
  if (!calendarSweep) return;
  const day = event.target.closest('[data-calendar-day]'); if (day) applyCalendarSweep(day.dataset.calendarDay);
}
function applyCalendarSweep(current) {
  const claim = getClaim(); if (!claim || !calendarSweep) return;
  const [start, end] = [calendarSweep.start, current].sort();
  const range = datesInRange(start, end);
  claim.dates = calendarSweep.mode === 'add' ? [...new Set([...calendarSweep.initial, ...range])].sort() : [...calendarSweep.initial].filter(date => !range.includes(date)).sort();
  document.querySelectorAll('[data-calendar-day]').forEach(button => button.classList.toggle('selected', claim.dates.includes(button.dataset.calendarDay)));
  const summary = document.querySelector('.date-summary');
  if (summary) summary.textContent = `已选：${claim.dates.length} 天${claim.dates.length ? ` · ${claim.dates[0]}${claim.dates.length > 1 ? ` 至 ${claim.dates[claim.dates.length - 1]}` : ''}` : ''} · 点击或拖动扫选；往回扫可撤销`;
}
function finishCalendarSweep() {
  if (!calendarSweep) return;
  calendarSweep = null; queueSave({ sidebar: true }); renderClaim();
}
function datesInRange(start, end) {
  const result = [], date = new Date(`${start}T12:00:00`), last = new Date(`${end}T12:00:00`);
  while (date <= last) { result.push(C.dayKey(date)); date.setDate(date.getDate() + 1); }
  return result;
}

async function importIntoExpense(expenseId, requestedRole) {
  return replaceClaimAttachment(expenseId, requestedRole);
}

async function replaceClaimAttachment(expenseId, role, invoiceId = null) {
  const claim = getClaim();
  const original = claim?.expenses.find(expense => expense.id === expenseId);
  if (!original || state.busy) return;
  if (role === 'itinerary' && original.kind !== '打车') return;
  const property = role === 'itinerary' ? 'itineraries' : 'invoices';
  const label = role === 'itinerary' ? '行程单' : '发票';
  let raw = [], committed = false;
  state.busy = true;
  updateClaimHeader(claim);
  try {
    raw = await API.importAttachments({ title: `上传${label}`, single: true });
    if (!raw.length) return;
    showToast(`正在识别${label}…`);
    const file = await inspectAttachment(raw[0], original.kind);
    if (file.role !== role) throw new Error(`请选择${label} PDF。`);
    await flushClaimSave(claim.id);
    const updated = C.clone(claim);
    const expense = updated.expenses.find(item => item.id === expenseId);
    if (!expense) throw new Error('费用项目已不存在。');
    const old = expense[property].filter(attachment => !invoiceId || attachment.id === invoiceId);
    if (invoiceId && !old.length) throw new Error('发票已不存在。');
    const oldIds = new Set(old.map(attachment => attachment.id));
    const remaining = expense[property].filter(attachment => !oldIds.has(attachment.id));
    const replacement = raw[0];
    const anchor = role === 'invoice' ? updated.invoiceLedgerEntries.find(entry => oldIds.has(entry.invoiceID)) : null;
    nameAttachment(updated, anchor ? { ...expense, claimant: anchor.claimant } : expense, replacement, role, oldIds);
    const index = invoiceId ? expense[property].findIndex(attachment => attachment.id === invoiceId) : 0;
    remaining.splice(index, 0, replacement);
    expense[property] = remaining;
    if (role === 'invoice') {
      if (anchor) {
        anchor.invoiceID = replacement.id;
        anchor.reimbursementAmount = replacement.amount;
      }
      applyRecognition(expense, file);
      old.push(...deduplicateInvoices(updated, [replacement.id], expenseId));
    }
    C.syncLedger(updated);
    const saved = await API.saveClaim(updated);
    committed = true;
    Object.assign(claim, saved);
    await discardAttachments([...old, ...raw.slice(1)]);
    showToast(`${label}已上传`);
  } catch (error) {
    showError(error);
  } finally {
    if (!committed) await discardAttachments(raw);
    state.busy = false;
    renderAll();
  }
}

function discardAttachments(files) {
  return Promise.allSettled([...new Set(files.map(file => file.storedName).filter(Boolean))].map(name => API.deleteAttachment(name)));
}

function nameAttachment(claim, expense, attachment, role, ignoredIds = new Set()) {
  const used = new Set(claimAttachmentEntries(claim).map(entry => entry.file)
    .filter(file => file.id !== attachment.id && !ignoredIds.has(file.id)).map(file => file.name.toLowerCase()));
  const numbers = new Set(expense.invoices.map(file => file.number).filter(Boolean));
  const invoiceNumber = numbers.size === 1 ? [...numbers][0] : null;
  const namingFile = { ...attachment, number: attachment.number || (role === 'itinerary' ? invoiceNumber : null) };
  attachment.name = C.uniqueFilename(C.attachFilename(namingFile, claim, expense, role, state.settings), used);
}

function importIntoLedger(trigger = document.activeElement) {
  const claim = getClaim();
  if (claim && !state.busy) openUtility('importInvoices', trigger, claim);
}

function invoiceClaimantField(claim) {
  const initialNames = C.uniqueNames(claim.travelerNames || []);
  return `<div class="invoice-claimant-field">
        <label for="import-claimant-input">报销人姓名（必填）</label>
        <div class="claimant-combobox" id="import-claimant-combobox">
          <input id="import-claimant-input" value="${attr(initialNames[0] || '')}" placeholder="输入或选择报销人" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="import-claimant-options">
          <button type="button" class="claimant-combobox-toggle" id="import-claimant-toggle" aria-label="展开已有报销人">${uiIcon('chevronDown')}</button>
          <div class="claimant-options hidden" id="import-claimant-options" role="listbox"></div>
        </div>
        <small>可直接输入新姓名，也可从已有报销人中选择。发票与行程单仅支持 PDF。</small>
      </div>`;
}

function invoiceImportProgress() {
  return `<div class="invoice-import-progress hidden" id="invoice-import-progress" aria-live="polite">
        <div class="import-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span></span></div>
        <div class="import-progress-status">正在准备导入…</div>
        <div class="import-progress-results hidden"></div>
      </div>`;
}

function bindInvoiceClaimant(modal, claim) {
  const input = modal.querySelector('#import-claimant-input');
  const combobox = modal.querySelector('#import-claimant-combobox');
  const toggle = modal.querySelector('#import-claimant-toggle');
  const options = modal.querySelector('#import-claimant-options');
  let filteredNames = [];
  let activeIndex = -1;

  const existingNames = () => {
    const current = state.claims.find(item => item.id === claim.id) || claim;
    return C.uniqueNames(current.travelerNames || []);
  };
  const setExpanded = expanded => {
    options?.classList.toggle('hidden', !expanded);
    input?.setAttribute('aria-expanded', String(expanded));
    toggle?.classList.toggle('expanded', expanded);
  };
  const updateActiveOption = nextIndex => {
    if (!filteredNames.length) { activeIndex = -1; return; }
    activeIndex = Math.max(0, Math.min(filteredNames.length - 1, nextIndex));
    options?.querySelectorAll('[data-claimant-option]').forEach((option, index) => {
      const selected = index === activeIndex;
      option.classList.toggle('active', selected);
      option.setAttribute('aria-selected', String(selected));
      if (selected) option.scrollIntoView({ block: 'nearest' });
    });
    if (activeIndex >= 0) input?.setAttribute('aria-activedescendant', `import-claimant-option-${activeIndex}`);
  };
  const renderOptions = (query = '', preferredIndex = 0) => {
    const normalized = String(query || '').trim().toLocaleLowerCase('zh-CN');
    filteredNames = existingNames().filter(name => !normalized || name.toLocaleLowerCase('zh-CN').includes(normalized));
    if (options) {
      options.innerHTML = filteredNames.length
        ? filteredNames.map((name, index) => `<button type="button" class="claimant-option" id="import-claimant-option-${index}" data-claimant-option="${attr(name)}" role="option" aria-selected="false">${uiIcon('user')}<span>${escapeHTML(name)}</span></button>`).join('')
        : '<div class="claimant-option-empty">按当前输入保存为新报销人</div>';
    }
    activeIndex = -1;
    input.removeAttribute('aria-activedescendant');
    if (filteredNames.length) updateActiveOption(preferredIndex);
  };
  const openOptions = () => {
    if (!options || !input) return;
    const expanded = !options.classList.contains('hidden');
    if (!expanded) renderOptions('', existingNames().indexOf(input.value));
    setExpanded(true);
  };
  const closeOptions = () => {
    setExpanded(false);
    activeIndex = -1;
    input?.removeAttribute('aria-activedescendant');
  };
  const chooseOption = name => {
    if (!input) return;
    input.value = name;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    closeOptions();
    input.focus();
  };
  input?.addEventListener('click', openOptions);
  input?.addEventListener('input', () => {
    renderOptions(input.value, 0);
    setExpanded(true);
  });
  input?.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openOptions();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const next = activeIndex < 0 ? (direction > 0 ? 0 : filteredNames.length - 1) : activeIndex + direction;
      updateActiveOption(next);
    } else if (event.key === 'Enter' && activeIndex >= 0 && filteredNames[activeIndex]) {
      event.preventDefault();
      chooseOption(filteredNames[activeIndex]);
    } else if (event.key === 'Escape' && input.getAttribute('aria-expanded') === 'true') {
      event.preventDefault();
      event.stopPropagation();
      closeOptions();
    }
  });
  toggle?.addEventListener('click', () => {
    if (options?.classList.contains('hidden')) openOptions();
    else closeOptions();
    input?.focus();
  });
  options?.addEventListener('pointerdown', event => event.preventDefault());
  options?.addEventListener('click', event => {
    const option = event.target.closest('[data-claimant-option]');
    if (option) chooseOption(option.dataset.claimantOption);
  });
  modal.addEventListener('pointerdown', event => {
    if (!combobox.contains(event.target)) closeOptions();
  });
  combobox.addEventListener('focusout', event => {
    if (!combobox.contains(event.relatedTarget)) closeOptions();
  });
  return closeOptions;
}

function updateInvoiceImportProgress(value, message, stateName = 'running') {
  const panel = document.getElementById('invoice-import-progress');
  if (!panel) return;
  panel.classList.remove('hidden', 'completed', 'failed');
  if (stateName !== 'running') panel.classList.add(stateName);
  const progress = panel.querySelector('[role="progressbar"]');
  const fill = progress?.querySelector('span');
  const normalized = Math.max(0, Math.min(100, Number(value) || 0));
  if (fill) fill.style.width = `${normalized}%`;
  progress?.setAttribute('aria-valuenow', String(Math.round(normalized)));
  const status = panel.querySelector('.import-progress-status');
  if (status) status.textContent = message;
  if (stateName === 'running') panel.querySelector('.import-progress-results')?.classList.add('hidden');
}

function renderInvoiceImportResults(files) {
  const panel = document.getElementById('invoice-import-progress');
  const result = panel?.querySelector('.import-progress-results');
  if (!result || !files?.length) return;
  result.innerHTML = `<strong>导入结果</strong>${files.map(file => `<div class="import-result-row">${uiIcon(file.role === 'itinerary' ? 'fileText' : 'check')}<span>${escapeHTML(file.attachment.name)}</span><small>${escapeHTML(file.suggestedKind || (file.role === 'itinerary' ? '行程单' : '发票'))}</small></div>`).join('')}`;
  result.classList.remove('hidden');
}

async function performLedgerImport(claim, claimant, loadAttachments, progress = () => {}) {
  if (!claim) throw new Error('当前报销记录不存在');
  let raw = [], committed = false;
  const wasBusy = state.busy;
  state.busy = true;
  renderMain();
  try {
    const current = state.claims.find(item => item.id === claim.id);
    if (!current) throw new Error('当前报销记录不存在');
    raw = await loadAttachments();
    if (!raw.length) return { canceled: true, files: [], invoiceCount: 0, itineraryCount: 0 };
    progress(10, `已选择 ${raw.length} 个文件，正在读取…`);
    const expenseCountBefore = current.expenses.length;
    const files = await prepareImportedFiles(raw, current.kind === '出差' ? '打车' : current.kind, current, claimant, ({ completed, total, name }) => {
      const value = 12 + (completed / Math.max(1, total)) * 64;
      progress(value, `正在识别 ${completed}/${total}：${name}`);
    });
    progress(80, '正在整理费用与报销清单…');
    await flushClaimSave(current.id);
    const updated = C.clone(current);
    if (claimant && !(updated.travelerNames || []).includes(claimant)) {
      const names = [...(updated.travelerNames || []), claimant];
      if (updated.kind === '出差') C.setTripTravelers(updated, names, state.settings.subsidyPrice);
      else {
        updated.travelerNames = names;
        updated.travelers = names.length;
      }
    }
    const incomingIds = files.filter(file => file.role === 'invoice').map(file => file.attachment.id);
    if (current.kind === '出差') {
      const unresolved = files.filter(file => !file.suggestedKind && file.role !== 'itinerary');
      if (unresolved.length) throw new Error(`无法识别${unresolved[0].attachment.name}的费用类型，请在对应费用行上传。`);
      for (const kind of C.TRIP_TYPES.slice(1)) {
        attachTripFiles(updated, files.filter(file => file.suggestedKind === kind), kind, claimant);
      }
    } else {
      if (files.some(file => file.role === 'itinerary')) throw new Error('请在出差报销中导入打车行程单。');
      let expense = updated.expenses.find(item => item.kind === updated.kind) || C.makeExpense(updated.kind, '0', claimant);
      if (!updated.expenses.includes(expense)) updated.expenses.push(expense);
      if (!expense.claimant) expense.claimant = claimant;
      for (const file of files) {
        nameAttachment(updated, { ...expense, claimant }, file.attachment, 'invoice');
        expense.invoices.push(file.attachment);
      }
      C.syncLedger(updated);
      for (const entry of updated.invoiceLedgerEntries) {
        if (incomingIds.includes(entry.invoiceID)) entry.claimant = claimant;
      }
    }
    const discarded = deduplicateInvoices(updated, incomingIds);
    C.syncLedger(updated);
    progress(94, '正在保存导入结果…');
    const saved = await API.saveClaim(updated);
    committed = true;
    Object.assign(current, saved);
    await discardAttachments(discarded);
    const discardedIds = new Set(discarded.map(file => file.id));
    const keptFiles = files.filter(file => !discardedIds.has(file.attachment.id));
    const invoiceCount = keptFiles.filter(file => file.role !== 'itinerary').length;
    const itineraryCount = keptFiles.length - invoiceCount;
    renderAll();
    progress(100, `成功导入 ${invoiceCount} 份发票${itineraryCount ? `、${itineraryCount} 份行程单` : ''}`);
    return { canceled: false, files: keptFiles, invoiceCount, itineraryCount, newExpenseCount: Math.max(0, current.expenses.length - expenseCountBefore) };
  } finally {
    if (!committed) await Promise.allSettled(raw.map(file => API.deleteAttachment(file.storedName)));
    state.busy = wasBusy;
    renderMain();
  }
}

async function prepareImportedFiles(raw, kind, claim = getClaim(), claimant = claim?.travelerNames?.[0] || null, onProgress = null) {
  const usedNames = new Set(claim.expenses.flatMap(expense => [...(expense.invoices || []), ...(expense.itineraries || [])]).map(file => String(file.name).toLowerCase()));
  const result = [];
  for (const [index, attachment] of raw.entries()) {
    const originalName = attachment.name;
    const metadata = await inspectAttachment(attachment, kind);
    attachment.number = metadata.number;
    attachment.amount = metadata.amount;
    attachment.pageCount = metadata.pageCount;
    const placeholderExpense = C.makeExpense(metadata.suggestedKind || kind, '0', claimant);
    attachment.name = C.uniqueFilename(C.attachFilename(attachment, claim, placeholderExpense, metadata.role, state.settings), usedNames);
    result.push({ attachment, ...metadata, originalName });
    onProgress?.({ completed: index + 1, total: raw.length, name: originalName });
  }
  return result;
}

async function inspectAttachment(attachment, kind) {
  let result;
  try {
    const data = await API.readAttachment(attachment.storedName);
    const filename = attachment.sourceName || attachment.name;
    result = await inspectInvoiceData(data, filename, { kind, storedName: attachment.storedName });
  } catch (error) {
    throw new Error(`无法读取 ${attachment.name}：${error.message || error}`);
  }
  attachment.number = result.number;
  if (result.orderNumber) attachment.orderNumber = result.orderNumber;
  if (result.role === 'itinerary' && result.invoiceNumber) attachment.referenceInvoiceNumber = result.invoiceNumber;
  attachment.amount = result.amount;
  attachment.pageCount = result.pageCount;
  return result;
}

async function inspectInvoiceData(data, filename, { kind, storedName, ledger = false } = {}) {
  const bytes = new Uint8Array(data.data);
  const isPDF = data.mime === 'application/pdf' || /\.pdf$/i.test(filename);
  const recognitionKind = C.TRIP_TYPES.includes(kind) ? kind : null;
  let text = '', pdfTask, pdf;
  try {
    if (isPDF) {
      if (!window.pdfjsLib) throw new Error('PDF 识别组件未加载');
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.js', location.href).href;
      pdfTask = window.pdfjsLib.getDocument(pdfDocumentOptions(bytes));
      pdf = await pdfTask.promise;
      for (let pageNumber = 1; pageNumber <= Math.min(2, pdf.numPages); pageNumber++) {
        const page = await pdf.getPage(pageNumber);
        text += '\n' + extractPdfText(await page.getTextContent());
      }
    }
    const embedded = C.recognizeDocument(text, filename, recognitionKind);
    let ocr = '';
    if (!isPDF || needsWindowsOCR(text, embedded, kind) ||
        (ledger && embedded.role === 'invoice' && !C.recognizeInvoiceDate(text, embedded))) {
      if (!isPDF && !storedName) {
        const bitmap = await renderInvoiceImage(data);
        ocr = (await API.recognizeImages({ images: [bitmap.dataUrl] })) || '';
      } else {
        ocr = await recognizeAttachmentImages(bytes, data.mime, pdf, storedName);
      }
    }
    const combined = text + '\n' + ocr;
    const recognized = C.recognizeDocument(combined, filename, recognitionKind);
    const amount = ledger ? C.invoiceAmount(text) ?? C.invoiceAmount(ocr, { ocr: true }) : recognized.amount;
    return {
      ...recognized,
      invoiceNumber: storedName ? recognized.invoiceNumber : C.invoiceNumber(combined, filename),
      route: recognized.cityRoute,
      pageCount: pdf?.numPages ?? 1,
      amount,
      invoiceDate: ledger ? C.recognizeInvoiceDate(combined, recognized) : null
    };
  } finally {
    await pdfTask?.destroy?.();
  }
}

function needsWindowsOCR(text, recognized, kind) {
  if (!recognized.number) return true;
  if (recognized.role === 'invoice' && C.invoiceAmount(text) == null) return true;
  const effectiveKind = recognized.suggestedKind || kind;
  if (effectiveKind === '火车' && (!recognized.route || !recognized.railTimes?.departure)) return true;
  return false;
}

async function recognizeAttachmentImages(bytes, mime, pdf = null, storedName = '') {
  if (!API.recognizeImages) return '';
  const images = [];
  if (pdf) {
    if (!window.pdfjsLib) return '';
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.js', location.href).href;
    for (let pageNumber = 1; pageNumber <= Math.min(2, pdf.numPages); pageNumber++) {
      const page = await pdf.getPage(pageNumber), base = page.getViewport({ scale: 1 });
      const scale = Math.min(3.4, 3000 / Math.max(base.width, base.height));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext('2d');
      context.fillStyle = 'white'; context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: context, viewport }).promise;
      images.push(canvas.toDataURL('image/png'));
    }
  } else {
    return (await API.recognizeImages({ storedName })) || '';
  }
  return (await API.recognizeImages({ images })) || '';
}

function applyRecognition(expense, file) {
  if (file.route) {
    if (file.route.origin && !expense.originIsCustom) expense.origin = file.route.origin;
    if (file.route.destination && !expense.destinationIsCustom) expense.destination = file.route.destination;
  }
  if (file.railTimes?.departure) {
    expense.departureTime = file.railTimes.departure;
    expense.dates = [file.railTimes.departure];
  }
  if (file.railTimes) expense.arrivalTime = file.railTimes.arrival === expense.departureTime ? '' : (file.railTimes.arrival || '');
  C.synchronizeInvoiceTotal(expense);
}

function attachTripFiles(claim, files, kind, claimant = claim.travelerNames?.[0] || null) {
  const availableRow = () => {
    const empty = claim.expenses.find(expense => expense.kind === kind &&
      (!expense.claimant || expense.claimant === claimant) && !expense.invoices.length && !expense.itineraries.length &&
      !C.expenseTotal(expense, claim) && !expense.note && !expense.origin && !expense.destination &&
      expense.dates == null && !expense.departureTime && !expense.arrivalTime);
    if (empty) return empty;
    const expense = C.makeExpense(kind, 0, claimant);
    claim.expenses.push(expense);
    return expense;
  };
  const imported = new Map();
  for (const file of files.filter(item => item.role === 'invoice')) {
    const expense = availableRow();
    expense.claimant = claimant;
    nameAttachment(claim, expense, file.attachment, 'invoice');
    expense.invoices.push(file.attachment);
    applyRecognition(expense, file);
    imported.set(expense.id, file);
  }
  const taxiRows = claim.expenses.filter(expense => expense.kind === '打车' && expense.invoices.length);
  const ordered = [...taxiRows.filter(row => imported.has(row.id)), ...taxiRows.filter(row => !imported.has(row.id))];
  const hasFreeSlot = row => row.itineraries.length < Math.max(1, row.invoices.length);
  for (const file of files.filter(item => item.role === 'itinerary')) {
    const invoice = C.invoiceKey(file.invoiceNumber), order = C.invoiceKey(file.orderNumber);
    const matches = ordered.filter(row => {
      const candidateOrder = C.invoiceKey(imported.get(row.id)?.orderNumber || row.invoices[0]?.orderNumber);
      return (invoice && row.invoices.some(ticket => C.invoiceKey(ticket.number) === invoice)) || (order && order === candidateOrder);
    }).filter(hasFreeSlot);
    let expense = matches.length === 1 ? matches[0] : null;
    if (matches.length > 1 && invoice) {
      const existing = matches.filter(row => !imported.has(row.id) && row.invoices.some(ticket => C.invoiceKey(ticket.number) === invoice));
      if (existing.length === 1) expense = existing[0];
    }
    if (!invoice && !order) expense = ordered.find(hasFreeSlot);
    if (!expense) {
      expense = availableRow();
      expense.note = '行程单（待关联）';
    }
    nameAttachment(claim, expense, file.attachment, 'itinerary');
    expense.itineraries.push(file.attachment);
  }
  C.syncLedger(claim);
}

function deduplicateInvoices(claim, importedIds, preferredExpenseId = null) {
  C.syncLedger(claim);
  const priority = new Map(importedIds.map((id, index) => [id, index]));
  const groups = new Map();
  for (const expense of claim.expenses) {
    for (const invoice of expense.invoices) {
      const key = C.invoiceKey(invoice.number);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ expense, invoice });
    }
  }
  const discarded = [];
  const emptyCandidates = new Set();
  for (const group of groups.values()) {
    const incoming = group.filter(item => priority.has(item.invoice.id));
    if (group.length < 2 || !incoming.length) continue;
    const anchor = group.find(item => item.expense.id === preferredExpenseId) ||
      group.find(item => !priority.has(item.invoice.id)) || group[0];
    const newest = incoming.reduce((left, right) => priority.get(left.invoice.id) > priority.get(right.invoice.id) ? left : right);
    const sourceIndex = anchor.expense.invoices.indexOf(anchor.invoice);
    const ids = new Set(group.map(item => item.invoice.id));
    const entries = claim.invoiceLedgerEntries.filter(entry => ids.has(entry.invoiceID));
    const ledgerAnchor = entries.find(entry => entry.invoiceID === anchor.invoice.id);
    const incomingEntry = entries.find(entry => entry.invoiceID === newest.invoice.id);
    claim.invoiceLedgerEntries = claim.invoiceLedgerEntries.filter(entry => !ids.has(entry.invoiceID) || entry === ledgerAnchor);
    for (const { expense, invoice } of group) {
      expense.invoices = expense.invoices.filter(file => file.id !== invoice.id);
      if (expense !== anchor.expense) emptyCandidates.add(expense);
      if (invoice.id !== newest.invoice.id) discarded.push(invoice);
    }
    anchor.expense.invoices.splice(sourceIndex, 0, newest.invoice);
    if (anchor.expense !== newest.expense && !newest.expense.invoices.length) {
      const capacity = Math.max(0, anchor.expense.invoices.length - anchor.expense.itineraries.length);
      anchor.expense.itineraries.push(...newest.expense.itineraries.splice(0, capacity));
      if (newest.expense.itineraries.length) newest.expense.note ||= '行程单（待关联）';
    }
    if (claim.kind === '出差') anchor.expense.claimant = newest.expense.claimant ?? anchor.expense.claimant;
    for (const field of ['origin', 'destination', 'departureTime', 'arrivalTime']) {
      if (!anchor.expense[field]) anchor.expense[field] = newest.expense[field];
    }
    if (ledgerAnchor) Object.assign(ledgerAnchor, {
      invoiceID: newest.invoice.id, claimant: incomingEntry ? incomingEntry.claimant : anchor.expense.claimant,
      reimbursementAmount: newest.invoice.amount
    });
    for (const { expense } of group) C.synchronizeInvoiceTotal(expense);
  }
  if (claim.kind === '出差') {
    claim.expenses = claim.expenses.filter(expense => !emptyCandidates.has(expense) || expense.invoices.length || expense.itineraries.length);
  }
  C.syncLedger(claim);
  return discarded;
}

async function deleteExpense(id) {
  const claim = getClaim(), expense = claim?.expenses.find(item => item.id === id); if (!expense) return;
  return deleteTripExpenses(claim, [id]);
}

async function deleteTripExpenses(claim, ids) {
  const selected = new Set(ids);
  return editClaimAttachments(claim, updated => {
    const removed = updated.expenses.filter(expense => selected.has(expense.id));
    updated.expenses = updated.expenses.filter(expense => !selected.has(expense.id));
    C.ensureTripSubsidies(updated, state.settings.subsidyPrice);
    return removed.flatMap(expense => [...expense.invoices, ...expense.itineraries]);
  });
}
async function deleteCheckedExpenses() {
  const ids = [...state.checkedExpenses]; if (!ids.length) return showToast('请先选择费用行', true);
  if (!confirm(`确定删除选中的 ${ids.length} 笔费用吗？附件文件也会一并删除。`)) return;
  const claim = getClaim(); if (!claim) return;
  if (await deleteTripExpenses(claim, ids)) {
    state.checkedExpenses.clear();
    state.expenseBatch = false;
    renderClaim();
  }
}
function confirmBatchPerson(claim, count, unit, apply) {
  if (!count || !claim.travelerNames.length) return;
  openModal(`<div class="modal-card small"><div class="modal-header"><div><h2>变更报销人</h2></div><button class="btn icon-only" data-action="close-modal" aria-label="关闭">${uiIcon('close')}</button></div>
    <div class="modal-body"><label class="field"><span>报销人</span><select id="batch-person">${claim.travelerNames.map(name => `<option>${escapeHTML(name)}</option>`).join('')}</select></label>
    <p id="batch-person-message" class="settings-help"></p><div class="confirmation-actions"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" id="confirm-batch-person">确认变更</button></div></div></div>`);
  const picker = document.getElementById('batch-person');
  const message = document.getElementById('batch-person-message');
  const update = () => { message.textContent = `确认变更 ${count} ${unit}为“${picker.value}”`; };
  picker.addEventListener('change', update);
  document.getElementById('confirm-batch-person').addEventListener('click', () => {
    closeModal();
    apply(picker.value);
  });
  update();
}

function assignCheckedExpenses() {
  const claim = getClaim();
  if (!claim) return;
  const ids = [...state.checkedExpenses];
  confirmBatchPerson(claim, ids.length, '笔', name => {
    assignExpenseClaimants(claim, ids, name);
    state.checkedExpenses.clear();
    queueSave({ sidebar: true });
    renderClaim();
  });
}

function assignExpenseClaimants(claim, expenseIDs, name, previousName = null) {
  const ids = new Set(expenseIDs);
  for (const expense of claim.expenses || []) {
    if (!ids.has(expense.id)) continue;
    expense.claimant = name;
    for (const entry of claim.invoiceLedgerEntries || []) {
      if (entry.expenseID === expense.id && (previousName === null || entry.claimant === previousName)) entry.claimant = name;
    }
  }
  const targetAttachmentIDs = new Set((claim.expenses || []).filter(item => ids.has(item.id)).flatMap(item => [...(item.invoices || []), ...(item.itineraries || [])]).map(file => file.id));
  const used = new Set((claim.expenses || []).flatMap(item => [...(item.invoices || []), ...(item.itineraries || [])]).filter(file => !targetAttachmentIDs.has(file.id)).map(file => String(file.name).toLowerCase()));
  const renamed = new Set();
  for (const expense of (claim.expenses || []).filter(item => ids.has(item.id))) {
    for (const property of ['invoices', 'itineraries']) {
      for (const attachment of expense[property] || []) {
        if (renamed.has(attachment.id)) continue;
        renamed.add(attachment.id);
        const role = property === 'invoices' ? 'invoice' : 'itinerary';
        attachment.name = C.uniqueFilename(C.attachFilename({ ...attachment, sourceName: attachment.sourceName || attachment.name }, claim, expense, role, state.settings), used);
      }
    }
  }
}

async function copyExpense(id) {
  const claim = getClaim(), source = claim?.expenses.find(item => item.id === id); if (!source) return;
  const copies = [];
  const saved = await editClaimAttachments(claim, async updated => {
    const expense = updated.expenses.find(item => item.id === id);
    const copy = { ...C.clone(expense), id: C.uuid(), invoices: [], itineraries: [] };
    const used = new Set(claimAttachmentEntries(updated).map(entry => entry.file.name.toLowerCase()));
    for (const property of ['invoices', 'itineraries']) {
      for (const file of expense[property]) {
        const duplicate = await API.duplicateAttachment(file.storedName);
        copies.push(duplicate);
        copy[property].push({ ...file, ...duplicate, name: C.uniqueFilename(file.name, used) });
      }
    }
    updated.expenses.splice(updated.expenses.indexOf(expense) + 1, 0, copy);
    return [];
  });
  if (!saved) await discardAttachments(copies);
}

function findInvoice(id) {
  for (const claim of state.claims) for (const expense of claim.expenses || []) {
    const invoice = (expense.invoices || []).find(item => item.id === id); if (invoice) return { claim, expense, invoice };
  }
  return null;
}
function findAttachmentByDOM(element) {
  const claim = getClaim(); if (!claim) return null;
  if (element.dataset.scope === 'cover') {
    const index = (claim.covers || []).findIndex(file => file.id === element.dataset.fileId);
    return index >= 0 ? { claim, expense: null, property: 'covers', index, file: claim.covers[index] } : null;
  }
  const expense = claim.expenses.find(item => item.id === element.dataset.expenseId); if (!expense) return null;
  const property = element.dataset.scope === 'itinerary' ? 'itineraries' : 'invoices';
  const index = (expense[property] || []).findIndex(file => file.id === element.dataset.fileId);
  return index >= 0 ? { claim, expense, property, index, file: expense[property][index] } : null;
}

let hoverPreviewTimer = null;
let hoverChip = null;
let hoverPoint;
function scheduleAttachmentHover(chip, event) {
  hideAttachmentHover();
  hoverChip = chip;
  moveAttachmentHover(event);
  hoverPreviewTimer = setTimeout(() => showAttachmentHover(chip), 180);
}
function moveAttachmentHover(event) {
  if (event) hoverPoint = { x: event.clientX, y: event.clientY };
  const card = document.querySelector('.attachment-hover-preview');
  if (!card || !hoverPoint) return;
  const { x, y } = hoverPoint;
  const left = x + card.offsetWidth + 16 > innerWidth ? x - card.offsetWidth - 16 : x + 16;
  card.style.left = `${Math.max(8, left)}px`;
  card.style.top = `${Math.max(8, Math.min(innerHeight - card.offsetHeight - 8, y + 12))}px`;
}
function hideAttachmentHover() {
  clearTimeout(hoverPreviewTimer);
  hoverChip = null;
  document.querySelector('.attachment-hover-preview')?.remove();
}
async function showAttachmentHover(chip) {
  const found = chip.isConnected && findAttachmentByDOM(chip); if (!found) return;
  const card = document.createElement('div'); card.className = 'attachment-hover-preview';
  card.innerHTML = `<strong>${escapeHTML(found.file.name)}</strong><div class="hover-canvas">正在预览…</div><small>${String(found.file.name).toLowerCase().endsWith('.pdf') ? '第 1 页 · 点击文件图标打开' : '点击文件图标打开'}</small>`;
  document.body.appendChild(card);
  moveAttachmentHover();
  try {
    const data = await API.readAttachment(found.file.storedName); const bytes = new Uint8Array(data.data);
    const image = data.mime === 'application/pdf' ? await renderPdfPageData(bytes, 1) : (data.previewDataUrl || await renderImageData(bytes, data.mime));
    if (!card.isConnected) return;
    const canvas = card.querySelector('.hover-canvas');
    canvas.innerHTML = `<img src="${attr(image)}" alt="">`;
    canvas.querySelector('img').addEventListener('load', () => moveAttachmentHover(), { once: true });
  } catch (error) {
    if (card.isConnected) card.querySelector('.hover-canvas').textContent = '附件暂时无法预览';
  }
}
async function removeFoundAttachment(found) {
  return editClaimAttachments(found.claim, updated => {
    if (found.property === 'covers') updated.covers = updated.covers.filter(file => file.id !== found.file.id);
    else {
      const expense = updated.expenses.find(item => item.id === found.expense.id);
      if (!expense) return [];
      expense[found.property] = expense[found.property].filter(file => file.id !== found.file.id);
      if (found.property === 'invoices' && (expense.invoiceTotalLinked || expense.invoices.length)) C.synchronizeInvoiceTotal(expense);
    }
    return [found.file];
  });
}
async function deleteAttachment(found) {
  if (await removeFoundAttachment(found)) showToast('附件已删除');
}

async function deleteLedgerRow(id) {
  const claim = getClaim(), entry = claim?.invoiceLedgerEntries?.find(item => item.id === id); if (!entry) return;
  return deleteLedgerRows(claim, [id]);
}

async function deleteLedgerRows(claim, ids) {
  const selected = new Set(ids);
  return editClaimAttachments(claim, updated => {
    const invoiceIds = new Set(updated.invoiceLedgerEntries.filter(entry => selected.has(entry.id)).map(entry => entry.invoiceID));
    const discarded = [];
    updated.expenses = updated.expenses.filter(expense => {
      const removed = expense.invoices.filter(invoice => invoiceIds.has(invoice.id));
      if (!removed.length) return true;
      discarded.push(...removed);
      expense.invoices = expense.invoices.filter(invoice => !invoiceIds.has(invoice.id));
      if (updated.kind === '出差' && !expense.invoices.length) {
        discarded.push(...expense.itineraries);
        return false;
      }
      C.synchronizeInvoiceTotal(expense);
      return true;
    });
    return discarded;
  });
}
async function deleteCheckedLedger() {
  const ids = [...state.checkedLedger]; if (!ids.length) return showToast('请先选择发票行', true);
  if (!confirm(`确定删除选中的 ${ids.length} 行发票吗？`)) return;
  const claim = getClaim();
  if (!claim || !await deleteLedgerRows(claim, ids)) return;
  state.checkedLedger.clear(); state.ledgerBatch = false; renderClaim();
}
function assignCheckedLedger() {
  const claim = getClaim();
  if (!claim?.invoiceLedgerEntries) return;
  const selected = claim.invoiceLedgerEntries.filter(entry => state.checkedLedger.has(entry.id));
  confirmBatchPerson(claim, selected.length, '行', name => {
    assignLedgerClaimants(claim, selected, name);
    state.checkedLedger.clear();
    queueSave({ sidebar: true });
    renderClaim();
  });
}

function assignLedgerClaimants(claim, rows, name) {
  const invoiceIds = new Set(rows.map(entry => entry.invoiceID));
  const affected = new Map(claim.expenses.filter(expense => expense.invoices.some(invoice => invoiceIds.has(invoice.id)))
    .map(expense => [expense.id, expense]));
  for (const expense of affected.values()) {
    if (expense.invoices.every(invoice => invoiceIds.has(invoice.id))) expense.claimant = name;
  }
  const used = new Set(claimAttachmentEntries(claim).map(entry => entry.file)
    .filter(file => !invoiceIds.has(file.id)).map(file => file.name.toLowerCase()));
  for (const entry of rows) {
    entry.claimant = name;
    const expense = affected.get(entry.expenseID);
    const file = expense?.invoices.find(item => item.id === entry.invoiceID);
    if (file) file.name = C.uniqueFilename(C.attachFilename(file, claim, { ...expense, claimant: name }, 'invoice', state.settings), used);
  }
}
async function copyLedgerRow(id) {
  const claim = getClaim(), entry = claim?.invoiceLedgerEntries?.find(item => item.id === id); if (!entry) return;
  const expense = claim.expenses.find(item => item.id === entry.expenseID), invoice = expense?.invoices.find(item => item.id === entry.invoiceID);
  if (!invoice) return;
  let duplicate;
  const saved = await editClaimAttachments(claim, async updated => {
    const target = updated.expenses.find(item => item.id === expense.id);
    duplicate = await API.duplicateAttachment(invoice.storedName);
    const copy = { ...invoice, ...duplicate };
    const used = new Set(claimAttachmentEntries(updated).map(item => item.file.name.toLowerCase()));
    copy.name = C.uniqueFilename(invoice.name, used);
    let targetExpense = target;
    if (updated.kind === '出差' && target.invoices.length === 1) {
      targetExpense = { ...C.clone(target), id: C.uuid(), invoices: [], itineraries: [] };
      updated.expenses.splice(updated.expenses.indexOf(target) + 1, 0, targetExpense);
    }
    targetExpense.invoices.push(copy);
    C.synchronizeInvoiceTotal(targetExpense);
    const rowIndex = updated.invoiceLedgerEntries.findIndex(item => item.id === id);
    updated.invoiceLedgerEntries.splice(rowIndex + 1, 0, { ...entry, id: C.uuid(), expenseID: targetExpense.id, invoiceID: copy.id });
    return [];
  });
  if (!saved && duplicate) await discardAttachments([duplicate]);

}

async function replaceLedgerRow(id) {
  const claim = getClaim(), entry = claim?.invoiceLedgerEntries?.find(item => item.id === id); if (!entry) return;
  const expense = claim.expenses.find(item => item.id === entry.expenseID); if (!expense) return;
  return replaceClaimAttachment(expense.id, 'invoice', entry.invoiceID);
}

async function importCover() {
  const claim = getClaim(); if (!claim) return;
  let raw = [];
  const saved = await editClaimAttachments(claim, async updated => {
    raw = await API.importAttachments({ title: '上传报销单图片', coverImage: true });
    if (!raw.length) return [];
    const used = new Set(claimAttachmentEntries(updated).map(entry => entry.file.name.toLowerCase()));
    for (const file of raw) {
      const data = await API.readAttachment(file.storedName);
      if (!data.previewDataUrl) await renderImageData(new Uint8Array(data.data), data.mime);
      file.name = C.uniqueFilename(file.name, used);
      updated.covers.push(file);
    }
    return [];
  });
  if (!saved) await discardAttachments(raw);

}

async function deleteCover(id) {
  const claim = getClaim(); if (!claim) return;
  const cover = (claim.covers || []).find(file => file.id === id); if (!cover) return;
  if (!confirm(`删除报销单 ${cover.name}？`)) return;
  return editClaimAttachments(claim, updated => {
    updated.covers = updated.covers.filter(file => file.id !== id);
    return [cover];
  });

}

function renameAttachment(found) {
  openTextModal('重命名附件', '输入新的文件名', found.file.name, value => {
    const ext = found.file.name.match(/\.[^.]+$/)?.[0] || '';
    let stem = value.trim();
    if (ext && stem.toLowerCase().endsWith(ext.toLowerCase())) stem = stem.slice(0, -ext.length).trim();
    if (!stem) return showToast('文件名不能为空', true);
    setAttachmentName(found, stem, ext);
    closeModal();
    renderClaim();
  });
}

function setAttachmentName(found, stem, ext) {
  if (`${stem}${ext}` === found.file.name) return;
  const used = new Set(claimAttachmentEntries(found.claim).map(entry => entry.file)
    .filter(file => file.id !== found.file.id).map(file => file.name.toLowerCase()));
  found.file.name = C.uniqueFilename(`${C.sanitizeFilename(stem).slice(0, 100)}${ext}`, used);
  queueSave();
}
async function copyAttachment(found) {
  try {
    await API.copyAttachmentFile(found.file.storedName);
    showToast('附件已复制，可直接粘贴');
  } catch (error) { showError(error); }
}

async function renameRecord(id) {
  const claim = state.claims.find(item => item.id === id); if (!claim) return;
  openTextModal('重命名报销记录', '名称允许重复', claim.title, async value => {
    if (!value.trim()) return;
    claim.title = value.trim(); await API.saveClaim(claim); closeModal(); renderAll();
  });
}
async function deleteIds(ids) {
  if (!ids.length || state.busy) return;
  if (!confirm(`删除 ${ids.length} 条报销记录？\n所选记录、费用及其本地附件将一起删除。`)) return;
  const selected = new Set(ids);
  state.busy = true;
  try {
    await Promise.all(ids.map(flushClaimSave));
    const deleted = state.claims.filter(item => selected.has(item.id));
    await API.deleteClaims(ids);
    state.claims = state.claims.filter(item => !selected.has(item.id));
    if (selected.has(state.selectedId)) state.selectedId = filteredRecords()[0]?.id || null;
    const retained = new Set(state.claims.flatMap(claim => claimAttachmentEntries(claim).map(entry => entry.file.storedName)));
    await discardAttachments(deleted.flatMap(claim => claimAttachmentEntries(claim).map(entry => entry.file))
      .filter(file => !retained.has(file.storedName)));
    state.checked.clear();
    state.batch = false;
  } catch (error) {
    showError(error);
  } finally {
    state.busy = false;
    renderAll();
  }
}
async function deleteChecked() { return deleteIds([...state.checked]); }

function claimAttachmentEntries(claim) {
  const entries = [];
  for (const cover of claim.covers || []) entries.push({ file: cover, scope: 'cover', role: 'cover', kind: '报销单' });
  for (const expense of claim.expenses || []) {
    for (const file of expense.invoices || []) entries.push({ file, scope: 'invoice', role: 'invoice', kind: expense.kind, expense });
    for (const file of expense.itineraries || []) entries.push({ file, scope: 'itinerary', role: 'itinerary', kind: expense.kind, expense });
  }
  return entries;
}

async function previewFile(scope, expenseId, fileId) {
  const claim = getClaim(); if (!claim) return;
  const entries = claimAttachmentEntries(claim);
  let index = entries.findIndex(entry => entry.file.id === fileId && (scope === 'cover' || entry.expense?.id === expenseId));
  if (index < 0) index = entries.findIndex(entry => entry.file.id === fileId);
  if (index < 0) return showToast('未找到附件', true);
  openAttachmentPreview(claim, entries, index);
}

async function openAttachmentPreview(claim, entries, index) {
  previewState = { entries, index, page: 1, pageCount: 1, scale: 1, x: 0, y: 0, dragging: false, request: 0 };
  openModal(`
    <div class="modal-card preview" style="position:relative">
      <div class="modal-header"><div><h2 id="preview-title">正在载入附件…</h2><p id="preview-subtitle"></p></div>
        <button class="btn icon-only" data-action="copy-preview" title="复制">${uiIcon('copy')}</button>
        <button class="btn icon-only" data-action="download-preview" title="下载">${uiIcon('download')}</button>
        <button class="btn icon-only" data-action="close-modal" title="关闭">${uiIcon('close')}</button>
      </div>
      <div class="preview-canvas-wrap" id="preview-canvas-wrap"><div class="spinner"></div></div>
      <div class="preview-page-controls hidden" id="preview-page-controls"><button class="btn" data-action="preview-page" data-direction="-1">上一页</button><span aria-live="polite"></span><button class="btn" data-action="preview-page" data-direction="1">下一页</button></div>
      <button class="preview-nav previous" data-action="preview-previous" id="preview-previous">${uiIcon('chevronLeft')}</button>
      <button class="preview-nav next" data-action="preview-next" id="preview-next">${uiIcon('chevronRight')}</button>
    </div>`, true);
  bindPreviewGestures();
  await renderPreviewCurrent();
}

async function renderPreviewCurrent() {
  const preview = previewState;
  if (!preview) return;
  const { entries, index, page } = preview;
  const request = ++preview.request;
  const current = () => previewState === preview && preview.request === request;
  const entry = entries[index];
  const title = document.getElementById('preview-title'), subtitle = document.getElementById('preview-subtitle'), wrap = document.getElementById('preview-canvas-wrap');
  if (!title || !wrap) return;
  title.textContent = entry.file.name;
  subtitle.textContent = `${entry.kind} · ${previewState.index + 1} / ${entries.length} · 滚轮缩放，拖动查看，双击适应窗口`;
  document.getElementById('preview-previous').style.display = entries.length > 1 ? '' : 'none';
  document.getElementById('preview-next').style.display = entries.length > 1 ? '' : 'none';
  const controls = document.getElementById('preview-page-controls');
  controls.classList.add('hidden');
  wrap.innerHTML = '<div class="spinner"></div>';
  try {
    const data = await API.readAttachment(entry.file.storedName);
    const bytes = new Uint8Array(data.data);
    let dataUrl, pageCount = 1;
    if (data.mime === 'application/pdf') {
      const pdf = await openAttachmentPdf(bytes);
      try {
        pageCount = pdf.numPages;
        if (!current()) return;
        dataUrl = await renderPdfPageFromDocument(pdf, page);
      } finally { await pdf.destroy(); }
    } else dataUrl = data.previewDataUrl || await renderImageData(bytes, data.mime);
    if (!current()) return;
    preview.pageCount = pageCount;
    preview.scale = 1; preview.x = 0; preview.y = 0;
    controls.classList.toggle('hidden', pageCount < 2);
    controls.querySelector('span').textContent = `第 ${page} / ${pageCount} 页`;
    controls.querySelector('[data-direction="-1"]').disabled = page <= 1;
    controls.querySelector('[data-direction="1"]').disabled = page >= pageCount;
    wrap.innerHTML = `<img id="preview-image" class="preview-canvas" draggable="false" src="${attr(dataUrl)}" alt="${attr(entry.file.name)}">`;
    applyPreviewTransform();
  } catch (error) {
    if (current()) wrap.innerHTML = `<div class="preview-empty">无法读取附件：${escapeHTML(error.message || error)}</div>`;
  }
}

function bindPreviewGestures() {
  const wrap = document.getElementById('preview-canvas-wrap'); if (!wrap) return;
  wrap.addEventListener('wheel', event => {
    event.preventDefault(); if (!previewState) return;
    previewState.scale = Math.max(.2, Math.min(6, previewState.scale * (event.deltaY < 0 ? 1.12 : .89)));
    applyPreviewTransform();
  }, { passive: false });
  wrap.addEventListener('dblclick', () => { if (!previewState) return; previewState.scale = 1; previewState.x = 0; previewState.y = 0; applyPreviewTransform(); });
  wrap.addEventListener('pointerdown', event => {
    if (!previewState || !event.target.matches('#preview-image')) return;
    previewState.dragging = true; previewState.startX = event.clientX - previewState.x; previewState.startY = event.clientY - previewState.y;
    event.target.setPointerCapture(event.pointerId);
  });
  wrap.addEventListener('pointermove', event => {
    if (!previewState?.dragging) return;
    previewState.x = event.clientX - previewState.startX; previewState.y = event.clientY - previewState.startY; applyPreviewTransform();
  });
  wrap.addEventListener('pointerup', event => { if (previewState) previewState.dragging = false; });
  wrap.addEventListener('pointercancel', () => { if (previewState) previewState.dragging = false; });
}
function applyPreviewTransform() {
  const image = document.getElementById('preview-image'); if (!image || !previewState) return;
  image.style.transform = `translate(${previewState.x}px, ${previewState.y}px) scale(${previewState.scale})`;
  image.style.transformOrigin = 'center center';
}
async function navigatePreview(direction) {
  if (!previewState) return;
  previewState.index = (previewState.index + direction + previewState.entries.length) % previewState.entries.length;
  previewState.page = 1;
  previewState.pageCount = 1;
  await renderPreviewCurrent();
}

function navigatePreviewPage(direction) {
  if (!previewState) return;
  const page = previewState.page + direction;
  if (page < 1 || page > previewState.pageCount) return;
  previewState.page = page;
  return renderPreviewCurrent();
}

async function downloadPreview() {
  if (!previewState) return;
  const entry = previewState.entries[previewState.index];
  try { await downloadAttachment(entry.file); }
  catch (error) { showError(error); }
}
async function downloadAttachment(file) {
  const data = await API.readAttachment(file.storedName); const blob = new Blob([data.data], { type: data.mime });
  const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = file.name; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function openAttachmentPdf(bytes) {
  if (!window.pdfjsLib) throw new Error('PDF 预览组件未加载');
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.js', location.href).href;
  const task = window.pdfjsLib.getDocument(pdfDocumentOptions(new Uint8Array(bytes)));
  try {
    return await task.promise;
  } catch (error) {
    await task.destroy?.();
    throw error;
  }
}

async function renderPdfPageData(bytes, pageNumber = 1, itinerary = false) {
  const pdf = await openAttachmentPdf(bytes);
  try {
    return await renderPdfPageFromDocument(pdf, pageNumber, itinerary);
  } finally {
    await pdf.destroy?.();
  }
}
async function renderPdfPageFromDocument(pdf, pageNumber = 1, itinerary = false, printing = false) {
  const page = await pdf.getPage(Math.min(pageNumber, pdf.numPages)); const base = page.getViewport({ scale: 1 });
  const scale = printing ? Math.min(3.5, 2600 / Math.max(base.width, base.height)) : Math.min(2, 1600 / base.width);
  try {
    const canvas = await renderPdfCanvas(page, scale);
    if (itinerary) formatItineraryCanvas(canvas);
    return printing ? printBitmap(canvas) : canvas.toDataURL('image/jpeg', .93);
  } finally {
    await page.cleanup?.();
  }
}
async function renderPdfCanvas(page, scale) {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  return canvas;
}
async function renderImageData(bytes, mime, itinerary = false, printing = false, longEdge = 2600) {
  const blob = new Blob([bytes], { type: mime }); const url = URL.createObjectURL(blob);
  try {
    const image = await new Promise((resolve, reject) => { const element = new Image(); element.onload = () => resolve(element); element.onerror = reject; element.src = url; });
    const canvas = document.createElement('canvas');
    const ratio = printing ? Math.min(1, longEdge / Math.max(image.naturalWidth, image.naturalHeight)) : Math.min(1, 1600 / image.naturalWidth);
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const context = canvas.getContext('2d'); context.fillStyle = 'white'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (itinerary) formatItineraryCanvas(canvas);
    return printing ? printBitmap(canvas) : canvas.toDataURL('image/jpeg', .93);
  } finally { URL.revokeObjectURL(url); }
}
function printBitmap(canvas) {
  return { dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height };
}
function firstInkRow(canvas) {
  const context = canvas.getContext('2d', { willReadFrequently: true }); const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x += 2) {
      const offset = (y * canvas.width + x) * 4;
      if (data[offset] < 245 || data[offset + 1] < 245 || data[offset + 2] < 245) return y;
    }
  }
  return 0;
}
function formatItineraryCanvas(canvas) {
  const crop = C.itineraryPrintCrop(canvas.width, canvas.height, firstInkRow(canvas));
  const output = document.createElement('canvas'); output.width = crop.width; output.height = crop.height;
  const context = output.getContext('2d'); context.fillStyle = 'white'; context.fillRect(0, 0, output.width, output.height);
  context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
  context.drawImage(canvas, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, output.width, output.height);
  canvas.width = output.width; canvas.height = output.height; canvas.getContext('2d').drawImage(output, 0, 0);
}

function openSummaryModal(person = '总览') {
  const claim = getClaim(); if (!claim) return;
  modalSummaryTab = person || '总览';
  renderSummaryModal(claim);
}
function renderSummaryModal(claim) {
  const trip = claim.kind === '出差';
  const names = trip ? ['总览', ...C.personNames(claim).map(name => name ?? '未分配')] : ['总览'];
  const person = modalSummaryTab === '总览' ? null : modalSummaryTab;
  const text = C.summaryText(claim, person);
  const expenses = person ? C.personExpenses(claim, person === '未分配' ? null : person) : claim.expenses;
  const invoices = expenses.flatMap(expense => expense.invoices);
  const total = person ? expenses.reduce((sum, expense) => sum + C.expenseTotal(expense, claim), 0) : C.claimTotal(claim);
  const face = invoices.reduce((sum, invoice) => sum + Number(invoice.amount || 0), 0);
  const copy = iconLabel('copy', person ? '复制个人清单' : '复制总览');
  openModal(`<div class="modal-card">
    <div class="modal-header"><div><h2>报销清单预览</h2><p>${escapeHTML(claim.title)} · ${escapeHTML(claim.savedStatus)}</p></div><button class="btn summary-copy" data-action="copy-summary" data-text="${attr(text)}" title="复制清单">${copy}</button><button class="btn icon-only" data-action="close-modal" title="关闭">${uiIcon('close')}</button></div>
    <div class="modal-body"><div class="summary-modal-toolbar"><div class="modal-tabs">${names.map(name => `<button class="modal-tab ${modalSummaryTab === name ? 'active' : ''}" data-modal-tab="${attr(name)}">${escapeHTML(name)}</button>`).join('')}</div>
    <div class="summary-modal-totals"><strong>${C.formatMoney(total)}</strong><small>${invoices.length} 份发票 · 票面 ${C.formatMoney(face)}</small></div></div><div class="summary-paper">${escapeHTML(text)}</div></div>
  </div>`);
  document.querySelectorAll('[data-modal-tab]').forEach(tab => tab.addEventListener('click', () => { modalSummaryTab = tab.dataset.modalTab; renderSummaryModal(claim); }));
}

function openFormPreview() {
  const claim = getClaim(); if (!claim) return;
  if (claim.kind === '出差') renderTripFormPreview(claim);
  else openReimbursementFormPreview(claim);
}

function openReimbursementFormPreview(claim) {
  const dateKey = C.reimbursementDates(claim).sort().at(-1) || C.dayKey(claim.updatedAt);
  const dateParts = dateKey.split('-');
  const date = dateParts.length === 3 ? `${dateParts[0]}年${dateParts[1]}月${dateParts[2]}日` : dateKey;
  const purpose = C.ledgerPurpose(claim);
  const names = C.personNames(claim).filter(Boolean);
  const claimant = names.join('、');
  const total = C.claimTotal(claim);
  openModal(`<div class="modal-card reimbursement-preview">
    ${formPreviewHeader()}
    <div class="modal-body form-preview-body"><div class="form-preview-stage" data-form-zoom="1">
      <div class="reimbursement-paper">
        <h1>原 始 凭 证 粘 贴 单</h1>
        <p>年    月    日：${escapeHTML(date)}</p>
        <div class="reimbursement-grid">
          <div class="paste-area">凭证粘贴处</div>
          <div class="purpose-block"><strong>用途</strong><div><span>${escapeHTML(purpose)}</span></div></div>
          <div class="amount-title">合计人民币<br>（大写）</div>
          <div class="amount-value">${escapeHTML(C.chineseMoney(total))}</div>
          <div class="claimant-value"><span>制单及领款人：${escapeHTML(claimant)}</span></div>
        </div>
      </div>
    </div><p class="form-preview-hint">滚轮缩放 · 拖动空白处或按住空格平移 · 拖选文字后 Ctrl+C 复制</p></div>
  </div>`);
  bindFormPreviewActions(claim.title);
}

function formPreviewHeader() {
  return `<div class="modal-header form-preview-header"><h2>报销单预览</h2><div class="header-actions">
    <button class="btn icon-only" data-form-zoom-action="out" title="缩小" aria-label="缩小">${uiIcon('zoomOut')}</button>
    <button class="btn icon-only" data-form-zoom-action="in" title="放大" aria-label="放大">${uiIcon('zoomIn')}</button>
    <button class="btn icon-only" data-form-zoom-action="fit" title="适应窗口" aria-label="适应窗口">${uiIcon('fit')}</button>
    <button class="btn icon-only" data-form-save title="另存为图片" aria-label="另存为图片">${uiIcon('download')}</button>
    <button class="btn icon-only" data-action="close-modal" title="关闭" aria-label="关闭">${uiIcon('close')}</button>
  </div></div>`;
}

function bindFormPreviewActions(title) {
  const stage = document.querySelector('.form-preview-stage');
  const paper = stage?.querySelector('.reimbursement-paper, .trip-form-paper');
  if (!stage || !paper) return;
  const saveButton = document.querySelector('[data-form-save]');
  saveButton.disabled = !API.saveFormImage;
  const saveImage = async () => {
    if (saveButton.disabled) return;
    saveButton.disabled = true;
    try {
      const copy = paper.cloneNode(true);
      copy.style.removeProperty('zoom');
      if (await API.saveFormImage({ title, markup: copy.outerHTML })) showToast('报销单图片已保存');
    } catch (error) {
      showError(error);
    } finally {
      saveButton.disabled = false;
    }
  };
  saveButton.addEventListener('click', saveImage);
  const selectForm = () => {
    stage.focus({ preventScroll: true });
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(paper);
    selection.removeAllRanges();
    selection.addRange(range);
  };
  stage.addEventListener('mousedown', event => {
    if (event.button === 2) event.preventDefault();
  });
  stage.addEventListener('contextmenu', event => {
    event.preventDefault();
    event.stopPropagation();
    closeContextMenu();
    const selection = window.getSelection();
    const text = paper.contains(selection.anchorNode) && paper.contains(selection.focusNode) ? selection.toString() : '';
    contextMenu = document.createElement('div');
    contextMenu.className = 'context-menu';
    contextMenu.innerHTML = `<button data-form-context="copy" ${text ? '' : 'disabled'}>${iconLabel('copy', '复制')}</button>
      <button data-form-context="all">${iconLabel('selectAll', '全选')}</button>
      <button data-form-context="save" ${saveButton.disabled ? 'disabled' : ''}>${iconLabel('download', '保存')}</button>`;
    contextMenu.addEventListener('click', async click => {
      const action = click.target.closest('[data-form-context]')?.dataset.formContext;
      if (!action) return;
      closeContextMenu();
      if (action === 'all') selectForm();
      if (action === 'save') await saveImage();
      if (action === 'copy') {
        try { await API.copyText(text); } catch (error) { showError(error); }
      }
    });
    document.body.appendChild(contextMenu);
    positionContextMenu(event);
  });
  const setScale = value => {
    const scale = Math.max(.45, Math.min(1.6, value));
    stage.dataset.formZoom = String(scale);
    paper.style.zoom = String(scale);
  };
  for (const text of paper.querySelectorAll('.purpose-block > div > span, .claimant-value > span')) {
    const size = parseFloat(getComputedStyle(text).fontSize);
    const height = text.parentElement.clientHeight - 20;
    for (let factor = 1; text.offsetHeight > height && factor > .65;) {
      factor = Math.max(.65, factor - .05);
      text.style.fontSize = `${size * factor}px`;
    }
  }
  const fit = () => {
    paper.style.zoom = '1';
    const available = Math.max(1, stage.clientWidth - 24);
    setScale(Math.min(1, available / paper.offsetWidth));
  };
  requestAnimationFrame(fit);
  stage.tabIndex = 0;
  stage.setAttribute('aria-label', '报销单预览画布');
  stage.addEventListener('wheel', event => {
    event.preventDefault();
    const previous = Number(stage.dataset.formZoom);
    const rect = stage.getBoundingClientRect();
    const x = event.clientX - rect.left, y = event.clientY - rect.top;
    const left = stage.scrollLeft, top = stage.scrollTop;
    setScale(previous * (event.deltaY < 0 ? 1.12 : 1 / 1.12));
    const ratio = Number(stage.dataset.formZoom) / previous;
    stage.scrollTo((left + x) * ratio - x, (top + y) * ratio - y);
  }, { passive: false });
  stage.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      selectForm();
      return;
    }
    if (event.code !== 'Space') return;
    event.preventDefault();
    stage.classList.add('form-pan-ready');
  });
  stage.addEventListener('keyup', event => {
    if (event.code === 'Space') stage.classList.remove('form-pan-ready');
  });
  stage.addEventListener('blur', () => stage.classList.remove('form-pan-ready'));
  let pan;
  stage.addEventListener('pointerdown', event => {
    if (event.button !== 0 || (event.target !== stage && !stage.classList.contains('form-pan-ready'))) return;
    event.preventDefault();
    stage.focus();
    pan = { x: event.clientX, y: event.clientY, left: stage.scrollLeft, top: stage.scrollTop };
    stage.setPointerCapture(event.pointerId);
  });
  stage.addEventListener('pointermove', event => {
    if (pan) stage.scrollTo(pan.left + pan.x - event.clientX, pan.top + pan.y - event.clientY);
  });
  stage.addEventListener('lostpointercapture', () => { pan = null; });
  document.querySelectorAll('[data-form-zoom-action]').forEach(button => button.addEventListener('click', () => {
    const current = Number(stage?.dataset.formZoom || 1);
    const action = button.dataset.formZoomAction;
    if (action === 'fit') fit();
    else setScale(action === 'in' ? current + .1 : current - .1);
  }));
}

function renderTripFormPreview(claim) {
  const data = tripFormPreviewData(claim);
  const dateKey = C.dayKey(claim.updatedAt ?? claim.createdAt);
  const [year, month, day] = dateKey.split('-');
  const weights = [30, 30, 58, 95, 30, 30, 58, 95, 52, 46, 76, 28, 28, 28, 42, 72, 28, 28, 28, 76, 110, 46, 76];
  const totalWeight = weights.reduce((sum, value) => sum + value, 0);
  const columns = weights.map(weight => `<col style="width:${(weight / totalWeight * 100).toFixed(3)}%">`).join('');
  const row = index => {
    const leg = data.legs[index];
    const other = data.otherCosts[index];
    const values = Array(23).fill('');
    if (leg) {
      const departure = C.railDay(leg.departureTime), arrival = C.effectiveArrivalDate(leg);
      const parts = day => day ? [Number(day.slice(5, 7)), Number(day.slice(8, 10)), ''] : ['', '', ''];
      values.splice(0, 8, ...parts(departure), leg.origin || '', ...parts(arrival), leg.destination || '');
      values[8] = leg.kind; values[9] = leg.invoices.length || ''; values[10] = previewMoney(leg.amount);
    }
    if (index === 0) values[15] = previewMoney(data.subsidy);
    if (other) { values[20] = other.title; values[21] = other.count || ''; values[22] = previewMoney(other.amount); }
    return `<tr>${values.map(value => `<td>${escapeHTML(String(value))}</td>`).join('')}</tr>`;
  };
  openModal(`<div class="modal-card reimbursement-preview trip-form-preview">
    ${formPreviewHeader()}
    <div class="modal-body form-preview-body"><div class="form-preview-stage" data-form-zoom="1">
      <div class="trip-form-paper">
        <h1>出 差 旅 费 报 销 单</h1>
        <p class="trip-form-date">报销日期：<time datetime="${dateKey}">${year}年${month}月${day}日</time></p>
        <div class="trip-form-meta"><span>部门</span><strong>${escapeHTML(claim.department || '')}</strong><span>出差人</span><strong>${escapeHTML(data.name)}</strong><span>出差事由</span><strong>${escapeHTML(claim.tripPurpose || '')}</strong></div>
        <table class="trip-form-table"><colgroup>${columns}</colgroup><thead>
          <tr><th colspan="4">出　发</th><th colspan="4">到　达</th><th rowspan="2">交通<br>工具</th><th rowspan="2">单据<br>张数</th><th rowspan="2">车船费</th><th colspan="5">途中补贴</th><th colspan="4">住勤费</th><th colspan="3">其他费用</th></tr>
          <tr><th>月</th><th>日</th><th>时</th><th>地点</th><th>月</th><th>日</th><th>时</th><th>地点</th><th>早</th><th>中</th><th>晚</th><th>夜间</th><th>金额</th><th>早</th><th>中</th><th>晚</th><th>金额</th><th>项目</th><th>单据</th><th>金额</th></tr>
        </thead><tbody>${Array.from({ length: data.rowCount }, (_, index) => row(index)).join('')}</tbody>
        <tfoot><tr><th colspan="9">合　　计</th><td>${data.legInvoiceCount || ''}</td><td>${previewMoney(data.fare)}</td><td></td><td></td><td></td><td></td><td>${previewMoney(data.subsidy)}</td><td></td><td></td><td></td><td></td><td></td><td>${data.otherCount || ''}</td><td>${previewMoney(data.otherTotal)}</td></tr></tfoot></table>
        <div class="trip-form-summary-row">
          <div class="trip-form-total-row"><strong>报销<br>总额</strong><strong>人民币<br>（大写）</strong><span>${escapeHTML(C.chineseMoney(data.total))}</span><b>¥ ${C.inputMoney(data.total)}</b></div>
          <div class="trip-form-payment-row"><span>预支旅费：________月________日</span><span>补领不足：________</span><span>归还多余：________</span></div>
        </div>
        <div class="trip-form-signatures"><span>主管：________________</span><span>审核：________________</span><span>报销人：${escapeHTML(data.name)}</span></div>
        ${claim.note ? `<p class="trip-form-note">备注：${escapeHTML(claim.note)}</p>` : ''}
      </div>
    </div><p class="form-preview-hint">滚轮缩放 · 拖动空白处或按住空格平移 · 拖选文字后 Ctrl+C 复制</p></div>
  </div>`);
  bindFormPreviewActions(claim.title);
}

function previewMoney(cents) { return Number(cents || 0) ? C.inputMoney(cents) : ''; }

function tripFormPreviewData(claim) {
  const expenses = claim.expenses || [];
  const sourceLegs = expenses.filter(expense => ['火车', '飞机'].includes(expense.kind))
    .sort((left, right) => (C.railDay(left.departureTime) || '9999').localeCompare(C.railDay(right.departureTime) || '9999'));
  const trains = new Map(), legs = [];
  for (const expense of sourceLegs) {
    const departure = C.railDay(expense.departureTime), arrival = C.effectiveArrivalDate(expense);
    const origin = expense.origin?.trim(), destination = expense.destination?.trim();
    const key = expense.kind === '火车' && departure && arrival && origin && destination
      ? JSON.stringify([departure, arrival, origin, destination]) : null;
    const amount = C.expenseTotal(expense, claim);
    const existing = key && trains.get(key);
    if (existing) {
      existing.amount += amount;
      existing.invoices.push(...expense.invoices);
    } else {
      const leg = { ...expense, invoices: [...expense.invoices], amount };
      if (key) trains.set(key, leg);
      legs.push(leg);
    }
  }
  const otherKinds = [['行李费', null], ['市内车费', '打车'], ['住宿费', '住宿'], ['邮电费', null], ['不买卧铺补贴', null]];
  const otherCosts = otherKinds.map(([title, kind]) => {
    const items = expenses.filter(expense => expense.kind === kind);
    return { title, count: items.reduce((sum, expense) => sum + (expense.invoices || []).length, 0), amount: items.reduce((sum, expense) => sum + C.expenseTotal(expense, claim), 0) };
  });
  const subsidy = expenses.filter(expense => expense.kind === '出差补助')
    .reduce((sum, expense) => sum + C.expenseTotal(expense, claim), 0);
  const names = C.uniqueNames([...(claim.travelerNames || []), ...expenses.map(expense => expense.claimant).filter(Boolean)]);
  return {
    legs, otherCosts,
    rowCount: Math.max(7, legs.length, otherCosts.length),
    name: names.join('、'),
    total: C.claimTotal(claim),
    fare: legs.reduce((sum, expense) => sum + expense.amount, 0),
    legInvoiceCount: legs.reduce((sum, expense) => sum + expense.invoices.length, 0),
    subsidy,
    otherTotal: otherCosts.reduce((sum, cost) => sum + cost.amount, 0),
    otherCount: otherCosts.reduce((sum, cost) => sum + cost.count, 0)
  };
}

function openTextModal(title, subtitle, value, save) {
  openModal(`<div class="modal-card small"><div class="modal-header"><div><h2>${escapeHTML(title)}</h2><p>${escapeHTML(subtitle)}</p></div><button class="btn icon-only" data-action="close-modal">${uiIcon('close')}</button></div><div class="modal-body"><div class="field"><label>名称</label><input id="text-modal-input" value="${attr(value)}" autofocus></div><div class="header-actions" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" id="text-modal-save">保存</button></div></div></div>`);
  const input = document.getElementById('text-modal-input'); setTimeout(() => { input.focus(); input.select(); }, 30);
  const commit = () => save(input.value);
  document.getElementById('text-modal-save').addEventListener('click', commit); input.addEventListener('keydown', event => { if (event.key === 'Enter') commit(); });
}

async function runExport(message, exportFile) {
  if (state.busy) return;
  const app = document.getElementById('app'), progress = document.getElementById('export-progress');
  state.busy = true;
  app.inert = true;
  progress.classList.remove('hidden');
  try {
    if (await exportFile()) showToast(message);
  } catch (error) {
    showError(error);
  } finally {
    state.busy = false;
    app.inert = false;
    progress.classList.add('hidden');
    if (getClaim()) updateClaimHeader(getClaim());
  }
}

async function exportLedger() {
  const claim = getClaim(); if (!claim) return;
  return runExport('报销清单已导出', async () => {
    await flushClaimSave(claim.id);
    const rows = C.ledgerRows(claim).map(row => ({
      date: row.date, claimant: row.claimant, number: row.invoice?.number || '', invoiceAmount: row.invoice?.amount || 0,
      reimbursementAmount: row.reimbursementAmount || 0, detail: row.detail, purpose: row.purpose
    }));
    return API.exportLedger({ defaultName: claim.title, rows });
  });
}

async function exportInvoices(claim) {
  if (!claim) return;
  if (!C.invoiceCount(claim) || state.busy) return;
  const files = claimAttachmentEntries(claim).filter(entry => entry.role !== 'cover')
    .map(entry => ({ name: entry.file.name, storedName: entry.file.storedName }));
  if (!files.length) return showToast('当前记录没有可导出的附件', true);
  return runExport('发票文件已导出', async () => {
    await flushClaimSave(claim.id);
    const folder = claim.title?.trim() || '附件';
    return API.exportAttachmentZip({ defaultName: `${folder}-发票`, folder, files });
  });
}

async function exportInvoicesAll() {
  const files = state.claims.flatMap(claim => claimAttachmentEntries(claim).filter(entry => entry.role !== 'cover')
    .map(entry => ({ name: `${C.sanitizeFilename(claim.title)}-${entry.file.name}`, storedName: entry.file.storedName })));
  if (!files.length) return showToast('没有可导出的附件', true);
  return runExport('全部发票已导出', async () => {
    await Promise.all(state.claims.map(claim => flushClaimSave(claim.id)));
    return API.exportAttachmentZip({ defaultName: '全部报销发票', files });
  });
}

async function exportPrint(claim) {
  if (!claim || state.busy || !C.invoiceCount(claim)) return;
  return runExport('打印文档已导出', async () => {
    await flushClaimSave(claim.id);
    const pages = await preparePrintPages(claim);
    if (!pages.length) return showToast('当前记录没有可打印的附件', true);
    return API.exportPrintDocx({ defaultName: claim.title, pages });
  });
}

async function exportPrintAll() {
  return runExport('打印文档已导出', async () => {
    await Promise.all(state.claims.map(claim => flushClaimSave(claim.id)));
    const pages = [];
    for (const claim of state.claims) pages.push(...await preparePrintPages(claim));
    if (!pages.length) return showToast('没有可打印的附件', true);
    return API.exportPrintDocx({ defaultName: '报销发票汇总', pages });
  });
}

async function renderInvoiceImage(data, itinerary = false, longEdge) {
  if (data.previewDataUrl) {
    const bytes = await (await fetch(data.previewDataUrl)).arrayBuffer();
    return renderImageData(bytes, 'image/png', itinerary, true, longEdge);
  }
  return renderImageData(data.data, data.mime, itinerary, true, longEdge);
}

async function preparePrintFile(data, entry) {
  const images = [];
  if (data.mime === 'application/pdf') {
    const pdf = await openAttachmentPdf(data.data);
    try {
      for (let page = 1; page <= pdf.numPages; page++) images.push(await renderPdfPageFromDocument(pdf, page, entry.role === 'itinerary', true));
    } finally {
      await pdf.destroy?.();
    }
  } else {
    images.push(await renderInvoiceImage(data, entry.role === 'itinerary'));
  }
  return images.flatMap((image, index) => {
    const title = images.length > 1 ? `${entry.file.name} · 第 ${index + 1} 页` : entry.file.name;
    const placement = { ...image, title };
    return entry.kind === '火车' && entry.role === 'invoice' ? [placement, placement] : [placement];
  });
}

async function preparePrintPages(claim) {
  const pages = [];
  for (const entry of claimAttachmentEntries(claim)) {
    const data = await API.readAttachment(entry.file.storedName);
    pages.push(...await preparePrintFile(data, entry));
  }
  return pages;
}
function toggleLedgerSort(column) {
  if (column === 'sequence') return;
  if (state.ledgerSort.column !== column) state.ledgerSort = { column, ascending: true };
  else if (state.ledgerSort.ascending === true) state.ledgerSort = { column, ascending: false };
  else state.ledgerSort = { column: '', ascending: null };
  const key = `ledger.${getClaim()?.id}`;
  if (state.pagination[key]) state.pagination[key].page = 1;
  renderClaim();
}

function openModal(content, preview = false) {
  const root = document.getElementById('modal-root'), backdrop = document.getElementById('modal-backdrop');
  root.innerHTML = content; root.classList.remove('hidden'); backdrop.classList.remove('hidden');
  if (preview) root.querySelector('.modal-card')?.classList.add('preview');
}
function closeModal() {
  if (!dismissUtility()) return;
  closeContextMenu();
  const root = document.getElementById('modal-root');
  if (previewState?.objectUrl) URL.revokeObjectURL(previewState.objectUrl);
  previewState = null;
  root.classList.add('hidden'); root.innerHTML = ''; document.getElementById('modal-backdrop').classList.add('hidden');
}

function bindCloseConfirmation() {
  const dialog = document.getElementById('close-confirmation');
  const status = document.getElementById('close-confirmation-status');
  const buttons = [...dialog.querySelectorAll('[data-close-confirmation]')];
  let responding = false;
  const showStatus = (message, error = false) => {
    status.textContent = message;
    status.hidden = !message;
    status.classList.toggle('error', error);
  };
  const respond = async close => {
    if (!dialog.open || responding) return;
    if (close && state.busy) {
      showStatus('请等待当前操作完成后再确认关闭。');
      return;
    }
    responding = true;
    buttons.forEach(button => { button.disabled = true; });
    try {
      if (close) {
        const ids = new Set([...pendingSaves.keys(), ...activeSaves.keys(), ...failedSaves]);
        if (ids.size) {
          showStatus('正在保存修改…');
          await Promise.all([...ids].map(flushClaimSave));
        }
      }
      const accepted = await API.respondToCloseConfirmation(close);
      if (!close || !accepted) dialog.close();
    } catch (error) {
      showStatus(error.message || String(error), true);
    } finally {
      responding = false;
      buttons.forEach(button => { button.disabled = false; });
    }
  };
  API.onCloseConfirmationRequested?.(() => {
    if (dialog.open) return;
    closeContextMenu();
    showStatus('');
    dialog.showModal();
  });
  buttons.forEach(button => {
    button.addEventListener('click', () => respond(button.dataset.closeConfirmation === 'close'));
  });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    respond(false);
  });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) respond(false);
  });
}

if (typeof document !== 'undefined') {
  if (API.platform === 'win32') document.getElementById('app-titlebar').hidden = false;
  hydrateStaticIcons();
  bindCloseConfirmation();
  init();
}
