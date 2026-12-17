const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../../js/network.js"), "utf8");

function loadManager(game = {}) {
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
    vm.runInNewContext(source, { window, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout });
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
