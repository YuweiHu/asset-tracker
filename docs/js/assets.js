/* 資產追蹤：總覽、走勢、配置、持股清單、新增/編輯、設定與備份。 */
import { TYPES, isPriced, fetchFx, fetchPrices, suggestMultiplier, valuate } from './core.js';
import { futPicker, showPicked } from './futures.js';
import { api, logout, save, setState, startSync, state } from './store.js';
import { el, fmt, fmtCompact, fmtPrice, pct, trend } from './ui.js';

const STALE_MS = 10 * 60 * 1000; // 報價超過此時間，開啟時自動更新
let snapshots = []; // 每日結算快照，依時間排序
let points = []; // 走勢圖各點 {label, value, x, y}，x、y 為百分比

const ccy = () => state.settings.defaultCcy;
const total = (rows, key = 'value') => rows.reduce((sum, r) => sum + (r[key] || 0), 0);

async function refreshPrices() {
  if (el.refreshBtn.classList.contains('spin')) return;
  el.refreshBtn.classList.add('spin');
  const { cache, holdings } = state;
  const rate = await fetchFx().catch(() => null);
  if (rate) cache.fxUSDTWD = { rate, ts: Date.now() };
  const { prices, failed } = await fetchPrices(holdings, async (symbols) => (await api('/quotes?symbols=' + encodeURIComponent(symbols))).quotes);
  Object.assign(cache.prices, prices);
  cache.lastUpdate = Date.now();
  save();
  render();
  el.refreshBtn.classList.remove('spin');
  const errors = [failed.length && '股價抓取失敗: ' + failed.join(', '), !rate && '匯率抓取失敗'].filter(Boolean);
  if (errors.length) alert(errors.join('\n'));
}

/* ---------- 畫面 ---------- */
function render() {
  const { settings, cache } = state, fx = cache.fxUSDTWD, net = settings.assetView === 'net', dark = settings.theme === 'dark';
  document.documentElement.dataset.theme = settings.theme;
  document.querySelector('meta[name="theme-color"]').content = dark ? '#191612' : '#f5f0e6';
  for (const name of ['defaultCcy', 'assetView', 'theme']) el.settingsForm.elements[name].value = settings[name];

  const rows = state.holdings.map((h) => ({ h, ...valuate(h, cache.prices, fx?.rate, ccy()) }));
  const of = (...types) => rows.filter((r) => types.includes(r.h.type));
  const debt = total(of('liability')), gross = total(rows) - debt, pnl = total(rows, 'pnl');
  el.totalLabel.textContent = net ? '淨資產' : '總資產';
  el.totalValue.textContent = rows.length ? fmt(net ? gross - debt : gross, ccy()) : '—';
  el.totalPnl.className = 'hero-sub ' + trend(pnl);
  el.totalPnl.innerHTML = rows.some((r) => r.pnl != null)
    ? `未實現損益 <svg viewBox="0 0 24 24"><path d="${pnl >= 0 ? 'm5 12 7-7 7 7M12 19V5' : 'M12 5v14M19 12l-7 7-7-7'}"/></svg> ${fmt(Math.abs(pnl), ccy())}` : '';
  el.fxLine.textContent = fx ? `目前匯率 1 USD = ${fx.rate.toFixed(3)} TWD（${new Date(fx.ts).toLocaleString('zh-TW')}）` : '尚未取得匯率';

  const byType = Object.entries(TYPES).filter(([t]) => t !== 'liability').map(([t, { label, color }]) => [label, total(of(t)), color]);
  const bySymbol = (...types) => Object.entries(Object.groupBy(of(...types).filter((r) => r.value > 0), (r) => r.h.symbol)).map(([s, group], i) => [s, total(group), i % 10]);
  el.alloc.innerHTML = stack('資產配置', byType, '尚無資料') + stack('台股配置', bySymbol('tw_stock'), '尚無持股') + stack('美股配置', bySymbol('us_stock', 'us_firstrade'), '尚無持股');

  el.holdingsList.innerHTML = Object.entries(TYPES).filter(([t]) => of(t).length && (net || t !== 'liability')) // 總資產模式隱藏負債
    .map(([t, { label }]) => {
      const sign = t === 'liability' ? '−' : '';
      return `<h3 class="section"><span>${label}</span><span>${sign}${fmt(total(of(t)), ccy())}</span></h3><div class="group">${of(t).map((r) => holdingRow(r, sign)).join('')}</div>`;
    }).join('') || (rows.length ? '' : '<p class="empty">尚無資產<br>點右上角 ＋ 新增美股、台股或現金</p>');
  renderTrend();
}

// 堆疊長條加圖例；entries: [標籤, 金額, 色盤編號]
function stack(title, entries, empty) {
  const shown = entries.filter(([, v]) => v > 0), sum = shown.reduce((a, [, v]) => a + v, 0);
  const bars = shown.map(([, v, c]) => `<i style="flex:${v};background:var(--p${c})"></i>`).join('');
  const legend = shown.map(([l, v, c]) => `<span><i style="background:var(--p${c})"></i>${l} ${((v / sum) * 100).toFixed(1)}%</span>`).join('');
  return `<div class="alloc"><h3>${title}</h3>${sum ? `<div class="stack">${bars}</div><div class="legend">${legend}</div>` : `<p class="hint">${empty}</p>`}</div>`;
}

function holdingRow({ h, price, contract, value, dayPct, pnlPct }, sign) {
  const { kind, currency } = TYPES[h.type];
  const meta =
    kind === 'stock' ? `${h.shares} 股${price ? ` · @ ${fmtPrice(price, currency)}` : ''}`
    : kind === 'futures' ? `${h.lots > 0 ? '多' : '空'} ${Math.abs(h.lots)} 口${price ? ` · 近月 ${price}（${contract}）` : ''}`
    : h.currency;
  const changes = [['今日', dayPct], ['損益', pnlPct]].filter(([, n]) => n != null).map(([label, n]) => `<small class="${trend(n)}">${label} ${pct(n)}</small>`).join('');
  const amount = isPriced(h) && !price ? '<span class="muted">待更新</span>' : sign + fmt(value, ccy());
  return `<button class="row holding" data-id="${h.id}"><span><b>${h.symbol || h.name}</b><small>${meta}</small></span><span class="end"><b>${amount}</b>${changes}</span></button>`;
}

/* ---------- 走勢 ---------- */
async function loadHistory() {
  try {
    snapshots = (await api('/history?days=' + el.range.elements.days.value)).snapshots;
  } catch {
    // 離線：保留現有資料
  }
  renderTrend();
}

function renderTrend() {
  const values = snapshots.map((r) => r['total_' + ccy().toLowerCase()]);
  const lo = Math.min(...values), hi = Math.max(...values), first = values[0], last = values.at(-1), diff = last - first;
  points = values.map((value, i) => {
    const date = new Date(snapshots[i].ts);
    return { value, label: `${date.getMonth() + 1}/${date.getDate()}`, x: values.length > 1 ? (i / (values.length - 1)) * 100 : 50, y: 100 - ((value - lo) / (hi - lo || 1)) * 100 };
  });
  const line = points.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
  el.trendChart.innerHTML = points.length
    ? `<div class="plot"><svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <linearGradient id="fade" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".25"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient>
        <polygon points="0,100 ${line} 100,100"/><polyline points="${line}"/></svg><div class="cursor" hidden><i></i></div></div>
      <div class="axis-y">${[hi, (hi + lo) / 2, lo].map((v) => `<span>${fmtCompact(v, ccy())}</span>`).join('')}</div>
      <div class="axis-x"><span>${points[0].label}</span><span>${points.at(-1).label}</span></div>` : '';
  const comparable = points.length > 1 && first;
  el.trendMeta.className = 'note ' + (comparable ? trend(diff) : '');
  el.trendMeta.textContent = comparable ? `區間變化 ${diff >= 0 ? '+' : '-'}${fmt(Math.abs(diff), ccy())}（${pct((diff / first) * 100)}）`
    : points.length ? `目前 ${fmt(last, ccy())} ・ 持續累積中` : '尚無歷史資料，每日收盤後會自動記錄';
}

// 觸控或滑過時，說明列改顯示該日金額
function scrub(e) {
  const plot = el.trendChart.querySelector('.plot');
  if (!plot) return;
  const box = plot.getBoundingClientRect(), cursor = plot.querySelector('.cursor');
  const p = points[Math.round(Math.min(Math.max((e.clientX - box.left) / box.width, 0), 1) * (points.length - 1))];
  cursor.hidden = false;
  cursor.style.left = p.x + '%';
  cursor.firstChild.style.top = p.y + '%';
  el.trendMeta.className = 'note';
  el.trendMeta.textContent = `${p.label}　${fmt(p.value, ccy())}`;
}

/* ---------- 新增 / 編輯：輸入框的 name 就是持股欄位 ---------- */
function openForm(holding) {
  const h = { type: 'us_stock', currency: 'TWD', ...holding };
  el.formTitle.textContent = h.id ? '編輯資產' : '新增資產';
  for (const input of el.assetForm.elements) if (input.name) input.value = h[input.name] ?? '';
  el.deleteBtn.parentNode.hidden = !h.id;
  showPicked(el.futPicked, h);
  el.futSearch.value = el.futResults.innerHTML = '';
  showFields();
  el.assetDialog.showModal();
}

// 只啟用該類別的欄位；停用的欄位不驗證也不存檔
function showFields() {
  const { kind } = TYPES[el.assetForm.elements.type.value];
  for (const group of el.assetForm.querySelectorAll('fieldset')) group.hidden = group.disabled = group.dataset.kind !== kind;
}

function closeForm(holdings) {
  state.holdings = holdings;
  save();
  render();
  el.assetDialog.close();
}

function saveForm(e) {
  e.preventDefault();
  const h = {};
  for (const input of el.assetForm.elements)
    if (input.name && !input.matches(':disabled')) h[input.name] = input.type !== 'number' ? input.value.trim() : input.value === '' ? null : +input.value;
  if (TYPES[h.type].kind === 'futures' && !(h.code && h.lots)) return alert('請選擇期貨商品，並填寫口數（做空填負數）');
  if (h.symbol) h.symbol = h.symbol.toUpperCase();
  const others = state.holdings, i = others.findIndex((x) => x.id === h.id);
  h.id ||= crypto.randomUUID();
  closeForm(i < 0 ? [...others, h] : others.with(i, h));
  if (isPriced(h)) refreshPrices();
}

/* ---------- 備份 ---------- */
function exportData() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
  a.download = `asset-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
}

async function importData(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!data.holdings) throw new Error('格式錯誤');
    setState(data);
    save();
    render();
    alert('匯入成功');
  } catch (err) {
    alert('匯入失敗：' + err.message);
  }
}

export function initAssets() {
  el.assetForm.elements.type.innerHTML = Object.entries(TYPES).map(([t, { label }]) => `<option value="${t}">${label}</option>`).join('');
  el.assetForm.elements.type.onchange = showFields;
  el.assetForm.onsubmit = saveForm;
  el.addBtn.onclick = () => openForm();
  el.deleteBtn.onclick = () => confirm('確定刪除這筆資產？') && closeForm(state.holdings.filter((h) => h.id !== el.assetForm.elements.id.value));
  el.holdingsList.onclick = (e) => {
    const row = e.target.closest('button');
    if (row) openForm(state.holdings.find((h) => h.id === row.dataset.id));
  };
  futPicker(el.futSearch, el.futResults, el.futPicked, ({ code, name }) => {
    const { elements } = el.futFields;
    elements.code.value = code;
    elements.name.value = name;
    elements.multiplier.value ||= suggestMultiplier(name);
  });

  el.refreshBtn.onclick = refreshPrices;
  el.settingsBtn.onclick = () => el.settings.showModal();
  el.settingsForm.onchange = () => {
    Object.assign(state.settings, Object.fromEntries(new FormData(el.settingsForm)));
    save();
    render();
  };
  el.exportBtn.onclick = exportData;
  el.importFile.onchange = (e) => e.target.files[0] && importData(e.target.files[0]); // 取消選檔時沒有檔案
  el.logoutBtn.onclick = () => {
    el.settings.close();
    logout();
  };
  // 點取消、完成或面板外的暗處都會關閉
  for (const dialog of document.querySelectorAll('dialog'))
    dialog.onclick = (e) => {
      if (e.target === dialog || e.target.matches('.close')) dialog.close();
    };

  el.range.onchange = loadHistory;
  el.trendChart.onpointermove = scrub;
  el.trendChart.onpointerleave = el.trendChart.onpointercancel = renderTrend;

  render();
  startSync(() => {
    render();
    if (state.holdings.some(isPriced) && !(Date.now() - state.cache.lastUpdate < STALE_MS)) refreshPrices();
    loadHistory();
  });
}
