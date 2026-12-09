/*
 * Keeps 日语注音 usable without a network once it has been opened.
 * The page and its scripts: network first, so a new version always lands; the copy is for offline.
 * The dictionary (Kuromoji files, d1/ shards) never changes under the same name: cache first.
 * Translation and other sites are left alone.
 */
const SHELL = 'jp-shell-v1';
const DATA = 'jp-data-d1';
const FILES = ['./', './index.html', './core.js', './app.js', './web.js', './kuromoji/kuromoji.js', './manifest.webmanifest', './icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).catch(() => { }).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('jp-') && k !== SHELL && k !== DATA).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;
  const scope = new URL(self.registration.scope);
  if (!url.pathname.startsWith(scope.pathname)) return;
  const data = url.pathname.includes('/kuromoji/dict/') || url.pathname.includes('/d1/');
  if (data) {
    e.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const net = await fetch(req);
      if (net && net.ok) { const c = await caches.open(DATA); c.put(req, net.clone()).catch(() => { }); }
      return net;
    })());
    return;
  }
  e.respondWith((async () => {
    try {
      const net = await fetch(req);
      if (net && net.ok && net.type === 'basic') { const c = await caches.open(SHELL); c.put(req, net.clone()).catch(() => { }); }
      return net;
    } catch (err) {
      const hit = await caches.match(req, { ignoreSearch: req.mode === 'navigate' });
      if (hit) return hit;
      if (req.mode === 'navigate') { const idx = await caches.match('./index.html'); if (idx) return idx; }
      throw err;
    }
  })());
});
