# Panel as a PWA

OpenAdmin exposes a manifest, icons and a conservative service worker.

## Install

1. Open the panel over HTTPS (or localhost for development).
2. Use the browser's install action, or the download icon that appears in the
   topbar after `beforeinstallprompt`.
3. The standalone window starts at `/`, which routes to the signed-in level.

## Caching policy

- The service worker caches only the public shell: `/offline`, app.css, app.js,
  favicon and the 192 px icon, under a versioned `openadmin-shell-<version>`
  cache.
- Navigations are network-first. There is no cache of authenticated HTML,
  API responses, forms or credentials.
- Asset requests use cache-first with a network fallback; successful responses
  are cloned into the cache.
- The worker is served from `/sw.js` with `Cache-Control: no-cache`; the cache
  name changes with the panel version.

## Offline

An offline navigation returns `/offline`, which states that the panel is
offline and asks the user to reconnect. No session or customer data is rendered
from cache.

## Manifest

`/manifest.webmanifest` uses the configured brand name, standalone display,
theme colour, PWA icons and shortcuts to dashboard, e-mail and tickets. It is
public and contains no user-specific data.
