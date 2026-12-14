/* A deliberately small offline copy of the public roadside guide only. */
const ROOT = new URL(self.registration.scope);
const HOME = ROOT.href;
const CACHE_PREFIX = 'jasservis-pomoc-offline:' + ROOT.pathname + ':';
const CACHE = CACHE_PREFIX + 'v2';
const REVISION = 'data-help-revision="2"';
const MARKER = 'data-help-mode="online"';
const ASSETS = [
  'rychla-pomoc.webmanifest',
  'ikona-192.png',
  'ikona-512.png',
  '../wp-content/uploads/logos/badge_dark_favicon.png',
  '../wp-content/uploads/jasservis-2026/logo.svg?v=3',
  '../wp-content/uploads/kontrolky/oil-pressure-cervena.svg',
  '../wp-content/uploads/kontrolky/brake-cervena.svg',
  '../wp-content/uploads/kontrolky/coolant-cervena.svg',
  '../wp-content/uploads/kontrolky/steering-alert-cervena.svg',
  '../wp-content/uploads/kontrolky/charging-cervena.svg',
  '../wp-content/uploads/kontrolky/tyres-zluta.svg'
].map(path => new URL(path, ROOT).href);
const assetSet = new Set(ASSETS);
const options = {cache:'reload', credentials:'omit', redirect:'error'};

async function currentShell(response) {
  return response.status === 200 && !response.redirected &&
    (response.headers.get('Content-Type') || '').toLowerCase().includes('text/html') &&
    (await response.clone().text()).includes(MARKER + ' ' + REVISION);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const html = await fetch(HOME, options);
    if (!await currentShell(html)) throw new Error('Public roadside guide unavailable');
    const cache = await caches.open(CACHE);
    await cache.addAll(ASSETS.map(url => new Request(url, options)));
    await cache.put(HOME, html);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

const offlineFallback = () => new Response(
  '<!doctype html><html lang="cs"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Rady do auta bez internetu</title><h1>Rady do auta nejsou uložené</h1><p>Při zranění, požáru nebo bezprostředním ohrožení volejte <a href="tel:112">112</a>. Pro asistenci v ČR volejte <a href="tel:1224">1224</a>. Jakmile budete online, otevřete stránku znovu.</p></html>',
  {headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}}
);

async function navigation(request) {
  let cache;
  let saved;
  try {
    cache = await caches.open(CACHE);
    saved = await cache.match(HOME);
  } catch { /* Storage restrictions must not break online help. */ }

  let timer;
  const controller = new AbortController();
  if (saved) timer = setTimeout(() => controller.abort(), 2800);
  try {
    // Serve new safety wording online. Never put query-bearing responses in the offline cache.
    const response = await fetch(request, {cache:'no-cache', credentials:'omit', signal:controller.signal});
    if (response.status < 500) {
      if (response.status === 200) {
        // Wait for the body while the deadline is active. The server may
        // reply with headers before a weak connection drops the HTML body.
        const usableShell = await currentShell(response);
        clearTimeout(timer);
        if (usableShell && cache && request.url === HOME) {
          try { await cache.put(HOME,response.clone()); }
          catch { /* A live response remains usable even if storage is full. */ }
        }
      }
      return response;
    }
  } catch { /* Network unavailable or timed out. */ }
  finally {clearTimeout(timer);}

  if (!saved) return offlineFallback();
  const text = await saved.text();
  if (!text.includes(MARKER + ' ' + REVISION)) return offlineFallback();
  return new Response(text.replace(MARKER,'data-help-mode="offline"'),{
    headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}
  });
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('Authorization')) return;
  const url = new URL(request.url);
  if (request.mode === 'navigate' && url.origin === ROOT.origin &&
      (url.pathname === ROOT.pathname || url.pathname === ROOT.pathname + 'index.html')) {
    event.respondWith(navigation(request));
    return;
  }
  if (assetSet.has(url.href)) {
    event.respondWith((async () => {
      try {
        const match = await caches.match(url.href,{cacheName:CACHE});
        if (match) return match;
      } catch { /* Use the network if available. */ }
      return fetch(request);
    })());
  }
});

self.addEventListener('message', event => {
  if (!['pomoc-offline-ready','pomoc-offline-ready-v2'].includes(event.data) || !event.ports[0]) return;
  event.waitUntil((async () => {
    let ready = false;
    try {
      const cache = await caches.open(CACHE);
      ready = (await Promise.all([HOME,...ASSETS].map(u => cache.match(u)))).every(Boolean);
    } catch { /* No persistent copy is available. */ }
    event.ports[0].postMessage(ready);
  })());
});
