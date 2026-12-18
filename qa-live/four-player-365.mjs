import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import http from 'node:http';
import { setTimeout as pause } from 'node:timers/promises';
import { Client } from '@colyseus/sdk';

const root = new URL('../', import.meta.url);
const runs = [['team', 36521], ['team', 36522], ['ffa', 36523], ['ffa', 36524]];
const tileId = ({ a, b }) => `${a}-${b}`;
const names = ['Adil', 'Nigar', 'Leyla', 'Murad'];
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;

async function until(fn, label, ms = 8000) {
    const untilAt = Date.now() + ms;
    do {
        const value = await fn();
        if (value) return value;
        await pause(35);
    } while (Date.now() < untilAt);
    throw Error(`Timed out: ${label}`);
}

function sync(room) {
    return new Promise((resolve, reject) => {
        const cancel = room.onMessage('full_state', payload => {
            cancel();
            clearTimeout(timer);
            resolve(payload);
        });
        const timer = setTimeout(() => { cancel(); reject(Error('full_state missing')); }, 4000);
        room.send('sync_request');
    });
}

function act(room, action, payload, actorIndex) {
    return new Promise((resolve, reject) => {
        const finish = result => { clearTimeout(timer); ack(); delta(); resolve(result); };
        const ack = room.onMessage('action_ack', reply => {
            if (reply.actionId === payload.actionId) finish(reply);
        });
        const delta = room.onMessage('game_delta', reply => {
            if (reply.isFinalMove && reply.action === action && reply.actorIndex === actorIndex &&
                reply.turnVersion > payload.turnVersion) finish({ accepted: true });
        });
        const timer = setTimeout(() => {
            ack(); delta();
            reject(Error(`${payload.actionId}: no acknowledgement`));
        }, 5000);
        room.send(action, payload);
    });
}

async function listen(server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
}

async function run(roomMode, seed) {
    const started = Date.now();
    const team = roomMode === 'team';
    const receipts = [];
    const secret = randomBytes(32).toString('hex');
    const api = http.createServer(async (req, res) => {
        const isMatch = req.method === 'POST' && req.url === '/api/platform/matches';
        try {
            if (isMatch) {
                assert.ok(req.headers.authorization);
                let body = '';
                for await (const bytes of req) body += bytes;
                const { proof, ...record } = JSON.parse(body);
                assert.equal(record.integrityScope, 'platform.match');
                assert.equal(proof, createHmac('sha256', secret).update(JSON.stringify(canonical(record))).digest('base64url'));
                receipts.push(record);
            }
            const ok = isMatch || req.url === '/api/health';
            res.writeHead(ok ? 200 : 404, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok }));
        } catch {
            res.writeHead(400).end();
        }
    });
    const apiPort = await listen(api);
    const probe = http.createServer();
    const port = await listen(probe);
    const endpoint = `http://127.0.0.1:${port}`;
    await new Promise(resolve => probe.close(resolve));
    const child = spawn(process.execPath, ['--require', './qa-live/loopback-only.cjs',
        '--require', './qa-live/seeded-shuffle.cjs', 'server/index.js'], {
        cwd: root,
        env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test',
            PORT: String(port), DOMINO_MATCH_TEST_SEED: String(seed),
            PLATFORM_API_URL: `http://127.0.0.1:${apiPort}`, BETTER_AUTH_SECRET: secret,
            DOMINO_DEBUG_LOGS: 'false', SENTRY_DSN: '', REDIS_URI: '' },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let logs = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { logs = (logs + chunk).slice(-4700); });
    const rooms = [];
    const events = [];
    const counts = { stoneBySeat: [0, 0, 0, 0], plays: 0, gosha: 0, goshaBySize: {}, goshaScores: [], passes: 0, draws: 0, scoreOn365: null, rejected: {} };
    const deals = [];
    const hash = createHash('sha256');
    let lastDeal = 0;
    try {
        await until(async () => {
            if (child.exitCode != null) throw Error(`Server exited ${child.exitCode}`);
            try { return (await fetch(endpoint + '/health', { redirect: 'error' })).ok; } catch { return false; }
        }, 'isolated game server healthy');
        const options = { roomMode, isTeamMode: team, gameMode: 'telefon', playerCount: 4,
            aiCount: 0, stakeKey: 'free', roomVisibility: 'closed', instantWinEnabled: false };
        for (let i = 0; i < 4; i++) {
            const client = new Client(endpoint);
            const claim = Buffer.from(JSON.stringify({ userId: `qa-${seed}-${i}`, playerId: `qa-player-${seed}-${i}`,
                displayName: names[i], role: 'player', expiresAt: Date.now() + 15 * 60000 })).toString('base64url');
            client.http.authToken = claim + '.' + createHmac('sha256', secret).update(claim).digest('base64url');
            const input = { ...options, name: names[i] };
            const room = i === 0 ? await client.create('domino', input) : await client.joinById(rooms[0].roomId, input);
            rooms.push(room);
            const info = { end: null, gameDeltas: [] };
            events.push(info);
            room.onMessage('*', () => {});
            room.onMessage('round_end', payload => {
                if (payload?.isMatchOver) info.end = payload;
            });
            room.onMessage('deal_end', payload => {
                if (i === 0) deals.push({ finishedAt: Date.now(), fish: payload.fish, winner: payload.winnerIndex, bonus: payload.bonus });
            });
            room.onMessage('game_delta', payload => {
                if (i !== 0) return;
                info.gameDeltas.push([payload.action, payload.actorIndex, payload.scoreDelta, payload.boardDelta]);
                if (payload.action === 'gosha') {
                    const size = payload.boardDelta.placements.length;
                    assert.ok(size >= 2 && size <= 4, 'actual Qoşa places 2–4 stones');
                    counts.goshaBySize[size] = (counts.goshaBySize[size] || 0) + 1;
                    counts.goshaScores.push(payload.scoreDelta);
                    assert.ok(payload.scoreDelta > 0 && payload.scoreDelta % 5 === 0);
                    counts.stoneBySeat[payload.actorIndex] += size;
                }
            });
            if (team && i > 0) room.send('choose_seat', { seatIndex: i });
        }

        const initial = await until(async () => {
            const state = await sync(rooms[0]);
            return state.gameActive && state;
        }, 'all four seats auto-start');
        assert.equal(initial.isTeamMode, team);
        assert.equal(initial.playerCount, 4);
        assert.equal(initial.deal, 1);
        assert.equal(initial.stakeKey, 'free');
        assert.deepEqual(initial.players.map(p => p.score), [0, 0, 0, 0]);
        assert.deepEqual(initial.playerOrder, rooms.map(r => r.sessionId));
        assert.deepEqual(initial.players.map(p => p.seatIndex), [0, 1, 2, 3]);
        assert.ok(initial.players.every(p => p.isConnected && !p.isBot && p.handCount === 7));
        console.log(`${roomMode} seed ${seed}: four seats ready; zero start scores`);
        let serial = 0;
        while (!events.every(e => e.end) && Date.now() - started < 180000 && serial < 1400) {
            const state = await sync(rooms[0]);
            if (!state.gameActive) {
                // Verify one natural inter-deal pause. For later deals, use the actual player's Next action.
                const last = deals.at(-1);
                if (deals.length > 1 && last?.pausedMs === undefined && Date.now() - (last?.finishedAt || 0) >= 1500)
                    rooms[0].send('next_deal');
                await pause(60);
                continue;
            }
            if (state.lastMoveRevealPending) { await pause(35); continue; }
            if (state.deal !== lastDeal) {
                if (lastDeal) {
                    assert.equal(state.deal, lastDeal + 1);
                    deals.at(-1).pausedMs = Date.now() - deals.at(-1).finishedAt;
                }
                const privateStates = await Promise.all(rooms.map(sync));
                for (const p of privateStates) {
                    assert.equal(p.deal, state.deal);
                    assert.equal(p.selfHand.length, 7);
                    assert.equal(p.board.nodes.length, 0);
                }
                const tiles = privateStates.flatMap(p => p.selfHand.map(tileId));
                assert.equal(new Set(tiles).size, 28, 'fresh four private hands contain the full double-six set');
                hash.update(JSON.stringify(tiles));
                lastDeal = state.deal;
            }
            const seat = state.currentPlayerIndex;
            const own = seat === 0 ? state : await sync(rooms[seat]);
            assert.equal(own.turnVersion, state.turnVersion);
            assert.equal(own.currentPlayerIndex, seat);
            assert.deepEqual(own.board, state.board);
            assert.equal(own.boneyardCount, 0);
            const board = state.board.nodes.map(n => tileId(n.tile));
            assert.equal(new Set(board).size, board.length);
            assert.ok(own.selfHand.every(t => !board.includes(tileId(t))));
            assert.equal(own.players.reduce((n, p) => n + p.handCount, 0) + board.length, 28, 'conserve all stones');
            const score = team ? state.teamScores : state.players.map(p => p.score);
            assert.ok(score.every(n => n >= 0 && n % 5 === 0), 'nonnegative Telefon scores in multiples of five');
            if (team) assert.deepEqual(score, [state.players[0].score + state.players[2].score, state.players[1].score + state.players[3].score]);
            if (Math.max(...score) >= 365 && counts.scoreOn365 === null) counts.scoreOn365 = score;
            const combo = own.turnInfo?.goshaCombo;
            const moves = own.turnInfo?.validMoves || [];
            const choice = moves.length ? moves[(Math.imul(serial + 1, 2654435761) >>> 0) % moves.length] : null;
            const action = combo ? 'gosha' : choice ? 'play' : 'pass';
            const ack = await act(rooms[seat], action, {
                ...(action === 'play' ? choice : {}),
                actionId: `qa365-${seed}-${++serial}`, turnVersion: own.turnVersion,
            }, seat);
            if (!ack.accepted) {
                counts.rejected[ack.reason] = (counts.rejected[ack.reason] || 0) + 1;
                assert.ok(['turn_advancing', 'result_reveal_pending', 'game_inactive', 'stale_turn'].includes(ack.reason),
                    `Legal action ${action} rejected: ${ack.reason}`);
                await pause(100);
                continue;
            }
            if (action === 'play') { counts.plays++; counts.stoneBySeat[seat]++; }
            else if (action === 'gosha') {
                counts.gosha++;
                const placed = await until(() => {
                    const updates = events[0].gameDeltas.filter(d => d[0] === 'gosha');
                    return updates.length === counts.gosha && updates.at(-1);
                }, 'host observed the remote Qoşa delta');
                assert.equal(placed?.[1], seat, 'owner is the seat taking the Qoşa turn');
                const newStones = placed[3].placements.map(p => tileId(p.tile));
                assert.equal(newStones.length, combo.matches.length, 'a single commit contains the offered stones');
                const snapshots = await Promise.all(rooms.map(sync));
                const reference = snapshots[0];
                for (const [i, next] of snapshots.entries()) {
                    assert.deepEqual(next.board, reference.board, 'all four clients confirm the same Qoşa board');
                    assert.deepEqual(next.teamScores, reference.teamScores);
                    assert.deepEqual(next.players.map(p => p.score), reference.players.map(p => p.score));
                    assert.equal(next.board.nodes.length, board.length + newStones.length);
                    assert.ok(newStones.every(id => next.board.nodes.some(n => tileId(n.tile) === id)));
                    assert.equal(next.selfHand.length, state.players[i].handCount - (i === seat ? newStones.length : 0));
                    if (!reference.finishInfo) assert.equal(next.players[seat].score - own.players[seat].score, placed[2]);
                }
            }
            else counts.passes++;
        }

        const end = events[0].end;
        assert.ok(end && events.every(e => e.end), `all clients must receive the final result after ${lastDeal} deals; ${JSON.stringify(counts)}`);
        assert.ok(events.every(e => JSON.stringify(e.end) === JSON.stringify(end)), 'same final scores and winner to all four seats');
        assert.equal(end.isInstantWin, false, 'fast 35-point win must be off for the 365 test');
        assert.equal(end.isTeamMode, team);
        assert.equal(end.matchRound, 1);
        assert.equal(counts.gosha, Object.values(counts.goshaBySize).reduce((a, b) => a + b, 0));
        assert.ok(counts.stoneBySeat.every(n => n > 0), 'all four seats actually played');
        assert.ok(counts.passes > 0);
        assert.ok(deals.length > 0 && deals[0].pausedMs >= 4750, 'first deal auto-resumed after its built-in pause');
        const scores = team ? end.teamScores : end.players.map(p => p.score);
        assert.ok(Math.max(...scores) >= 365, 'normal play reached the 365 point threshold');
        const winner = team ? end.winnerIndex % 2 : end.winnerIndex;
        assert.equal(scores[winner], Math.max(...scores));
        const finalSnapshots = await Promise.all(rooms.map(sync));
        for (const snapshot of finalSnapshots) {
            assert.equal(snapshot.matchOver, true, 'final full_state restores terminal match');
            assert.equal(snapshot.gameActive, false);
            assert.equal(snapshot.gameOverReason, 'completed');
            assert.equal(snapshot.gameOverWinnerIndex, end.winnerIndex);
            assert.deepEqual(snapshot.turnInfo, { validMoves: [], goshaCombo: null });
            assert.deepEqual(snapshot.board, finalSnapshots[0].board);
            assert.deepEqual(snapshot.teamScores, end.teamScores);
            assert.deepEqual(snapshot.players.map(p => p.score), end.players.map(p => p.score));
        }
        assert.deepEqual(end.players.flatMap((p,i) => p.isWinner ? [i] : []), team ? [winner, winner + 2] : [winner]);

        await until(() => receipts.length, 'game server emitted signed match receipt');
        assert.equal(receipts.length, 1);
        assert.equal(receipts[0].gameMode, 'telefon');
        assert.equal(receipts[0].mode, roomMode);
        assert.equal(receipts[0].winnerKey, team ? `team:${winner}` : `player:${winner}`);
        assert.deepEqual(receipts[0].participants.map(p => p.points), team ? [scores[0], scores[1], scores[0], scores[1]] : scores);

        const result = { mode: roomMode, seed, scores, winner, winningSeats: team ? [winner + 1, winner + 3] : [winner + 1],
            deals: lastDeal, finishedDealsBeforeMatch: deals.length, fishDealsBeforeMatch: deals.filter(d => d.fish).length,
            autoPauseMs: deals[0].pausedMs, nextPauseMs: deals.slice(1).map(d => d.pausedMs),
            counts, totalStones: counts.stoneBySeat.reduce((a, b) => a + b, 0), receipt: 'signed',
            elapsedMs: Date.now() - started, sequenceSha256: hash.update(JSON.stringify(events[0].gameDeltas)).digest('hex') };
        console.log('FOUR_PLAYER_365', JSON.stringify(result));
        return result;
    } catch (error) {
        console.error(`${roomMode}/${seed} after deal ${lastDeal} ${JSON.stringify(counts)}\n${logs}`);
        throw error;
    } finally {
        await Promise.allSettled(rooms.map(room => room.connection?.isOpen
            ? Promise.race([room.leave(), pause(750)]) : null));
        child.kill('SIGTERM');
        api.close();
    }
}

const results = await Promise.allSettled(runs.map(([mode, seed]) => run(mode, seed)));
for (const r of results) if (r.status === 'rejected') console.error(r.reason);
assert.ok(results.every(r => r.status === 'fulfilled'), 'all four actual 365 matches must finish');
