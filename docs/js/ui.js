/* 共用 UI：以 id 找元素、金額與百分比格式。 */
export const el = new Proxy({}, { get: (_, id) => document.getElementById(id) });

const money = (n, ccy, opts) => (n == null || isNaN(n) ? '—' : (ccy === 'USD' ? 'US$' : 'NT$') + n.toLocaleString('en-US', opts));
const digits = (n) => ({ minimumFractionDigits: n, maximumFractionDigits: n });
export const fmt = (n, ccy) => money(n, ccy, digits(ccy === 'USD' ? 2 : 0)); // 總額：台幣不留小數
export const fmtPrice = (n, ccy) => money(n, ccy, digits(2));
export const fmtCompact = (n, ccy) => money(n, ccy, { notation: 'compact', maximumFractionDigits: 1 });
export const pct = (n) => (n >= 0 ? '+' : '') + n.toFixed(2) + '%';
export const trend = (n) => (n >= 0 ? 'up' : 'down');
