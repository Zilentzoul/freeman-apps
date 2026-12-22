// Keeps a copy of the LetxCode Apps page for when there is no connection. The network always comes first, so nobody is
// ever left on an old version. The Engine Room (/engine/) and other sites are never touched.
const COPY = 'lx-apps-1';
const FILES = ['./', 'site.css', 'app.js', 'icon.png', 'manifest.webmanifest', 'fonts/fraunces-var.woff2', 'fonts/jakarta-400.woff2', 'fonts/jakarta-600.woff2', 'fonts/jakarta-700.woff2'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(COPY).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('lx-apps-') && k !== COPY).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url), root = new URL('./', self.location).pathname;
  if (e.request.method !== 'GET' || u.origin !== self.location.origin || u.pathname.startsWith(root + 'engine')) return;
  e.respondWith((async () => {
    const c = await caches.open(COPY), page = e.request.mode === 'navigate';
    const kept = () => c.match(page ? './' : e.request, { ignoreSearch: true });
    try {
      const r = await fetch(e.request, { signal: AbortSignal.timeout(8000) });
      // a redirected answer must never be kept: no browser opens a page from one
      if (r.ok && !r.redirected && (!page || u.pathname === root)) e.waitUntil(c.put(page ? './' : u.pathname, r.clone()));
      return r;
    } catch (x) { const k = await kept(); if (k) return k; throw x; }
  })());
});
