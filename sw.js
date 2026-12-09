/* Le réseau fournit la version courante. Une copie typée sert de repli hors ligne. */
const CACHE = 'studioxel-v2';
const CORE = ['./', 'manifest.webmanifest', 'rimes.txt', 'icon-192.png', 'icon-512.png',
  'fonts/fonts.css', 'fonts/archivo-v25-latin.woff2',
  'fonts/ibmplexmono-v23-400-latin.woff2', 'fonts/ibmplexmono-v23-500-latin.woff2'];
const ROOT = self.registration.scope;
const ASSETS = CORE.map(name => new Request(new URL(name, ROOT), { cache: 'reload' }));
const APP_ROUTES = new Set([ROOT, new URL('index.html', ROOT).href]);
const LEGACY_STUDIO = new URL('Index.html', ROOT).pathname;
const RETIRED_LANG = new Set([
  'ar', 'de', 'en', 'es', 'hi', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'tr', 'zh'
].map(lang => new URL(`lang-${lang}.json`, ROOT).pathname));

function retiredPath(request) {
  const url = new URL(request.url);
  return url.origin === new URL(ROOT).origin &&
    (url.pathname === LEGACY_STUDIO || RETIRED_LANG.has(url.pathname));
}


self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const entries = await cache.keys();
    await Promise.all(entries.filter(retiredPath).map(request => cache.delete(request)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(ROOT)) return;
  const url = new URL(request.url);
  if (RETIRED_LANG.has(url.pathname)) {
    event.respondWith(new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } }));
    return;
  }
  if (request.mode === 'navigate' && url.pathname === LEGACY_STUDIO) {
    const target = new URL(ROOT);
    target.search = url.search;
    target.hash = url.hash;
    event.respondWith(Response.redirect(target.href, 302));
    return;
  }
  url.search = '';
  const appPage = request.mode === 'navigate' && APP_ROUTES.has(url.href);
  const network = fetch(request);
  event.waitUntil(network.then(async response => {
    if (!response.ok || response.status === 206 || retiredPath(request)) return;
    if (appPage && !response.headers.get('content-type')?.startsWith('text/html')) return;
    const copy = response.clone();
    const cache = await caches.open(CACHE);
    await cache.put(appPage ? ROOT : request, copy);
    if (request.destination === 'video' && isIntro(url.href)) {
      const entries = await cache.keys();
      await Promise.all(entries.filter(entry => entry.url !== request.url && isIntro(entry.url))
        .map(entry => cache.delete(entry)));
    }
  }).catch(() => {}));
  event.respondWith(network.catch(async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(appPage ? ROOT : request);
    if (cached) return cached;
    return Response.error();
  }));
});

function isIntro(url) {
  return url.startsWith(ROOT) && /^intro-[a-z]+\.mp4$/.test(url.slice(ROOT.length));
}
