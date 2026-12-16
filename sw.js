// 인터넷이 없어도 앱이 열리도록 앱 파일만 보관합니다. 사용자가 적은 내용은 다루지 않습니다.
// 인터넷이 되면 늘 새 파일을 먼저 받으므로, 앱을 고친 뒤 이 파일을 바꿀 필요는 없습니다(파일이 늘면 FILES에 추가).
const CACHE = 'ssung-ssom-app';
const FILES = ['./', 'style.css', 'data.js', 'sync.js', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-180.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = () => cache.match(req.mode === 'navigate' ? './' : req, { ignoreSearch: true });
    try {
      const res = await fetch(req, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return (await saved()) || res;
      await cache.put(req.mode === 'navigate' ? './' : req, res.clone());
      return res;
    } catch {
      return (await saved()) || Response.error();
    }
  })());
});
