/* Internal offline APK fixture. Never include in the normal web or release build. */
(() => {
    'use strict';

    const PREFIX = '/__studio/api';
    const STORAGE_KEY = 'domino-studio-demo-v1';
    const TOKEN = 'domino-studio-demo.local-only.v1';
    const START_COINS = 25000;
    const DEMO_ID = 'studio-player';
    const FRIEND_ID = 'studio-friend-leyla';
    const SELF = Object.freeze({ id: DEMO_ID, userId: DEMO_ID, displayName: 'Bakı Demo', avatarSeed: 'studio-baki', isGuest: false });
    const FRIEND = Object.freeze({ id: FRIEND_ID, userId: FRIEND_ID, displayName: 'Leyla Demo', avatarSeed: 'studio-leyla', isGuest: false });
    const NOW = '2026-01-01T00:00:00.000Z';
    const success = (data, status = 200) => new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    });
    const failure = (status, message) => success({ statusCode: status, message }, status);
    const makeSkin = (key, name, price, description, assetUrl = null) => Object.freeze({ key, name, price, description, assetUrl, isActive: true });
    const TABLE_SKINS = [
        makeSkin('table_skin_default', 'Aurora Felt', 0, 'Classic club felt.', '/assets/cosmetics/table/table_skin_01.webp'),
        ...[
            ['Midnight Carbon', 'webp'], ['Emerald Classic', 'webp'], ['Ocean Drift', 'webp'],
            ['Walnut Table', 'webp'], ['Ivory Marble', 'webp'], ['Royal Crimson', 'webp'],
            ['Obsidian Glass', 'webp'], ['Golden Oasis', 'webp']
        ].map(([name, ext], index) => {
            const key = 'table_skin_' + String(index + 2).padStart(2, '0');
            return makeSkin(key, name, 1500, 'Local studio preview.', '/assets/cosmetics/table/' + key + '.' + ext);
        })
    ];
    const TILE_SKINS = [
        makeSkin('tiles_default', 'Classic Ivory', 0, 'Classic ivory dominoes.'),
        makeSkin('tiles_onyx', 'Baku Onyx', 450, 'Dark tiles with light pips.'),
        makeSkin('tiles_ocean', 'Caspian Ocean', 600, 'Blue tiles with light pips.')
    ];
    const GIFT_NAMES = [...Array.from({ length: 9 }, (_, index) => 'Gift 00' + (index + 1)), 'Gift 010', 'Gift 011', 'Gift 012'];
    const GIFTS = GIFT_NAMES.map((name, i) => {
        const key = 'gift_' + String(i + 1).padStart(3, '0');
        return Object.freeze({ id: 'studio-' + key, key, assetKey: key, name, description: 'Demo gift',
            coinCost: 1000, exchangeRateBps: 5000, exchangeValue: 500, rarity: i < 6 ? 'common' : 'rare', sortOrder: i + 1,
            isActive: true, createdAt: NOW, updatedAt: NOW });
    });
    const collections = { 'table-skins': { items: TABLE_SKINS, field: 'tableSkins', stateField: 'tableSkinKey' },
        'tile-skins': { items: TILE_SKINS, field: 'tileSkins', stateField: 'tileSkinKey' } };
    const EMPTY_INBOX = { items: [], unreadCount: 0 };
    const EMPTY_INVITES = { incoming: [], sent: [], items: [], acceptedWaiting: [] };
    const NOTIFICATIONS = { inboxUnreadCount: 0, chatUnreadCount: 0, inviteUnreadCount: 0, friendRequestCount: 0, totalUnreadCount: 0 };
    const FRIENDSHIP = { id: 'studio-friendship', status: 'accepted', friend: FRIEND, playerId: FRIEND_ID, createdAt: NOW, respondedAt: NOW };
    const fresh = () => ({ balance: START_COINS, owned: [], tableSkinKey: null, tileSkinKey: null,
        inventory: { gift_001: 2, gift_004: 1 }, history: [], ledgerSequence: 0, name: SELF.displayName });

    let installOrigin = '';
    let memory = fresh();

    function load() {
        let data;
        try {
            data = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null');
        } catch (_) { return memory; }
        return data && typeof data === 'object' && Array.isArray(data.owned) && Array.isArray(data.history)
            && data.inventory && Number.isSafeInteger(data.balance) && data.balance >= 0
            && Number.isSafeInteger(data.ledgerSequence) ? data : memory;
    }

    function persist(data) {
        memory = data;
        try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memory)); } catch (_) { /* in-memory fallback */ }
        return memory;
    }

    function wallet(s) {
        return { id: 'studio-wallet', playerId: DEMO_ID, balance: s.balance, availableBalance: s.balance,
            spendableBalance: s.balance, reserved: 0, reservedBalance: 0, lifetimeEarned: START_COINS, lifetimeSpent: Math.max(0, START_COINS - s.balance) };
    }

    function profile(s) {
        const stats = { rating: 1248, points: 38, wins: 6, losses: 3, draws: 1, matchesPlayed: 10, titleCode: 'rookie' };
        return {
            demo: true, token: TOKEN, sessionToken: TOKEN,
            user: { id: DEMO_ID, name: s.name, email: 'studio@example.invalid', role: 'player', isGuest: false },
            player: { ...SELF, displayName: s.name, tableSkinKey: s.tableSkinKey, tileSkinKey: s.tileSkinKey, language: 'az', createdAt: NOW, updatedAt: NOW },
            stats, ratings: { telefon: stats, classic101: { ...stats, rating: 1136 } }, wallet: wallet(s),
            recentMatches: []
        };
    }

    function inventory(s) {
        const items = GIFTS.filter((g) => Number(s.inventory[g.key]) > 0).map((catalog) => ({
            id: 'studio-stock-' + catalog.key, giftCatalogId: catalog.id, playerId: DEMO_ID,
            quantity: s.inventory[catalog.key], receivedCount: 1, sentCount: 0, exchangedCount: 0,
            createdAt: NOW, updatedAt: NOW, catalog
        }));
        return { items, summary: { unique: items.length, quantity: items.reduce((sum, x) => sum + x.quantity, 0),
            exchangeValue: items.reduce((sum, x) => sum + x.quantity * x.catalog.exchangeValue, 0) } };
    }

    function cosmetic(path, method, data) {
        const match = /^\/economy\/cosmetics\/(table-skins|tile-skins)(?:\/(purchase|equip|equip-default))?$/.exec(path);
        if (!match) return null;
        const c = collections[match[1]];
        const [, , action] = match;
        const s = load();
        const equippedKey = s[c.stateField] || null;
        if (!action && method === 'GET') return success({
            wallet: wallet(s), equippedKey,
            [c.field]: c.items.map((skin, i) => ({ ...skin, owned: i === 0 || s.owned.includes(skin.key),
                equipped: i === 0 ? !equippedKey : equippedKey === skin.key }))
        });
        if (method !== 'POST' || !action) return failure(405, 'Method not allowed');
        if (action === 'equip-default') {
            s[c.stateField] = null;
            persist(s);
            return success({ equippedKey: null, owned: true });
        }
        const skin = c.items.slice(1).find((item) => item.key === data?.key);
        if (!skin) return failure(400, 'Skin not found');
        const owned = s.owned.includes(skin.key);
        if (action === 'equip') {
            if (!owned) return failure(400, 'Skin not owned');
            s[c.stateField] = skin.key;
            persist(s);
            return success({ equippedKey: skin.key, owned: true });
        }
        if (!owned && s.balance < skin.price) return failure(400, 'Insufficient balance');
        if (!owned) {
            s.balance -= skin.price;
            s.owned.push(skin.key);
            persist(s);
        }
        return success({ wallet: wallet(s), equippedKey, alreadyOwned: owned, totalCost: owned ? 0 : skin.price, product: skin,
            entitlement: { playerId: DEMO_ID, productKey: skin.key, quantity: 1 } }, 201);
    }

    function giftAction(path, data) {
        const s = load();
        const gift = GIFTS.find((entry) => entry.key === data?.giftKey);
        if (!gift) return failure(400, 'Gift not found');
        const stock = Number(s.inventory[gift.key] || 0);
        if (path === '/social/gifts/exchange') {
            const quantity = data.quantity == null ? 1 : data.quantity;
            if (!Number.isSafeInteger(quantity) || quantity < 1 || stock < quantity) return failure(400, 'Gift not owned');
            s.inventory[gift.key] = stock - quantity;
            const total = gift.exchangeValue * quantity;
            s.balance += total;
            persist(s);
            return success({ ok: true, wallet: wallet(s), total }, 201);
        }
        if (data.recipientPlayerId !== FRIEND_ID || (data.contextType && !['shop', 'profile', 'chat', 'account', 'social'].includes(data.contextType))) {
            return failure(400, 'Local demo recipient required');
        }
        const fromInventory = data.fromInventory === true;
        if (fromInventory && stock <= 0) return failure(400, 'Gift not owned');
        if (!fromInventory && s.balance < gift.coinCost) return failure(400, 'Insufficient balance');
        if (fromInventory) s.inventory[gift.key] = stock - 1;
        else s.balance -= gift.coinCost;
        const sent = {
            id: 'studio-gift-' + String(++s.ledgerSequence), giftCatalogId: gift.id, giftKey: gift.key, giftName: gift.name,
            assetKey: gift.assetKey, senderPlayerId: DEMO_ID, recipientPlayerId: FRIEND_ID,
            sender: { ...SELF, displayName: s.name }, recipient: FRIEND, coinCost: fromInventory ? 0 : gift.coinCost,
            exchangeValue: gift.exchangeValue, status: 'sent', contextType: data.contextType || 'shop',
            createdAt: new Date().toISOString()
        };
        s.history = [sent, ...s.history].slice(0, 40);
        persist(s);
        return success({ ok: true, wallet: wallet(s), gift: sent }, 201);
    }

    function respond(path, method, query, data) {
        const cosmeticResponse = cosmetic(path, method, data);
        if (cosmeticResponse) return cosmeticResponse;
        const s = load();
        if (method === 'GET') {
            switch (path) {
                case '/platform/game-token': case '/me': return success(profile(s));
                case '/health': case '/platform/status': return success({ ok: true, status: 'studio-local', demo: true });
                case '/platform/matches': return success({ items: [] });
                case '/economy/config': return success({ demo: true });
                case '/economy/stakes': return success({ items: [] });
                case '/economy/coin-shop/status': return success({ wallet: wallet(s),
                    coinShop: { videoReward: { amount: 0, cooldownMinutes: 30, dailyLimit: 0, canClaim: false }, packs: [] } });
                case '/economy/daily-bonus/status': return success({ wallet: wallet(s),
                    dailyBonus: { rewards: [], canClaim: false, available: false } });
                case '/social/gifts/catalog': return success({ items: GIFTS });
                case '/social/gifts/inventory': return success(inventory(s));
                case '/social/gifts/history': return success({ sent: s.history, received: [], items: s.history });
                case '/social/friends': return success({ accepted: [FRIENDSHIP], incoming: [], outgoing: [], items: [FRIENDSHIP] });
                case '/social/players/search': {
                    const value = String(query.get('query') || '').trim().toLowerCase();
                    const found = value && (value.startsWith('#') ? value.slice(1) === FRIEND_ID
                        : FRIEND.displayName.toLowerCase().includes(value) || FRIEND_ID === value);
                    const items = found ? [{ ...FRIEND, friendshipStatus: 'accepted', friendshipId: FRIENDSHIP.id, blockStatus: 'none' }] : [];
                    return success({ items });
                }
                case '/social/players/' + FRIEND_ID + '/profile': return success({
                    item: { ...FRIEND, friendshipStatus: 'accepted', friendshipId: FRIENDSHIP.id, blockStatus: 'none',
                        stats: { rating: 1304, matchesPlayed: 16, wins: 10, losses: 6 }, canMessage: true }
                });
                case '/social/players/' + FRIEND_ID + '/moderation': return success({ item: { blockStatus: 'none' } });
                case '/social/messages': case '/social/messages/' + FRIEND_ID: return success({ items: [] });
                case '/social/summary': return success(NOTIFICATIONS);
                case '/social/inbox': return success(EMPTY_INBOX);
                case '/social/invitations': case '/social/play-invites': return success(EMPTY_INVITES);
                case '/realtime/summary': return success({ onlineCount: 0, players: [], items: [], sessions: [], online: 0, inGame: 0, demo: true });
                case '/leaderboard': return success({ items: [
                    { id: FRIEND_ID, displayName: FRIEND.displayName, rank: 1, rating: query.get('mode') === 'classic101' ? 1183 : 1304, matchesPlayed: 16, wins: 10, losses: 6 },
                    { id: DEMO_ID, displayName: s.name, rank: 2, rating: query.get('mode') === 'classic101' ? 1136 : 1248, matchesPlayed: 10, wins: 6, losses: 3, draws: 1, isSelf: true }
                ] });
                default: break;
            }
        }
        if (method === 'POST') {
            if (path === '/social/gifts/send' || path === '/social/gifts/exchange') return giftAction(path, data);
            if (path === '/auth/sign-out' || path === '/realtime/heartbeat' || path === '/social/messages/' + FRIEND_ID + '/read') {
                return success({ ok: true, demo: true });
            }
        }
        if (path === '/me' && (method === 'PATCH' || method === 'PUT')) {
            const name = String(data?.displayName || data?.name || '').trim().slice(0, 35);
            if (!name) return failure(400, 'Name required');
            s.name = name;
            persist(s);
            return success(profile(s));
        }
        // Real sign-in, paid top-ups, online play and arbitrary writes are never emulated.
        return failure(404, 'Not available in the offline studio demo');
    }

    async function fixtureRequest(url, input, init) {
        try {
            if (init?.signal?.aborted || input?.signal?.aborted) {
                throw new DOMException('The operation was aborted.', 'AbortError');
            }
            const headers = new Headers(init?.headers ?? input?.headers);
            const method = String(init?.method || input?.method || 'GET').toUpperCase();
            if (headers.get('authorization') !== 'Bearer ' + TOKEN) return failure(401, 'Studio demo sign-in required');
            let data = null;
            if (method !== 'GET' && method !== 'HEAD') {
                const raw = init?.body ?? (input instanceof Request ? await input.clone().text() : '');
                if (raw) {
                    if (typeof raw !== 'string' || raw.length > 4096) return failure(400, 'Invalid studio demo payload');
                    try { data = JSON.parse(raw); } catch (_) { return failure(400, 'Invalid studio demo JSON'); }
                    if (!data || Array.isArray(data) || typeof data !== 'object') return failure(400, 'Invalid studio demo payload');
                }
            }
            return respond(url.pathname.slice(PREFIX.length), method, url.searchParams, data);
        } catch (error) {
            if (error?.name === 'AbortError') throw error;
            return failure(500, 'Local studio fixture failed');
        }
    }

    function install({ origin } = {}) {
        const selectedOrigin = new URL(origin || window.location.origin);
        if (selectedOrigin.origin !== window.location.origin ||
            (!['localhost', '127.0.0.1', '[::1]'].includes(selectedOrigin.hostname) && selectedOrigin.origin !== 'https://studio-domino.localhost') ||
            !['http:', 'https:'].includes(selectedOrigin.protocol)) {
            throw new Error('Studio fixture requires the same Android localhost or browser loopback origin');
        }
        if (!installOrigin) {
            const original = window.fetch.bind(window);
            installOrigin = selectedOrigin.origin;
            window.fetch = function studioFetch(input, init) {
                let url;
                try { url = new URL(input instanceof Request ? input.url : input, window.location.href); }
                catch (_) { return original(input, init); }
                const fixturePath = url.pathname === PREFIX || url.pathname.startsWith(PREFIX + '/');
                if (url.origin !== installOrigin || !fixturePath) return original(input, init);
                return fixtureRequest(url, input, init);
            };
        }
        return { apiBase: installOrigin + PREFIX, profile: profile(load()), sessionToken: TOKEN };
    }

    window.DominoStudioFixture = Object.freeze({
        install,
        reset() {
            if (!installOrigin) throw new Error('Studio fixture is not installed');
            return profile(persist(fresh()));
        },
        get profile() { return installOrigin ? profile(load()) : null; },
        get sessionToken() { return installOrigin ? TOKEN : null; }
    });
})();
