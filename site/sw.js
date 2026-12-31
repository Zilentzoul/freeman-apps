// Keeps a copy of the LetxCode Apps page for when there is no connection. The network always comes first, so nobody is
// ever left on an old version. The Engine Room (/engine/) and other sites are never touched.
const COPY = 'lx-apps-7';
const FILES = ['./', 'site.css', 'open.css', 'open.js', 'app.js', 'qr.js', 'vendor/qrcode-2.0.4.js', 'icon.png', 'icons/open-3d.webp', 'manifest.webmanifest', 'fonts/jakarta-400.woff2', 'fonts/jakarta-600.woff2', 'fonts/jakarta-700.woff2'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(COPY).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('lx-apps-') && k !== COPY).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
const ROOT = new URL('./', self.location).pathname, MINE = new Set(FILES.map((f) => new URL(f, self.location).pathname));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  // only this page's own files: anything else, the Engine Room first of all, goes straight to the network
  if (e.request.method !== 'GET' || u.origin !== self.location.origin || !MINE.has(u.pathname)) return;
  e.respondWith((async () => {
    const c = await caches.open(COPY), key = u.pathname;
    const net = fetch(e.request).then((r) => {
      // a redirected answer must never be kept: no browser opens a page from one
      if (r.ok && !r.redirected) { const k = r.clone(); e.waitUntil(c.put(key, k).catch(() => { /* cut off: the last whole copy stays */ })); }
      return r;
    });
    // after 5 seconds with no answer the kept copy steps in; with none kept, the network has as long as it needs
    let t; const late = new Promise((res) => { t = setTimeout(() => res(c.match(key)), 5000); });
    try { const first = await Promise.race([net, late]); if (first) return first; return await net; }
    catch (x) { const k = await c.match(key); if (k) return k; throw x; }
    finally { clearTimeout(t); net.catch(() => {}); }
  })());
});
