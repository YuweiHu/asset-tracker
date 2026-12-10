/* 每日結算：讀 KV 持倉 → 抓收盤價 → 估值 → 寫一筆快照到 D1。
 * 報價與估值和前端共用 docs/js/core.js，兩邊算出的數字必然一致。
 * 全部以台幣為基準；total 為總資產（不含負債），breakdown 各類別存正值，淨資產由前端計算。 */
import { TYPES, CATS, kindOf, isPriced } from '../../docs/js/config.js';
import { fetchFx, fetchTwPrice, fetchFuturesPrice, priceKey, valuate } from '../../docs/js/core.js';
import { yahooQuote } from './quotes.js';

const round2 = (n) => Math.round(n * 100) / 100;

const fetchQuote = (h, token) =>
  kindOf(h.type) === 'futures' ? fetchFuturesPrice(h.code, token) : TYPES[h.type].quote ? yahooQuote(h.symbol) : fetchTwPrice(h.symbol, token);

// 估值：回傳 { total_twd, total_usd, breakdown, fx, failed }
export async function computeSnapshot(state, finmindToken) {
  const fx = await fetchFx(finmindToken); // USD→TWD
  const breakdown = Object.fromEntries(CATS.map((c) => [c, 0]));
  const prices = {};
  const failed = [];
  let totalTwd = 0;
  for (const h of state?.holdings || []) {
    let valTwd;
    try {
      if (isPriced(h.type)) prices[priceKey(h)] ??= { ...(await fetchQuote(h, finmindToken)), currency: TYPES[h.type].currency };
      const r = valuate({ ...h, amount: h.amount || 0 }, prices, fx, 'TWD'); // 結算一向把缺金額視為 0（前端則顯示原值）
      if (r.priceMissing) throw new Error('無報價');
      valTwd = r.value ?? 0;
    } catch {
      failed.push(h.symbol || h.code || h.name);
      continue;
    }
    breakdown[h.type] = round2(breakdown[h.type] + valTwd);
    if (kindOf(h.type) !== 'liability') totalTwd += valTwd; // 負債只記 breakdown，不計入 total
  }
  return { total_twd: round2(totalTwd), total_usd: round2(totalTwd / fx), breakdown, fx, failed };
}

// 結算並寫入 D1（同一天同一場次以 upsert 覆蓋）
export async function settle(env, session) {
  const raw = await env.HOLDINGS.get('state');
  if (!raw) return { ok: false, error: 'KV 內無持倉' };
  const state = JSON.parse(raw);
  const snap = await computeSnapshot(state, env.FINMIND_TOKEN);
  // 有任何一筆抓不到價就不寫：缺項的總額會在走勢圖上變成假的下跌，一小時後的排程會再試
  if (snap.failed.length) return { ok: false, error: '報價失敗：' + snap.failed.join(', '), ...snap };
  const date = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); // 台灣日期
  const ts = Date.now();
  await env.DB.prepare(
    `INSERT INTO snapshots(date,session,ts,total_twd,total_usd,breakdown_json)
     VALUES(?,?,?,?,?,?)
     ON CONFLICT(date,session) DO UPDATE SET
       ts=excluded.ts, total_twd=excluded.total_twd,
       total_usd=excluded.total_usd, breakdown_json=excluded.breakdown_json`
  )
    .bind(date, session, ts, snap.total_twd, snap.total_usd, JSON.stringify(snap.breakdown))
    .run();
  return { ok: true, date, session, ...snap };
}
