/* 期貨計算機：依投入保證金算追繳價（margin call）與強平價。
 *   每點損益 = 乘數 × 口數；名目 = 成本價 × 每點損益
 *   維持保證金 M（期交所）：指數類 = 每口金額 × 口數；個股 = 維持比例 × 名目
 *   追繳：權益（投入 D + 損益）跌破 M → 價格移動 (D − M) / 每點損益
 *   強平：權益歸零 → 價格移動 D / 每點損益；做多看下跌、做空看上漲 */
import { SYNC_API } from './config.js';
import { fetchFuturesPrice, suggestMultiplier } from './core.js';
import { el, fmt, segmented, futPicker, showPicked } from './ui.js';

let dir = 'long';
let marginData = null; // 期交所保證金一覽（Worker 代理，抓一次）
let mInfo = null; // 選定商品的保證金規格 {kind:'stock', initRate, maintRate} | {kind:'index', initial, maintenance}

const fmtNum = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
const num = (input) => parseFloat(input.value);

function compute() {
  const entry = num(el.fcEntry), lots = num(el.fcLots) || 1, mult = num(el.fcMult), D = num(el.fcDeposit);
  const s = dir === 'long' ? -1 : 1;
  const out = { fcCallPrice: '—', fcCallDist: '', fcLiqPrice: '—', fcLiqDist: '—', fcEffLev: '—', fcMaintShow: '—', fcInitShow: '—' };
  if (entry > 0 && mult > 0 && lots > 0) {
    const perPt = mult * lots, notional = entry * perPt;
    const [init, M] = !mInfo ? [] : mInfo.kind === 'stock' ? [mInfo.initRate * notional, mInfo.maintRate * notional] : [mInfo.initial * lots, mInfo.maintenance * lots];
    const dist = (drop) => `${dir === 'long' ? '下跌' : '上漲'} ${fmtNum(drop)} 點（${((drop / entry) * 100).toFixed(2)}%）`;
    out.fcInitShow = mInfo ? fmt(init, 'TWD') : '—（選商品）';
    out.fcMaintShow = mInfo ? fmt(M, 'TWD') : '—（選商品）';
    if (!(D > 0)) out.fcCallDist = '請填投入保證金';
    else {
      const liqDrop = D / perPt, callDrop = (D - M) / perPt;
      out.fcEffLev = (notional / D).toFixed(2) + 'x';
      out.fcLiqPrice = fmtNum(entry + s * liqDrop);
      out.fcLiqDist = dist(liqDrop);
      if (!mInfo) out.fcCallDist = '選期貨商品以取得維持保證金';
      else if (callDrop <= 0) [out.fcCallPrice, out.fcCallDist] = [fmtNum(entry), '投入已低於維持保證金，等同立即追繳'];
      else [out.fcCallPrice, out.fcCallDist] = [fmtNum(entry + s * callDrop), dist(callDrop)];
    }
  }
  for (const [id, text] of Object.entries(out)) el[id].textContent = text;
}

// FinMind 商品 → 期交所保證金：個股期貨比代碼或名稱，指數類比名稱（可去掉「期貨」或部分符合）
function findMargin(md, name, code) {
  const stock = md.stock[code] || Object.values(md.stock).find((v) => v.name === name);
  if (stock) return { kind: 'stock', ...stock };
  const key = [name, name.replace(/期貨$/, '')].find((k) => md.index[k]) || Object.keys(md.index).find((k) => name.includes(k));
  return key ? { kind: 'index', ...md.index[key] } : null;
}

async function applyMargin(name, code) {
  el.fcMarginInfo.textContent = '查詢期交所保證金中…';
  try {
    if (!marginData) {
      const res = await fetch(SYNC_API + '/margins');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      marginData = await res.json();
    }
  } catch {
    mInfo = null;
    return (el.fcMarginInfo.textContent = '期交所保證金查詢失敗（仍可手動填投入，只算強平價）');
  }
  mInfo = findMargin(marginData, name, code);
  if (!mInfo) return (el.fcMarginInfo.textContent = '查無此商品的期交所保證金（手動模式）');
  const d = marginData.date?.length === 8 ? `${+marginData.date.slice(4, 6)}/${+marginData.date.slice(6, 8)}` : '';
  const lots = num(el.fcLots) || 1;
  const stock = mInfo.kind === 'stock';
  el.fcMarginInfo.textContent = stock
    ? `期交所 ${d}｜原始 ${(mInfo.initRate * 100).toFixed(2)}%・維持 ${(mInfo.maintRate * 100).toFixed(2)}%・${mInfo.level}`
    : `期交所 ${d}｜原始 ${fmt(mInfo.initial, 'TWD')}・維持 ${fmt(mInfo.maintenance, 'TWD')}（每口）`;
  // 預設投入 = 原始保證金（最低門檻）
  el.fcDeposit.value = Math.round(stock ? mInfo.initRate * num(el.fcEntry) * num(el.fcMult) * lots : mInfo.initial * lots);
}

// 選商品：帶入乘數、現價（作為成本價）、期交所保證金，然後重算
async function selectFut(code, name) {
  showPicked(el.fcFutSelected, { code, name });
  const m = suggestMultiplier(name);
  if (m) el.fcMult.value = m;
  el.fcCurPrice.textContent = '查詢現價中…';
  try {
    const p = await fetchFuturesPrice(code);
    el.fcCurPrice.textContent = `近月現價 ${fmtNum(p.price)}${p.contract ? '（' + p.contract + '）' : ''}`;
    el.fcEntry.value = p.price;
  } catch {
    el.fcCurPrice.textContent = '現價查詢失敗（可手動輸入成本價）';
  }
  await applyMargin(name, code);
  compute();
}

export function initFutures() {
  el.fcLots.value ||= '1';
  futPicker(el.fcFutSearch, el.fcFutResults, selectFut);
  segmented(el.fcDir, dir, (v) => {
    dir = v;
    compute();
  });
  [el.fcEntry, el.fcLots, el.fcMult, el.fcDeposit].forEach((input) => input.addEventListener('input', compute));
  compute();
}
