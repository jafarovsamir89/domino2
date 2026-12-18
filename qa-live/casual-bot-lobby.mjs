// Opt-in local E2E. Use only migrated disposable PostgreSQL, Nest, and game nodes.
import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium } from 'playwright';
import { Client } from '@colyseus/sdk';
import { PrismaClient } from '@prisma/client';

function local(key) {
    const url = new URL(process.env[key]);
    assert.equal(url.protocol, 'http:');
    assert.equal(url.hostname, '127.0.0.1');
    assert.ok(!url.username && !url.password);
    return url.href.replace(/\/$/, '');
}
const web = local('DOMINO_LOOPBACK_WEB'), api = local('DOMINO_LOOPBACK_API');
const game = local('DOMINO_LOOPBACK_GAME'), other = local('DOMINO_QA_GAME_SECOND'), off = local('DOMINO_QA_GAME_OFF');
const db = new URL(process.env.DATABASE_URL);
assert.equal(db.hostname, '127.0.0.1');
assert.match(db.pathname, /^\/domino_casual_qa(?:_[a-z0-9_]+)?$/);
assert.equal(process.env.NODE_ENV, 'test');
const a = process.env.DOMINO_SESSION_A, b = process.env.DOMINO_SESSION_B;
assert.ok(a && b && a !== b);
const prisma = new PrismaClient();
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'] });
const modal = page => page.locator('#open-rooms-modal');
const cards = page => modal(page).locator('.open-room-card');
const roomList = endpoint => fetch(endpoint + '/api/realtime/rooms?includeCasualBots=true').then(r => r.json());
async function wait(probe, label, ms = 12000) {
    const expires = Date.now() + ms;
    while (Date.now() < expires) {
        const result = await probe();
        if (result) return result;
        await pause(90);
    }
    throw Error('Timed out: ' + label);
}
async function boot(session, endpoint, lang = 'ru') {
    const ctx = await browser.newContext({ serviceWorkers:'block', viewport:{width:390,height:844}, isMobile:true,
        hasTouch:true, reducedMotion:'reduce' });
    const origins = new Set([web, new URL(api).origin, endpoint]);
    await ctx.route('**/*', route => origins.has(new URL(route.request().url()).origin) ? route.continue() : route.abort());
    await ctx.addInitScript(({ web, api, endpoint, session, lang }) => {
        if (location.origin !== web) return;
        window.DOMINO_SERVER_URL = endpoint;
        window.DOMINO_PLATFORM_API_URL = api;
        window.DOMINO_ENDPOINTS = { API_BASE:api, GAME_HTTP_BASE:endpoint, GAME_WS_URL:endpoint.replace('http:', 'ws:') };
        localStorage.setItem('dominoPlatformSessionToken', session);
        localStorage.setItem('domino-lang', lang);
        sessionStorage.setItem('dominoSplashShown','1');
    }, { web, api, endpoint, session, lang });
    const page = await ctx.newPage();
    page.setDefaultTimeout(11000);
    await page.goto(web + '/index.html');
    await page.waitForFunction(() => window.game?.hasAuthenticatedAccount());
    return page;
}
async function openLobby(page) {
    if (!(await page.locator('#open-rooms-btn').isVisible())) await page.locator('#open-online-group-btn').click();
    await page.locator('#open-rooms-btn').click();
    await page.waitForFunction(() => window.game?._openRoomsLoadState === 'loaded');
}
async function command(page, action = "", payload = {}) {
    return page.evaluate(({action, payload}) => {
        const room = game.network.room;
        if (!room?.connection?.isOpen) return null;
        if (action) {
            room.send(action, payload);
            return true;
        }
        return new Promise((resolve, reject) => {
            const off = room.onMessage('full_state', state => { clearTimeout(timer); off(); resolve(state); });
            const timer = setTimeout(() => { off(); reject(Error('No live state')); }, 3500);
            room.send('sync_request', {});
        });
    }, { action, payload });
}
async function startSeats(page) {
    return page.evaluate(() => ({
        id: game.network.room?.roomId,
        session: game.network.room?.sessionId,
        state: game.currentRoomState
    }));
}
async function countSideEffects() {
    return Promise.all([prisma.match.count(), prisma.matchParticipant.count(), prisma.playerStats.findMany({orderBy:{id:'asc'}}),
        prisma.playerModeStats.findMany({orderBy:{id:'asc'}}), prisma.coinLedgerEntry.count(), prisma.coinMatchStake.count(),
        prisma.coinWallet.findMany({orderBy:{id:'asc'}}), prisma.giftTransaction.count(), prisma.directMessage.count(),
        prisma.user.count(), prisma.player.count()]);
}
let normal;
try {
    const rows = await prisma.casualBotProfile.findMany({orderBy:{id:'asc'}});
    assert.deepEqual(rows.map(row => [row.id,row.isBot]), [
        ['casual-aylin',true], ['casual-deniz',true], ['casual-kamran',true]
    ]);
    const list = await roomList(game), mirror = await roomList(other), disabled = await roomList(off);
    assert.deepEqual(list.items, mirror.items);
    assert.deepEqual(list.items.map(row => row.casualTableKey), ['casual-telefon','casual-classic101']);
    assert.equal(list.counts.casualBotTables, 2);
    assert.equal(list.counts.connected, 0);
    assert.deepEqual(disabled.items, []);
    assert.equal(disabled.counts.connected, 0);
    const next = await fetch(game + '/api/realtime/rooms').then(r => r.json());
    assert.deepEqual(next.items, [], 'clients without bot-aware UI keep the original response');
    const legacy = await boot(a, off);
    await openLobby(legacy);
    assert.equal(await cards(legacy).count(), 0);
    await legacy.context().close();
    console.log('PASS two game nodes list exactly the same two cards; three DB bot profiles; OFF and old client list unchanged');

    // Delayed admission is still cancellable without overwriting the live client.
    const single = await boot(a,game);
    await openLobby(single);
    let awaitedRequest, releaseAdmission;
    const intercepted = new Promise(resolve => { awaitedRequest = resolve; });
    const release = new Promise(resolve => { releaseAdmission = resolve; });
    const matchmakingUrl = '**/matchmake/joinOrCreate/casual_bots';
    const deferred = async route => { awaitedRequest(); await release; await route.continue().catch(()=>{}); };
    await single.context().route(matchmakingUrl,deferred);
    const enterTelefon = () => modal(single).getByRole('button',{name:/Телефон: войти за стол с ботами/i});
    await enterTelefon().click();
    await Promise.race([intercepted,pause(10000).then(()=>{throw Error('No ordinary matchmaking request');})]);
    await modal(single).locator('#open-rooms-modal-close').click();
    releaseAdmission();
    await single.waitForFunction(() => !game._roomJoinBusy);
    assert.equal(await single.evaluate(() => game.network.room),null);
    await single.context().unroute(matchmakingUrl,deferred);
    await openLobby(single);
    const soloBefore = await countSideEffects();
    await enterTelefon().click();
    const startWithBots = single.locator('#casual-bots-start-btn');
    await startWithBots.waitFor({state:'visible'});
    assert.equal(await single.locator('#seat-selection-overlay').isVisible(), false);
    await startWithBots.click();
    await single.waitForFunction(() => game.gameActive);
    const solo = await startSeats(single);
    assert.equal(solo.state.gameMode,'telefon');
    assert.equal(solo.state.players.filter(row=>row.isBot).length,3);
    const firstState = await command(single);
    const version = firstState.turnVersion;
    const firstMove = firstState.playerOrder[firstState.currentPlayerIndex] === solo.session ? firstState.turnInfo?.validMoves?.[0] : null;
    if (firstMove) await command(single,'play',{...firstMove, actionId:'solo-casual-qa',turnVersion:version});
    await wait(async () => (await command(single)).turnVersion > version,'Telefon authoritative move');
    await single.locator('.opp-bot-badge').filter({hasText:'Бот'}).first().waitFor();
    assert.deepEqual(await countSideEffects(),soloBefore);
    console.log('PASS delayed entry cancels without retaining a seat; solo Telefon starts with three DB-backed bots via the visible button and commits an authoritative move');
    await command(single,'explicit_leave',{reason:'local_qa_done'});
    await single.context().close();

    const [pa,pb] = await Promise.all([boot(a,game), boot(b,game)]);
    await openLobby(pa);
    await cards(pa).first().waitFor();
    assert.equal(await cards(pa).count(), 2);
    assert.match(await modal(pa).innerText(), /В списке нет живых столов/);
    assert.match(await cards(pa).first().innerText(), /Бот.*Без ставок.*Aylin · Бот/s);
    const apiToken = async session => (await (await fetch(api + '/platform/game-token', {
        headers:{origin:web, authorization:'Bearer '+session}, redirect:'error'
    })).json()).token;
    const sdk = new Client(game);
    sdk.http.authToken = await apiToken(process.env.DOMINO_SESSION_CATALOG);
    normal = await sdk.create('domino', { gameMode:'telefon', playerCount:2, stakeKey:'stake_200', roomVisibility:'open' });
    normal.onMessage('*',()=>{});
    const liveCard = await wait(async () => {
        const row = (await roomList(game)).items[0];
        return row?.roomId === normal.roomId ? row : null;
    }, 'real room first on API');
    await modal(pa).locator('#open-rooms-modal-close').click();
    await openLobby(pa);
    assert.equal(await cards(pa).count(), 3);
    assert.match(await cards(pa).first().innerText(), new RegExp(liveCard.roomCode));
    const disabledSdk = new Client(off);
    disabledSdk.http.authToken = sdk.http.authToken;
    const normalOff = await disabledSdk.create('domino', { gameMode:'telefon', playerCount:2, stakeKey:'stake_200', roomVisibility:'open' });
    normalOff.onMessage('*',()=>{});
    await wait(async () => (await roomList(off)).items[0]?.roomId === normalOff.roomId, 'normal room while disabled');
    await normalOff.leave();
    await normal.leave(); normal = null;
    await openLobby(pb);
    const before = await countSideEffects();
    console.log('PASS real room first in browser and API; standard rooms are available with the feature disabled');

    const first = p => modal(p).getByRole('button',{name:/101: войти за стол с ботами/i});
    await Promise.all([first(pa).click(), first(pb).click()]);
    await Promise.all([pa.waitForFunction(() => game.gameActive), pb.waitForFunction(() => game.gameActive)]);
    const [sa,sb] = await Promise.all([startSeats(pa),startSeats(pb)]);
    assert.ok(sa.id && sa.id === sb.id);
    assert.notEqual(sa.session,sb.session);
    assert.equal(sa.state.casualBotTable,true);
    assert.equal(sa.state.gameMode,'classic101');
    assert.equal(sa.state.stakeKey,'free');
    assert.equal(sa.state.bankAmount,0);
    assert.equal(sa.state.players.filter(row=>row.isBot).length,2);
    for (const client of [sa,sb]) assert.ok(sa.state.players.some(p => p.sessionId === client.session && !p.isBot && p.isConnected));
    assert.ok(sa.state.players.filter(row=>row.isBot).every(row => row.botProfileId?.startsWith('casual-') && !row.userId && !row.playerId));
    const actualIds = sa.state.players.map(p=>p.sessionId);
    await pa.locator('.opp-bot-badge').filter({hasText:'Бот'}).first().waitFor();
    const live = await fetch(game + '/api/realtime/summary').then(r=>r.json());
    assert.equal(live.players.filter(row=>row.sessionId===sa.session || row.sessionId===sb.session).length,2);
    assert.ok(!live.players.some(row=>row.sessionId.startsWith('casual-')));
    assert.equal((await roomList(game)).items.filter(row=>row.casualTableKey).length,2);
    console.log('PASS simultaneous two-browser 101 entry → same room, two real humans, two marked bot seats, 0 stakes; bots excluded from online');

    const hostPage = sa.state.players[0].sessionId === sa.session ? pa : pb;
    await pa.evaluate(() => {
        window.__qaBotMoves = 0;
        game.network.room.onMessage('game_delta', msg => {
            if (['play','gosha'].includes(msg?.action) && game.currentRoomState?.players?.[msg.actorIndex]?.isBot) window.__qaBotMoves++;
        });
    });
    const seen = new Map();
    const expires = Date.now() + Number(process.env.DOMINO_QA_BOT_MATCH_BUDGET_MS || 420000);
    let actionNo = 0, lastTurn = '', lastAdvance = 0, final = null;
    while (Date.now() < expires) {
        const state = await command(pa);
        if (state.matchOver) { final = state; break; }
        if (!state.gameActive) {
            if (!state.lastMoveRevealPending && Date.now() - lastAdvance > 900) {
                lastAdvance = Date.now(); await command(hostPage,'next_deal');
            }
            await pause(120);
            continue;
        }
        assert.deepEqual(state.playerOrder,actualIds,'no matched seat moves or disappears');
        const sid = state.playerOrder[state.currentPlayerIndex];
        const key = [state.matchRound,state.deal,state.turnVersion].join(':');
        if (key === lastTurn || (sid !== sa.session && sid !== sb.session)) {
            await pause(110); continue;
        }
        const own = sid === sa.session ? state : await command(pb);
        if (!own?.gameActive || own.turnVersion !== state.turnVersion) continue;
        lastTurn = key;
        const move = own.turnInfo?.validMoves?.[0];
        const action = move ? 'play' : own.boneyardCount ? 'draw' : 'pass';
        await command(sid === sa.session ? pa : pb, action,
            { ...(move || {}), actionId:'casual-qa-'+(++actionNo), turnVersion:own.turnVersion });
        if (move) seen.set(sid,(seen.get(sid)||0)+1);
        await pause(80);
    }
    assert.ok(final, 'finish a full real four-seat 101 match, not only a synthetic result');
    assert.equal(final.gameOverReason,'completed');
    assert.ok(final.gameOverWinnerIndex >= 0);
    assert.ok(seen.get(sa.session)>2 && seen.get(sb.session)>2, 'both humans play legal placements');
    assert.deepEqual(final.playerOrder,actualIds);
    const botMoves = await pa.evaluate(() => window.__qaBotMoves);
    assert.ok(botMoves > 2, 'observed ordinary legal moves from permanent bots');
    await pa.locator('#game-over-screen.active').waitFor({timeout:15000});
    await pb.locator('#game-over-screen.active').waitFor({timeout:15000});
    assert.deepEqual(await countSideEffects(),before,'no rating, match stats, stake, wallet, ledger, gift, chat, or account write');
    console.log(`PASS completed 101, ${actionNo} legal human commands, ${botMoves} confirmed bot placements, unchanged PostgreSQL rating/wallet/results, full result UI for both`);

} finally {
    if (normal?.connection?.isOpen) await normal.leave().catch(()=>{});
    await browser.close();
    await prisma.$disconnect();
}
