/**
 * Service worker: the app also opens without internet, e.g. on a phone that
 * pairs by QR code only (js/phone-offline.js). Network first: online, each
 * load gets the newest files. Offline: the copy from the last visit. Also
 * the libraries from the CDN (PeerJS, QR codes, ...).
 */
const CACHE = 'sports-dashcam-v2';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
})()));

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    const own = url.origin === self.location.origin;
    if (!own && url.hostname !== 'cdn.jsdelivr.net') return;
    // The app's own page, scripts and styles: always asked at the server, never
    // an old copy of the browser. Else an old page could run with new scripts.
    // The help too: GitHub Pages lets the browser keep it 10 minutes, so a new
    // help came late. Unchanged, the server only answers "304 Not Modified".
    const help = own && url.pathname.includes('/help/dist/');
    const fresh = help || (own && ['document', 'script', 'style'].includes(request.destination));
    const load = fresh ? fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(request);
    event.respondWith(load.then((response) => {
        // A script from the CDN without CORS is "opaque": it still works from the cache
        if (response.status === 200 || response.type === 'opaque') {
            const copy = response.clone();
            caches.open(CACHE).then(cache => cache.put(request, copy)).catch(() => {});
        }
        return response;
    }).catch(async () => {
        // The page itself, also with another "?send=..." than last time
        const cached = await caches.match(request, { ignoreSearch: own && request.mode === 'navigate' });
        return cached || Response.error();
    }));
});
