// Offline play. At build time the two placeholders below are filled in with the list of every
// file of the game and a fingerprint of their contents (see vite.config.ts).
//  - install: download and store every file, so the game works with no network from then on
//  - pages: try the network briefly for a newer version, otherwise serve the stored copy
//  - everything else: stored copy first
const VERSION = '__VERSION__';
const ASSETS = ['__ASSETS__'];
const CACHE = 'tsyocc-' + VERSION;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('tsyocc-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// static files: the same bytes whatever headers the request carries
const stored = (req) => caches.match(req, { ignoreSearch: true, ignoreVary: true });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    // two games share this worker: the railway at the root, air traffic control under atc/
    const atc = new URL(req.url).pathname.startsWith(new URL('./atc/', self.registration.scope).pathname);
    const page = atc ? './atc/index.html' : './';
    // a newer page if the network answers within three seconds; the stored one otherwise
    e.respondWith(
      new Promise((resolve) => {
        let done = false;
        const fallback = () => {
          if (done) return;
          done = true;
          resolve(stored(page).then((r) => r || stored(atc ? './atc/' : 'index.html')).then((r) => r || fetch(req)));
        };
        const timer = setTimeout(fallback, 3000);
        fetch(req)
          .then((res) => {
            clearTimeout(timer);
            if (done) return;
            if (!res || !res.ok) return fallback();
            done = true;
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(page, copy));
            resolve(res);
          })
          .catch(() => {
            clearTimeout(timer);
            fallback();
          });
      }),
    );
    return;
  }
  e.respondWith(
    stored(req).then(
      (r) =>
        r ||
        fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
