/* Injected only in the separately packaged Studio APK, before the game loads. */
(() => {
    'use strict';
    if (!/^(localhost|studio-domino\.localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) ||
        !/^https?:$/.test(location.protocol)) return;

    const sessionKey = 'dominoPlatformSessionToken';
    const sessionMarker = 'dominoStudioTesterActive.v1';
    const fixtureKeys = [sessionKey, sessionMarker, 'dominoAuthProfile', 'dominoPlatformGameToken', 'dominoPlatformProfile',
        'dominoLocalGameSessionId', 'dominoGameResumeState'];
    const api = new URL('/__studio/api', location.origin);
    const socket = new URL('/__studio/disabled-socket', location.origin);
    socket.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    // Local inert defaults even if the bundle is damaged or fixture installation fails.
    window.DOMINO_PLATFORM_API_URL = api.href;
    window.DOMINO_ENDPOINTS = {
        API_BASE: api.href, GAME_HTTP_BASE: new URL('/__studio', location.origin).href,
        GAME_WS_URL: socket.href
    };
    const store = {
        get(key) { try { return localStorage.getItem(key); } catch { return null; } },
        set(key, value) { try { localStorage.setItem(key, value); return true; } catch { return false; } },
        clear({ preserveGuestMatch = false } = {}) {
            let guestMatch = false;
            if (preserveGuestMatch) {
                try {
                    const snapshot = JSON.parse(store.get('dominoGameResumeState'));
                    guestMatch = snapshot?.kind === 'solo' && snapshot.offlinePractice === true
                        && !snapshot.reconnectionToken && !snapshot.roomId;
                } catch { /* Drop invalid or unknown session data. */ }
            }
            try {
                for (const key of fixtureKeys) {
                    if (key !== 'dominoGameResumeState' || !guestMatch) localStorage.removeItem(key);
                }
            } catch {}
        }
    };

    // This personal tester build starts in Russian. A tester's language choice is kept.
    if (!/^(az|ru|en)$/.test(store.get('domino-lang') || '')) store.set('domino-lang', 'ru');

    let fixture = null;
    try {
        const data = window.DominoStudioFixture?.install({ origin: location.origin });
        if (data?.apiBase && new URL(data.apiBase, location.origin).href.replace(/\/$/, '') === api.href &&
            typeof data.sessionToken === 'string' && data.sessionToken) fixture = data;
    } catch { /* stay anonymous with local endpoints */ }
    if (!fixture || store.get(sessionMarker) !== 'yes' || store.get(sessionKey) !== fixture.sessionToken) {
        store.clear({ preserveGuestMatch: true });
    }

    // Fixture wraps fetch first. This guard forwards only fixture API requests to that wrapper.
    // Hard CSP and Android's lack of Internet permission remain independent defenses.
    const fixtureFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
        try {
            const url = new URL(input?.url || input, location.href);
            if (fixture && url.origin === api.origin && url.pathname.startsWith(api.pathname + '/')) {
                return fixtureFetch(input, init);
            }
        } catch { /* invalid or forbidden request */ }
        return Promise.reject(new TypeError('Network disabled in Studio demo'));
    };
    if (window.WebSocket) {
        window.WebSocket = new Proxy(window.WebSocket, {
            construct() { throw new DOMException('Live sockets disabled in Studio demo', 'SecurityError'); }
        });
    }

    const versionName = document.querySelector('meta[name="domino-studio-version"]')?.content;
    const versionCode = document.querySelector('meta[name="domino-studio-code"]')?.content;
    const versionLabel = versionName && versionCode ? ' · ' + versionName + ' (' + versionCode + ')' : '';
    const copy = {
        ru: {
            paymentMatrix: 'Как работают монеты в Studio', testWallet: 'Монеты и скины: тестовые, только на этом устройстве.', noAds: 'Реклама за награду: недоступна. В Studio нет рекламного сервиса.', noBilling: 'Покупки Google Play: отключены. Деньги не списываются.',
            badge: 'Тестовый режим', rankSample: 'Пример рейтинга · тестовые игроки', login: 'Войти как тестер', title: 'Тестовый профиль',
            body: 'Открой меню и магазин с тестовыми монетами. Можно также играть с ботом без входа.',
            notice: 'Реальный онлайн, Google / Apple, реклама и платежи недоступны в тестовой сборке.',
            roomNote: 'Здесь можно посмотреть настройки комнаты. Реальный матч в Studio не запустится.',
            reset: 'Сбросить тестовые данные', ask: 'Сбросить тестовый кошелёк и покупки?',
            scope: 'Тестовые монеты, покупки и настройки профиля будут сброшены. Настройки игры сохранятся.',
            no: 'Отмена', yes: 'Сбросить', unavailable: 'Тестовый профиль сейчас недоступен. Игра с ботом по-прежнему доступна.'
        },
        az: {
            paymentMatrix: 'Studio-da coinlər necə işləyir?', testWallet: 'Coinlər və skinlər: yalnız bu cihazda sınaq üçündür.', noAds: 'Mükafatlı reklam: əlçatan deyil. Studio-da reklam xidməti yoxdur.', noBilling: 'Google Play alışları: söndürülüb. Pul tutulmur.',
            badge: 'Sınaq rejimi', rankSample: 'Reytinq nümunəsi · sınaq oyunçuları', login: 'Sınaqçı kimi daxil ol', title: 'Sınaq profili',
            body: 'Menyu və mağazanı sınaq coinləri ilə yoxla. Daxil olmadan botla da oynamaq olar.',
            notice: 'Sınaq versiyasında canlı onlayn oyun, Google / Apple, reklam və ödənişlər əlçatan deyil.',
            roomNote: 'Burada otaq ayarlarına baxmaq olar. Studio-da canlı oyun başlamır.',
            reset: 'Sınaq məlumatlarını sıfırla', ask: 'Sınaq pul kisəsi və alışlar sıfırlansın?',
            scope: 'Sınaq coinləri, alışlar və profil ayarları sıfırlanacaq. Oyun ayarları qalacaq.',
            no: 'Ləğv et', yes: 'Sıfırla', unavailable: 'Sınaq profili əlçatan deyil. Botla oynamaq mümkündür.'
        },
        en: {
            paymentMatrix: 'How coins work in Studio', testWallet: 'Coins and skins: test-only on this device.', noAds: 'Rewarded ads: unavailable. Studio has no ad provider.', noBilling: 'Google Play purchases: disabled. No money is charged.',
            badge: 'Test mode', rankSample: 'Sample standings · test players', login: 'Enter as a tester', title: 'Test profile',
            body: 'Explore the menu and shop with test coins. You can still play against a bot without signing in.',
            notice: 'Live online play, Google / Apple, ads and payments are disabled in this test build.',
            roomNote: "You can explore room settings here. A live match won't start in Studio.",
            reset: 'Reset test data', ask: 'Reset the test wallet and purchases?',
            scope: 'Test coins, purchases and profile settings will reset. Game preferences will stay.',
            no: 'Cancel', yes: 'Reset', unavailable: 'The test profile is unavailable. You can still play against a bot.'
        }
    };
    // Protect both today's fixed buttons and future links with the same named actions.
    const blocked = [
        '#host-game-btn', '#connect-btn', '#player-profile-invite-btn',
        '#landing-google-login-btn', '#landing-apple-login-btn', '#google-login-btn', '#apple-login-btn',
        '[data-iap-product]', '[data-google-play-product]', '[data-shop-purchase]', '[data-lobby-action]',
        '#shared-room-open'
    ].join(',');
    const nodes = [];
    function locale() {
        return copy[store.get('domino-lang')] || copy[document.documentElement.lang] || copy.ru;
    }
    function labeled(tag, key, id, cls = '') {
        const el = document.createElement(tag);
        if (id) el.id = id;
        if (cls) el.className = cls;
        if (tag === 'button') el.type = 'button';
        if (key) nodes.push([key, el]);
        return el;
    }
    function translate() {
        const lang = locale();
        for (const [key, el] of nodes) el.textContent = (lang[key] || '') + (key === 'badge' ? versionLabel : '');
        document.querySelectorAll(blocked).forEach((el) => {
            if (el.getAttribute('aria-disabled') !== 'true') el.setAttribute('aria-disabled', 'true');
            el.title = lang.notice;
        });
    }
    function mount() {
        if (document.getElementById('studio-demo-status')) return;
        document.documentElement.classList.add('studio-demo-build');
        const coinFootnote = document.getElementById('coin-shop-footnote');
        if (coinFootnote) {
            // An explanation, not three dead action buttons or an imitation SDK.
            const matrix = labeled('details', '', 'studio-coin-capabilities');
            const heading = labeled('summary', 'paymentMatrix');
            const list = document.createElement('ul');
            for (const [key,state] of [['testWallet','test-only'],['noBilling','disabled'],['noAds','unavailable']]) {
                const li = labeled('li', key);
                li.dataset.capabilityState = state;
                list.appendChild(li);
            }
            matrix.append(heading,list);
            coinFootnote.after(matrix);
        }
        const rankDescription = document.getElementById('leaderboard-modal-desc');
        rankDescription?.before(labeled('p', 'rankSample', 'studio-rank-sample', 'studio-room-note'));
        const settings = document.getElementById('account-studio-settings');
        const details = labeled('section', '', 'studio-demo-status');
        const summary = labeled('h3', 'badge');
        const toast = labeled('p', '', 'studio-demo-toast');
        toast.role = 'status';
        toast.hidden = true;
        let toastTimer;
        function announce(message) {
            toast.textContent = message;
            toast.hidden = false;
            clearTimeout(toastTimer);
            toastTimer = setTimeout(() => { toast.hidden = true; }, 5200);
        }
        const panel = labeled('div', '', '', 'studio-demo-panel');
        const notice = labeled('p', 'notice', 'studio-demo-notice');
        const reset = labeled('button', 'reset', 'studio-reset-data', 'btn btn-menu');
        const dialog = labeled('dialog', '', 'studio-reset-dialog');
        const title = labeled('h2', 'ask', 'studio-reset-title');
        const scope = labeled('p', 'scope');
        const actions = labeled('div', '', '', 'studio-demo-actions');
        const cancel = labeled('button', 'no', 'studio-reset-cancel', 'btn btn-menu');
        const confirm = labeled('button', 'yes', 'studio-reset-confirm', 'btn btn-primary');
        const status = labeled('p', '', 'studio-demo-error');
        status.setAttribute('role', 'status');
        status.hidden = true;
        const unavailable = () => {
            status.hidden = false;
            status.textContent = locale().unavailable;
            announce(locale().unavailable);
        };
        dialog.setAttribute('aria-labelledby', title.id);
        cancel.autofocus = true;
        cancel.addEventListener('click', () => dialog.close());
        dialog.addEventListener('close', () => reset.focus());
        reset.addEventListener('click', () => dialog.showModal());
        confirm.addEventListener('click', async () => {
            confirm.disabled = true;
            try {
                if (!fixture || typeof window.DominoStudioFixture?.reset !== 'function') throw new Error('fixture unavailable');
                await window.DominoStudioFixture.reset();
                store.clear();
                location.reload();
            } catch {
                confirm.disabled = false;
                dialog.close();
                unavailable();
            }
        });
        actions.append(cancel, confirm);
        dialog.append(title, scope, actions);
        panel.append(notice, reset, status);
        details.append(summary, panel);
        (settings || document.body).append(details);
        document.body.append(dialog, toast);

        function enterTester() {
            store.clear();
            if (fixture && store.set(sessionKey, fixture.sessionToken) && store.set(sessionMarker, 'yes')) location.reload();
            else { store.clear(); unavailable(); }
        }
        const profileActions = document.querySelector('#account-auth-panel .account-auth-actions');
        if (profileActions) {
            const login = labeled('button', 'login', 'studio-profile-login', 'btn btn-primary');
            login.disabled = !fixture;
            login.addEventListener('click', enterTester);
            profileActions.prepend(login);
        }

        const landing = document.getElementById('auth-landing-card');
        const head = landing?.querySelector('.auth-landing-head');
        const authActions = landing?.querySelector('.auth-landing-actions');
        if (head && authActions) {
            const title = labeled('h2', 'title');
            const body = labeled('p', 'body', '', 'modal-desc');
            const login = labeled('button', 'login', 'studio-tester-login', 'btn btn-primary btn-large');
            head.replaceChildren(title, body);
            login.disabled = !fixture;
            login.addEventListener('click', enterTester);
            authActions.prepend(login);
            if (!fixture) unavailable();
        }

        for (const id of ['host-game-btn', 'connect-btn']) {
            const button = document.getElementById(id);
            if (!button) continue;
            const note = labeled('p', 'roomNote', id + '-studio-note', 'studio-room-note');
            const description = button.getAttribute('aria-describedby') || '';
            button.setAttribute('aria-describedby', [description, note.id].filter(Boolean).join(' '));
            button.after(note);
        }

        document.addEventListener('click', (event) => {
            const target = event.target?.closest?.('button,a,[role="button"]');
            if (!target) return;
            const remote = target.matches('a[href]') && target.origin !== location.origin;
            if (target.matches(blocked) || remote) {
                event.preventDefault();
                event.stopImmediatePropagation();
                announce(locale().notice);
            }
        }, true);
        translate();
        new MutationObserver(translate).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
    else mount();
})();
