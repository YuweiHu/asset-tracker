/* 前端與 Worker（每日結算）共用的純邏輯：類別表、FinMind 報價、估值。不碰 DOM 與 localStorage。 */

// 新增資產類別只需在這裡加一筆；kind 決定估值方式與表單欄位，color 是 styles.css 的色盤編號
export const TYPES = {
  us_stock: { label: '美股複委託', color: 0, kind: 'stock', currency: 'USD' },
  us_firstrade: { label: '美股 Firstrade', color: 2, kind: 'stock', currency: 'USD' },
  tw_stock: { label: '台股', color: 1, kind: 'stock', currency: 'TWD' },
  tw_futures: { label: '台股期貨', color: 3, kind: 'futures', currency: 'TWD' },
  cash: { label: '現金', color: 6, kind: 'amount' },
  liability: { label: '負債', color: 5, kind: 'amount' },
};
export const isPriced = (h) => TYPES[h.type].kind !== 'amount';
const isUs = (h) => TYPES[h.type].currency === 'USD';

// token 只有 Worker 會傳（Worker secret）。前端是公開網站，不帶 token
export async function finmind(params, token) {
  const res = await fetch('https://api.finmindtrade.com/api/v4/data?' + new URLSearchParams(params), token && { headers: { Authorization: 'Bearer ' + token } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return (await res.json()).data;
}

// 近 14 天（至少兩個交易日，可算今日漲跌）中 field 有值的列，舊到新
async function recent(dataset, data_id, field, token) {
  const start_date = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10);
  const rows = (await finmind({ dataset, data_id, start_date }, token)).filter((r) => r[field] > 0).sort((a, b) => a.date.localeCompare(b.date));
  if (!rows.length) throw new Error('無報價');
  return rows;
}

// USD→TWD：台銀即期賣出
export const fetchFx = async (token) => (await recent('TaiwanExchangeRate', 'USD', 'spot_sell', token)).at(-1).spot_sell;

async function fetchTwPrice(symbol, token) {
  const rows = await recent('TaiwanStockPrice', symbol, 'close', token);
  return { price: rows.at(-1).close, prevClose: (rows.at(-2) || rows.at(-1)).close };
}

// 期貨「近一」：最新交易日中到期月最小的單式合約
export async function fetchFuturesPrice(code, token) {
  const rows = (await recent('TaiwanFuturesDaily', code, 'close', token)).filter((r) => !r.contract_date.includes('/'));
  const near = rows.filter((r) => r.date === rows.at(-1).date).sort((a, b) => a.contract_date.localeCompare(b.contract_date))[0];
  return { price: near.close, contract: near.contract_date, dayPct: near.spread_per };
}

export const priceKey = (h) => h.type + ':' + (h.code || h.symbol).toUpperCase();

// 抓所有持股的報價。美股一次批次抓：fetchUs(代號陣列) 回傳 { 代號: {price, prevClose} | {error} }
export async function fetchPrices(holdings, fetchUs, token) {
  const prices = {}, failed = [];
  const priced = holdings.filter(isPriced);
  const usSymbols = [...new Set(priced.filter(isUs).map((h) => h.symbol))];
  const us = usSymbols.length ? await fetchUs(usSymbols).catch(() => ({})) : {};
  for (const h of priced) {
    try {
      const q = isUs(h) ? us[h.symbol] : h.code ? await fetchFuturesPrice(h.code, token) : await fetchTwPrice(h.symbol, token);
      if (!q.price) throw new Error(q.error);
      prices[priceKey(h)] = q;
    } catch {
      failed.push(h.symbol || h.name);
    }
  }
  return { prices, failed };
}

// 依商品名稱建議每口乘數（使用者可改）
export function suggestMultiplier(name) {
  const mini = name.includes('小型');
  if (/[臺台](指|股期貨)/.test(name)) return name.includes('微型') ? 10 : mini ? 50 : 200; // 大台（臺股期貨 TX）每點 200
  return mini ? 100 : name.includes('期貨') ? 2000 : '';
}

// 單筆持股估值，以 ccy 表示。負債也回傳正值，正負由呼叫端處理；缺報價或匯率時 value 不是數字（null／undefined）
export function valuate(h, prices, rate, ccy) {
  const { kind, currency = h.currency } = TYPES[h.type];
  const convert = (n) => (n == null || currency === ccy ? n : !rate ? null : ccy === 'TWD' ? n * rate : n / rate);
  if (kind === 'amount') return { value: convert(h.amount || 0) };
  const p = prices[priceKey(h)];
  if (!p) return {};
  const stock = kind === 'stock';
  const cost = stock ? h.avgCost * h.shares : h.margin;
  const pnl = !stock ? (p.price - h.entryPrice) * h.multiplier * h.lots : h.avgCost == null ? null : p.price * h.shares - cost;
  return {
    price: p.price, contract: p.contract, value: convert(stock ? p.price * h.shares : cost + pnl), pnl: convert(pnl),
    pnlPct: pnl != null && cost ? (pnl / cost) * 100 : null, dayPct: p.prevClose ? (p.price / p.prevClose - 1) * 100 : p.dayPct,
  };
}
