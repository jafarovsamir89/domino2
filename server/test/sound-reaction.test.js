const test = require("node:test");
const assert = require("node:assert/strict");

process.env.DOMINO_SERVER_SECRET ||= "sound-reaction-disposable-test-key-aaa";
process.env.BETTER_AUTH_SECRET ||= process.env.DOMINO_SERVER_SECRET;
const DominoRoom = require("../DominoRoom");

function roomFixture() {
    const room = new DominoRoom();
    const events = [];
    function addPeer(id, seat, options = {}) {
        const peer = { sessionId: id, send: (topic, data) => events.push({ to: id, topic, ...data }) };
        room.clients.push(peer);
        room.state.players.set(id, { seatIndex: seat, isConnected: true, ...options });
        room.state.playerOrder.push(id);
        return peer;
    }
    room.totalPlayers = 4;
    room.state = { gameActive: true, players: new Map(), playerOrder: [] };
    room.pendingDisconnects = new Map();
    return { room, addPeer, events };
}

test("predefined sound reaches connected human seats with its authoritative origin, not sender", () => {
    const { room, addPeer, events } = roomFixture();
    const alice = addPeer("alice", 0);
    addPeer("bob", 1);
    addPeer("carol", 2);
    addPeer("bot", 3, { isBot: true });
    addPeer("spectator", -1);
    room.handleSoundReaction(alice, { id: "wow" });
    assert.deepEqual(events, ["bob", "carol"].map((to) => ({ to, topic: "reaction:played", id: "wow", seat: 0, sequence: 1 })));
});

test("sound is inactive in the lobby and requires a connected room member", () => {
    const { room, addPeer, events } = roomFixture();
    const alice = addPeer("alice", 0);
    const bob = addPeer("bob", 1);
    room.state.gameActive = false;
    room.handleSoundReaction(alice, { id: "wow" });
    room.state.gameActive = true;
    room.handleSoundReaction({ sessionId: "alice" }, { id: "wow" });
    room.pendingDisconnects.set("bob", {});
    room.handleSoundReaction(bob, { id: "wow" });
    room.handleSoundReaction(alice, { id: "wow" });
    assert.deepEqual(events, []);
});

test("sound only accepts the agreed object shape and fixed IDs", () => {
    const { room, addPeer, events } = roomFixture();
    const alice = addPeer("alice", 0);
    addPeer("bob", 1);
    for (const value of [null, 1, "wow", ["wow"], {}, { id: "unknown" }, { id: "WOW" }, { id: ["wow"] }, { id: "wow", seat: 1 }])
        room.handleSoundReaction(alice, value);
    assert.deepEqual(events, []);
    room.handleSoundReaction(alice, { id: "laugh" });
    assert.deepEqual(events, [{ to: "bob", topic: "reaction:played", id: "laugh", seat: 0, sequence: 1 }]);
});

test("sound cooldown is scoped per seat, survives session replacement and expires", () => {
    const { room, addPeer, events } = roomFixture();
    const alice = addPeer("alice", 0);
    const bob = addPeer("bob", 1);
    room.handleSoundReaction(alice, { id: "wow" });
    room.handleSoundReaction(alice, { id: "laugh" });
    room.handleSoundReaction(bob, { id: "laugh" });
    room.clients.splice(room.clients.indexOf(alice), 1);
    room.state.players.get("alice").isConnected = false;
    const restored = addPeer("alice-restored", 0);
    room.handleSoundReaction(restored, { id: "laugh" });
    assert.equal(events.length, 2);
    room.lastSoundReactionAtBySeat.set(0, performance.now() - 2001);
    room.handleSoundReaction(restored, { id: "laugh" });
    assert.deepEqual(events.at(-1), { to: "bob", topic: "reaction:played", id: "laugh", seat: 0, sequence: 3 });
    assert.equal(events.length, 3);
});
