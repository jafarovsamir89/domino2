(function () {
    const SPLASH_KEY = 'dominoSplashShown';
    // Keep the intro on-screen long enough to finish, even when Studio is ready immediately.
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const MIN_VISIBLE_MS = reducedMotion ? 180 : 1320;
    const MAX_VISIBLE_MS = 1800;
    const splash = document.getElementById('splash-screen');

    if (!splash) return;

    try {
        if (sessionStorage.getItem(SPLASH_KEY) === '1') {
            splash.remove();
            return;
        }
        sessionStorage.setItem(SPLASH_KEY, '1');
    } catch (_) {}

    const pipLayouts = {
        0: [],
        1: [4],
        2: [2, 6],
        3: [2, 4, 6],
        4: [0, 2, 6, 8],
        5: [0, 2, 4, 6, 8],
        6: [0, 2, 3, 5, 6, 8]
    };

    const parseTileValue = (tile) => {
        const raw = tile.getAttribute('data-v') || '';
        const [left, right] = raw.split('-').map((part) => Number.parseInt(part, 10));
        return {
            left: Number.isFinite(left) ? left : 0,
            right: Number.isFinite(right) ? right : 0
        };
    };

    const buildHalf = (value) => {
        const half = document.createElement('div');
        half.className = 'splash-half';
        const active = new Set(pipLayouts[value] || []);
        for (let index = 0; index < 9; index += 1) {
            const pip = document.createElement('span');
            pip.className = active.has(index) ? 'splash-pip' : 'splash-pip off';
            half.appendChild(pip);
        }
        return half;
    };

    const buildTile = (tile) => {
        const { left, right } = parseTileValue(tile);
        tile.textContent = '';

        const firstHalf = buildHalf(left);
        const secondHalf = buildHalf(right);

        if (tile.classList.contains('v')) {
            tile.appendChild(firstHalf);
            const divider = document.createElement('div');
            divider.className = 'splash-divider';
            tile.appendChild(divider);
            tile.appendChild(secondHalf);
        } else {
            tile.appendChild(firstHalf);
            const divider = document.createElement('div');
            divider.className = 'splash-divider';
            tile.appendChild(divider);
            tile.appendChild(secondHalf);
        }
    };

    splash.querySelectorAll('.splash-tile').forEach(buildTile);

    const startedAt = performance.now();
    let removed = false;

    const removeSplash = () => {
        if (removed) return;
        removed = true;
        splash.remove();
    };

    const hideSplash = () => {
        if (!splash.isConnected) return;
        splash.setAttribute('aria-hidden', 'true');
        splash.classList.add('is-hidden');
        splash.addEventListener('transitionend', removeSplash, { once: true });
        window.setTimeout(removeSplash, 700);
    };

    let hideQueued = false;
    const queueHide = () => {
        if (hideQueued || removed) return;
        hideQueued = true;
        window.clearTimeout(watchdog);
        const delay = Math.max(0, MIN_VISIBLE_MS - (performance.now() - startedAt));
        window.setTimeout(hideSplash, delay);
    };

    // The game is ready before account and noncritical media finish loading.
    const watchdog = window.setTimeout(queueHide, MAX_VISIBLE_MS);
    window.addEventListener('domino-play-ready', queueHide, { once: true });
})();
