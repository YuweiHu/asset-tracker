/* 進入點：啟用兩個視圖，分頁切換，註冊 Service Worker。 */
import { initAssets } from './assets.js';
import { initFutures } from './futures.js';
import { saveLocal, state } from './store.js';
import { el } from './ui.js';

function showView(name) {
  for (const node of document.querySelectorAll('[data-view]')) node.classList.toggle('on', node.dataset.view === name);
  state.settings.view = name;
  saveLocal(); // 記住目前分頁，但不推送雲端
}

initAssets();
initFutures();
el.tabs.onclick = (e) => e.target.closest('button') && showView(e.target.closest('button').dataset.view);
showView(state.settings.view);
navigator.serviceWorker?.register('sw.js').catch(() => {});
