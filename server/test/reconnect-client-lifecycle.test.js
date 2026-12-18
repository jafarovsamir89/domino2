const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../../js/network.js"), "utf8");

function loadManager(game = {}, clock = {setTimeout,clearTimeout}) {
    const listeners = {};
    const values = new Map();
    const window = {
        addEventListener(type, fn) { listeners[type] = fn; },
        localStorage: {
            getItem: (key) => values.get(key) || "",
            setItem: (key, value) => values.set(key, value),
            removeItem: (key) => values.delete(key)
        }
    };
    vm.runInNewContext(source, { window, console: { log() {}, warn() {}, error() {} }, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
    return new window.NetworkManager(game);
}

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

function room(id) {
    const callbacks = new Map();
    const sent = [];
    const leaves = [];
    return {
        roomId: id, sessionId: "local-seat", reconnectionToken: `room-${id}-next-token`,
        sent, leaves, callbacks,
        onMessage: (type, cb) => callbacks.set(type, cb),
        onStateChange: (cb) => callbacks.set("schema", cb),
        onLeave: (cb) => callbacks.set("leave", cb),
        onDrop: (cb) => callbacks.set("nativeDrop", cb),
        onReconnect: (cb) => callbacks.set("nativeReconnect", cb),
        onError: (cb) => callbacks.set("error", cb),
        send: (type, payload) => sent.push([type, payload]),
        leave: (consented) => { leaves.push(consented); }
    };
}

test("manual and automatic resume of the same seat share one handshake", async () => {
    let calls = 0;
    let ready = 0;
    const waiting = deferred();
    const next = room("return");
    const manager = loadManager({ onNetworkReconnected: () => ready++ });
    manager.client = { http: {}, reconnect: () => { calls++; return waiting.promise; } };
    const auto = manager.tryReconnect("resume-token");
    const manual = manager.resumeRoom("resume-token");
    waiting.resolve(next);
    await auto;
    assert.equal(await manual, next);
    assert.equal(calls, 1);
    assert.equal(ready, 1);
    assert.equal(manager.getStoredReconnectionToken(), next.reconnectionToken);
});

test("leaving during a handshake never reopens the old table", async () => {
    const waiting = deferred();
    const late = room("late");
    let notifications = 0;
    const manager = loadManager({ onNetworkReconnected: () => notifications++ });
    manager.client = { http: {}, reconnect: () => waiting.promise };
    const result = manager.resumeRoom("resume-token");
    const rejected = assert.rejects(result, { code: "RECONNECT_CANCELLED" });
    await Promise.resolve();
    manager.leaveRoom({ explicit: true });
    waiting.resolve(late);
    await rejected;
    assert.equal(manager.room, null);
    assert.equal(manager.getStoredReconnectionToken(), "");
    assert.equal(notifications, 0);
    assert.deepEqual(late.leaves, [false]);
});

test("late disconnect and gameplay updates from a discarded room are ignored", () => {
    let snapshots = 0;
    let disconnects = 0;
    const manager = loadManager({
        onNetworkFullState: () => snapshots++,
        onNetworkDisconnected: () => disconnects++
    });
    const previous = room("old");
    const current = room("current");
    manager.activateRoom(previous);
    manager.activateRoom(current);
    previous.callbacks.get("leave")(1006);
    previous.callbacks.get("full_state")({});
    assert.equal(manager.room, current);
    assert.equal(manager.getStoredReconnectionToken(), current.reconnectionToken);
    assert.equal(snapshots, 0);
    assert.equal(disconnects, 0);
});

test("reconnect permits sync, but not gameplay, until server sends board and matching seat", async () => {
    let snapshots = 0;
    const current = room("current");
    const manager = loadManager({ onNetworkFullState: () => snapshots++ });
    manager.client = { http: {}, reconnect: async () => current };
    await manager.resumeRoom("resume-token");
    assert.equal(manager.sendPlay(0, 1), null);
    assert.equal(manager.sendSyncRequest(), true);
    const deliver = current.callbacks.get("full_state");
    deliver({ roomId: "old", gameActive: true, playerOrder: ["local-seat"], selfHand: [] });
    deliver({ roomId: "current", gameActive: true, playerOrder: ["different-seat"], selfHand: [] });
    assert.equal(manager.sendDraw(), null);
    assert.equal(snapshots, 0);
    deliver({ roomId: "current", gameActive: true, playerOrder: ["local-seat"], selfHand: [{ a: 1, b: 3 }] });
    assert.equal(snapshots, 1);
    assert.ok(manager.sendPlay(0, 1));
    assert.deepEqual(current.sent.map(([type]) => type), ["sync_request", "play"]);
});

test("a native SDK drop releases voice only for the current room without starting it on reconnect", async () => {
    let voiceResets = 0;
    let uiUpdates = 0;
    const manager = loadManager({
        voice: { resetRoom(options) { assert.equal(options.preserveMutes, true); voiceResets++; } },
        syncVoiceUi() { uiUpdates++; }
    });
    const first = room("first-table"), second = room("second-table");
    manager.activateRoom(first);
    manager.activateRoom(second);
    first.callbacks.get("nativeDrop")(1006);
    assert.equal(voiceResets, 0);
    second.callbacks.get("nativeDrop")(1006);
    assert.equal(voiceResets, 1);
    assert.equal(uiUpdates, 1);
    second.callbacks.get("nativeReconnect")();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(voiceResets, 1);
    assert.equal(manager.room, second);
});

test("SDK reconnect waits for the JOIN acknowledgement before requesting a fresh authoritative snapshot", async () => {
    const current = room("target");
    let notifications = 0;
    let snapshots = 0;
    const manager = loadManager({
        onNetworkReconnected() { notifications++; manager.sendSyncRequest(); },
        onNetworkFullState() { snapshots++; }
    });
    manager.activateRoom(current);
    current.callbacks.get("nativeReconnect")();
    assert.equal(notifications, 0);
    assert.equal(manager.sendPlay(0, 1), null);
    current.reconnectionToken = "next-sdk-token";
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(notifications, 1);
    assert.equal(manager.getStoredReconnectionToken(), "next-sdk-token");
    assert.deepEqual(current.sent.map(([type]) => type), ["sync_request"]);
    current.callbacks.get("full_state")({ roomId: "other", gameActive: false, playerOrder: ["local-seat"], selfHand: [] });
    assert.equal(snapshots, 0);
    current.callbacks.get("full_state")({ roomId: "target", gameActive: false, matchOver: true, playerOrder: ["local-seat"], selfHand: [] });
    assert.equal(snapshots, 1);
});

test("a terminal result stays authoritative over late schema state for the same room", () => {
    let schemaUpdates = 0;
    let snapshots = 0;
    const manager = loadManager({
        onNetworkStateUpdate: () => schemaUpdates++,
        onNetworkFullState: () => snapshots++
    });
    const current = room("target");
    manager.activateRoom(current);
    const callbacks = current.callbacks;
    callbacks.get("schema")({ gameActive: true });
    const result = { roomId: "target", playerOrder: ["local-seat"], gameActive: false, matchOver: true,
        gameOverReason: "completed", gameOverWinnerIndex: 0 };
    current.roomCode = "SAME";
    callbacks.get("full_state")(result);
    callbacks.get("schema")({ gameActive: true, matchOver: false });
    callbacks.get("full_state")({ gameActive: true, matchOver: false });
    callbacks.get("full_state")(result);
    assert.equal(schemaUpdates, 1);
    assert.equal(snapshots, 2);
    const next = room("new-table");
    next.roomCode = current.roomCode;
    manager.activateRoom(next);
    next.callbacks.get("schema")({ gameActive: true });
    assert.equal(schemaUpdates, 2);
});

test("a native reconnect callback already queued for an old room does not touch the new room", async () => {
    const first = room("first"), second = room("second");
    let notifications = 0;
    const manager = loadManager({ onNetworkReconnected() { notifications++; } });
    manager.activateRoom(first);
    first.callbacks.get("nativeReconnect")();
    manager.activateRoom(second);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(notifications, 0);
    assert.equal(manager.getStoredReconnectionToken(), second.reconnectionToken);
    assert.equal(manager.awaitingReconnectState, false);
});

test("expired transport uses the existing snapshot-restore path exactly once", async () => {
    const waiting = deferred();
    let restoreCalls = 0;
    const manager = loadManager();
    manager.client = { http: {}, reconnect: async () => { throw Object.assign(new Error("seat reservation expired"), { code: 524 }); } };
    manager.restoreRoomFromSnapshot = (_snapshot, token) => {
        assert.equal(token, "");
        restoreCalls++;
        return waiting.promise;
    };
    const first = manager.resumeRoom("old-token", {});
    const second = manager.resumeRoom("old-token", {});
    waiting.resolve({ roomId: "restored" });
    assert.equal((await first).roomId, "restored");
    assert.equal((await second).roomId, "restored");
    assert.equal(restoreCalls, 1);
    assert.equal(manager.reconnectInProgress, false);
});

test("packaged web app includes the same reconnect logic", () => {
    assert.equal(fs.readFileSync(path.join(__dirname, "../../www/js/network.js"), "utf8"), source);
});

function provisionalFixture({ replay = false, clock } = {}) {
    const next = room("target"), receipt = {
        roomId: next.roomId, gameMode: "classic101",
        players: [{sessionId: next.sessionId, isConnected: true, isBot: false}]
    };
    const seen = [], ready = [], errors = [];
    const channels = new Map(), signals = new Map();
    next.connection = {isOpen: true};
    next.reconnection = {enabled: true};
    next.onMessage = (type, fn) => {
        let set = channels.get(type);
        if (!set) { set = new Set(); channels.set(type, set); }
        set.add(fn);
        if (replay && type === "room_state") { replay = false; fn(receipt); }
        return () => set.delete(fn);
    };
    for (const k of ["onLeave","onError"]) {
        const set = new Set();signals.set(k,set);
        next[k] = fn => { set.add(fn); };
        next[k].remove = fn => set.delete(fn);
    }
    const manager = loadManager({onRoomStateUpdate: s=>seen.push(s)}, clock);
    manager.client = {http:{}, joinById: async () => next};
    manager.buildJoinOptions = options => options;
    manager.resolveRoomId = async () => next.roomId;
    manager.setStoredReconnectionToken("previous-table");
    const run = () => manager.connect("join", id=>ready.push(id), msg=>errors.push(msg),"ABCD",
        {gameMode:"classic101", expectedRoomId:"target"});
    return {next,manager,run,channels,signals,seen,ready,errors};
}

test("provisional join captures a server receipt replayed during listener registration", async () => {
    const f = provisionalFixture({replay:true});
    await f.run();
    assert.deepEqual(f.ready,["target"]);assert.deepEqual(f.errors,[]);
    assert.equal(f.manager.getStoredReconnectionToken(),f.next.reconnectionToken);
    assert.equal(f.seen.length,1);assert.equal(f.manager.room,f.next);
    assert.equal(f.next.reconnection.enabled,true);
    assert.equal(f.channels.get("room_state").size,1); // only the live game listener remains
});

test("provisional join times out after retry, without claiming a seat, leaking listeners or erasing the previous token", async () => {
    const f = provisionalFixture({clock:{setTimeout:(fn,ms)=>setTimeout(fn, ms===9000 ? 20 : ms===1500 ? 4 : ms),clearTimeout}});
    await f.run();
    assert.deepEqual(f.ready,[]);assert.equal(f.errors.length,1);assert.equal(f.manager.room,null);
    assert.equal(f.manager.getStoredReconnectionToken(),"previous-table");
    assert.deepEqual(f.next.leaves,[false]);assert.equal(f.next.reconnection.enabled,false);
    assert.deepEqual(f.next.sent.map(([event])=>event),["sync_request","sync_request"]);
    assert.equal(f.manager._cancelSeatWait,null);
    assert([...f.channels.values(),...f.signals.values()].every(set=>set.size===0));
});

test("closing the join flow before the SDK returns cannot open the late table", async () => {
    const f = provisionalFixture();
    const started=deferred(), socket=deferred();
    f.manager.client.joinById=()=>{ started.resolve();return socket.promise; };
    const run=f.run();
    await started.promise;
    f.manager.cancelPendingRoomJoin();
    socket.resolve(f.next);
    await run;
    assert.deepEqual(f.ready,[]);assert.equal(f.errors.length,1);assert.equal(f.manager.room,null);
    assert.equal(f.manager.getStoredReconnectionToken(),"previous-table");
    assert.deepEqual(f.next.leaves,[false]);assert.equal(f.next.sent.length,0);
});

test("a disposed casual seat is terminal without calling the ranked restore path", async () => {
    const manager = loadManager();
    const snapshot = { casualBotTable: true, roomId: "test-casual", roomCode: "QACD", sessionId: "seat" };
    let rankedRestores = 0;
    manager.client = { http: {}, reconnect: async () => {
        throw Object.assign(new Error('room "test-casual" has been disposed.'), { code: 522 });
    } };
    manager.restoreRoomFromSnapshot = async () => { rankedRestores++; return null; };
    await assert.rejects(manager.resumeRoom("test-casual:reconnect", snapshot), error => {
        assert.equal(error.code, "CASUAL_SESSION_UNAVAILABLE");
        assert.equal(manager.isResumeFailureTerminal(error, snapshot), true);
        return true;
    });
    assert.equal(rankedRestores, 0);
});

test("a temporary network failure keeps the casual seat but never uses ranked restore", async () => {
    const manager = loadManager();
    const snapshot = { casualBotTable: true, roomId: "test-casual", roomCode: "QACD", sessionId: "seat" };
    const temporary = new Error("Gateway timeout");
    temporary.code = 524;
    let rankedRestores = 0;
    manager.client = { http: {}, reconnect: async () => { throw temporary; } };
    manager.restoreRoomFromSnapshot = async () => { rankedRestores++; return null; };
    await assert.rejects(manager.resumeRoom("test-casual:reconnect", snapshot), error => {
        assert.equal(error, temporary);
        assert.equal(manager.isResumeFailureTerminal(error, snapshot), false);
        return true;
    });
    assert.equal(rankedRestores, 0);
});
