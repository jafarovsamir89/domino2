// Opt-in local test preload. Keep the release shuffle algorithm; replace only
// its random integers during shuffle, not cryptographic randomness elsewhere.
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const model = require('../shared/domino-model-core.cjs');
const seed = Number(process.env.DOMINO_MATCH_TEST_SEED);
assert.equal(process.env.NODE_ENV, 'test');
assert.ok(Number.isSafeInteger(seed) && seed > 0 && seed <= 0xffffffff);
let state = seed;
const shuffle = model.shuffle;
model.shuffle = function (tiles) {
    const randomInt = crypto.randomInt;
    crypto.randomInt = (min, max) => {
        state = (1664525 * state + 1013904223) >>> 0;
        return min + Math.floor(state / 0x100000000 * (max - min));
    };
    try { return shuffle(tiles); }
    finally { crypto.randomInt = randomInt; }
};
