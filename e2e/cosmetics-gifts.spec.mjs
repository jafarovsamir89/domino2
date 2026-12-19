import { expect, test } from '@playwright/test';

// Authenticated mock user on loopback only; this suite never contacts a live wallet or Play Billing.
async function fixture(page, lang = 'ru') {
    const friend = { id: 'friend-1', displayName: 'Test Friend', isGuest: false };
    const state = { balance: 360, spendable: 300, owned: false, equipped: null, empty: false, fail: false, mutations: [], gifts: [], roomEvents: [] };
    const wallet = () => ({ balance: state.balance, availableBalance: state.spendable, spendableBalance: state.spendable, reservedBalance: 60 });
    const gift = { key: 'gift_001', name: 'Test tea', assetKey: 'gift_001', isActive: true, coinCost: 35, exchangeValue: 20, rarity: 'common' };
    const expensiveGift = { ...gift, key: 'gift_002', assetKey: 'gift_002', name: 'Test vase', coinCost: 900 };
    const skins = () => state.empty ? [] : [
        { key: 'table_skin_default', name: 'Classic', owned: true, equipped: state.equipped === null, price: 0, isActive: true },
        { key: 'table_skin_02', name: 'Graphite slate', owned: state.owned, equipped: state.equipped === 'table_skin_02', price: 75, isActive: true },
        { key: 'table_skin_03', name: 'Gold felt', owned: false, equipped: false, price: 325, isActive: true },
        { key: 'table_skin_04', name: 'Inactive', owned: false, equipped: false, price: 45, isActive: false },
    ];
    const headers = { 'content-type': 'application/json' };
    await page.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== 'http://127.0.0.1:4173') return route.abort('blockedbyclient');
        if (!url.pathname.startsWith('/api/')) return route.continue();
        const ok = (json, status = 200) => route.fulfill({ status, headers, json });
        const path = url.pathname;
        if (path.includes('/platform/game-token')) return ok({
            token: 'mock-token', user: { id: 'mock-user', name: 'Test Player', role: 'player' },
            player: { id: 'p-local', displayName: 'Test Player', isGuest: false, tableSkinKey: state.equipped }, wallet: wallet(), stats: {}, recentMatches: []
        });
        if (path.endsWith('/table-skins')) {
            return state.fail ? ok({ message: 'Internal catalog failure' }, 503) : ok({ tableSkins: skins(), equippedKey: state.equipped, wallet: wallet() });
        }
        if (path.endsWith('/table-skins/purchase')) {
            state.mutations.push(['purchase', request.postDataJSON().key]);
            state.owned = true; state.balance -= 75; state.spendable -= 75;
            return ok({ wallet: wallet(), alreadyOwned: false, equippedKey: state.equipped });
        }
        if (path.endsWith('/table-skins/equip')) {
            state.equipped = request.postDataJSON().key;
            state.mutations.push(['equip', state.equipped]);
            return ok({ equippedKey: state.equipped });
        }
        if (path.endsWith('/table-skins/equip-default')) {
            state.mutations.push(['equip-default']); state.equipped = null;
            return ok({ equippedKey: null });
        }
        if (path.endsWith('/coin-shop/status')) return ok({ wallet: wallet(), coinShop: {} });
        if (path.endsWith('/gifts/catalog')) return ok({ items: [gift, expensiveGift] });
        if (path.endsWith('/gifts/inventory')) return ok({ items: state.received ? [{ catalog: gift, quantity: 1 }] : [] });
        if (path.endsWith('/inbox') && state.received) return ok({ items: [{ id: 'inbox-gift', type: 'gift_received', status: 'unread', isClaimable: false, payloadJson: { giftName: gift.name, giftKey: gift.key, assetKey: gift.assetKey }, body: 'You received Test tea' }], unreadCount: 1 });
        if (path.includes('/inbox/inbox-gift/')) { state.mutations.push(path.split('/').at(-1)); return ok({}); }
        if (path.endsWith('/gifts/history')) return ok({ sent: [], received: [] });
        if (path.endsWith('/gifts/send')) {
            const data = request.postDataJSON(); state.gifts.push(data);
            // Allow the test to click twice while the same transaction is pending.
            await new Promise((resolve) => setTimeout(resolve, 250));
            if (state.failGift) return ok({ message: 'Insufficient balance' }, 400);
            state.balance -= 35; state.spendable -= 35;
            return ok({ ok: true, gift: { id: 'local-gift' }, wallet: wallet() });
        }
        if (path.endsWith('/social/friends')) return ok({ accepted: [{ friend }], outgoing: [], incoming: [] });
        if (path.includes('/api/auth/')) return ok({ user: null, session: null });
        return ok({});
    });
    await page.addInitScript((language) => {
        const origin = location.origin;
        window.DOMINO_SERVER_URL = origin;
        window.DOMINO_PLATFORM_API_URL = origin + "/api";
        window.DOMINO_ENDPOINTS = { API_BASE: origin+'/api', GAME_HTTP_BASE: origin, GAME_WS_URL: origin.replace(/^http/, 'ws') };
        localStorage.setItem('domino-lang', language);
        sessionStorage.setItem('dominoSplashShown', '1');
        window.EventSource = class { addEventListener(){} removeEventListener(){} close(){} };
    }, lang);
    await page.goto('/index.html');
    await page.waitForFunction(() => window.game?.hasAuthenticatedAccount?.());
    return { state, friend };
}

const card = (page, suffix) => page.locator(`#cosmetics-shop-table-skins-grid [data-skin-key="table_skin_${suffix}"]`);

test('mobile cosmetics distinguishes available, owned, equipped and unaffordable items, hiding inactive ones', async ({ page }, info) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const { state } = await fixture(page);
    await page.locator('#start-cosmetics-shop-btn').click();
    const status = page.locator('#cosmetics-shop-status');
    await expect(page.locator('#cosmetics-shop-balance-value')).toContainText('300');
    await expect(card(page, '02').locator('.table-skin-price')).toContainText('75');
    await expect(card(page, '03')).toContainText('Недостаточно монет');
    await expect(card(page, '03').locator('.table-skin-action')).toBeDisabled();
    await expect(card(page, '04')).toHaveCount(0); // inactive catalog offerings are hidden
    await expect(card(page, 'default').locator('.table-skin-action')).toBeDisabled();
    // The unchanged API can still advertise old names and paths. The new client
    // projects approved art without declaring ownership or overriding the server price.
    const migrated = page.locator('#cosmetics-shop-table-skins-grid [data-skin-key="table_skin_02"]');
    await expect(migrated.locator('.shop-table-preview')).toHaveCSS('background-image', /set-01-smoked-oak\.webp/);
    await expect(migrated.locator('.table-skin-title')).not.toHaveText('Graphite slate');
    // New Studio-only merchandise cannot appear or debit real coins without a server SKU.
    await expect(page.locator('#cosmetics-shop-table-skins-grid [data-skin-key^="table_skin_set0"]')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.screenshot({ path: info.outputPath('cosmetics-mobile.png') });
    await card(page, '02').locator('.table-skin-action').click();
    await page.locator('#cosmetic-fitting-confirm').click();
    await expect(status).toContainText('куплен');
    await expect(card(page, '02').locator('.table-skin-action')).toBeEnabled();
    await expect(page.locator('#cosmetics-shop-balance-value')).toContainText('225');
    await card(page, '02').locator('.table-skin-action').click();
    await expect(card(page, '02').locator('.table-skin-action')).toBeDisabled();
    await card(page, 'default').locator('.table-skin-action').click();
    await expect(card(page, 'default').locator('.table-skin-action')).toBeDisabled();
    expect(state.mutations).toEqual([['purchase', 'table_skin_02'], ['equip', 'table_skin_02'], ['equip-default']]);
});

test('desktop cosmetics shows real empty and failure, not fallback purchases', async ({ page }, info) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const { state } = await fixture(page, 'az');
    await page.waitForFunction(() => !window.game?.tableSkinLoading);
    state.empty = true;
    await page.locator('#start-cosmetics-shop-btn').click();
    await expect(page.locator('#cosmetics-shop-status')).toContainText('Hazırda seçim yoxdur');
    await expect(page.locator('#cosmetics-shop-table-skins-grid [data-skin-key="table_skin_default"] .table-skin-action')).toBeDisabled();
    await expect(page.locator('#cosmetics-shop-table-skins-grid .table-skin-action:enabled')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('cosmetics-desktop-empty.png') });
    await page.locator('#cosmetics-shop-modal-close').click();
    state.fail = true;
    await page.locator('#start-cosmetics-shop-btn').click();
    await expect(page.locator('#cosmetics-shop-status')).toContainText('Görünüş siyahısı yüklənmədi');
    await expect(page.locator('#cosmetics-shop-table-skins-grid .table-skin-action:enabled')).toHaveCount(0);
    expect(state.mutations).toEqual([]);
});

test('gift sends once to selected social recipient, keeps error local, no match broadcast', async ({ page }, info) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const { state, friend } = await fixture(page, 'az');
    await page.evaluate(async (recipient) => {
        const game = window.game;
        game.friendHub = { accepted: [{ friend: recipient }], outgoing: [], incoming: [] };
        game.network.isMultiplayer = true;
        game.network.room = { id: 'test-room', sessionId: 'me' };
        game.network.sendGift = (data) => { (window.testGiftRoomEvents ||= []).push(data); };
        game.toggleGiftPicker(true, { source: 'social', activePlayerId: recipient.id });
    }, friend);
    await expect(page.locator('.gift-recipient-chip')).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Hədiyyə seç' }).click();
    const tea = page.locator('[data-gift-key="gift_001"]');
    await expect(tea).toBeEnabled();
    await expect(page.locator('[data-gift-key="gift_002"]')).toBeDisabled();
    await page.screenshot({ path: info.outputPath('gift-catalog-mobile.png') });
    await tea.click();
    const confirm = page.locator('#gift-confirm-send');
    await expect(confirm).toBeFocused();
    await expect(page.locator('.gift-confirm-copy')).toContainText('Test Friend');
    await expect(page.locator('.gift-confirm-copy')).toContainText('35');
    await expect(tea).toHaveAttribute('aria-pressed', 'true');
    expect(state.gifts).toHaveLength(0);
    await page.screenshot({ path: info.outputPath('gift-confirm-mobile.png') });
    await confirm.evaluate((button) => { button.click(); button.click(); });
    await expect(page.locator('.gift-picker-status')).toContainText('Hədiyyə göndərildi');
    await expect(page.locator('.gift-picker-receipt [data-motif="steam"]')).toHaveCount(1);
    await expect(page.locator('.gift-room-notice')).toHaveCount(0);
    await expect(tea).toBeEnabled();
    expect(state.gifts).toHaveLength(1);
    expect(state.gifts[0]).toMatchObject({ recipientPlayerId: friend.id, giftKey: 'gift_001', contextType: 'social', contextId: '', fromInventory: false });
    expect(await page.evaluate(() => window.testGiftRoomEvents || [])).toEqual([]);
    state.failGift = true;
    await tea.click();
    await confirm.click();
    await expect(page.locator('.gift-picker-status')).toHaveText('Coin çatmır');
    expect(state.gifts).toHaveLength(2);
});

test('received gift opens inventory and is marked read without minting it again', async ({ page }, info) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const { state } = await fixture(page, 'ru');
    state.received = true;
    await page.evaluate(async () => window.game.openSocialCenterModal('inbox'));
    const notification = page.locator('#social-inbox-list .inbox-card').filter({ hasText: 'Получен подарок: Test tea' });
    await expect(notification).toBeVisible();
    await notification.getByRole('button', { name: 'Открыть подарок' }).click();
    const opening = page.getByRole('dialog', { name: 'Test tea' });
    await expect(opening).toBeVisible();
    await expect(opening.locator('.gift-art-object')).toHaveJSProperty('complete', true);
    await expect(opening.locator('.gift-art-object')).toHaveJSProperty('naturalWidth', 500);
    await page.screenshot({ path: info.outputPath('gift-opening-desktop.png') });
    await opening.getByRole('button', { name: 'Мои подарки' }).click();
    await expect(opening).not.toBeVisible();
    await expect(page.locator('#account-gifts-list .gift-inventory-name')).toHaveText('Test tea');
    expect(state.mutations).toEqual(['read']);
    await page.screenshot({ path: info.outputPath('gift-received-desktop.png') });
});

test('room gift broadcasts only after API confirmation and always stays still', async ({ page }, info) => {
    const { state, friend } = await fixture(page, 'en');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate((recipient) => {
        const game = window.game;
        game.currentRoomState = { roomId: 'room-fixture', players: [{ playerId: recipient.id, name: recipient.displayName }] };
        game.network.isMultiplayer = true;
        game.network.room = { id: 'room-fixture', sessionId: 'me' };
        game.network.sendGift = (data) => { (window.testGiftRoomEvents ||= []).push(data); };
        game.toggleGiftPicker(true, { source: 'room', roomId: 'room-fixture' });
    }, friend);
    await page.getByRole('button', { name: 'Browse gifts' }).click();
    await page.locator('#gift-picker [data-gift-key="gift_001"]').click();
    expect(await page.evaluate(() => window.testGiftRoomEvents ?? [])).toEqual([]);
    await page.locator('#gift-confirm-send').press('Enter');
    await expect(page.locator('.gift-room-notice')).toBeVisible();
    await expect(page.locator('.gift-room-notice .gift-art-object')).toHaveCSS('animation-name', 'none');
    await expect(page.locator('.gift-room-notice')).toHaveCSS('transition-duration', '0s');
    await expect(page.locator('.gift-room-notice video')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('gift-room-notice.png') });
    expect(state.gifts).toHaveLength(1);
    expect(await page.evaluate(() => window.testGiftRoomEvents)).toHaveLength(1);
    expect(state.gifts[0]).toMatchObject({ giftKey: 'gift_001', contextType: 'room', contextId: 'room-fixture' });
});
