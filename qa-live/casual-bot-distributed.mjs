// Receive ordinary reservations through two real Redis-backed game workers.
import assert from 'node:assert/strict';
import { Client } from '@colyseus/sdk';
import { setTimeout as delay } from 'node:timers/promises';

function getLoopback(envName) {
    const url = new URL(process.env[envName]);
    assert.equal(url.protocol,'http:');
    assert.equal(url.hostname,'127.0.0.1');
    assert.ok(!url.username && !url.password);
    return url.href.replace(/\/$/,'');
}
assert.equal(process.env.NODE_ENV,'test');
const a = getLoopback('DOMINO_LOOPBACK_GAME'), b = getLoopback('DOMINO_QA_GAME_SECOND');
const web = getLoopback('DOMINO_LOOPBACK_WEB'), api = getLoopback('DOMINO_LOOPBACK_API');
const db = new URL(process.env.DATABASE_URL), redis = new URL(process.env.REDIS_URI);
assert.equal(db.hostname,'127.0.0.1');
assert.match(db.pathname,/^\/domino_casual_qa(?:_[a-z0-9_]+)?$/);
assert.equal(redis.hostname,'127.0.0.1');
assert.notEqual(a,b);
const sessions = [process.env.DOMINO_SESSION_A,process.env.DOMINO_SESSION_B];
assert.ok(sessions.every(Boolean) && sessions[0] !== sessions[1]);
const seenRooms = [];
async function boot(endpoint, session, gameMode) {
    const response = await fetch(api + '/platform/game-token?mode=' + gameMode,{
        headers:{origin:web, authorization:'Bearer '+session}, redirect:'error'
    });
    assert.equal(response.status,200);
    const sdk = new Client(endpoint);
    sdk.http.authToken = (await response.json()).token;
    return sdk;
}
function sync(room) {
    return new Promise((resolve,reject)=>{
        const unsub = room.onMessage('room_state', state=>{
            clearTimeout(expiry); unsub(); resolve(state);
        });
        const expiry = setTimeout(()=>{unsub(); reject(Error('No room state on active socket'));},4000);
        room.send('sync_request',{});
    });
}
try {
    for (const [gameMode,addresses] of [['telefon',[a,b]],['classic101',[b,a]]]) {
        const sdks = await Promise.all(addresses.map((endpoint,index)=>boot(endpoint,sessions[index],gameMode)));
        const rooms = await Promise.all(sdks.map(async sdk => {
            const room = await sdk.joinOrCreate('casual_bots',{gameMode});
            room.onMessage('*',()=>{});
            seenRooms.push(room);
            return room;
        }));
        assert.ok(rooms[0].roomId);
        assert.equal(rooms[0].roomId,rooms[1].roomId,'one physical room notwithstanding independent workers');
        assert.notEqual(rooms[0].sessionId,rooms[1].sessionId);
        await delay(850);
        for (const room of rooms) {
            const state = await sync(room);
            assert.equal(state.gameMode,gameMode);
            assert.equal(state.stakeKey,'free');
            assert.equal(state.casualBotTable,true);
            assert.equal(state.gameActive,true);
            assert.equal(state.players.filter(player=>player.isBot).length,2);
            assert.deepEqual(state.players.filter(player=>!player.isBot).map(player=>player.sessionId).sort(), rooms.map(x=>x.sessionId).sort());
        }
        console.log(`PASS ${gameMode}: simultaneous joins routed through both Redis-backed game workers seat both humans in one room`);
        for (const room of rooms) room.send('explicit_leave',{reason:'local_qa_done'});
        await Promise.all(rooms.map(room=>room.leave()));
    }
    const lists = await Promise.all([a,b].map(endpoint =>
        fetch(endpoint + '/api/realtime/rooms?includeCasualBots=true').then(response=>response.json())));
    assert.deepEqual(lists[0].items,lists[1].items);
    assert.deepEqual(lists[0].items.map(item=>item.casualTableKey),['casual-telefon','casual-classic101']);
    assert.equal(new Set(lists[0].items.flatMap(item=>item.botProfiles.map(profile=>profile.id))).size,3);
    assert.ok(lists.every(list=>list.counts.casualBotTables===2));
    console.log('PASS both Redis-backed workers return the same two unique practice entries and three stable bot profiles');
} finally {
    await Promise.all(seenRooms.filter(room=>room.connection?.isOpen).map(room=>room.leave().catch(()=>{})));
}
