/* Service Worker：線上走網路拿最新檔，不需維護檔案清單或版本號。
 * 網路 3 秒沒回應或離線時，這次開啟改用上次存下的快取；其餘檔案也直接走快取，
 * 不再逐層等待，也不會新舊檔混用。 */
const CACHE = 'app';
let fromCache = false; // 目前這次開啟是否改用快取

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) =>
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())),
);
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(respond(e.request, e.request.mode === 'navigate'));
});

async function respond(req, isPage) {
  const net = fetch(req).then((res) => {
    if (res.status === 200) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  });
  net.catch(() => {}); // 已改用快取時，網路稍後失敗不必報錯
  if (!isPage && fromCache) return (await caches.match(req)) || net;
  const res = await Promise.race([net, new Promise((r) => setTimeout(r, 3000))]).catch(() => null);
  if (isPage) fromCache = !res;
  return res || (await caches.match(req)) || net;
}
