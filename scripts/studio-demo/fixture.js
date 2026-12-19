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
    const { tables: TABLE_SKINS, tiles: TILE_SKINS } = window.DominoStudioCosmetics;
    const GIFT_NAMES = [...Array.from({ length: 9 }, (_, index) => 'Gift 00' + (index + 1)), 'Gift 010', 'Gift 011', 'Gift 012'];
    const GIFTS = GIFT_NAMES.map((name, i) => {
        const key = 'gift_' + String(i + 1).padStart(3, '0');
        const coinCost = [1000, 700, 2800, 750, 1750, 350, 400, 4200, 3200, 450, 600, 300][i];
        return Object.freeze({ id: 'studio-' + key, key, assetKey: key, name, description: '',
            coinCost, exchangeRateBps: 5000, exchangeValue: Math.floor(coinCost / 2),
            rarity: [7, 8].includes(i) ? 'epic' : [2, 4].includes(i) ? 'rare' : 'common', sortOrder: i + 1,
            isActive: true, createdAt: NOW, updatedAt: NOW });
    });
    const collections = { 'table-skins': { items: TABLE_SKINS, defaultKey: 'table_skin_default', field: 'tableSkins', stateField: 'tableSkinKey' },
        'tile-skins': { items: TILE_SKINS, defaultKey: 'tiles_default', field: 'tileSkins', stateField: 'tileSkinKey' } };
    const SAMPLE_GIFT = GIFTS.find((gift) => gift.key === 'gift_003');
    const SAMPLE_MESSAGE_ID = 'studio-incoming-gift-crown';
    const seedIncomingGift = (data) => ({
        ...data,
        sampleGiftStatus: 'unread',
        sampleGiftCreatedAt: new Date().toISOString(),
        inventory: { ...data.inventory, [SAMPLE_GIFT.key]: (data.inventory[SAMPLE_GIFT.key] || 0) + 1 }
    });
    const incomingGift = (s) => ({
        id: 'studio-gift-sample', giftCatalogId: SAMPLE_GIFT.id, giftKey: SAMPLE_GIFT.key, giftName: SAMPLE_GIFT.name,
        assetKey: SAMPLE_GIFT.assetKey, senderPlayerId: FRIEND_ID, recipientPlayerId: DEMO_ID,
        sender: FRIEND, recipient: { ...SELF, displayName: s.name }, coinCost: SAMPLE_GIFT.coinCost,
        exchangeValue: SAMPLE_GIFT.exchangeValue, status: 'sent', contextType: 'shop', createdAt: s.sampleGiftCreatedAt
    });
    function inbox(s, query) {
        const unreadCount = s.sampleGiftStatus === 'unread' ? 1 : 0;
        if (s.sampleGiftStatus === 'deleted' || (query.get('status') && query.get('status') !== s.sampleGiftStatus)) {
            return { items: [], unreadCount };
        }
        return { items: [{
            id: SAMPLE_MESSAGE_ID, type: 'gift_received', status: s.sampleGiftStatus, isClaimable: false,
            relatedPlayerId: FRIEND_ID, payloadJson: incomingGift(s), createdAt: s.sampleGiftCreatedAt
        }], unreadCount };
    }
    const EMPTY_INVITES = { incoming: [], sent: [], items: [], acceptedWaiting: [] };
    const NOTIFICATIONS = { inboxUnreadCount: 0, chatUnreadCount: 0, inviteUnreadCount: 0, friendRequestCount: 0, totalUnreadCount: 0 };
    const FRIENDSHIP = { id: 'studio-friendship', status: 'accepted', friend: FRIEND, playerId: FRIEND_ID, createdAt: NOW, respondedAt: NOW };
    const fresh = () => seedIncomingGift({ balance: START_COINS, owned: [], tableSkinKey: null, tileSkinKey: null,
        inventory: { gift_001: 2, gift_004: 1 }, history: [], ledgerSequence: 0, name: SELF.displayName });

    let installOrigin = '';
    let memory = fresh();

    function load() {
        let data;
        try {
            data = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null');
        } catch (_) { return memory; }
        if (!data || typeof data !== 'object' || !Array.isArray(data.owned) || !Array.isArray(data.history)
            || !data.inventory || !Number.isSafeInteger(data.balance) || data.balance < 0
            || !Number.isSafeInteger(data.ledgerSequence)) return memory;
        // In-place upgrade of Beta 7 saves: preserve purchases, wallet and sent gifts.
        return data.sampleGiftStatus ? data : persist(seedIncomingGift(data));
    }

    function persist(data) {
        memory = data;
        try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memory)); } catch (_) { /* in-memory fallback */ }
        return memory;
    }

    function wallet(s) {
        const earned = START_COINS + (s.dailyBonusClaimed === true ? 250 : 0);
        return { id: 'studio-wallet', playerId: DEMO_ID, balance: s.balance, availableBalance: s.balance,
            spendableBalance: s.balance, reserved: 0, reservedBalance: 0, lifetimeEarned: earned, lifetimeSpent: Math.max(0, earned - s.balance) };
    }

    // One reversible sample claim per test save. Real clocks, ads and wallets stay untouched.
    function dailyBonus(s) {
        const rewardSchedule = [250, 300, 350, 400, 500, 600, 750].map((amount, i) => ({ day: i + 1, amount }));
        const claimedToday = s.dailyBonusClaimed === true;
        return { streakDay: 1, maxStreak: rewardSchedule.length, rewardSchedule,
            todayReward: rewardSchedule[0], claimedToday, canClaim: !claimedToday, doubleClaimAvailable: false };
    }

    function isLocalAvatar(value) {
        return typeof value === 'string' && value.length <= 105000 &&
            /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
    }

    function profile(s) {
        const stats = { rating: 1248, points: 38, wins: 5, losses: 3, draws: 1, matchesPlayed: 9, titleCode: 'rookie' };
        return {
            demo: true, token: TOKEN, sessionToken: TOKEN,
            user: { id: DEMO_ID, name: s.name, email: 'studio@example.invalid', role: 'player', isGuest: false },
            player: { ...SELF, displayName: s.name, avatarUrl: isLocalAvatar(s.avatarUrl) ? s.avatarUrl : null, tableSkinKey: s.tableSkinKey, tileSkinKey: s.tileSkinKey, language: 'az', createdAt: NOW, updatedAt: NOW },
            stats, ratings: { telefon: stats, classic101: { ...stats, rating: 1136, matchesPlayed: 10, wins: 6 } }, wallet: wallet(s),
            recentMatches: [
                { id: 'studio-match-1', gameMode: 'telefon', result: 'win', ratingDelta: 14 },
                { id: 'studio-match-2', gameMode: 'classic101', result: 'loss', ratingDelta: -8 }
            ]
        };
    }

    // Two synthetic players exercise the 10-match overall threshold, a rolling
    // seven-day delta, a quiet 101 week and a friend with no 101 matches.
    function sampleStandings(s, query) {
        const mode = query.get('mode') === 'classic101' ? 'classic101' : 'telefon';
        const scope = query.get('scope');
        const own = { ...profile(s).ratings[mode], id: DEMO_ID, displayName: s.name, isSelf: true };
        const friend = { id: FRIEND_ID, displayName: FRIEND.displayName, ...(mode === 'classic101'
            ? { rating: 1000, matchesPlayed: 0, wins: 0, losses: 0 }
            : { rating: 1304, matchesPlayed: 16, wins: 10, losses: 6 }) };
        let rows;
        if (scope === 'weekly') {
            rows = mode === 'classic101' ? [] : [
                { ...own, weeklyMatchesPlayed: 2, weeklyWins: 1, weeklyLosses: 1, weeklyRatingDelta: 6 },
                { ...friend, weeklyMatchesPlayed: 1, weeklyWins: 0, weeklyLosses: 1, weeklyRatingDelta: -8 }
            ];
        } else {
            rows = [own, friend].filter(row => scope === 'friends' || row.matchesPlayed >= 10)
                .sort((a, b) => b.rating - a.rating);
        }
        const limit = Number(query.get('limit') || 10);
        return { demo: true, items: rows.slice(0, Number.isFinite(limit) ? Math.max(1, Math.trunc(limit)) : 10)
            .map((row, i) => ({ ...row, rank: i + 1 })) };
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
            [c.field]: c.items.filter(skin => !skin.legacy || s.owned.includes(skin.key) || equippedKey === skin.key)
                .map((skin) => ({ ...skin, owned: skin.key === c.defaultKey || s.owned.includes(skin.key),
                    equipped: skin.key === c.defaultKey ? !equippedKey : equippedKey === skin.key }))
        });
        if (method !== 'POST' || !action) return failure(405, 'Method not allowed');
        if (action === 'equip-default') {
            s[c.stateField] = null;
            persist(s);
            return success({ equippedKey: null, owned: true });
        }
        const skin = c.items.find((item) => item.key !== c.defaultKey && item.key === data?.key);
        if (!skin) return failure(400, 'Skin not found');
        const owned = s.owned.includes(skin.key);
        if (action === 'equip') {
            if (!owned) return failure(400, 'Skin not owned');
            s[c.stateField] = skin.key;
            persist(s);
            return success({ equippedKey: skin.key, owned: true });
        }
        if (!owned && data.expectedCoinCost != null && data.expectedCoinCost !== skin.price) return failure(409, 'Cosmetic price changed');
        if (!owned && skin.legacy) return failure(400, 'Skin is no longer sold');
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
            const self={...SELF,displayName:s.name};
            const record={id:'studio-exchange-'+String(++s.ledgerSequence),giftCatalogId:gift.id,
                giftKey:gift.key,giftName:gift.name,assetKey:gift.assetKey,senderPlayerId:DEMO_ID,recipientPlayerId:DEMO_ID,
                sender:self,recipient:self,coinCost:gift.coinCost*quantity,exchangeValue:total,
                contextType:'exchange',status:'exchanged',createdAt:new Date().toISOString()};
            s.history=[record,...s.history].slice(0,40);
            persist(s);
            return success({ ok: true, wallet: wallet(s), total, gift:record }, 201);
        }
        if (data.expectedSenderPlayerId && data.expectedSenderPlayerId !== DEMO_ID) return failure(403, 'Gift sender changed');
        const op = data.operationId;
        const signature = JSON.stringify([data.recipientPlayerId, data.giftKey, data.contextType || 'shop', data.contextId || null, data.note || null, data.fromInventory === true, data.expectedCoinCost ?? null]);
        if (op !== undefined) {
            if (typeof op !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(op)) return failure(400, 'Invalid gift operation');
            const prior = s.giftReceipts?.[op];
            if (prior) return prior.signature === signature ? success(prior.result, 201) : failure(409, 'Gift operation does not match its receipt');
        }
        if (data.recipientPlayerId !== FRIEND_ID || (data.contextType && !['shop', 'profile', 'chat', 'account', 'social'].includes(data.contextType))) {
            return failure(400, 'Local demo recipient required');
        }
        const fromInventory = data.fromInventory === true;
        if (data.expectedCoinCost != null && data.expectedCoinCost !== (fromInventory ? 0 : gift.coinCost)) return failure(409, 'Gift price changed');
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
        const result = { ok: true, wallet: wallet(s), gift: sent };
        if (op) (s.giftReceipts ||= {})[op] = { signature, result };
        persist(s);
        return success(result, 201);
    }

    function respond(path, method, query, data) {
        const cosmeticResponse = cosmetic(path, method, data);
        if (cosmeticResponse) return cosmeticResponse;
        const s = load();
        if (method === 'GET') {
            if (path.startsWith('/social/gifts/send-status/')) {
                const op = path.split('/').pop();
                const saved = Object.hasOwn(s.giftReceipts || {}, op) ? s.giftReceipts[op]?.result?.gift?.id : null;
                return success(saved ? {status:'committed',giftId:saved} : {status:'unknown'});
            }
            switch (path) {
                case '/platform/game-token': case '/me': return success(profile(s));
                case '/health': case '/platform/status': return success({ ok: true, status: 'studio-local', demo: true });
                case '/platform/matches': return success({ items: [] });
                case '/economy/config': return success({ demo: true });
                case '/economy/stakes': return success({ items: [] });
                case '/economy/coin-shop/status': return success({ wallet: wallet(s),
                    coinShop: { videoReward: { amount: 0, cooldownMinutes: 30, dailyLimit: 0, canClaim: false }, packs: [] } });
                case '/economy/daily-bonus/status': return success({ wallet: wallet(s),
                    dailyBonus: dailyBonus(s) });
                case '/social/gifts/catalog': return success({ items: GIFTS });
                case '/social/gifts/inventory': return success(inventory(s));
                case '/social/gifts/history': {
                    const initial = incomingGift(s);
                    const items=[...s.history,initial].sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));
                    return success({ sent: s.history, received: items.filter(row=>row.recipientPlayerId===DEMO_ID), items:items.slice(0,30) });
                }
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
                case '/social/summary': {
                    const unreadCount = s.sampleGiftStatus === 'unread' ? 1 : 0;
                    return success({ ...NOTIFICATIONS, inboxUnreadCount: unreadCount, totalUnreadCount: unreadCount });
                }
                case '/social/inbox': return success(inbox(s, query));
                case '/social/invitations': case '/social/play-invites': return success(EMPTY_INVITES);
                case '/realtime/summary': return success({ onlineCount: 0, players: [], items: [], sessions: [], online: 0, inGame: 0, demo: true });
                case '/social/players/' + DEMO_ID + '/profile': {
                    const me = profile(s);
                    return success({ item: { ...me.player, stats: me.stats, friendshipStatus: 'self',
                        blockStatus: 'self', canMessage: false } });
                }
                case '/leaderboard': return success(sampleStandings(s, query));
                default: break;
            }
        }
        if (method === 'POST') {
            if (path === '/economy/daily-bonus/claim') {
                if (data?.claimMode !== 'normal') return failure(400, 'Only the local sample bonus is available');
                if (s.dailyBonusClaimed === true) return failure(409, 'Sample bonus already claimed');
                const reward = dailyBonus(s).todayReward.amount;
                s.dailyBonusClaimed = true;
                s.balance += reward;
                persist(s);
                return success({ ok: true, claimMode: 'normal', reward, wallet: wallet(s), dailyBonus: dailyBonus(s) });
            }
            if (path === '/social/gifts/send' || path === '/social/gifts/exchange') return giftAction(path, data);
            if (path === '/social/inbox/' + SAMPLE_MESSAGE_ID + '/read' && s.sampleGiftStatus !== 'deleted') {
                s.sampleGiftStatus = 'read';
                persist(s);
                return success({ ok: true });
            }
            if (path === '/social/inbox/' + SAMPLE_MESSAGE_ID + '/delete') {
                s.sampleGiftStatus = 'deleted';
                persist(s);
                return success({ ok: true });
            }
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
        if (path === '/me/avatar' && method === 'PATCH') {
            if (data?.avatarUrl !== null && !isLocalAvatar(data?.avatarUrl)) return failure(400, 'Invalid local test avatar');
            s.avatarUrl = data.avatarUrl;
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
                    const limit = method === 'PATCH' && url.pathname === PREFIX + '/me/avatar' ? 106000 : 4096;
                if (typeof raw !== 'string' || raw.length > limit) return failure(400, 'Invalid studio demo payload');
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
            // Reset should forget outstanding sends too; sign-out alone should not.
            window.localStorage.removeItem('domino.gift.intent.v1.' + encodeURIComponent(DEMO_ID));
            return profile(persist(fresh()));
        },
        get profile() { return installOrigin ? profile(load()) : null; },
        get sessionToken() { return installOrigin ? TOKEN : null; }
    });
})();
