import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import http from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Client } from "@colyseus/sdk";

const external = Boolean(process.env.DOMINO_LOOPBACK_GAME);
const secret = randomBytes(32).toString("hex");
const fixtureRequests = [];
const loopback = (value, label) => {
    const url = new URL(value);
    assert.equal(url.protocol, "http:", `${label} must use local HTTP`);
    assert.equal(url.hostname, "127.0.0.1", `${label} must be 127.0.0.1`);
    assert.ok(!url.username && !url.password && !url.search && !url.hash, `${label} must be a bare origin/path`);
    return url.href.replace(/\/$/, "");
};
let fixture, server, endpoint, api, origin;
let serverLogs = "";
if (external) {
    endpoint = loopback(process.env.DOMINO_LOOPBACK_GAME, "Game URL");
    api = loopback(process.env.DOMINO_LOOPBACK_API, "API URL");
    origin = loopback(process.env.DOMINO_LOOPBACK_WEB, "Web origin");
    assert.ok(process.env.DOMINO_SESSION_A && process.env.DOMINO_SESSION_B, "two transient loopback test sessions required");
} else {
    fixture = http.createServer((req, res) => {
        let body = "";
        req.on("data", bytes => { body += bytes; });
        req.on("end", () => {
            fixtureRequests.push({ method: req.method, path: req.url, signaturePresent: Boolean(req.headers.authorization), bytes: Buffer.byteLength(body) });
            const known = req.url === "/api/health" || (req.method === "POST" && req.url === "/api/platform/matches");
            res.writeHead(known ? 200 : 404, { "content-type": "application/json" });
            res.end(JSON.stringify({ ok: known }));
        });
    });
    fixture.listen(0, "127.0.0.1");
    await once(fixture, "listening");
    const probe = http.createServer();
    probe.listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    endpoint = `http://127.0.0.1:${port}`;

    const root = fileURLToPath(new URL("../", import.meta.url));
    server = spawn(process.execPath, ["--require", "./qa-live/loopback-only.cjs", "server/index.js"], {
        cwd: root,
        env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "test", PORT: String(port),
            PLATFORM_API_URL: `http://127.0.0.1:${fixture.address().port}`,
            BETTER_AUTH_SECRET: secret, DOMINO_DEBUG_LOGS: "false", SENTRY_DSN: "" },
        stdio: ["ignore", "pipe", "pipe"]
    });
    for (const stream of [server.stdout, server.stderr]) stream.on("data", text => { serverLogs = (serverLogs + text).slice(-8000); });
}

async function getRealToken(mode, session) {
    const response = await fetch(`${api}/platform/game-token?mode=${encodeURIComponent(mode)}`, {
        headers: { Origin: origin, Authorization: `Bearer ${session}` },
        redirect: "error"
    });
    assert.equal(response.status, 200, "local Nest token endpoint");
    const data = await response.json();
    assert.ok(data.token && data.player?.id, "received gameplay token for real local player");
    return data;
}

function token(name) {
    const u = `local-fixture-${name}`;
    const claims = Buffer.from(JSON.stringify({ userId: `${u}-user`, playerId: `${u}-player`, displayName: name, role: "player", expiresAt: Date.now() + 15 * 60 * 1000 })).toString("base64url");
    return `${claims}.${createHmac("sha256", secret).update(claims).digest("base64url")}`;
}

async function safeLeave(room) {
    if (!room?.connection?.isOpen) return;
    await Promise.race([room.leave().catch(() => {}), delay(1500)]);
}

function waitForMessage(room, type, predicate = () => true, timeout = 5000) {
    return new Promise((resolve, reject) => {
        const off = room.onMessage(type, payload => {
            if (!predicate(payload)) return;
            clearTimeout(timer); off(); resolve(payload);
        });
        const timer = setTimeout(() => {
            off(); reject(new Error(`Timed out: ${type}`));
        }, timeout);
    });
}

function waitForAction(room, actionId, actor, turn, action) {
    return new Promise((resolve, reject) => {
        const offs = [];
        const finish = (reply) => { clearTimeout(timer); offs.forEach(off => off()); resolve(reply); };
        offs.push(room.onMessage("action_ack", reply => {
            if (reply.actionId === actionId) finish(reply);
        }));
        offs.push(room.onMessage("game_delta", delta => {
            // The match service publishes final board delta + result, not a separate successful acknowledgement.
            if (delta.isFinalMove && delta.action === action && delta.actorIndex === actor && Number(delta.turnVersion) > turn) {
                finish({ accepted:true, finalDelta:true });
            }
        }));
        const timer = setTimeout(() => { offs.forEach(off => off()); reject(new Error(`Timed out confirming ${action} ${actionId} (v${turn})`)); }, 4500);
    });
}

async function waitUntil(check, label, timeout = 7000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
        if (await check()) return;
        await delay(90);
    }
    throw new Error(`Timed out: ${label}`);
}

function watch(room) {
    const data = { end: null, deals: 0 };
    room.onMessage("*", () => {});
    room.onMessage("deal_end", () => data.deals++);
    room.onMessage("round_end", payload => { if (payload?.isMatchOver) data.end = payload; });
    return data;
}

async function sync(room, predicate) {
    const result = waitForMessage(room, "full_state", predicate);
    room.send("sync_request");
    return result;
}

async function playPair(mode) {
    const names = ["Adil", "Nigar"];
    const localUsers = external
        ? await Promise.all([process.env.DOMINO_SESSION_A, process.env.DOMINO_SESSION_B].map(s => getRealToken(mode, s)))
        : names.map(name => ({ token: token(`${mode}-${name}`) }));
    const clients = localUsers.map(user => {
        const client = new Client(endpoint);
        client.http.authToken = user.token;
        return client;
    });
    const priorRequests = fixtureRequests.length;
    const stakeKey = external ? (process.env.DOMINO_FIXTURE_STAKE || "free") : "free";
    if (!["free", "stake_200"].includes(stakeKey)) throw new Error("Only free or synthetic 200-coin loopback tests are supported");
    const options = { playerCount: 2, aiCount: 0, isTeamMode: false, gameMode: mode, roomVisibility: "closed", stakeKey };
    console.log(`${mode}: starting room`);
    const rooms = [await clients[0].create("domino", options)];
    console.log(`${mode}: room created`);
    const states = [watch(rooms[0])];
    try {
        const codeResult = await (await fetch(`${endpoint}/room-code/${rooms[0].roomId}`)).json();
        assert.match(codeResult.roomCode, /^[A-Z2-9]{4}$/);
        const inviteResult = await (await fetch(`${endpoint}/room-id/${codeResult.roomCode}`)).json();
        assert.equal(inviteResult.roomId, rooms[0].roomId, "share code resolves to correct private game");
        rooms.push(await clients[1].joinById(inviteResult.roomId, options));
        states.push(watch(rooms[1]));
        console.log(`${mode}: both joined`);
        await waitUntil(() => rooms.every(r => r.state?.gameActive), "both clients see automatic ready/start");

        const before = await sync(rooms[1], s => s.gameActive);
        console.log(`${mode}: got authoritative snapshot, simulating transient link loss`);
        const originalSeat = rooms[1].sessionId;
        const reconnectToken = rooms[1].reconnectionToken;
        rooms[1].reconnection.enabled = false; // Test explicit reconnect over the normal SDK API.
        const detached = new Promise(resolve => rooms[1].onLeave(resolve));
        rooms[1].connection.close(4010);
        await Promise.race([detached, delay(3000).then(() => { throw new Error("Local transport did not close"); })]);
        await waitUntil(async () => (await sync(rooms[0])).players?.find(row => row.sessionId === originalSeat)?.isConnected === false, "the other client sees link loss");
        const reconnectAt = Date.now();
        rooms[1] = await clients[1].reconnect(reconnectToken);
        states[1] = watch(rooms[1]);
        const restored = await sync(rooms[1], s => s.gameActive);
        assert.equal(rooms[1].sessionId, originalSeat);
        assert.equal(restored.roomId, before.roomId);
        assert.deepEqual(restored.selfHand, before.selfHand);
        assert.deepEqual(restored.board, before.board);
        assert.deepEqual(restored.playerOrder, before.playerOrder);
        assert.equal(restored.currentPlayerIndex, before.currentPlayerIndex);
        await waitUntil(async () => (await sync(rooms[0])).players?.find(row => row.sessionId === originalSeat)?.isConnected === true, "the other client sees restored seat");
        console.log(`${mode}: private invite/ready, restored same seat+hand+board+turn in ${Date.now()-reconnectAt}ms`);

        const counts = { play: [0, 0], draw: 0, pass: 0 };
        const started = Date.now();
        let n = 0;
        let pausedUntil = 0;
        while (!states.every(data => data.end) && Date.now() - started < 240000 && n < 850) {
            const snapshot = await sync(rooms[0]);
            if (!snapshot.gameActive) {
                if (Date.now() > pausedUntil && states[0].deals > 0) {
                    rooms[0].send("next_deal");
                    pausedUntil = Date.now() + 1600;
                }
                await delay(140);
                continue;
            }
            const actorId = snapshot.playerOrder[snapshot.currentPlayerIndex];
            const i = rooms.findIndex(r => r.sessionId === actorId);
            assert.ok(i >= 0, "active turn belongs to current two seats");
            const own = i === 0 ? snapshot : await sync(rooms[i]);
            if (!own.gameActive || own.playerOrder[own.currentPlayerIndex] !== actorId || own.turnVersion !== snapshot.turnVersion) continue;
            const move = own.turnInfo?.validMoves?.[0];
            const action = move ? "play" : own.boneyardCount ? "draw" : "pass";
            const actionId = `local-match-${mode}-${++n}`;
            const ack = waitForAction(rooms[i], actionId, own.currentPlayerIndex, own.turnVersion, action);
            rooms[i].send(action, { ...(move || {}), actionId, turnVersion: own.turnVersion });
            const reply = await ack;
            if (!reply.accepted) {
                if (!["turn_advancing", "stale_turn", "result_reveal_pending", "game_inactive"].includes(reply.reason)) {
                    throw new Error(`${mode} legal action rejected: ${action} / ${reply.reason}`);
                }
                await delay(180);
                continue;
            }
            if (action === "play") counts.play[i]++;
            else counts[action]++;
            if (external && stakeKey === "stake_200" && process.env.DOMINO_FIXTURE_FORFEIT === "1"
                && counts.play.every(value => value >= 3)) {
                rooms[1].send("explicit_leave", { reason: "menu", ts: Date.now() });
                await delay(100);
                await rooms[1].leave(true);
                await waitUntil(async () => {
                    const remaining = await sync(rooms[0]);
                    return remaining.matchOver === true || remaining.gameOverReason === "disconnect";
                }, "remaining player receives the forfeit outcome");
                console.log(JSON.stringify({ mode, result: "completed", finish: "forfeit", room: before.roomId,
                    counts, winnerIndex: restored.playerOrder.indexOf(rooms[0].sessionId),
                    localPlayerIds: restored.playerOrder.map(id => localUsers[rooms.findIndex(room => room.sessionId === id)].player.id) }));
                return;
            }
            await delay(140);
        }
        assert.ok(counts.play.every(value => value > 0), "both seats accepted real legal moves");
        assert.ok(states.every(data => data.end), `${mode}: match completion not observed after ${n} actions (${JSON.stringify(counts)})`);
        assert.equal(states[0].end.winnerIndex, states[1].end.winnerIndex, "both clients agree on winner");
        if (!external) {
            await waitUntil(() => fixtureRequests.slice(priorRequests).some(r => r.method === "POST" && r.path === "/api/platform/matches"), "local match recording request");
        }
        console.log(JSON.stringify({ mode, result:"completed", room: before.roomId, counts, deals: states[0].deals,
            winnerIndex: states[0].end.winnerIndex, localPlayerIds: external ? localUsers.map(u => u.player.id) : undefined }));
        const replayOptions = { ...options, stakeKey: "free" };
        const replayRooms = [await clients[0].create("domino", replayOptions)];
        watch(replayRooms[0]);
        try {
            replayRooms.push(await clients[1].joinById(replayRooms[0].roomId, replayOptions));
            watch(replayRooms[1]);
            await waitUntil(() => replayRooms.every(r => r.state?.gameActive), "new match starts");
            const replay = await sync(replayRooms[1], s => s.gameActive);
            assert.notEqual(replay.roomId, before.roomId);
            assert.equal(replay.deal, 1);
            assert.ok(replay.players.every(row => row.score === 0), "fresh score at new match");
            console.log(`${mode}: new table plays again; fresh deal and scores (not same-room rematch UI)`);
        } finally { await Promise.allSettled(replayRooms.map(safeLeave)); }
    } finally {
        await Promise.allSettled(rooms.map(safeLeave));
    }
}

try {
    await waitUntil(async () => {
        try { return (await fetch(`${endpoint}/health`)).ok; } catch { return false; }
    }, "game server health");
    console.log("Local server healthy");
    for (const mode of process.argv.length > 2 ? process.argv.slice(2) : ["classic101", "telefon"]) await playPair(mode);
    if (!external) console.log("Fixture platform requests:", JSON.stringify(fixtureRequests));
} catch (error) {
    console.error(error);
    console.error(serverLogs);
    process.exitCode = 1;
} finally {
    server?.kill("SIGTERM");
    fixture?.close();
}
