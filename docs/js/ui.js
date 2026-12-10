/* 共用 UI：元素查找、圖示、金額格式、分段控制、期貨商品搜尋。 */
import { store, save } from './store.js';
import { finmind } from './core.js';

export const el = new Proxy({}, { get: (_, id) => document.getElementById(id) });

/* Lucide 圖示（ISC 授權），以 currentColor 描邊 */
const ICONS = {
  plus: '<path d="M5 12h14M12 5v14"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M3 21v-5h5"/>',
  up: '<path d="m5 12 7-7 7 7M12 19V5"/>',
  down: '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  pie: '<path d="M21.21 15.89A10 10 0 1 1 8 2.83M22 12A10 10 0 0 0 12 2v10z"/>',
  trend: '<path d="M16 7h6v6M22 7l-8.5 8.5-5-5L2 17"/>',
};
export const svgIcon = (name, size = 22) =>
  `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
export const renderIcons = () => document.querySelectorAll('[data-icon]').forEach((n) => (n.innerHTML = svgIcon(n.dataset.icon, +n.dataset.size || undefined)));

/* 金額：總額 TWD 不留小數、USD 兩位；單價一律兩位；圖表軸用 K/M 縮寫 */
const sym = (ccy) => ((ccy || store.displayCcy) === 'TWD' ? 'NT$' : 'US$');
const bad = (n) => n == null || isNaN(n);
export const fmt = (n, ccy) =>
  bad(n) ? '—' : sym(ccy) + n.toLocaleString('en-US', sym(ccy) === 'NT$' ? { maximumFractionDigits: 0 } : { maximumFractionDigits: 2, minimumFractionDigits: 2 });
export const fmtPrice = (n, ccy) => (bad(n) ? '—' : sym(ccy) + n.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 }));
export const fmtCompact = (n, ccy) => (bad(n) ? '' : sym(ccy) + Number(n).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 }));
export const pct = (n) => (n >= 0 ? '+' : '') + n.toFixed(2) + '%';

// iOS 分段控制：<div class="seg"><button data-value>…；回傳「標示目前值」的函式
export function segmented(node, value, onChange) {
  const mark = (v) => node.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.value === String(v)));
  mark(value);
  node.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    mark(b.dataset.value);
    onChange(b.dataset.value);
  });
  return mark;
}

export const showSheet = (node, open) => node.classList.toggle('show', open);

// 期貨商品清單（FinMind，抓一次後存在本機快取）
async function ensureFutInfo() {
  const cache = store.state.cache;
  if (!cache.futInfo?.length) {
    cache.futInfo = (await finmind({ dataset: 'TaiwanFutOptDailyInfo' })).filter((x) => x.type === 'TaiwanFuturesDaily' && x.name).map(({ code, name }) => ({ code, name }));
    save();
  }
  return cache.futInfo;
}
// 商品搜尋框：輸入即搜尋，點選結果呼叫 onPick(code, name)
export function futPicker(input, results, onPick) {
  input.addEventListener('input', async () => {
    const q = input.value.trim();
    if (!q) return (results.innerHTML = '');
    let list;
    try {
      list = await ensureFutInfo();
    } catch {
      return (results.innerHTML = '<p class="hint">商品清單載入失敗，請確認網路</p>');
    }
    const hits = list.filter((x) => x.name.includes(q) || x.code.toUpperCase().includes(q.toUpperCase())).slice(0, 20);
    results.innerHTML =
      hits.map((x) => `<button type="button" class="row" data-code="${x.code}" data-name="${x.name}">${x.name}<small>${x.code}</small></button>`).join('') ||
      '<p class="hint">查無商品</p>';
  });
  results.addEventListener('click', (e) => {
    const b = e.target.closest('[data-code]');
    if (!b) return;
    input.value = '';
    results.innerHTML = '';
    onPick(b.dataset.code, b.dataset.name);
  });
}

export const showPicked = (node, fut) => (node.innerHTML = fut ? `已選：${fut.name}<small>${fut.code}</small>` : '');
