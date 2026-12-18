import assert from 'node:assert/strict';
import test from 'node:test';
import {AccountClient} from '../../js/account.js';

test('the standings client distinguishes a valid empty list from an invalid response', async () => {
    const client = new AccountClient(() => '');
    client.platformRequest = async () => ({items:[]});
    assert.deepEqual(await client.getLeaderboard(20, 'weekly', 'classic101'), []);
    for (const value of [null, {}, {items:null}, {items:'unavailable'}]) {
        client.platformRequest = async () => value;
        await assert.rejects(client.getLeaderboard(20, 'weekly', 'classic101'), /Invalid leaderboard response/);
    }
});
