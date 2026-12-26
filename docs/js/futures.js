/* 期貨商品搜尋，以及期貨計算機：依投入保證金算追繳價（margin call）與強平價。
 *   每點損益 = 乘數 × 口數；名目 = 成本價 × 每點損益
 *   維持保證金 M（期交所）：指數類 = 每口金額 × 口數；個股 = 維持比例 × 名目
 *   追繳：權益（投入 D + 損益）跌破 M → 價格移動 (D − M) / 每點損益
 *   強平：權益歸零 → 價格移動 D / 每點損益；做多看下跌、做空看上漲 */
import { fetchFuturesPrice, finmind, suggestMultiplier } from './core.js';
import { api, save, state } from './store.js';
import { el, fmt } from './ui.js';

// 商品清單抓一次後存在本機快取
async function searchFutures(q) {
  if (!state.cache.futInfo?.length) {
    const rows = await finmind({ dataset: 'TaiwanFutOptDailyInfo' });
    state.cache.futInfo = rows.filter((x) => x.type === 'TaiwanFuturesDaily' && x.name).map(({ code, name }) => ({ code, name }));
    save();
  }
  return state.cache.futInfo.filter((x) => x.name.includes(q) || x.code.includes(q.toUpperCase())).slice(0, 20);
}

const label = ({ code, name }) => `${name}<small>${code}</small>`;
export const showPicked = (node, fut) => (node.innerHTML = fut.code ? '已選：' + label(fut) : '');

// 輸入即搜尋，點選結果呼叫 onPick({code, name})
export function futPicker(input, results, picked, onPick) {
  input.oninput = async () => {
    const q = input.value.trim();
    const hits = q && (await searchFutures(q).catch(() => null));
    results.innerHTML = !q ? ''
      : !hits ? '<p class="hint">商品清單載入失敗，請確認網路</p>'
      : hits.map((x) => `<button type="button" class="row" data-code="${x.code}" data-name="${x.name}">${label(x)}</button>`).join('') || '<p class="hint">查無商品</p>';
  };
  results.onclick = (e) => {
    const fut = e.target.closest('button')?.dataset;
    if (!fut) return;
    input.value = results.innerHTML = '';
    showPicked(picked, fut);
    onPick(fut);
  };
}

const f = el.calc.elements;
const fmtNum = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
let margins; // 期交所保證金一覽，抓一次
let spec; // 選定商品的保證金：個股 {initRate, maintRate, level}、指數類 {initial, maintenance}

function marginFor(notional, lots) {
  return spec.initRate ? [spec.initRate * notional, spec.maintRate * notional] : [spec.initial * lots, spec.maintenance * lots];
}

function compute() {
  const entry = +f.entry.value, mult = +f.mult.value, deposit = +f.deposit.value, lots = +f.lots.value || 1;
  const long = f.dir.value === 'long';
  const price = (move) => fmtNum(entry + (long ? -move : move));
  const dist = (move) => `${long ? '下跌' : '上漲'} ${fmtNum(move)} 點（${((move / entry) * 100).toFixed(2)}%）`;
  const out = { callPrice: '—', callDist: '', liqPrice: '—', liqDist: '—', leverage: '—', maint: '—', init: '—' };
  if (Math.min(entry, mult, lots) > 0) {
    const perPoint = mult * lots, notional = entry * perPoint;
    const [init, maint] = spec ? marginFor(notional, lots) : [];
    out.init = spec ? fmt(init) : '—（選商品）';
    out.maint = spec ? fmt(maint) : '—（選商品）';
    out.callDist = '請填投入保證金';
    if (deposit > 0) {
      const callMove = (deposit - maint) / perPoint;
      out.leverage = (notional / deposit).toFixed(2) + 'x';
      out.liqPrice = price(deposit / perPoint);
      out.liqDist = dist(deposit / perPoint);
      if (spec) out.callPrice = price(Math.max(callMove, 0));
      out.callDist = !spec ? '選期貨商品以取得維持保證金' : callMove > 0 ? dist(callMove) : '投入已低於維持保證金，等同立即追繳';
    }
  }
  for (const [name, text] of Object.entries(out)) f[name].value = text;
}

// 個股期貨比代碼或名稱，指數類比名稱（可去掉「期貨」或部分符合）
function findSpec({ stock, index }, { code, name }) {
  const key = [name, name.replace(/期貨$/, '')].find((k) => index[k]) || Object.keys(index).find((k) => name.includes(k));
  return stock[code] || Object.values(stock).find((v) => v.name === name) || index[key];
}

// 查期交所保證金，並以原始保證金（最低門檻）作為預設投入；回傳說明文字
async function applyMargin(fut) {
  spec = null;
  try {
    margins ??= await api('/margins');
  } catch {
    return '期交所保證金查詢失敗（仍可手動填投入，只算強平價）';
  }
  spec = findSpec(margins, fut);
  if (!spec) return '查無此商品的期交所保證金（手動模式）';
  const lots = +f.lots.value || 1;
  f.deposit.value = Math.round(marginFor(f.entry.value * f.mult.value * lots, lots)[0]);
  const rate = (n) => (n * 100).toFixed(2) + '%';
  return `期交所 ${+margins.date.slice(4, 6)}/${+margins.date.slice(6)}｜原始 ` +
    (spec.initRate ? `${rate(spec.initRate)}・維持 ${rate(spec.maintRate)}・${spec.level}` : `${fmt(spec.initial)}・維持 ${fmt(spec.maintenance)}（每口）`);
}

export function initFutures() {
  el.calc.oninput = compute;
  futPicker(el.calcSearch, el.calcResults, el.calcPicked, async (fut) => {
    f.mult.value = suggestMultiplier(fut.name) || f.mult.value;
    f.quote.value = '查詢現價中…';
    try {
      const p = await fetchFuturesPrice(fut.code);
      f.quote.value = `近月現價 ${fmtNum(p.price)}（${p.contract}）`;
      f.entry.value = p.price;
    } catch {
      f.quote.value = '現價查詢失敗（可手動輸入成本價）';
    }
    f.marginInfo.value = '查詢期交所保證金中…';
    f.marginInfo.value = await applyMargin(fut);
    compute();
  });
  compute();
}
