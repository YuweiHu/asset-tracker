/* 進入點：啟用兩個視圖，分頁列（手機底部、桌面側欄）切換，註冊 Service Worker。 */
import { store, saveLocal } from './store.js';
import { el } from './ui.js';
import { initAssets } from './assets.js';
import { initFutures } from './futures.js';

initAssets();
initFutures();

function showView(name) {
  document.querySelectorAll('.view').forEach((v) => (v.hidden = v.dataset.view !== name));
  el.tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.view === name));
  store.state.settings.view = name;
  saveLocal(); // 記住目前分頁，但不推送雲端
}
el.tabs.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) showView(b.dataset.view);
});
showView(store.state.settings.view || 'assets');

navigator.serviceWorker?.register('sw.js').catch(() => {});
