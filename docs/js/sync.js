/* 與 Worker（asset-sync）溝通：登入取得 JWT、持倉同步、歷史快照、美股報價。
 * 多裝置衝突以 state.meta.updatedAt「較新者勝」。 */
import { SYNC_API } from './config.js';
import { store } from './store.js';

const TOKEN_KEY = 'assetTracker.token';
let pushTimer = null;
let lastSync = null;
let statusListener = null;
let authLostHandler = null;

function getToken() {
  try {
    const { token, exp } = JSON.parse(localStorage.getItem(TOKEN_KEY));
    if (exp && Date.now() / 1000 > exp) return logout();
    return token;
  } catch {
    return null;
  }
}
export const isLoggedIn = () => !!getToken();
export const logout = () => localStorage.removeItem(TOKEN_KEY);
export const setAuthLostHandler = (fn) => (authLostHandler = fn);
export const onStatus = (fn) => (statusListener = fn);
const setStatus = (status) => statusListener?.({ status, lastSync });

export async function login(username, password) {
  const res = await fetch(`${SYNC_API}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `登入失敗 (${res.status})`);
  localStorage.setItem(TOKEN_KEY, JSON.stringify({ token: body.token, exp: body.exp }));
}

async function api(path, opts = {}) {
  const token = getToken();
  if (!token) {
    authLostHandler?.();
    throw new Error('未登入');
  }
  const res = await fetch(SYNC_API + path, { ...opts, headers: { ...opts.headers, Authorization: `Bearer ${token}` } });
  if (res.status === 401) {
    logout();
    authLostHandler?.();
    throw new Error('登入已過期，請重新登入');
  }
  if (!res.ok) throw new Error(`同步失敗 (${res.status})`);
  return res.json();
}

export const pull = () => api('/holdings');
export const fetchHistory = async (days = 90) => (await api(`/history?days=${days}`)).snapshots || [];

// 美股（Worker 代理 Yahoo）：{ 代號: {price, prevClose, currency} | {error} }
export async function fetchUsQuotes(symbols) {
  const { quotes = {} } = await api(`/quotes?symbols=${encodeURIComponent(symbols.join(','))}`);
  return Object.fromEntries(Object.entries(quotes).map(([s, q]) => [s, q.error ? { error: q.error } : { price: q.price, prevClose: q.prevClose, currency: 'USD' }]));
}

export async function pushNow() {
  setStatus('syncing');
  try {
    await api('/holdings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(store.state) });
    lastSync = Date.now();
    setStatus('ok');
  } catch (e) {
    setStatus('error');
    throw e;
  }
}

// 存檔後呼叫：合併短時間內的多次變更，最後推一次（失敗時下次存檔或重開再推）
export function schedulePush() {
  clearTimeout(pushTimer);
  setStatus('pending');
  pushTimer = setTimeout(() => pushNow().catch(() => {}), 1500);
}
