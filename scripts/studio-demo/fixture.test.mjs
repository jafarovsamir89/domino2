import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { studioCatalogSource } from './cosmetics-catalog.mjs';

const source = await readFile(new URL('./fixture.js', import.meta.url), 'utf8');

function boot(origin = 'https://studio-domino.localhost', storage = new Map()) {
    const outsideCalls = [];
    const fakeWindow = {
        location: new URL(origin),
        localStorage: {
            getItem: key => storage.get(key) ?? null,
            setItem: (key, val) => storage.set(key, val),
            removeItem: key => storage.delete(key)
        },
        fetch: async (...args) => {
            outsideCalls.push(args);
            return new Response('unchanged', { status: 202 });
        }
    };
    vm.runInNewContext(studioCatalogSource + source, { window: fakeWindow, URL, Request, Response, Headers, DOMException });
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
        ['tiles_default', 0, true, true], ['tiles_onyx', 450, false, false], ['tiles_ocean', 600, false, false],
        ['tiles_travertine', 750, false, false], ['tiles_celadon', 850, false, false], ['tiles_garnet', 950, false, false],
        ['tiles_amethyst', 1100, false, false], ['tiles_amber', 1250, false, false],
        ['tiles_walnut', 800, false, false], ['tiles_satin', 900, false, false], ['tiles_terrazzo', 1050, false, false], ['tiles_micarta', 1150, false, false]
    ]);
    const shelf = (await req(tables)).tableSkins;
    assert.equal(shelf.length, 19);
    assert.deepEqual(shelf.filter(x => x.owned || x.equipped || x.price === 0).map(x => [x.key,x.assetUrl]), [
        ['table_skin_default', '/assets/cosmetics/table/set-02-quince.webp']
    ]);
    assert.equal(shelf.find(x => x.key === 'table_skin_05').name, 'Walnut');
    assert.deepEqual(shelf.map(item => item.assetUrl), [
        '01-walnut', '01-smoked-oak', '01-mahogany', '02-pomegranate', '02-indigo', '02-quince',
        '04-green-serpentine', '05-saddle-leather', '05-pine-suede', '05-wine-saffiano',
        '06-turquoise-rosette', '06-slip-feather', '06-red-terracotta',
        '07-crimson-rosettes', '07-woven-cedar', '07-copper-steps',
        '08-aged-bronze', '08-graphite-steel', '08-hammered-copper'
    ].map(name => '/assets/cosmetics/table/set-' + name + '.webp'));
    await req(tables + '/purchase', 'POST', { key: 'table_skin_06' }, 400);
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

test('upgrading preserves the paid Walnut and Indigo entitlements and never converts the first shelf card into a free grant', async () => {
    const { storage, req } = setup();
    storage.set('domino-studio-demo-v1', JSON.stringify({
        balance: 12875, owned: ['table_skin_05', 'table_skin_04'], tableSkinKey: 'table_skin_05',
        tileSkinKey: null, inventory: {}, history: [], ledgerSequence: 0, name: 'Fixture'
    }));
    const url = '/economy/cosmetics/table-skins';
    const result = await req(url);
    assert.equal(result.wallet.balance, 12875);
    assert.equal(result.equippedKey, 'table_skin_05');
    const [walnut,indigo,free] = ['table_skin_05','table_skin_04','table_skin_default'].map(k => result.tableSkins.find(s => s.key === k));
    assert.deepEqual([walnut.name,walnut.owned,walnut.equipped,walnut.price],['Walnut',true,true,1500]);
    assert.deepEqual([indigo.name,indigo.owned,indigo.price],['Indigo',true,1500]);
    assert.deepEqual([free.name,free.price,free.owned,free.equipped],['Quince',0,true,false]);
    assert.equal((await req(url+'/purchase','POST',{key:'table_skin_05'},201)).totalCost,0);
    await req(url+'/equip-default','POST');
    assert.equal((await req(url)).equippedKey,null);
    assert.equal((await req(url)).wallet.balance,12875);
});

test('approved extensions debit only virtual coins, persist after reload and reject other previews', async () => {
    const { storage, req } = setup();
    const tables = '/economy/cosmetics/table-skins';
    for (const rejected of ['table_skin_set03_city', 'table_skin_set04_travertine', 'table_skin_set04_terrazzo', 'table_skin_set06_felt']) {
        await req(tables + '/purchase', 'POST', { key: rejected }, 400);
    }
    assert.equal((await req(tables)).wallet.balance, 25000);
    for (const key of ['table_skin_set04_serpentine', 'table_skin_set05_saddle', 'table_skin_set05_pine', 'table_skin_set05_saffiano']) {
        await req(tables + '/equip', 'POST', { key }, 400);
        assert.equal((await req(tables + '/purchase', 'POST', { key }, 201)).totalCost, 1500);
        assert.equal((await req(tables + '/purchase', 'POST', { key }, 201)).totalCost, 0);
        assert.equal((await req(tables + '/equip', 'POST', { key })).equippedKey, key);
    }
    const relaunched = boot('https://studio-domino.localhost', storage).fixture.install();
    assert.equal(relaunched.profile.wallet.balance, 19000);
    assert.equal(relaunched.profile.player.tableSkinKey, 'table_skin_set05_saffiano');
});

test('APK 38 Atelier ownership survives adding only approved sets 06–08; APK 39 persists new purchases', async () => {
    const { storage, req } = setup();
    storage.set('domino-studio-demo-v1', JSON.stringify({
        balance: 18550, owned: ['table_skin_set04_serpentine', 'table_skin_set05_saffiano', 'tiles_onyx'],
        tableSkinKey: 'table_skin_set05_saffiano', tileSkinKey: 'tiles_onyx',
        inventory: { gift_001: 2 }, history: [], ledgerSequence: 0, name: 'Upgraded Tester'
    }));
    const url = '/economy/cosmetics/table-skins';
    const shelf = await req(url);
    assert.equal(shelf.wallet.balance, 18550);
    assert.equal(shelf.equippedKey, 'table_skin_set05_saffiano');
    assert.deepEqual(shelf.tableSkins.filter(s => s.owned).map(s => s.key), [
        'table_skin_default', 'table_skin_set04_serpentine', 'table_skin_set05_saffiano'
    ]);
    await req(url + '/purchase', 'POST', { key: 'table_skin_set09_swallows' }, 400);
    assert.equal((await req(url)).wallet.balance, 18550);
    for (const key of ['table_skin_set06_turquoise', 'table_skin_set06_feather', 'table_skin_set06_terracotta', 'table_skin_set07_rosettes', 'table_skin_set07_cedar', 'table_skin_set07_steps', 'table_skin_set08_bronze', 'table_skin_set08_graphite', 'table_skin_set08_copper']) {
        assert.equal((await req(url + '/purchase', 'POST', { key }, 201)).totalCost, 1500);
        assert.equal((await req(url + '/equip', 'POST', { key })).equippedKey, key);
    }
    const upgraded = boot('https://studio-domino.localhost', storage).fixture.install().profile;
    assert.equal(upgraded.wallet.balance, 5050);
    assert.equal(upgraded.player.tableSkinKey, 'table_skin_set08_copper');
    assert.equal(upgraded.player.tileSkinKey, 'tiles_onyx');
    assert.equal(JSON.parse(storage.get('domino-studio-demo-v1')).inventory.gift_001, 2);
});

test('gifts use a synthetic recipient and never leave the fixture; blocked changes are side-effect free', async () => {
    const { fixture, req, outsideCalls } = setup();
    const recipient = (await req('/social/friends')).accepted[0].friend.id;
    const initial = await req('/social/gifts/inventory');
    assert.equal(initial.summary.quantity, 4);
    const catalog = (await req('/social/gifts/catalog')).items;
    assert.equal(catalog.length, 12);
    await req('/social/gifts/send', 'POST', { giftKey: 'gift_001', recipientPlayerId: 'outside-account' }, 400);
    await req('/social/gifts/send', 'POST', { giftKey: 'gift_001', recipientPlayerId: recipient, contextType: 'room' }, 400);
    assert.equal(fixture.profile.wallet.balance, 25000);
    const receipt = await req('/social/gifts/send', 'POST', { giftKey: 'gift_001', recipientPlayerId: recipient, contextType: 'social' }, 201);
    assert.deepEqual([receipt.ok, receipt.gift.recipientPlayerId, receipt.wallet.balance], [true, recipient, 24000]);
    await req('/social/gifts/send', 'POST', { giftKey: 'gift_001', recipientPlayerId: recipient, fromInventory: true, contextType: 'chat' }, 201);
    assert.equal((await req('/social/gifts/inventory')).summary.quantity, 3);
    assert.equal((await req('/social/gifts/history')).sent.length, 2);
    await req('/social/gifts/exchange', 'POST', { giftKey: 'gift_001', quantity: 2 }, 400);
    assert.equal((await req('/social/gifts/exchange', 'POST', { giftKey: 'gift_001', quantity: 1 }, 201)).wallet.balance, 24500);
    assert.equal((await req('/social/gifts/inventory')).summary.quantity, 2);
    const inbox = await req('/social/inbox');
    assert.equal(inbox.unreadCount, 1);
    const incoming = inbox.items[0];
    assert.equal(incoming.payloadJson.senderPlayerId, recipient);
    assert.equal(incoming.payloadJson.giftKey, 'gift_003');
    const log=await req('/social/gifts/history');
    assert.equal(log.received.filter(entry=>entry.status==='sent').length, 1);
    assert.equal(log.items.filter(entry=>entry.status==='exchanged').length, 1);
    assert.equal(log.items.find(entry=>entry.status==='exchanged').exchangeValue, 500);
    await req('/social/inbox/not-yours/read', 'POST', undefined, 404);
    await req('/social/inbox/' + incoming.id + '/read', 'POST');
    await req('/social/inbox/' + incoming.id + '/read', 'POST');
    assert.equal((await req('/social/inbox')).unreadCount, 0);
    assert.equal((await req('/social/inbox')).items[0].status, 'read');
    assert.equal((await req('/social/gifts/inventory')).summary.quantity, 2);
    await req('/social/inbox/' + incoming.id + '/delete', 'POST');
    assert.equal((await req('/social/inbox')).items.length, 0);
    fixture.reset();
    assert.equal((await req('/social/gifts/inventory')).summary.quantity, 4);
    assert.equal((await req('/social/gifts/history')).sent.length, 0);
    assert.equal((await req('/social/inbox')).unreadCount, 1);
    assert.equal(outsideCalls.length, 0);
});

test('sample bonus is claimable once, survives relaunch, never emulates an ad and resets with the test save', async () => {
    const { fixture, req, storage, outsideCalls } = setup();
    const path = '/economy/daily-bonus';
    const state = async () => (await req(path + '/status')).dailyBonus;
    assert.equal((await state()).canClaim, true);
    assert.equal((await state()).todayReward.amount, 250);
    assert.equal((await state()).doubleClaimAvailable, false);
    await req(path + '/claim', 'POST', { claimMode: 'rewarded_x2' }, 400);
    const result = await req(path + '/claim', 'POST', { claimMode: 'normal' });
    assert.equal(result.wallet.balance, 25250);
    assert.equal(result.dailyBonus.claimedToday, true);
    await req(path + '/claim', 'POST', { claimMode: 'normal' }, 409);
    assert.equal(boot('https://studio-domino.localhost', storage).fixture.install().profile.wallet.balance, 25250);
    fixture.reset();
    assert.equal((await state()).canClaim, true);
    assert.equal(fixture.profile.wallet.balance, 25000);
    assert.equal(outsideCalls.length, 0);
});

test('an upgraded Beta 7 wallet keeps owned/equipped archived tables and adds the new shelf', async () => {
    const tables = '/economy/cosmetics/table-skins', tiles = '/economy/cosmetics/tile-skins';
    const { storage, fixture, req } = setup();
    // Same persisted state shape and storage key as the installed Beta 7 APK.
    storage.set('domino-studio-demo-v1', JSON.stringify({
        balance: 23050, owned: ['table_skin_08', 'tiles_onyx'],
        tableSkinKey: 'table_skin_08', tileSkinKey: 'tiles_onyx',
        inventory: { gift_001: 2, gift_004: 1 }, history: [], ledgerSequence: 0, name: 'Upgrade'
    }));
    const prior = await req(tables);
    assert.equal(prior.equippedKey, 'table_skin_08');
    assert.equal(prior.wallet.balance, 23050);
    assert.equal(prior.tableSkins.filter(x => x.assetUrl.includes('/set-0')).length, 19);
    assert.deepEqual(prior.tableSkins.filter(x => x.legacy).map(x => [x.key, x.owned, x.equipped]), [
        ['table_skin_08', true, true]
    ]);
    await req(tables + '/equip-default', 'POST');
    await req(tables + '/equip', 'POST', { key: 'table_skin_08' });
    assert.equal((await req(tiles)).tileSkins.find(x => x.equipped).key, 'tiles_onyx');
    await req(tiles + '/purchase', 'POST', { key: 'tiles_celadon' }, 201);
    assert.equal((await req(tiles + '/equip', 'POST', { key: 'tiles_celadon' })).equippedKey, 'tiles_celadon');
    assert.equal((await req(tiles)).wallet.balance, 22200);
    assert.equal(fixture.reset().wallet.balance, 25000);
    assert.equal((await req(tables)).tableSkins.length, 19);
    assert.equal((await req(tiles)).equippedKey, null);
});

test('gift receipt survives lost response, restart and later purchases; mismatched operation cannot charge', async () => {
    const { req, storage } = setup();
    const op = 'd583443b-45c9-4e48-824e-9e910b75c410';
    const path = '/social/gifts/send';
    const payload = { operationId: op, giftKey: 'gift_001', recipientPlayerId: 'studio-friend-leyla', contextType: 'shop', expectedCoinCost: 1000 };
    assert.equal((await req('/social/gifts/send-status/'+op)).status,'unknown');
    const first = await req(path, 'POST', payload, 201);
    assert.deepEqual(await req('/social/gifts/send-status/'+op),{status:'committed',giftId:first.gift.id});
    await req(path, 'POST',{...payload,expectedSenderPlayerId:'different-owner'},403);
    const cold = boot(undefined, storage);
    const {apiBase, sessionToken} = cold.fixture.install({origin:cold.w.location.origin});
    const retry = await cold.w.fetch(apiBase + path, {method:'POST', headers: {Authorization: 'Bearer '+sessionToken, 'Content-Type':'application/json'}, body:JSON.stringify(payload)});
    assert.equal(retry.status, 201);
    assert.deepEqual(await retry.json(), first);
    await req(path, 'POST', {...payload, fromInventory:true}, 409);
    await req(path, 'POST', {...payload, operationId: '38ac1184-75c5-4f93-b045-0f35d5606270', expectedCoinCost: 1}, 409);
    assert.equal((await req('/social/gifts/history')).sent.length, 1);
    assert.equal((await req('/me')).wallet.balance, 24000);
    const inv = {...payload, operationId: '3b249abc-56f0-48a3-89a1-4387fb396524', fromInventory:true, expectedCoinCost:0};
    const again = await req(path,'POST',inv,201);
    assert.deepEqual(await req(path,'POST',inv,201), again);
    assert.equal((await req('/social/gifts/inventory')).items.find(i=>i.catalog.key==='gift_001').quantity, 1);
    assert.equal((await req('/social/gifts/history')).sent.length, 2);
    assert.equal((await req('/me')).wallet.balance, 24000);
    const marker='domino.gift.intent.v1.studio-player';
    storage.set(marker,'pending');cold.fixture.reset();
    assert.equal(storage.has(marker),false);
    assert.equal((await req('/social/gifts/send-status/'+op)).status,'unknown');
});

test('offline standings follow mode thresholds, friends and weekly gains, not three copies of a top list', async () => {
    const { req } = setup();
    const rows = async (mode, scope) => (await req('/leaderboard?mode=' + mode + '&scope=' + scope)).items;
    const overall = await rows('telefon', 'overall');
    assert.deepEqual(overall.map(r => r.displayName), ['Leyla Demo']);
    const friends = await rows('telefon', 'friends');
    assert.deepEqual(friends.map(r => r.rank), [1, 2]);
    assert.equal(friends[1].matchesPlayed, 9);
    assert.equal(friends[1].isSelf, true);
    const weekly = await rows('telefon', 'weekly');
    assert.equal(weekly[0].isSelf, true);
    assert.deepEqual(weekly.map(r => [r.weeklyMatchesPlayed, r.weeklyRatingDelta]), [[2,6],[1,-8]]);
    assert.deepEqual(await rows('classic101', 'weekly'), []);
    assert.deepEqual((await rows('classic101','overall')).map(r => r.rating), [1136]);
    assert.deepEqual((await rows('classic101','friends')).map(r => r.rating), [1136,1000]);
    assert.equal((await req('/social/players/studio-player/profile')).item.friendshipStatus, 'self');
});

test('stale cosmetic price cannot debit, already-owned replay remains free', async()=>{
    const {req}=setup(), path='/economy/cosmetics/tile-skins/purchase';
    await req(path,'POST',{key:'tiles_onyx',expectedCoinCost:1},409);
    assert.equal((await req('/me')).wallet.balance,25000);
    await req(path,'POST',{key:'tiles_onyx',expectedCoinCost:450},201);
    const result=await req(path,'POST',{key:'tiles_onyx',expectedCoinCost:1},201);
    assert.equal(result.alreadyOwned,true);assert.equal(result.wallet.balance,24550);
});
