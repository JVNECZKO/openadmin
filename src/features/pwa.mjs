// PWA manifest, installability shell and offline fallback.
import { e } from '../util.mjs';
import { setting } from '../db.mjs';
import { VERSION } from '../config.mjs';

function brandName() { return setting('brand_name', 'OpenAdmin'); }

export function register(router) {
  router.get('/manifest.webmanifest', (ctx) => {
    const manifest = {
      id: '/',
      name: brandName(),
      short_name: brandName().slice(0, 12),
      description: 'Panel hostingowy OpenAdmin',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      orientation: 'portrait-primary',
      background_color: '#f5f7fa',
      theme_color: '#0a6daa',
      icons: [
        { src: '/assets/pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
        { src: '/assets/pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      ],
      shortcuts: [
        { name: 'Pulpit', short_name: 'Pulpit', url: '/user', icons: [{ src: '/assets/pwa-192.png', sizes: '192x192' }] },
        { name: 'Poczta', short_name: 'Poczta', url: '/user/email', icons: [{ src: '/assets/pwa-192.png', sizes: '192x192' }] },
        { name: 'Zgłoszenia', short_name: 'Zgłoszenia', url: '/user/tickets', icons: [{ src: '/assets/pwa-192.png', sizes: '192x192' }] },
      ],
    };
    ctx.res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
    ctx.res.end(JSON.stringify(manifest));
    return { handled: true };
  });

  router.get('/sw.js', (ctx) => {
    const cache = `openadmin-shell-${VERSION}`;
    const script = `const CACHE = ${JSON.stringify(cache)};
const SHELL = ['/offline', '/assets/app.css?v=${VERSION}', '/assets/app.js?v=${VERSION}', '/assets/favicon.svg', '/assets/pwa-192.png'];
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL).catch(() => {})).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('push', (event) => {
  let data = { title: 'OpenAdmin', body: '', url: '/' };
  try { data = { ...data, ...(event.data ? event.data.json() : {}) }; } catch (error) { data.body = event.data ? event.data.text() : ''; }
  event.waitUntil(self.registration.showNotification(data.title || 'OpenAdmin', {
    body: data.body || '',
    icon: '/assets/pwa-192.png',
    badge: '/assets/pwa-192.png',
    tag: data.tag || 'openadmin',
    data: { url: data.url || '/' },
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/';
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const existing = list.find((client) => client.url.startsWith(self.location.origin));
    if (existing) return existing.focus().then(() => existing.navigate(url));
    return clients.openWindow(url);
  }));
});
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/offline')));
    return;
  }
  if (!url.pathname.startsWith('/assets/')) return;
  event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => {
    if (response.ok) { const copy = response.clone(); caches.open(CACHE).then((cache) => cache.put(request, copy)); }
    return response;
  })));
});
`;
    ctx.res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
    ctx.res.end(script);
    return { handled: true };
  });

  router.get('/offline', () => ({ status: 200, html: `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline · ${e(brandName())}</title><link rel="stylesheet" href="/assets/app.css?v=${VERSION}"></head><body class="login-body"><div class="login-wrap single"><div class="login-card"><h1>Brak połączenia</h1><p class="small muted">Panel jest offline. Sprawdź sieć i spróbuj ponownie — dane logowania nie są przechowywane w pamięci podręcznej.</p><a class="btn btn-primary" href="/">Spróbuj ponownie</a></div></div></body></html>` }));
}
