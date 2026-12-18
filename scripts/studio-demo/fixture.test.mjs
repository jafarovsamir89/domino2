import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('./fixture.js', import.meta.url), 'utf8');

function boot(origin = 'https://studio-domino.localhost', storage = new Map()) {
    const outsideCalls = [];
    const fakeWindow = {
        location: new URL(origin),
        localStorage: {
            getItem: key => storage.get(key) ?? null,
            setItem: (key, val) => storage.set(key, val)
        },
        fetch: async (...args) => {
            outsideCalls.push(args);
            return new Response('unchanged', { status: 202 });
        }
    };
    vm.runInNewContext(source, { window: fakeWindow, URL, Request, Response, Headers, DOMException });
    return { w: fakeWindow, fixture: fakeWindow.DominoStudioFixture, outsideCalls, storage };
}

function setup() {
    const { w, fixture, outsideCalls, storage } = boot();
    const { apiBase, sessionToken } = fixture.install({ origin: w.location.origin });
    const headers = { Authorization: 'Bearer ' + sessionToken, 'Content-Type': 'application/json' };
    const req = async (path, method = 'GET', data, expected = 200, auth = headers) => {
        const response = await w.fetch(apiBase + path, { method, headers: auth, body: data === undefined ? undefined : JSON.stringify(data) });
        assert.equal(response.status, expected, await response.clone().text());
        return response.json();
    };
    return { w, fixture, outsideCalls, storage, req, apiBase, headers };
}

test('accepts only the local build origin, requires explicit fixture session, and does not capture unrelated fetches', async () => {
    const { fixture, w, outsideCalls, req, apiBase } = setup();
    assert.throws(() => fixture.install({ origin: 'https://fake.example' }), /same Android localhost/);
    assert.throws(() => boot('https://example.com').fixture.install(), /same Android localhost/);
    assert.throws(() => boot('https://pretender.localhost').fixture.install(), /same Android localhost/);
    assert.ok(boot('http://127.0.0.1:4310').fixture.install().apiBase.endsWith('/__studio/api'));
    const original = w.fetch;
    fixture.install();
    assert.equal(w.fetch, original);
    await req('/platform/game-token', 'GET', undefined, 401, {});
    await req('/platform/game-token', 'GET', undefined, 401, { Authorization: 'Bearer production-like-ignored' });
    assert.equal((await req('/platform/game-token?mode=telefon')).player.displayName, 'Bakı Demo');
    await req('/auth/sign-in/social', 'POST', { provider: 'google' }, 404);
    await req('/platform/mobile-google-sign-in', 'POST', { idToken: 'test' }, 404);
    await req('/economy/coin-shop/purchase', 'POST', { key: 'pack-1000' }, 404);
    assert.equal(outsideCalls.length, 0);
    for (const path of ['/assets/gift/gift_001.png', '/__studio/api-other', 'https://production.example/__studio/api/me']) {
        assert.equal((await w.fetch(path)).status, 202);
    }
    assert.equal(outsideCalls.length, 3);
    assert.equal(await w.fetch(new Request(apiBase + '/me', { headers: { Authorization: 'Bearer ' + fixture.sessionToken } })).then(x => x.status), 200);
    const ctrl = new AbortController();
    ctrl.abort();
    await assert.rejects(w.fetch(apiBase + '/health', { signal: ctrl.signal }), { name: 'AbortError' });
});

test('charges virtual coins once, keeps tile and table equip separate, persists and resets cleanly', async () => {
    const { fixture, req, outsideCalls, storage } = setup();
    const tiles = '/economy/cosmetics/tile-skins', tables = '/economy/cosmetics/table-skins';
    const t0 = await req(tiles);
    assert.equal(t0.wallet.spendableBalance, 25000);
    assert.deepEqual(t0.tileSkins.map(x => [x.key, x.price, x.owned, x.equipped]), [
        ['tiles_default', 0, true, true], ['tiles_onyx', 450, false, false], ['tiles_ocean', 600, false, false]
    ]);
    assert.equal((await req(tables)).tableSkins.length, 9);
    await req(tiles + '/equip', 'POST', { key: 'tiles_ocean' }, 400);
    await req(tables + '/purchase', 'POST', { key: 'tiles_onyx' }, 400);
    const receipts = await Promise.all([1, 2].map(() => req(tiles + '/purchase', 'POST', { key: 'tiles_onyx' }, 201)));
    assert.deepEqual(receipts.map(r => r.totalCost).sort((a, b) => a - b), [0, 450]);
    assert.equal((await req(tiles + '/equip', 'POST', { key: 'tiles_onyx' })).equippedKey, 'tiles_onyx');
    await req(tables + '/purchase', 'POST', { key: 'table_skin_02' }, 201);
    await req(tables + '/equip', 'POST', { key: 'table_skin_02' });
    assert.equal(fixture.profile.player.tableSkinKey, 'table_skin_02');
    assert.equal(fixture.profile.player.tileSkinKey, 'tiles_onyx');
    assert.equal(fixture.profile.wallet.balance, 23050);
    const relaunch = boot('https://studio-domino.localhost', storage);
    assert.equal(relaunch.fixture.install().profile.player.tileSkinKey, 'tiles_onyx');
    await req(tiles + '/equip-default', 'POST');
    assert.equal((await req(tiles)).equippedKey, null);
    assert.equal((await req(tables)).equippedKey, 'table_skin_02');
    assert.equal(fixture.reset().wallet.balance, 25000);
    assert.equal((await req(tables)).equippedKey, null);
    assert.equal((await req(tiles)).tileSkins[1].owned, false);
    assert.equal(outsideCalls.length, 0);
});

test('gifts use a synthetic recipient and never leave the fixture; blocked changes are side-effect free', async () => {
    const { fixture, req, outsideCalls } = setup();
    const recipient = (await req('/social/friends')).accepted[0].friend.id;
    const initial = await req('/social/gifts/inventory');
    assert.equal(initial.summary.quantity, 3);
    const catalog = (await req('/social/gifts/catalog')).items;
    assert.equal(catalog.length, 12);
    await req('/social/gifts/send', 'POST', { giftKey: 'gift_001', recipientPlayerId: 'outside-account' }, 400);
    await req('/social/gifts/send', 'POST', { giftKey: 'gift_001', recipientPlayerId: recipient, contextType: 'room' }, 400);
    assert.equal(fixture.profile.wallet.balance, 25000);
    const receipt = await req('/social/gifts/send', 'POST', { giftKey: 'gift_001', recipientPlayerId: recipient, contextType: 'social' }, 201);
    assert.deepEqual([receipt.ok, receipt.gift.recipientPlayerId, receipt.wallet.balance], [true, recipient, 24000]);
    await req('/social/gifts/send', 'POST', { giftKey: 'gift_001', recipientPlayerId: recipient, fromInventory: true, contextType: 'chat' }, 201);
    assert.equal((await req('/social/gifts/inventory')).summary.quantity, 2);
    assert.equal((await req('/social/gifts/history')).sent.length, 2);
    await req('/social/gifts/exchange', 'POST', { giftKey: 'gift_001', quantity: 2 }, 400);
    assert.equal((await req('/social/gifts/exchange', 'POST', { giftKey: 'gift_001', quantity: 1 }, 201)).wallet.balance, 24500);
    assert.equal((await req('/social/gifts/inventory')).summary.quantity, 1);
    fixture.reset();
    assert.equal((await req('/social/gifts/inventory')).summary.quantity, 3);
    assert.equal((await req('/social/gifts/history')).sent.length, 0);
    assert.equal(outsideCalls.length, 0);
});
