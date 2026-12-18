const { test } = require("node:test");
const assert = require("node:assert/strict");
const { makeCasualTables, readValidatedProfiles, casualBotsEnabled, loadBotProfiles } = require("../casualBotLobby");
const CasualBotRoom = require("../CasualBotRoom");
const { buildRoomStatePayload } = require("../roomStatePayload");

const profiles = [
    { id: "casual-aylin", displayName: "Aylin", isBot: true },
    { id: "casual-deniz", displayName: "Dəniz", isBot: true },
    { id: "casual-kamran", displayName: "Kamran", isBot: true }
];
const enabledFilter = { includeCasualBots: "true" };

test("bot practice cards are stable, opt-in, visibly separate from human seats", () => {
    assert.deepEqual(makeCasualTables(profiles, {}), []);
    const actual = makeCasualTables(profiles, enabledFilter);
    assert.deepEqual(actual.map(table => table.casualTableKey), ["casual-telefon", "casual-classic101"]);
    assert.deepEqual(makeCasualTables(profiles, enabledFilter), actual);
    for (const table of actual) {
        assert.equal(table.roomId, undefined);
        assert.equal(table.connectedPlayers, undefined);
        assert.equal(table.stakeKey, "free");
        assert.equal(table.botProfiles.every(bot => bot.isBot === true), true);
        assert.equal(table.minBots, 2);
        assert.equal(table.maxBots, 3);
    }
    assert.deepEqual(makeCasualTables(profiles, { ...enabledFilter, minPlayers: 1 }), []);
    assert.deepEqual(makeCasualTables(profiles, { ...enabledFilter, roomMode: "team" }), []);
    assert.deepEqual(makeCasualTables(profiles, { ...enabledFilter, stakeKey: "stake_200" }), []);
    assert.equal(makeCasualTables(profiles, { ...enabledFilter, gameMode: "classic101" }).length, 1);
});

test("bot profiles must be separate, complete and explicitly marked as bots", async () => {
    assert.deepEqual(readValidatedProfiles(profiles), profiles);
    assert.deepEqual(readValidatedProfiles(profiles.slice(1)), []);
    assert.deepEqual(readValidatedProfiles([profiles[0], ...profiles.slice(0, 2)]), []);
    assert.deepEqual(readValidatedProfiles([{ ...profiles[0], isBot: false }, ...profiles.slice(1)]), []);
    assert.deepEqual(readValidatedProfiles([{ ...profiles[0], userId: "something" }, ...profiles.slice(1)]), profiles);
    const previous = process.env.DOMINO_CASUAL_BOTS_ENABLED;
    delete process.env.DOMINO_CASUAL_BOTS_ENABLED;
    try {
        assert.equal(casualBotsEnabled(), false);
        await assert.rejects(CasualBotRoom.onAuth("", { gameMode: "telefon" }), /casual-bots-unavailable/);
    } finally {
        if (previous !== undefined) process.env.DOMINO_CASUAL_BOTS_ENABLED = previous;
    }
});

test("solo start waits for an already reserved second human and never honors non-host", () => {
    const makeRoom = pending => ({
        state: { playerOrder: ["host"], gameActive: false },
        clients: [{}],
        countConnectedHumanPlayers: () => 1,
        hasReachedMaxClients: () => pending,
        maxClients: 2,
        humanSeats: 2,
        aiCount: 2,
        maybeAutoStartGame() { this.started = true; }
    });
    const start = CasualBotRoom.prototype.startWithBots;
    const reserved = makeRoom(true);
    const msgs = [];
    start.call(reserved, { sessionId: "host", send: (type, msg) => msgs.push(msg.key) });
    assert.equal(reserved.maxClients, 2);
    assert.equal(reserved.started, undefined);
    assert.deepEqual(msgs, ["casual-bots-human-arriving"]);
    const free = makeRoom(false);
    start.call(free, { sessionId: "not-host" });
    assert.equal(free.maxClients, 2);
    start.call(free, { sessionId: "host" });
    assert.equal(free.humanSeats, 1);
    assert.equal(free.aiCount, 3);
    assert.equal(free.started, true);
});


test("outage or disabled bot profiles offer no fake seats and don't poison normal listing", async () => {
    const previous = process.env.DOMINO_CASUAL_BOTS_ENABLED;
    try {
        process.env.DOMINO_CASUAL_BOTS_ENABLED = "false";
        let calls = 0;
        const good = async () => { calls++; return { ok: true, json: async () => ({ items: profiles }) }; };
        assert.deepEqual(await loadBotProfiles(good), []);
        assert.equal(calls, 0);
        process.env.DOMINO_CASUAL_BOTS_ENABLED = "true";
        assert.deepEqual(await loadBotProfiles(async () => ({ ok: false, status: 503 })), []);
        assert.deepEqual(await loadBotProfiles(async () => { throw Error("unreachable"); }), []);
        assert.deepEqual(await loadBotProfiles(good), profiles);
        assert.equal(calls, 1);
    } finally {
        if (previous === undefined) delete process.env.DOMINO_CASUAL_BOTS_ENABLED;
        else process.env.DOMINO_CASUAL_BOTS_ENABLED = previous;
    }
});

test("casual FFA exposes an immediately usable lobby instead of a seat picker", () => {
    const room = {
        roomId: "qa-casual", roomCode: "BOTS", roomVisibility: "open",
        totalPlayers: 4, maxClients: 2, aiCount: 2, casualBotTable: true,
        state: { gameActive: false, players: new Map(), playerOrder: [], isTeamMode: false },
        areAllHumanPlayersSeated: () => false
    };
    assert.equal(buildRoomStatePayload({ room }).seatSelectionRequired, false);
    assert.equal(buildRoomStatePayload({ room: { ...room, casualBotTable: false } }).seatSelectionRequired, true);
});
