/* 資產追蹤：總覽、走勢、配置、持股清單、新增/編輯、設定、登入與同步。 */
import { TYPES, CATS, kindOf, isPriced, STALE_MS } from './config.js';
import { fetchFx, fetchTwPrice, fetchFuturesPrice, priceKey, suggestMultiplier } from './core.js';
import { store, save, saveLocal, setState, uid, evalHolding } from './store.js';
import { login, logout, isLoggedIn, pull, pushNow, schedulePush, setAuthLostHandler, onStatus, fetchHistory, fetchUsQuotes } from './sync.js';
import { el, svgIcon, renderIcons, fmt, fmtPrice, fmtCompact, pct, segmented, showSheet, futPicker, showPicked } from './ui.js';

const PALETTE = ['#007aff', '#34c759', '#ff9500', '#af52de', '#ff2d55', '#5ac8fa', '#ffcc00', '#5856d6', '#30b0c7', '#a2845e'];
// 表單輸入框 ↔ 持股欄位
const FIELDS = { fSymbol: 'symbol', fShares: 'shares', fAvgCost: 'avgCost', fName: 'name', fAmount: 'amount', fFutLots: 'lots', fFutMult: 'multiplier', fFutEntry: 'entryPrice', fFutMargin: 'margin' };
const SYNC_TXT = { pending: '待同步…', syncing: '同步中…', ok: '已同步', error: '同步失敗', offline: '離線（僅本機）' };

let editingId = null;
let pickedFut = null; // 表單選定的期貨商品 {code, name}
let refreshing = false;
let snapshots = []; // 每日結算快照，依時間排序
let trendDays = 90;
let points = []; // 走勢圖各點 {label, value, x, y}（x、y 為百分比）
const marks = {}; // 設定的分段控制：標示目前值

/* ---------- 報價更新 ---------- */
async function refreshAll() {
  if (refreshing) return;
  refreshing = true;
  el.refreshBtn.classList.add('spin');
  try {
    const { cache, holdings } = store.state;
    const failed = [];
    let fxOk = true;
    try {
      cache.fxUSDTWD = { rate: await fetchFx(), ts: Date.now() };
    } catch {
      fxOk = false;
    }
    const priced = holdings.filter((h) => isPriced(h.type));
    const usSymbols = [...new Set(priced.filter((h) => TYPES[h.type].quote).map((h) => h.symbol))];
    const us = usSymbols.length ? await fetchUsQuotes(usSymbols).catch(() => ({})) : {};
    for (const h of priced) {
      try {
        const q = TYPES[h.type].quote ? us[h.symbol] : kindOf(h.type) === 'futures' ? await fetchFuturesPrice(h.code) : await fetchTwPrice(h.symbol);
        if (!q || q.error) throw new Error();
        cache.prices[priceKey(h)] = { ...q, ts: Date.now() };
      } catch {
        failed.push(h.symbol || h.name || h.code);
      }
    }
    cache.lastUpdate = Date.now();
    save();
    render();
    const msg = [failed.length && '股價抓取失敗: ' + failed.join(', '), !fxOk && '匯率抓取失敗'].filter(Boolean);
    if (msg.length) alert(msg.join('\n'));
  } finally {
    refreshing = false;
    el.refreshBtn.classList.remove('spin');
  }
}

/* ---------- 總覽 ---------- */
function render() {
  const net = store.state.settings.assetView === 'net';
  const rows = store.state.holdings.map((h) => [h, evalHolding(h)]);
  const totals = Object.fromEntries(CATS.map((c) => [c, 0]));
  let gross = 0, debt = 0, pnl = 0, hasPnl = false;
  for (const [h, r] of rows) {
    if (r.value == null) continue; // 缺報價或匯率：不計入
    totals[h.type] += r.value;
    if (kindOf(h.type) === 'liability') debt += r.value;
    else gross += r.value;
    if (r.pnl != null) {
      pnl += r.pnl;
      hasPnl = true;
    }
  }
  el.totalLabel.textContent = net ? '淨資產' : '總資產';
  el.totalValue.textContent = rows.length ? fmt(net ? gross - debt : gross) : '—';
  el.totalPnl.className = 'hero-sub ' + (pnl >= 0 ? 'up' : 'down');
  el.totalPnl.innerHTML = hasPnl ? `未實現損益 ${svgIcon(pnl >= 0 ? 'up' : 'down', 15)} ${fmt(Math.abs(pnl))}` : '';
  const fx = store.state.cache.fxUSDTWD;
  el.fxLine.textContent = fx ? `目前匯率 1 USD = ${fx.rate.toFixed(3)} TWD（${new Date(fx.ts).toLocaleString('zh-TW')}）` : '尚未取得匯率';

  const bySymbol = (types) => {
    const sums = {};
    for (const [h, r] of rows) if (types.includes(h.type) && r.value > 0) sums[h.symbol] = (sums[h.symbol] || 0) + r.value;
    return Object.entries(sums).map(([s, v], i) => [s, v, PALETTE[i % PALETTE.length]]);
  };
  const cats = CATS.filter((c) => kindOf(c) !== 'liability' && totals[c] > 0).map((c) => [TYPES[c].label, totals[c], TYPES[c].color]);
  el.alloc.innerHTML = stack('資產配置', cats, '尚無資料') + stack('台股配置', bySymbol(['tw_stock']), '尚無持股') + stack('美股配置', bySymbol(['us_stock', 'us_firstrade']), '尚無持股');

  el.holdingsList.innerHTML = rows.length
    ? CATS.filter((c) => net || kindOf(c) !== 'liability') // 總資產模式隱藏負債
        .map((c) => {
          const items = rows.filter(([h]) => h.type === c);
          const sign = kindOf(c) === 'liability' ? '−' : '';
          return items.length
            ? `<h3 class="section"><span>${TYPES[c].label}</span><span>${sign}${fmt(totals[c])}</span></h3><div class="group">${items.map(([h, r]) => holdingRow(h, r, sign)).join('')}</div>`
            : '';
        })
        .join('')
    : '<p class="empty">尚無資產<br>點右上角 ＋ 新增美股、台股或現金</p>';
}

// 堆疊長條 + 圖例（iPhone 儲存空間風格）；entries: [標籤, 金額, 顏色]
function stack(title, entries, empty) {
  const sum = entries.reduce((a, [, v]) => a + v, 0) || 1;
  const body = entries.length
    ? `<div class="stack">${entries.map(([, v, c]) => `<i style="flex:${v};background:${c}"></i>`).join('')}</div>` +
      `<div class="legend">${entries.map(([l, v, c]) => `<span><i style="background:${c}"></i>${l} ${((v / sum) * 100).toFixed(1)}%</span>`).join('')}</div>`
    : `<p class="hint">${empty}</p>`;
  return `<div class="alloc"><h3>${title}</h3>${body}</div>`;
}

function holdingRow(h, r, sign) {
  const kind = kindOf(h.type);
  const [name, meta] =
    kind === 'stock' ? [h.symbol, `${h.shares} 股${r.price != null ? ` · @ ${fmtPrice(r.price, r.ccy)}` : ''}`]
    : kind === 'futures' ? [h.name || h.code, `${h.lots > 0 ? '多' : '空'} ${Math.abs(h.lots)} 口${r.price != null ? ` · 近月 ${r.price}${r.contract ? '（' + r.contract + '）' : ''}` : ''}`]
    : [h.name, h.currency];
  const changes = r.priceMissing ? '' : [['今日', r.dayPct], ['損益', r.pnlPct]].filter(([, v]) => v != null)
    .map(([t, v]) => `<small class="${v >= 0 ? 'up' : 'down'}">${t} ${pct(v)}</small>`).join('');
  const value = r.priceMissing ? '<span class="muted">待更新</span>' : sign + fmt(r.value);
  return `<button type="button" class="row holding" data-id="${h.id}"><span><b>${name}</b><small>${meta}</small></span><span class="end"><b>${value}</b>${changes}</span></button>`;
}

/* ---------- 走勢（SVG）---------- */
async function loadHistory() {
  try {
    snapshots = await fetchHistory(trendDays);
  } catch {
    // 離線或未登入：保留現有資料
  }
  renderTrend();
}

function renderTrend() {
  const ys = snapshots.map((r) => (store.displayCcy === 'USD' ? r.total_usd : r.total_twd));
  const lo = Math.min(...ys), hi = Math.max(...ys);
  points = snapshots.map((r, i) => {
    const d = new Date(r.ts);
    return { label: `${d.getMonth() + 1}/${d.getDate()}`, value: ys[i], x: ys.length > 1 ? (i / (ys.length - 1)) * 100 : 50, y: 100 - ((ys[i] - lo) / (hi - lo || 1)) * 100 };
  });
  el.trendChart.className = 'chart ' + (ys.at(-1) >= ys[0] ? 'up' : 'down');
  el.trendChart.innerHTML = '';
  showTrendMeta();
  if (!points.length) return;
  const line = points.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
  el.trendChart.innerHTML =
    `<div class="plot"><svg viewBox="0 0 100 100" preserveAspectRatio="none">` +
    `<defs><linearGradient id="fade" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".25"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>` +
    `<polygon points="0,100 ${line} 100,100" fill="url(#fade)"/><polyline points="${line}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` +
    `</svg><i class="cursor" hidden></i><i class="dot" hidden></i></div>` +
    `<div class="axis-y">${[hi, (hi + lo) / 2, lo].map((v) => `<span>${fmtCompact(v)}</span>`).join('')}</div>` +
    `<div class="axis-x"><span>${points[0].label}</span><span>${points.at(-1).label}</span></div>`;
}

// 走勢說明列：平時顯示區間變化，觸控/滑過時顯示該日金額
function showTrendMeta(p) {
  const first = points[0]?.value, last = points.at(-1)?.value, diff = last - first;
  const [cls, text] =
    p ? ['', `${p.label}　${fmt(p.value)}`]
    : !points.length ? ['', '尚無歷史資料，每日收盤後會自動記錄']
    : points.length > 1 && first ? [diff >= 0 ? 'up' : 'down', `區間變化 ${diff >= 0 ? '+' : '-'}${fmt(Math.abs(diff))}（${pct((diff / first) * 100)}）`]
    : ['', `目前 ${fmt(last)} ・ 持續累積中`];
  el.trendMeta.className = 'note ' + cls;
  el.trendMeta.textContent = text;
}

function scrub(e) {
  const plot = el.trendChart.querySelector('.plot');
  if (!plot) return;
  const box = plot.getBoundingClientRect();
  const i = Math.round(Math.min(Math.max((e.clientX - box.left) / box.width, 0), 1) * (points.length - 1));
  const p = points[i];
  const [cursor, dot] = plot.querySelectorAll('i');
  cursor.hidden = dot.hidden = false;
  cursor.style.left = dot.style.left = p.x + '%';
  dot.style.top = p.y + '%';
  showTrendMeta(p);
}

function endScrub() {
  el.trendChart.querySelectorAll('.plot i').forEach((i) => (i.hidden = true));
  showTrendMeta();
}

/* ---------- 新增 / 編輯 ---------- */
function openForm(id) {
  editingId = id || null;
  const h = store.state.holdings.find((x) => x.id === id) || {};
  el.formTitle.textContent = id ? '編輯資產' : '新增資產';
  el.fDelete.hidden = !id;
  el.fType.value = h.type || 'us_stock';
  el.fCurrency.value = h.currency || 'TWD';
  for (const [input, key] of Object.entries(FIELDS)) el[input].value = h[key] ?? '';
  pickedFut = kindOf(h.type) === 'futures' ? { code: h.code, name: h.name } : null;
  showPicked(el.fFutSelected, pickedFut);
  el.fFutSearch.value = el.fFutResults.innerHTML = '';
  showFormFields();
  showSheet(el.formModal, true);
}

function showFormFields() {
  const t = el.fType.value;
  const group = isPriced(t) ? kindOf(t) : 'amount';
  el.assetForm.querySelectorAll('[data-kind]').forEach((g) => (g.hidden = g.dataset.kind !== group));
}

function saveForm(e) {
  e.preventDefault();
  const type = el.fType.value;
  const text = (id) => el[id].value.trim();
  const num = (id) => parseFloat(el[id].value);
  let h;
  if (kindOf(type) === 'stock') {
    if (!text('fSymbol') || isNaN(num('fShares'))) return alert('請填寫股票代號與股數');
    h = { type, symbol: text('fSymbol').toUpperCase(), shares: num('fShares'), avgCost: text('fAvgCost') === '' ? null : num('fAvgCost') };
  } else if (kindOf(type) === 'futures') {
    if (!pickedFut) return alert('請先搜尋並選擇期貨商品');
    const [lots, multiplier, entryPrice, margin] = ['fFutLots', 'fFutMult', 'fFutEntry', 'fFutMargin'].map(num);
    if (isNaN(lots) || lots === 0) return alert('請填寫口數（做空填負數）');
    if ([multiplier, entryPrice, margin].some(isNaN)) return alert('請填寫乘數、進場價與保證金');
    h = { type, ...pickedFut, lots, multiplier, entryPrice, margin };
  } else {
    if (!text('fName') || isNaN(num('fAmount'))) return alert('請填寫名稱與金額');
    h = { type, name: text('fName'), currency: el.fCurrency.value, amount: num('fAmount') };
  }
  h.id = editingId || uid();
  const i = store.state.holdings.findIndex((x) => x.id === h.id);
  if (i < 0) store.state.holdings.push(h);
  else store.state.holdings[i] = h;
  save();
  showSheet(el.formModal, false);
  render();
  if (isPriced(type)) refreshAll();
}

function deleteHolding() {
  if (!editingId || !confirm('確定刪除這筆資產？')) return;
  store.state.holdings = store.state.holdings.filter((x) => x.id !== editingId);
  save();
  showSheet(el.formModal, false);
  render();
}

/* ---------- 設定 / 備份 ---------- */
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : '';
  document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#000000' : '#f2f2f7';
}

// 依目前 state 套用幣別、主題與設定頁的選取狀態，並重畫
function applySettings() {
  const s = store.state.settings;
  store.displayCcy = s.defaultCcy || 'TWD';
  applyTheme(s.theme);
  marks.ccy(store.displayCcy);
  marks.view(s.assetView || 'gross');
  marks.theme(s.theme || 'light');
  render();
}

function exportData() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(store.state, null, 2)], { type: 'application/json' }));
  a.download = `asset-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
}

async function importData(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!data.holdings) throw new Error('格式錯誤');
    setState(data);
    save();
    applySettings();
    alert('匯入成功');
  } catch (e) {
    alert('匯入失敗：' + e.message);
  }
}

/* ---------- 登入 / 同步 ---------- */
function showLogin() {
  el.loginUser.value ||= 'cliffhu';
  el.loginErr.textContent = '';
  el.loginOverlay.classList.add('show');
}

async function doLogin(e) {
  e.preventDefault();
  const user = el.loginUser.value.trim(), pass = el.loginPass.value;
  if (!user || !pass) return (el.loginErr.textContent = '請輸入帳號與密碼');
  el.loginBtn.disabled = true;
  el.loginErr.textContent = '登入中…';
  try {
    await login(user, pass);
    el.loginPass.value = el.loginErr.textContent = '';
    el.loginOverlay.classList.remove('show');
    await bootSync();
  } catch (err) {
    el.loginErr.textContent = err.message || '登入失敗';
  } finally {
    el.loginBtn.disabled = false;
  }
}

function renderSyncStatus({ status, lastSync }) {
  el.syncStatus.textContent = status === 'ok' && lastSync ? '已同步 ' + new Date(lastSync).toLocaleTimeString('zh-TW') : SYNC_TXT[status] || '';
  el.syncStatus.classList.toggle('down', status === 'error');
}

// 開機同步：雲端較新 → 採用；本機較新 → 推送；雲端沒資料 → 上傳本機
async function bootSync() {
  try {
    const remote = await pull();
    const local = store.state.meta?.updatedAt || 0, cloud = remote?.meta?.updatedAt || 0;
    if (!remote) save();
    else if (cloud > local) {
      setState(remote);
      saveLocal();
    } else if (local > cloud) pushNow().catch(() => {});
  } catch {
    renderSyncStatus({ status: 'offline' });
  }
  applySettings();
  const last = store.state.cache.lastUpdate;
  if (store.state.holdings.some((h) => isPriced(h.type)) && (!last || Date.now() - last > STALE_MS)) refreshAll();
  loadHistory();
}

/* ---------- 啟用 ---------- */
export function initAssets() {
  el.fType.innerHTML = CATS.map((t) => `<option value="${t}">${TYPES[t].label}</option>`).join('');
  el.fType.addEventListener('change', showFormFields);
  el.assetForm.addEventListener('submit', saveForm);
  el.fCancel.addEventListener('click', () => showSheet(el.formModal, false));
  el.fDelete.addEventListener('click', deleteHolding);
  el.fabAdd.addEventListener('click', () => openForm());
  el.holdingsList.addEventListener('click', (e) => {
    const row = e.target.closest('[data-id]');
    if (row) openForm(row.dataset.id);
  });
  futPicker(el.fFutSearch, el.fFutResults, (code, name) => {
    pickedFut = { code, name };
    if (!el.fFutMult.value) el.fFutMult.value = suggestMultiplier(name) || '';
    showPicked(el.fFutSelected, pickedFut);
  });

  el.refreshBtn.addEventListener('click', refreshAll);
  el.settingsBtn.addEventListener('click', () => showSheet(el.settingsModal, true));
  el.sClose.addEventListener('click', () => showSheet(el.settingsModal, false));
  el.sExport.addEventListener('click', exportData);
  el.sImport.addEventListener('click', () => el.sImportFile.click());
  el.sImportFile.addEventListener('change', (e) => e.target.files[0] && importData(e.target.files[0]));
  for (const sheet of [el.formModal, el.settingsModal]) sheet.addEventListener('click', (e) => e.target === sheet && showSheet(sheet, false));
  document.addEventListener('keydown', (e) => e.key === 'Escape' && document.querySelectorAll('.sheet.show').forEach((s) => showSheet(s, false)));

  marks.ccy = segmented(el.ccyToggle, store.displayCcy, (v) => {
    store.displayCcy = store.state.settings.defaultCcy = v;
    save();
    render();
    renderTrend();
  });
  marks.view = segmented(el.viewToggle, 'gross', (v) => {
    store.state.settings.assetView = v;
    save();
    render();
  });
  marks.theme = segmented(el.themeToggle, 'light', (v) => {
    store.state.settings.theme = v;
    save();
    applyTheme(v);
  });
  segmented(el.rangeToggle, trendDays, (v) => {
    trendDays = +v;
    loadHistory();
  });
  el.trendChart.addEventListener('pointermove', scrub);
  el.trendChart.addEventListener('pointerleave', endScrub);
  el.trendChart.addEventListener('pointercancel', endScrub);

  el.loginForm.addEventListener('submit', doLogin);
  el.logoutBtn.addEventListener('click', () => {
    logout();
    showSheet(el.settingsModal, false);
    showLogin();
  });

  renderIcons();
  applySettings();
  store.onSave = schedulePush;
  setAuthLostHandler(showLogin);
  onStatus(renderSyncStatus);
  if (isLoggedIn()) bootSync();
  else showLogin();
}
