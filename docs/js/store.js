/* 全 App 共用的狀態、本機儲存，以及與 Worker（asset-sync）的登入和同步。
 * 多裝置以 state.meta.updatedAt 較新者為準。 */
import { el } from './ui.js';

const API = 'https://asset-sync.asset-sync.workers.dev';
const STATE_KEY = 'assetTracker.v1', TOKEN_KEY = 'assetTracker.token';
// 沒有資料或內容毀損時回傳 null
function read(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

const withDefaults = (s) => ({
  holdings: [], ...s,
  settings: { defaultCcy: 'TWD', assetView: 'gross', theme: 'light', view: 'assets', ...s?.settings },
  cache: { prices: {}, ...s?.cache },
  meta: { updatedAt: 0, ...s?.meta },
});
export let state = withDefaults(read(STATE_KEY));
export const setState = (data) => (state = withDefaults(data));

// 只寫本機：不蓋時間戳、不推送
export const saveLocal = () => localStorage.setItem(STATE_KEY, JSON.stringify(state));

// 使用者改動：蓋時間戳，合併短時間內的多次變更後推上雲端
let pushTimer;
export function save() {
  state.meta.updatedAt = Date.now();
  saveLocal();
  showStatus('待同步…');
  clearTimeout(pushTimer);
  pushTimer = setTimeout(push, 1500);
}

function showStatus(text, failed = false) {
  el.syncStatus.textContent = text;
  el.syncStatus.classList.toggle('down', failed);
}

async function push() {
  showStatus('同步中…');
  try {
    await api('/holdings', { method: 'PUT', body: JSON.stringify(state) });
    showStatus('已同步 ' + new Date().toLocaleTimeString('zh-TW'));
  } catch {
    showStatus('同步失敗', true);
  }
}

export function logout() {
  localStorage.removeItem(TOKEN_KEY);
  el.login.hidden = false;
}

export async function api(path, opts) {
  const { token, exp } = read(TOKEN_KEY) || {};
  const res = exp > Date.now() / 1000 && (await fetch(API + path, { ...opts, headers: { Authorization: 'Bearer ' + token } }));
  if (!res || res.status === 401) {
    logout();
    throw new Error('未登入');
  }
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

// 與雲端對齊後呼叫 onReady；未登入時停在登入畫面，登入後再繼續
export async function startSync(onReady) {
  el.login.onsubmit = async (e) => {
    e.preventDefault();
    el.loginErr.textContent = '登入中…';
    try {
      const res = await fetch(API + '/login', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(el.login))) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      localStorage.setItem(TOKEN_KEY, JSON.stringify(body));
      el.login.elements.password.value = '';
      el.loginErr.textContent = '';
      el.login.hidden = true;
      startSync(onReady);
    } catch (err) {
      el.loginErr.textContent = err.message;
    }
  };
  try {
    const cloud = withDefaults(await api('/holdings'));
    if (cloud.meta.updatedAt > state.meta.updatedAt) {
      setState(cloud);
      saveLocal();
    } else if (cloud.meta.updatedAt < state.meta.updatedAt) push();
  } catch {
    if (!el.login.hidden) return;
    showStatus('離線（僅本機）');
  }
  onReady();
}
