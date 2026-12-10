/* 純邏輯：FinMind 報價與估值。前端與 Worker（每日結算）共用，不碰 DOM 與 localStorage。 */
import { kindOf, FINMIND_API, PRICE_LOOKBACK_DAYS, FUT_LOOKBACK_DAYS } from './config.js';

const since = (days) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

// token 只有 Worker 會傳（存成 Worker secret）。前端是公開網站，不帶 token
export async function finmind(params, token) {
  const res = await fetch(`${FINMIND_API}?${new URLSearchParams(params)}`, token ? { headers: { Authorization: 'Bearer ' + token } } : undefined);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const data = await res.json();
  if (data.status && data.status !== 200) throw new Error(data.msg || 'FinMind ' + data.status);
  return data.data || [];
}

const byDate = (rows, field) => rows.filter((r) => r[field] > 0).sort((a, b) => String(a.date).localeCompare(String(b.date)));

// 台股：最新收盤與前一交易日收盤（算今日漲跌）
export async function fetchTwPrice(symbol, token) {
  const rows = byDate(await finmind({ dataset: 'TaiwanStockPrice', data_id: symbol, start_date: since(PRICE_LOOKBACK_DAYS) }, token), 'close');
  if (!rows.length) throw new Error('無報價');
  return { price: rows.at(-1).close, prevClose: (rows.at(-2) || rows.at(-1)).close, currency: 'TWD' };
}

// USD→TWD：台銀即期賣出最新值
export async function fetchFx(token) {
  const rows = byDate(await finmind({ dataset: 'TaiwanExchangeRate', data_id: 'USD', start_date: since(PRICE_LOOKBACK_DAYS) }, token), 'spot_sell');
  if (!rows.length) throw new Error('無匯率');
  return rows.at(-1).spot_sell;
}

// 期貨「近一」：最新交易日中到期月最小的單式合約
export async function fetchFuturesPrice(code, token) {
  const rows = (await finmind({ dataset: 'TaiwanFuturesDaily', data_id: code, start_date: since(FUT_LOOKBACK_DAYS) }, token))
    .filter((r) => r.close > 0 && !String(r.contract_date).includes('/'));
  if (!rows.length) throw new Error('無期貨報價');
  const date = rows.at(-1).date;
  const near = rows.filter((r) => r.date === date).sort((a, b) => String(a.contract_date).localeCompare(String(b.contract_date)))[0];
  return { price: near.close, contract: near.contract_date, dayPct: near.spread_per ?? null, date, ts: Date.now() };
}

// 依商品名稱建議每口乘數（使用者可改）
export function suggestMultiplier(name) {
  if (!name) return null;
  if (/[臺台](指|股期貨)/.test(name)) return name.includes('微型') ? 10 : name.includes('小型') ? 50 : 200; // 大台（臺股期貨 TX）每點 200
  if (name.includes('小型')) return 100;
  if (name.includes('期貨')) return 2000;
  return null;
}

export const priceKey = (h) => (kindOf(h.type) === 'futures' ? 'tw_futures:' + h.code : h.type + ':' + h.symbol.toUpperCase());

// 單筆持股估值，以 ccy 表示。現金與負債回傳正值，正負由呼叫端依類別處理；缺報價或匯率時 value 為 null。
export function valuate(h, prices, rate, ccy) {
  const convert = (amount, from) =>
    from === ccy ? amount : !rate ? null : from === 'USD' && ccy === 'TWD' ? amount * rate : from === 'TWD' && ccy === 'USD' ? amount / rate : amount;
  const kind = kindOf(h.type);
  const base = { value: null, pnl: null, pnlPct: null, dayPct: null, priceMissing: false };
  if (kind === 'cash' || kind === 'liability') return { ...base, value: convert(h.amount, h.currency) };
  const p = prices[priceKey(h)];
  if (!p) return { ...base, priceMissing: true };
  if (kind === 'futures') {
    const pnl = (p.price - h.entryPrice) * (h.multiplier || 0) * h.lots; // 未實現損益（台幣）
    return {
      ...base, value: convert((h.margin || 0) + pnl, 'TWD'), pnl: convert(pnl, 'TWD'),
      pnlPct: h.margin ? (pnl / h.margin) * 100 : null, dayPct: p.dayPct ?? null, price: p.price, ccy: 'TWD', contract: p.contract,
    };
  }
  const native = p.price * h.shares;
  const hasCost = h.avgCost != null && !isNaN(h.avgCost);
  const cost = hasCost ? h.avgCost * h.shares : 0;
  return {
    ...base, value: convert(native, p.currency), price: p.price, ccy: p.currency,
    pnl: hasCost ? convert(native - cost, p.currency) : null,
    pnlPct: hasCost && cost ? ((p.price - h.avgCost) / h.avgCost) * 100 : null,
    dayPct: p.prevClose ? ((p.price - p.prevClose) / p.prevClose) * 100 : null,
  };
}
