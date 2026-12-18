// Two disposable clients on local Nest/Postgres/Colyseus only. Exercise real
// legal moves; interrupt the browser just as the actual result reaches its socket.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { Client } from '@colyseus/sdk';
import { PrismaClient } from '@prisma/client';

const endpoints = Object.fromEntries(['WEB', 'API', 'GAME'].map(key => {
    const url = new URL(process.env['DOMINO_LOOPBACK_' + key]);
    assert.equal(url.protocol, 'http:');
    assert.equal(url.hostname, '127.0.0.1');
    assert.ok(!url.username && !url.password);
    return [key, url];
}));
const databaseAddress = new URL(process.env.DATABASE_URL);
assert.equal(databaseAddress.protocol, 'postgresql:');
assert.equal(databaseAddress.hostname, '127.0.0.1');
const prisma = new PrismaClient();
const local = new Set(Object.values(endpoints).map(url => url.origin));
const hostSession = process.env.DOMINO_SESSION_A, guestSession = process.env.DOMINO_SESSION_B;
assert.ok(hostSession && guestSession);
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    args: ['--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'] });
const wait = async (probe, label, limit = 15000) => {
    const end = Date.now() + limit;
    while (Date.now() < end) {
        const value = await probe();
        if (value) return value;
        await delay(80);
    }
    throw new Error('Timed out: ' + label);
};

function sync(room) {
    return new Promise((resolve, reject) => {
        const off = room.onMessage('full_state', state => {
            clearTimeout(timer); off(); resolve(state);
        });
        const timer = setTimeout(() => { off(); reject(new Error('Missing authoritative host state')); }, 3500);
        room.send('sync_request', {});
    });
}

async function guestCommand(page, options) {
    return page.evaluate(async options => {
        const room = game.network.room;
        if (!room?.connection?.isOpen) return null;
        if (options === null) {
            return new Promise((resolve, reject) => {
                const off = room.onMessage('full_state', state => {
                    clearTimeout(timer); off(); resolve(state);
                });
                const timer = setTimeout(() => { off(); reject(new Error('Missing authoritative guest state')); }, 3500);
                room.send('sync_request', {});
            });
        }
        room.send(options.action, options.payload);
        return true;
    }, options);
}

const client = new Client(endpoints.GAME.origin);
let host, replayHost;
try {
    const res = await fetch(endpoints.API.href + '/platform/game-token?mode=classic101', {
        headers: { origin: endpoints.WEB.origin, authorization: 'Bearer ' + hostSession }, redirect: 'error'
    });
    assert.equal(res.status, 200);
    client.http.authToken = (await res.json()).token;
    host = await client.create('domino', { gameMode: 'classic101', playerCount: 2, aiCount: 0,
        roomVisibility: 'open', isTeamMode: false, stakeKey: 'free' });
    host.onMessage('*', () => {});
    let terminal;
    host.onMessage('round_end', result => { if (result?.isMatchOver) terminal = result; });
    const codeResponse = await fetch(endpoints.GAME.origin + '/room-code/' + host.roomId, { redirect: 'error' });
    const { roomCode } = await codeResponse.json();
    assert.match(roomCode, /^[A-Z2-9]{4}$/);

    const ctx = await browser.newContext({ locale:'ru-RU', viewport:{width:390,height:844},
        isMobile:true, hasTouch:true, serviceWorkers:'block', reducedMotion:'reduce' });
    await ctx.route('**/*', route => local.has(new URL(route.request().url()).origin) ? route.continue() : route.abort());
    await ctx.addInitScript(({ origins, token }) => {
        if (location.origin !== origins.web) return;
        window.DOMINO_SERVER_URL = origins.game;
        window.DOMINO_PLATFORM_API_URL = origins.api;
        window.DOMINO_ENDPOINTS = { API_BASE: origins.api, GAME_HTTP_BASE: origins.game, GAME_WS_URL: origins.game.replace('http:', 'ws:') };
        window.DOMINO_ENABLE_SOCIAL_SOCKET = true;
        localStorage.setItem('dominoPlatformSessionToken', token);
        localStorage.setItem('domino-lang', 'ru');
        localStorage.setItem('domino:preferredMode', 'telefon');
        sessionStorage.setItem('dominoSplashShown', '1');
    }, { origins: { web: endpoints.WEB.origin, api: endpoints.API.href, game: endpoints.GAME.origin }, token: guestSession });
    const page = await ctx.newPage();
    let resultWrites = 0;
    page.on('request', request => {
        const url = new URL(request.url());
        if (request.method() !== 'POST' || url.origin !== endpoints.API.origin) return;
        if (url.pathname === '/api/platform/matches'
            || ['/api/economy/matches/reserve', '/api/economy/matches/settle'].includes(url.pathname)) resultWrites++;
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(endpoints.WEB.origin + '/?room=' + encodeURIComponent(roomCode));
    await page.waitForFunction(() => window.game?.hasAuthenticatedAccount());
    await page.locator('[data-testid=shared-room-review]').click();
    await page.locator('#connect-btn').click();
    const confirm = page.locator('#room-mode-confirm[open]');
    await confirm.waitFor();
    assert.match(await confirm.innerText(), /101/);
    assert.equal(await page.evaluate(() => game.network.room), null);
    await confirm.locator('[value=join]').click();
    let started;
    try {
        started = await wait(async () => { const state = await sync(host); return state.gameActive && state.playerOrder.length === 2 ? state : null; }, 'two actual seats');
    } catch (error) {
        throw new Error(error.message + ': ' + await page.locator('#join-status').innerText());
    }
    const guestSeat = started.playerOrder.find(id => id !== host.sessionId);
    await page.waitForFunction(id => game.network.room?.sessionId === id && game.gameActive, guestSeat);
    await page.evaluate(() => {
        // Drop the terminal notification before the UI consumes it, and
        // actually close this browser's native WebSocket. Do not synthesize
        // game state or invoke any product result/reconnect UI directly.
        const normal = game.onNetworkRoundEnd;
        game.onNetworkRoundEnd = function (outcome) {
            if (!outcome?.isMatchOver) return normal.call(this, outcome);
            window.__qaDroppedResult = outcome;
            this.onNetworkRoundEnd = normal;
            const room = this.network.room;
            window.__qaSDKAutoReconnect = Boolean(room.reconnection.enabled);
            window.__qaResultWasVisible = Boolean(document.querySelector('#game-over-screen.active'));
            room.connection.close(4010);
        };
    });
    console.log('PASS real public 101 invitation from Telefon → confirmed seat and running game');
    const seen = [0, 0];
    let actions = 0, lastTurn = -1, lastAdvance = 0;
    const limit = Date.now() + 135000;
    while (!terminal && Date.now() < limit && actions < 620) {
        const state = await sync(host);
        if (state.lastMoveRevealPending) { await delay(100); continue; }
        if (!state.gameActive) {
            if (!state.matchOver && Date.now() - lastAdvance > 800) {
                lastAdvance = Date.now(); host.send('next_deal', {});
            }
            await delay(100);
            continue;
        }
        const index = state.currentPlayerIndex;
        if (lastTurn === state.turnVersion) { await delay(90); continue; }
        const own = state.playerOrder[index] === host.sessionId ? state : await guestCommand(page, null);
        if (!own?.gameActive || own.turnVersion !== state.turnVersion) continue;
        lastTurn = state.turnVersion;
        const move = own.turnInfo?.validMoves?.[0];
        const action = move ? 'play' : own.boneyardCount ? 'draw' : 'pass';
        const payload = { ...(move || {}), actionId: 'result-loss-' + (++actions), turnVersion: own.turnVersion };
        if (state.playerOrder[index] === host.sessionId) host.send(action, payload);
        else await guestCommand(page, { action, payload });
        if (action === 'play') seen[index]++;
        await delay(85);
    }
    if (!terminal) {
        const last = await sync(host);
        assert.fail('ordinary moves must complete 101: ' + JSON.stringify({
            actions, seen, deal: last.deal, scores: last.players.map(row => row.score)
        }));
    }
    assert.ok(seen.every(count => count > 0));
    const dropped = await wait(() => page.evaluate(() => window.__qaDroppedResult || null), 'browser link cut on real terminal result');
    const finished = await wait(async () => {
        const state = await sync(host);
        const guest = state.players.find(row => row.sessionId === guestSeat);
        return state.matchOver && guest?.isConnected === false ? state : null;
    }, 'host sees disconnection without losing completed match');
    assert.equal(finished.gameOverReason, 'completed');
    assert.equal(finished.gameOverWinnerIndex, terminal.winnerIndex);
    assert.equal(dropped.winnerIndex, terminal.winnerIndex);
    const result = page.locator('#game-over-screen.active');
    try {
        await result.waitFor({ timeout: 13000 });
    } catch (error) {
        const debug = await page.evaluate(() => {
            const { network:n, account:a } = game, snap = a.getStoredGameResumeState();
            return { originalNoticeNotVisible: !window.__qaResultWasVisible, nativeEnabled: window.__qaSDKAutoReconnect,
                open: n.room?.connection?.isOpen, inRoom: Boolean(n.room), active: game.gameActive, over:game.matchOver,
                resultActive: game.onlineResultActive, accountAllowsResume: game.canUseOnlineResumeAccount(snap),
                snapshot: Boolean(snap), token: Boolean(n.getStoredReconnectionToken()), attempting: n.reconnectInProgress,
                scheduled: Boolean(n.reconnectTimer), attempts: n.reconnectAttempt, pendingResult: game.pendingReconnectResolution,
                seatLossNoted: Boolean(game.lastAccidentalDisconnectAt), resultError: game.resumeLastError };
        });
        throw new Error(error.message + ' ' + JSON.stringify({ debug, errors }));
    }
    assert.equal(await page.evaluate(() => window.__qaResultWasVisible), false);
    const winnerName = finished.players.find(row => row.sessionId === finished.playerOrder[terminal.winnerIndex]).name;
    assert((await result.locator('#game-over-title').innerText()).includes(winnerName));
    const recovered = await guestCommand(page, null);
    assert(recovered?.matchOver);
    assert.equal(recovered.roomId, host.roomId);
    assert.equal(await page.evaluate(() => game.network.room?.sessionId), guestSeat);
    assert.equal(recovered.gameOverWinnerIndex, finished.gameOverWinnerIndex);
    assert.deepEqual(recovered.board, finished.board);
    assert.deepEqual(recovered.players.map(({score}) => score), finished.players.map(({score}) => score));
    console.log('PASS actual 101 result packet withheld → same seat, final board, scores and winner recovered');
    const details = await result.locator('#game-over-details').innerText();
    // Replaying state is read-only. A second authoritative snapshot must keep
    // the same visible winner/details and cannot replay ledger or match writes.
    await guestCommand(page, null);
    assert.equal(await result.count(), 1);
    assert.equal(await result.locator('#game-over-details').innerText(), details);
    assert.equal(resultWrites, 0);
    const roomMatches = { roomId: host.roomId, gameMode: 'classic101' };
    assert.equal(await wait(() => prisma.match.count({ where: roomMatches }), 'durable match record'), 1);
    assert.equal(await prisma.coinMatchStake.count({ where: { roomId: host.roomId } }), 0);
    console.log('PASS repeated snapshot keeps the result and does not record a second match or create a stake');
    const action = result.locator('#new-game-btn');
    for (const [language, expected] of [['en', 'Back to menu'], ['az', 'Menyuya qayıt'], ['ru', 'В меню']]) {
        await page.evaluate(current => game.setLanguage(current), language);
        assert.equal(await action.innerText(), expected);
        assert.equal(await action.getAttribute('aria-label'), expected);
    }
    const label = await action.innerText();
    await action.click();
    await page.locator('#start-screen.active').waitFor();
    assert.equal(await page.evaluate(() => game.network.room), null);
    const after = await sync(host);
    assert.equal(after.gameOverWinnerIndex, finished.gameOverWinnerIndex);
    assert.equal(after.matchOver, true);
    console.log('PASS result primary action returns to menu; original table does not rematch (label: ' + label + ')');

    // New table in the same browser session, without a reload: the old
    // terminal guard must not suppress real play on a different room.
    replayHost = await client.create('domino', { gameMode: 'classic101', playerCount: 2, aiCount: 0,
        roomVisibility: 'open', isTeamMode: false, stakeKey: 'free' });
    replayHost.onMessage('*', () => {});
    assert.notEqual(replayHost.roomId, host.roomId);
    const newCodeResponse = await fetch(endpoints.GAME.origin + '/room-code/' + replayHost.roomId, { redirect: 'error' });
    const { roomCode: newCode } = await newCodeResponse.json();
    assert.match(newCode, /^[A-Z2-9]{4}$/);
    const needsModeConfirmation = await page.evaluate(() => game.getSelectedGameMode() !== 'classic101');
    await page.locator('#open-online-group-btn').click();
    await page.locator('#open-online-modal-btn').click();
    await page.locator('#online-connect-choice-btn').click();
    await page.locator('#join-code-input').fill(newCode);
    await page.locator('#connect-btn').click();
    if (needsModeConfirmation) await page.locator('#room-mode-confirm[open] [value=join]').click();
    await page.waitForFunction(id => game.network.room?.roomId === id && game.gameActive && !game.matchOver, replayHost.roomId);
    const fresh = await guestCommand(page, null);
    assert.equal(fresh.deal, 1);
    assert.ok(fresh.players.every(row => row.score === 0));
    assert.equal(await result.count(), 0);
    console.log('PASS new game from the same browser starts at deal one with fresh scores');
} finally {
    await browser.close();
    await prisma.$disconnect();
    for (const room of [host, replayHost]) {
        if (room?.connection?.isOpen) await Promise.race([room.leave().catch(() => {}), delay(1200)]);
    }
}
