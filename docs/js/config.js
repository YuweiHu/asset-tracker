/* 類別表與常數。前端與 Worker（每日結算）共用。
 * 新增資產類別只需在 TYPES 加一筆；kind 決定估值與表單欄位。 */
export const STORE_KEY = 'assetTracker.v1';

export const TYPES = {
  us_stock: { label: '美股複委託', color: '#007aff', kind: 'stock', currency: 'USD', quote: 'yahoo' },
  us_firstrade: { label: '美股 Firstrade', color: '#5856d6', kind: 'stock', currency: 'USD', quote: 'yahoo' },
  tw_stock: { label: '台股', color: '#30b0c7', kind: 'stock', currency: 'TWD' },
  tw_futures: { label: '台股期貨', color: '#ff9500', kind: 'futures', currency: 'TWD' },
  cash: { label: '現金', color: '#8e8e93', kind: 'cash' },
  liability: { label: '負債', color: '#ff3b30', kind: 'liability' },
};
export const CATS = Object.keys(TYPES);
export const kindOf = (t) => TYPES[t]?.kind;
export const isPriced = (t) => kindOf(t) === 'stock' || kindOf(t) === 'futures';

export const STALE_MS = 10 * 60 * 1000; // 報價超過此時間 → 開啟時自動更新
export const PRICE_LOOKBACK_DAYS = 14; // 確保至少兩個交易日，可算今日漲跌
export const FUT_LOOKBACK_DAYS = 12;

export const FINMIND_API = 'https://api.finmindtrade.com/api/v4/data'; // 台股、期貨、匯率（支援 CORS、免金鑰）
export const SYNC_API = 'https://asset-sync.asset-sync.workers.dev'; // 登入、同步、歷史、美股報價、期交所保證金
