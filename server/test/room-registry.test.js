const test = require("node:test");
const assert = require("node:assert/strict");

global.__DOMINO_ROOM_CODES = new Map();
global.__DOMINO_ROOM_IDS = new Map();

const { rememberRoom, resolveRoomModeById, resolveRoomIdByCode, resolveRoomCodeById, forgetRoom } = require("../roomRegistry");

test("room registry remembers, resolves, and forgets mappings locally", async () => {
    await rememberRoom("ABCD", "room-1");

    assert.equal(await resolveRoomIdByCode("abcd"), "room-1");
    assert.equal(await resolveRoomCodeById("room-1"), "ABCD");

    await forgetRoom("ABCD", "room-1");
    assert.equal(await resolveRoomIdByCode("ABCD"), null);
    assert.equal(await resolveRoomCodeById("room-1"), null);
});

test("only a recognized game mode is disclosed for a live table, never after cleanup", async () => {
    await rememberRoom("TEST","private-101","classic101");
    assert.equal(await resolveRoomModeById(await resolveRoomIdByCode("test")), "classic101");
    await forgetRoom("TEST","private-101");
    assert.equal(await resolveRoomModeById("private-101"), null);
    await rememberRoom("TEST","replacement","untrusted");
    assert.equal(await resolveRoomModeById("replacement"), null);
    await forgetRoom("TEST","replacement");
});
