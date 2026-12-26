/* 每日結算：讀 KV 持倉 → 抓收盤價 → 估值 → 寫一筆快照到 D1。報價與估值和前端共用 docs/js/core.js。
 * 以台幣為基準；total 是總資產（不含負債），breakdown 各類別都存正值。 */
import { TYPES, fetchFx, fetchPrices, valuate } from '../../docs/js/core.js';
import { getQuotes } from './quotes.js';

const round2 = (n) => Math.round(n * 100) / 100;

export async function settle(env, session) {
  const state = await env.HOLDINGS.get('state', 'json');
  if (!state) return { ok: false, error: 'KV 內無持倉' };
  const fx = await fetchFx(env.FINMIND_TOKEN);
  const { prices, failed } = await fetchPrices(state.holdings, getQuotes, env.FINMIND_TOKEN);
  // 有任何一筆抓不到價就不寫：缺項的總額會在走勢圖上變成假的下跌，一小時後的排程會再試
  if (failed.length) return { ok: false, error: '報價失敗：' + failed.join(', ') };

  const breakdown = Object.fromEntries(Object.keys(TYPES).map((t) => [t, 0]));
  let total = 0;
  for (const h of state.holdings) {
    const { value } = valuate(h, prices, fx, 'TWD');
    breakdown[h.type] = round2(breakdown[h.type] + value);
    if (h.type !== 'liability') total += value;
  }
  const now = Date.now(), date = new Date(now + 8 * 36e5).toISOString().slice(0, 10); // 台灣日期
  const row = [date, session, now, round2(total), round2(total / fx), JSON.stringify(breakdown)];
  await env.DB.prepare('INSERT OR REPLACE INTO snapshots(date,session,ts,total_twd,total_usd,breakdown_json) VALUES(?,?,?,?,?,?)').bind(...row).run();
  return { ok: true, date, session, total_twd: row[3], total_usd: row[4], breakdown, fx };
}
