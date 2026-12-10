/* 全 App 共用的狀態與本機儲存。只改 store 的屬性，不重新賦值 store 本身，各模組才拿到同一份參考。 */
import { STORE_KEY } from './config.js';
import { valuate } from './core.js';

const EMPTY = { holdings: [], settings: { defaultCcy: 'TWD', assetView: 'gross', theme: 'light' }, cache: { prices: {}, fxUSDTWD: null }, meta: { updatedAt: 0 } };

function load() {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY)) || EMPTY;
  } catch {
    return EMPTY;
  }
}

export const store = { state: load(), displayCcy: 'TWD', onSave: null };
store.displayCcy = store.state.settings.defaultCcy || 'TWD';

// 採用外部來的資料（雲端或匯入的備份），補齊舊版可能缺的欄位
export function setState(data) {
  store.state = { ...data, settings: data.settings || { defaultCcy: 'TWD' }, cache: data.cache || { prices: {}, fxUSDTWD: null }, meta: data.meta || { updatedAt: 0 } };
  store.displayCcy = store.state.settings.defaultCcy || 'TWD';
}

// 使用者改動：蓋時間戳（多裝置「較新者勝」）並觸發雲端推送
export function save() {
  store.state.meta = { ...store.state.meta, updatedAt: Date.now() };
  saveLocal();
  store.onSave?.();
}

// 只寫本機：不蓋時間戳、不推送
export function saveLocal() {
  localStorage.setItem(STORE_KEY, JSON.stringify(store.state));
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export const evalHolding = (h) => valuate(h, store.state.cache.prices, store.state.cache.fxUSDTWD?.rate, store.displayCcy);
