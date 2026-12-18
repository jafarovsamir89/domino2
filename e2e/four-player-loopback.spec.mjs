import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@colyseus/sdk';
import { devices, expect, test } from '@playwright/test';

function local(raw) {
    const u = new URL(raw);
    expect(u.protocol).toBe('http:');
    expect(u.hostname).toBe('127.0.0.1');
    expect(u.username + u.password + u.search + u.hash).toBe('');
    return u;
}

async function newFixtureToken(api, origin, name) {
    const response = await fetch(api.href + '/auth/sign-up/email', {
        method: 'POST', redirect: 'error', headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ name, email: `qa-${randomUUID()}@example.test`, password: 'local-only-fixture-40%Pass' })
    });
    expect(response.ok, 'signup on the isolated test API').toBe(true);
    const token = response.headers.get('set-auth-token') || (await response.json()).token;
    expect(Boolean(token)).toBe(true);
    return token;
}

function sync(room) {
    return new Promise((resolve, reject) => {
        const off = room.onMessage('full_state', payload => {
            clearTimeout(timer);
            off();
            resolve(payload);
        });
        const timer = setTimeout(() => { off(); reject(Error('full_state timeout')); }, 4000);
        room.send('sync_request');
    });
}

const playAction = (room, event, payload, actor) => new Promise((resolve, reject) => {
    const settle = accepted => { clearTimeout(timer); offAck(); offDelta(); resolve(accepted); };
    const offAck = room.onMessage('action_ack', ack => {
        if (ack.actionId === payload.actionId) settle(ack.accepted);
    });
    const offDelta = room.onMessage('game_delta', d => {
        if (d.action === event && d.actorIndex === actor && d.turnVersion > payload.turnVersion && d.isFinalMove) settle(true);
    });
    const timer = setTimeout(() => {
        offAck();
        offDelta();
        reject(Error(`No acknowledgement from seat ${actor + 1}`));
    }, 6000);
    room.send(event, payload);
});

const enabled = process.env.DOMINO_LOOPBACK_ONLINE === '1' && process.env.DOMINO_FOUR_PLAYER_BROWSER === '1';
for (const mode of ['team', 'ffa']) {
    // One real touch browser + three live SDK peers keeps this reproducible in
    // cloud agents, where four renderers together can exhaust shared resources.
    test(`mobile host plus three peers join ${mode} and share scoreboard`, async ({ browser, baseURL }, info) => {
        test.skip(!enabled, 'Local integration smoke: opt in to the four-seat browser check');
        test.setTimeout(90000);
        const web = local(process.env.DOMINO_LOOPBACK_WEB || baseURL);
        const api = local(process.env.DOMINO_LOOPBACK_API);
        const game = local(process.env.DOMINO_LOOPBACK_GAME);
        const rooms = [], clients = [];
        let host;
        const errors = [];
        const names = ['Adil', 'Nigar', 'Leyla', 'Murad'];
        const step = label => console.log(`four-player browser ${mode}: ${label}`);
        const origins = new Set([web.origin, api.origin, game.origin]);
        const { defaultBrowserType, ...device } = devices['Pixel 7'];
        const context = await browser.newContext({ ...device, serviceWorkers: 'block' });
        const capture = async (page, label) => {
            const dir = process.env.DOMINO_QA_CAPTURE_DIR;
            if (dir) await mkdir(dir, { recursive: true });
            await page.screenshot({ path: dir ? join(dir, `${mode}-${label}.png`) : info.outputPath(`${label}.png`) });
        };
        try {
            const tokens = await Promise.all(names.map(name => newFixtureToken(api, web.origin, name)));
            await context.route('**/*', route => origins.has(new URL(route.request().url()).origin)
                ? route.continue() : route.abort('blockedbyclient'));
            await context.addInitScript(({ api, game, token }) => {
                window.DOMINO_SERVER_URL = game;
                window.DOMINO_PLATFORM_API_URL = api;
                window.DOMINO_ENDPOINTS = { API_BASE: api, GAME_HTTP_BASE: game, GAME_WS_URL: game.replace(/^http:/, 'ws:') };
                localStorage.setItem('dominoPlatformSessionToken', token);
                localStorage.setItem('domino-lang', 'ru');
                localStorage.setItem('dominoDebugLogs', 'false');
                sessionStorage.setItem('dominoSplashShown', '1');
            }, { api: api.href, game: game.origin, token: tokens[0] });
            host = await context.newPage();
            host.setDefaultTimeout(12000);
            host.on('pageerror', e => errors.push(e.message));
            await host.goto(web.href, { waitUntil: 'domcontentloaded' });
            await host.waitForFunction(() => Boolean(window.game?.accountOnline && window.game?.accountProfile), null, { timeout: 15000 });
            step('local account loaded in mobile UI');

            if ((await host.evaluate(() => window.game?.getSelectedGameMode())) !== 'telefon') {
                await host.getByTestId('guest-mode-telefon').tap();
            }
            await host.locator('#open-online-group-btn').tap();
            await host.locator('#open-online-modal-btn').tap();
            await host.locator('#online-create-choice-btn').tap();
            await host.locator('#player-name-online').fill(names[0]);
            await host.locator(`#multi-mode-group [data-value="${mode}"]`).tap();
            if (mode === 'ffa') await host.locator('#online-player-count-group [data-value="4"]').tap();
            const fastWin = host.locator('#online-instant-win-setting');
            await expect(fastWin).toBeChecked();
            await host.locator('label[for="online-instant-win-setting"]').tap();
            await expect(fastWin).not.toBeChecked();
            await expect(host.locator('#online-player-summary')).toContainText(/4/);
            await capture(host, 'setup-365');
            const creating = host.waitForRequest(r => {
                const u = new URL(r.url());
                return u.origin === game.origin && /\/matchmake\/create\//.test(u.pathname) && r.method() === 'POST';
            }, { timeout: 10000 });
            await host.locator('#host-game-btn').tap();
            const sent = (await creating).postDataJSON();
            expect(sent.instantWinEnabled).toBe(false);
            expect(sent.gameMode).toBe('telefon');
            expect(sent.playerCount).toBe(4);
            expect(sent.roomMode).toBe(mode);
            step('actual room creation sent with 35-point switch disabled');

            await expect(host.locator('#room-code-display')).toHaveText(/^[A-Z2-9]{4,8}$/);
            const code = (await host.locator('#room-code-display').textContent()).trim();
            const resolved = await fetch(new URL('/room-id/' + code, game), { redirect: 'error' });
            expect(resolved.ok).toBe(true);
            const { roomId } = await resolved.json();
            expect(roomId).toBeTruthy();
            for (let i = 1; i < 4; i++) {
                const minted = await fetch(api.href + '/platform/game-token?mode=telefon', {
                    headers: { Origin: web.origin, Authorization: 'Bearer ' + tokens[i] }, redirect: 'error'
                });
                expect(minted.ok).toBe(true);
                const { token } = await minted.json();
                const client = new Client(game.origin);
                client.http.authToken = token;
                clients.push(client);
                const room = await client.joinById(roomId, { name: names[i], gameMode: 'telefon' });
                rooms.push(room);
                room.onMessage('*', () => {});
                if (mode === 'team') room.send('choose_seat', { seatIndex: i });
            }
            await expect.poll(async () => (await sync(rooms[0])).gameActive, { timeout: 12000 }).toBe(true);
            await host.waitForFunction(() => document.getElementById('game-screen')?.classList.contains('active'), null, { timeout: 12000 });
            // One of four real users loses transport, not the seat. No distinct player
            // has acted yet; restore and compare the server's own private receipt.
            const peer = rooms[2], token = peer.reconnectionToken;
            const beforeDrop = await sync(peer);
            peer.reconnection.enabled = false;
            const dropped = new Promise(resolve => peer.onLeave(resolve));
            peer.connection.close(4010);
            await dropped;
            await expect.poll(async () => (await sync(rooms[0])).players.find(p => p.sessionId === peer.sessionId)?.isConnected).toBe(false);
            const recovered = await clients[2].reconnect(token);
            recovered.onMessage('*', () => {});
            rooms[2] = recovered;
            const restored = await sync(recovered);
            expect(recovered.roomId).toBe(roomId);
            expect(recovered.sessionId).toBe(peer.sessionId);
            expect(restored.selfHand).toEqual(beforeDrop.selfHand);
            expect(restored.board).toEqual(beforeDrop.board);
            expect(restored.currentPlayerIndex).toBe(beforeDrop.currentPlayerIndex);
            expect(restored.players.length).toBe(4);
            step('fourth player restored the same seat, hand, board and turn after transport drop');

            const read = () => host.evaluate(() => {
                const g = window.game;
                return { seat: g?.humanPlayerIndex, turn: g?.currentPlayer, team: g?.isTeamMode, ready: Boolean(g?.gameActive &&
                    !g?.turnInProgress && !g?.isInputBlockedByStage?.()),
                    hand: (g?.myHand || g?.hands?.[0] || []).map(t => t.id),
                    board: g?.board?.nodes?.map(n => n.tile.id),
                    scores: g?.isTeamMode ? g.teamScores : g?.scores,
                    passEnabled: !document.getElementById('pass-btn')?.disabled,
                    playIndices: Array.from(document.querySelectorAll('#player-hand .playable[data-hand-index]')).map(el => el.dataset.handIndex) };
            });
            await expect.poll(async () => (await read()).hand.length, { timeout: 12000 }).toBe(7);
            const initial = await read();
            expect(initial.seat).toBe(0);
            expect(initial.team).toBe(mode === 'team');
            const others = await Promise.all(rooms.map(sync));
            expect(others[0].players.map(p => p.seatIndex)).toEqual([0, 1, 2, 3]);
            expect(others[0].playerOrder.slice(1)).toEqual(rooms.map(room => room.sessionId));
            expect(new Set([...initial.hand, ...others.flatMap(p => p.selfHand.map(t => t.id))]).size).toBe(28);
            step('four actual seats have nonoverlapping seven-stone hands');

            const actions = [];
            for (let turn = 0; turn < 18 && actions.filter(a => a.kind === 'play').length < 8; turn++) {
                const state = await sync(rooms[0]);
                const actor = state.currentPlayerIndex;
                const beforeLength = state.board.nodes.length;
                if (actor === 0) {
                    await expect.poll(async () => {
                        const s = await read();
                        return s.ready && s.turn === 0 && Boolean(s.playIndices.length || s.passEnabled);
                    }, { timeout: 9000 }).toBe(true);
                    const { playIndices } = await read();
                    if (playIndices.length) {
                        await host.locator(`#player-hand .playable[data-hand-index="${playIndices[0]}"]`).tap();
                        const end = host.locator('.board-end-marker:visible, .konva-open-end-highlight:visible, #arrow-overlay .arrow-btn:visible').first();
                        if (await end.isVisible()) await end.tap();
                        await expect.poll(async () => (await sync(rooms[0])).board.nodes.length).toBe(beforeLength + 1);
                        actions.push({ actor, kind: 'play' });
                    } else {
                        await host.locator('#pass-btn').tap();
                        await expect.poll(async () => (await sync(rooms[0])).currentPlayerIndex).not.toBe(0);
                        actions.push({ actor, kind: 'pass' });
                    }
                } else {
                    const room = rooms[actor - 1];
                    const s = actor === 1 ? state : await sync(room);
                    const move = s.turnInfo.validMoves[0];
                    const action = move ? 'play' : 'pass';
                    const accepted = await playAction(room, action, {
                        ...(move || {}), actionId: `smoke-${mode}-${turn}`, turnVersion: s.turnVersion
                    }, actor);
                    expect(accepted, `seat ${actor + 1} ${action}`).toBe(true);
                    actions.push({ actor, kind: action });
                }
            }
            expect(new Set(actions.map(a => a.actor)).size).toBe(4);
            expect(actions.some(a => a.actor === 0 && a.kind === 'play')).toBe(true);
            expect(actions.filter(a => a.kind === 'play')).toHaveLength(8);
            const final = await Promise.all(rooms.map(sync));
            const board = final[0].board.nodes.map(n => `${n.tile.a}-${n.tile.b}`);
            const scores = mode === 'team' ? final[0].teamScores : final[0].players.map(p => p.score);
            expect(final.every(s => JSON.stringify(s.board) === JSON.stringify(final[0].board))).toBe(true);
            await expect.poll(async () => (await read()).board).toEqual(board);
            await expect.poll(async () => (await read()).scores).toEqual(scores);
            await expect(host.locator('#scores-bar .score-item')).toHaveCount(mode === 'team' ? 2 : 4);
            await expect(host.locator('#scores-bar .score-value')).toHaveText(scores.map(String));
            await host.evaluate(() => window.game.getBoardAnimationPromise());
            await capture(host, 'scoreboard');
            expect(errors).toEqual([]);
            console.log('FOUR_MOBILE_BROWSER', JSON.stringify({ mode, seatCount: 4, actions, scores }));
        } catch (e) {
            console.log('four-player browser diagnostics:', JSON.stringify({ errors, host: await host?.evaluate(() => ({
                active: window.game?.gameActive, phase: window.game?.roundStage?.phase,
                seat: window.game?.humanPlayerIndex, turn: window.game?.currentPlayer,
                roomActive: window.game?.currentRoomState?.gameActive, myHand: window.game?.myHand?.length,
                playable: document.querySelectorAll('#player-hand .playable').length
            })).catch(() => null) }));
            throw e;
        } finally {
            await Promise.allSettled(rooms.map(room => room.leave()));
            await context.close();
        }
    });
}
