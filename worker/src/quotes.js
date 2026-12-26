/* 代理沒有開 CORS 的來源：Yahoo 美股報價、期交所保證金。 */
async function getJson(url, headers) {
  const res = await fetch(url, { headers: { Accept: 'application/json', ...headers } }); // 期交所沒收到 Accept 會改回 HTML 說明頁
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.json();
}

// range=1d：regularMarketPrice = 盤中即時價或最新收盤，chartPreviousClose = 前一交易日收盤
async function yahoo(symbol) {
  const ticker = encodeURIComponent(symbol.toUpperCase().replaceAll('.', '-')); // Yahoo 寫法：BRK.B → BRK-B
  const data = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?range=1d&interval=1d`, { 'User-Agent': 'Mozilla/5.0' });
  const { regularMarketPrice: price, chartPreviousClose } = data.chart.result[0].meta;
  return { price, prevClose: chartPreviousClose || price };
}

// { 代號: {price, prevClose} | {error} }，單檔失敗不影響其他
export const getQuotes = async (symbols) =>
  Object.fromEntries(await Promise.all(symbols.map(async (s) => [s, await yahoo(s).catch((e) => ({ error: e.message }))])));

// 保證金一覽：指數類是每口金額，個股期貨是契約價值的比例。存 KV 12 小時
export async function getMargins(env) {
  const cached = await env.HOLDINGS.get('margins', 'json');
  if (cached) return cached;
  const [indexRows, stockRows] = await Promise.all(
    ['IndexFuturesAndOptionsMargining', 'SingleStockFuturesMargining'].map((path) => getJson('https://openapi.taifex.com.tw/v1/' + path)),
  );
  const margins = {
    date: indexRows[0].Date,
    index: Object.fromEntries(indexRows.map((r) => [r.Contract, { initial: +r.InitialMargin, maintenance: +r.MaintenanceMargin }])),
    stock: Object.fromEntries(
      stockRows.map((r) => [r.Contract, { name: r.ContractName, level: r.GroupLevel, initRate: parseFloat(r.InitialMarginRate) / 100, maintRate: parseFloat(r.MaintenanceMarginRate) / 100 }]),
    ),
  };
  await env.HOLDINGS.put('margins', JSON.stringify(margins), { expirationTtl: 12 * 3600 });
  return margins;
}
