const CACHE_NAME = 'domino-baku-v14-ceramic-kilim-metal';
const SW_VERSION = 'sw-baku-offline-v14-ceramic-kilim-metal';
const ASSETS = [
    '/',
    '/index.html',
    '/css/studio-font.css?v=1',
    '/assets/fonts/Inter-cyrillic.woff2',
    '/assets/fonts/Inter-latin-ext.woff2',
    '/assets/fonts/Inter-latin.woff2',
    '/css/style.css',
    '/css/style.css?v=baku-9-launch',
    '/css/baku.css?v=5',
    '/css/practice-guide.css?v=baku-9',
    '/css/tile-skins.css?v=baku-9',
    '/css/gift-studio.css?v=3',
    '/css/profile.css?v=2',
    '/css/home-studio.css?v=9',
    '/css/board-beta9.css?v=9',
    '/css/club-table.css?v=1',
    '/js/club-table.js',
    '/css/sound-reactions.css',
    '/js/splash.js?v=baku-9-launch',
    '/js/app.js?v=baku-9-android',
    '/js/practice-guide.js',
    '/js/android-back.js',
    '/js/overlay-keyboard.js',
    '/js/sound-reactions.js',
    '/js/gift-studio.js',
    '/js/cosmetics-catalog.js',
    '/js/endpoints.js',
    '/js/network.js?v=baku-9-android',
    '/js/account.js?v=baku-9-android',
    '/js/model.js',
    '/js/board.js',
    '/js/ai.js',
    '/js/renderer.js?v=baku-9',
    '/js/konvaBoardRenderer.js?v=club-board-9',
    '/js/sounds.js?v=baku-audio-3',
    '/js/translations.js',
    '/js/voice.js',
    '/js/vendor/colyseus.js',
    '/js/vendor/gsap.min.js',
    '/js/vendor/konva.min.js',
    '/js/vendor/socket.io.min.js',
    '/js/vendor/localforage.min.js',
    '/shared/domino-model-core.cjs',
    '/shared/domino-board-core.cjs',
    '/shared/domino-rulesets.cjs',
    '/assets/cosmetics/tile/ivory-face.svg',
    '/assets/cosmetics/tile/ivory-back.svg',
    '/assets/cosmetics/tile/onyx-face.svg',
    '/assets/cosmetics/tile/onyx-back.svg',
    '/assets/cosmetics/tile/caspian-face.svg',
    '/assets/cosmetics/tile/caspian-back.svg',
    '/assets/cosmetics/tile/travertine-face.svg',
    '/assets/cosmetics/tile/travertine-back.svg',
    '/assets/cosmetics/tile/celadon-face.svg',
    '/assets/cosmetics/tile/celadon-back.svg',
    '/assets/cosmetics/tile/garnet-face.svg',
    '/assets/cosmetics/tile/garnet-back.svg',
    '/assets/cosmetics/tile/amethyst-face.svg',
    '/assets/cosmetics/tile/amethyst-back.svg',
    '/assets/cosmetics/tile/amber-face.svg',
    '/assets/cosmetics/tile/amber-back.svg',
    '/assets/cosmetics/tile/walnut-face.svg',
    '/assets/cosmetics/tile/walnut-back.svg',
    '/assets/cosmetics/tile/satin-face.svg',
    '/assets/cosmetics/tile/satin-back.svg',
    '/assets/cosmetics/tile/terrazzo-face.svg',
    '/assets/cosmetics/tile/terrazzo-back.svg',
    '/assets/cosmetics/tile/micarta-face.svg',
    '/assets/cosmetics/tile/micarta-back.svg',
    '/assets/cosmetics/table/set-01-walnut.webp',
    '/assets/cosmetics/table/set-01-smoked-oak.webp',
    '/assets/cosmetics/table/set-01-mahogany.webp',
    '/assets/cosmetics/table/set-02-pomegranate.webp',
    '/assets/cosmetics/table/set-02-indigo.webp',
    '/assets/cosmetics/table/set-02-quince.webp',
    '/assets/cosmetics/table/set-04-green-serpentine.webp',
    '/assets/cosmetics/table/set-05-saddle-leather.webp',
    '/assets/cosmetics/table/set-05-pine-suede.webp',
    '/assets/cosmetics/table/set-05-wine-saffiano.webp',
    '/assets/cosmetics/table/set-06-turquoise-rosette.webp',
    '/assets/cosmetics/table/set-06-slip-feather.webp',
    '/assets/cosmetics/table/set-06-red-terracotta.webp',
    '/assets/cosmetics/table/set-07-crimson-rosettes.webp',
    '/assets/cosmetics/table/set-07-woven-cedar.webp',
    '/assets/cosmetics/table/set-07-copper-steps.webp',
    '/assets/cosmetics/table/set-08-aged-bronze.webp',
    '/assets/cosmetics/table/set-08-graphite-steel.webp',
    '/assets/cosmetics/table/set-08-hammered-copper.webp',
    '/assets/cosmetics/table/table_skin_01.webp',
    '/assets/cosmetics/table/table_skin_03.webp',
    '/assets/cosmetics/table/table_skin_05.webp',
    '/assets/sounds/reactions/wow.mp3',
    '/assets/sounds/reactions/laugh.mp3',
    '/manifest.json',
    '/assets/icon.png',
    '/assets/reactions/1F923.svg',
    '/assets/reactions/1F609.svg',
    '/assets/reactions/1F618.svg',
    '/assets/reactions/1F929.svg',
    '/assets/reactions/1F914.svg',
    '/assets/reactions/1F62E-200D-1F4A8.svg',
    '/assets/reactions/1F634.svg',
    '/assets/reactions/1F62D.svg',
    '/assets/reactions/1F92C.svg',
    '/assets/reactions/1F48B.svg',
];

const NETWORK_FIRST_PATHS = [
    /^\/$/,
    /^\/index\.html$/,
    /^\/sw\.js$/,
    /^\/manifest\.json$/,
    /^\/js\/.+\.js$/,
    /^\/css\/.+\.css$/
];

function isSameOriginRequest(requestUrl) {
    return requestUrl.origin === self.location.origin;
}

function shouldNetworkFirst(requestUrl) {
    return NETWORK_FIRST_PATHS.some((pattern) => pattern.test(requestUrl.pathname));
}

function isSoundReactionAsset(pathname) {
    return /^\/assets\/sounds\/reactions\/(wow|laugh)\.mp3$/.test(pathname);
}

function shouldCacheFallback(requestUrl) {
    return (
        requestUrl.pathname.startsWith('/assets/') && (!requestUrl.pathname.startsWith('/assets/sounds/') || isSoundReactionAsset(requestUrl.pathname))
    ) || requestUrl.pathname.startsWith('/shared/');
}

function shouldBypassServiceWorker(requestUrl) {
    const pathname = requestUrl.pathname;
    return (
        pathname.startsWith('/api/') ||
        pathname.startsWith('/api/socket.io') ||
        pathname.startsWith('/socket.io') ||
        pathname.startsWith('/matchmake/') ||
        pathname.startsWith('/join/') ||
        pathname.startsWith('/room/') ||
        pathname.startsWith('/rooms/') ||
        pathname.startsWith('/colyseus') ||
        pathname.startsWith('/ws') ||
        pathname.startsWith('/admin/api') ||
        (pathname.startsWith('/assets/sounds/') && !isSoundReactionAsset(pathname))
    );
}

async function networkFirst(request, cache) {
    try {
        const freshRequest = new Request(request, { cache: 'no-store' });
        const freshResponse = await fetch(freshRequest);
        if (freshResponse && freshResponse.ok) {
            await cache.put(request, freshResponse.clone());
        }
        return freshResponse;
    } catch {
        const cached = await caches.match(request);
        return cached || Response.error();
    }
}

async function cacheFirst(request, cache) {
    const cached = await cache.match(request);
    if (cached) return cached;
    try {
        const response = await fetch(request);
        if (response && response.ok) {
            await cache.put(request, response.clone());
        }
        return response;
    } catch {
        return Response.error();
    }
}

self.addEventListener('install', e => {
    self.skipWaiting();
    e.waitUntil(
        (async () => {
            const cache = await caches.open(CACHE_NAME);
            const results = await Promise.allSettled(ASSETS.map(async (asset) => {
                const request = new Request(asset, { cache: 'reload' });
                const response = await fetch(request);
                if (!response.ok) {
                    throw new Error(`Failed to precache ${asset}: ${response.status}`);
                }
                await cache.put(request, response.clone());
            }));
            const failed = results.filter((result) => result.status === 'rejected');
            if (failed.length) {
                console.warn('[SW] Some assets could not be precached:', failed.length);
            }
        })()
    );
});

self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

self.addEventListener('fetch', e => {
    const request = e.request;
    if (request.method !== 'GET') {
        return;
    }

    const requestUrl = new URL(request.url);
    if (!isSameOriginRequest(requestUrl)) {
        return;
    }

    if (shouldBypassServiceWorker(requestUrl)) {
        return;
    }

    const cache = caches.open(CACHE_NAME);

    if (shouldNetworkFirst(requestUrl)) {
        e.respondWith((async () => {
            const activeCache = await cache;
            return networkFirst(request, activeCache);
        })());
        return;
    }

    if (shouldCacheFallback(requestUrl)) {
        e.respondWith((async () => {
            const activeCache = await cache;
            return cacheFirst(request, activeCache);
        })());
        return;
    }
});

self.addEventListener('activate', e => {
    e.waitUntil(
        caches.keys().then(keys =>
            Promise.all(
                keys
                    .filter(k => String(k).startsWith('domino-') && k !== CACHE_NAME)
                    .map(k => caches.delete(k))
            )
        ).then(() => self.clients.claim())
    );
});
