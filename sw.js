/**
 * Service worker: the app also opens without internet, e.g. on a phone that
 * pairs by QR code only (js/phone-offline.js). Network first: online, each
 * load gets the newest files. Offline: the copy from the last visit. Also
 * the libraries from the CDN (PeerJS, QR codes, ...).
 */
const CACHE = 'sports-dashcam-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    const own = url.origin === self.location.origin;
    if (!own && url.hostname !== 'cdn.jsdelivr.net') return;
    event.respondWith(fetch(request).then((response) => {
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
