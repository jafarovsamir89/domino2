// Four authenticated synthetic humans via real loopback Nest/PG/Redis/Colyseus.
// This test checks seats and ordinary moves; the 365 suite handles full endpoints.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@colyseus/sdk';

const local = key => {
    const u=new URL(process.env[key]);
    assert.equal(u.protocol, 'http:'); assert.equal(u.hostname,'127.0.0.1');
    assert.ok(!u.username && !u.password);
    return u.href.replace(/\/$/,'');
};
assert.equal(process.env.NODE_ENV,'test');
const db=new URL(process.env.DATABASE_URL), redis=new URL(process.env.REDIS_URI);
assert.equal(db.hostname,'127.0.0.1');
assert.equal(redis.hostname,'127.0.0.1');
assert.match(db.pathname,/^\/domino_casual_qa(?:_[a-z0-9_]+)?$/);
const api=local('DOMINO_LOOPBACK_API'), web=local('DOMINO_LOOPBACK_WEB'), game=local('DOMINO_LOOPBACK_GAME');
const sessions=[process.env.DOMINO_SESSION_A,process.env.DOMINO_SESSION_B,process.env.DOMINO_SESSION_CATALOG];
assert.ok(sessions.every(Boolean) && new Set(sessions).size===3);
const fixtureId=randomBytes(5).toString('hex');
const registration=await fetch(api+'/auth/sign-up/email',{
    method:'POST',redirect:'error',
    headers:{origin:web,'content-type':'application/json'},
    body:JSON.stringify({name:'Delta QA',email:`qa-delta-${fixtureId}@example.test`,
        password:randomBytes(24).toString('base64url')+'9!aa',callbackURL:'/dashboard',rememberMe:true})
});
assert.ok(registration.ok,'registered only a fourth disposable local player');
const account=await registration.json();
const fourth=registration.headers.get('set-auth-token') || account.token;
assert.ok(fourth);
sessions.push(fourth);
const occupied = new Set();
const publicRooms=()=>fetch(game+'/api/realtime/rooms',{redirect:'error'}).then(r=>r.json()).then(x=>x.items);
const auth=async (session,mode)=>{
    const res=await fetch(api+'/platform/game-token?mode='+mode,{
        redirect:'error',headers:{origin:web,authorization:'Bearer '+session}});
    assert.ok(res.ok);
    const data=await res.json();
    const sdk=new Client(game);
    sdk.http.authToken=data.token;
    return {sdk,id:data.player.id};
};
function state(room,type='full_state'){
    return new Promise((resolve,reject)=>{
        const off=room.onMessage(type,s=>{clearTimeout(t);off();resolve(s);});
        const t=setTimeout(()=>{off();reject(Error('No '+type));},2300);
        room.send('sync_request',{});
    });
}
async function wait(fn,label,budget=13000){
    const stop=Date.now()+budget; let last;
    while(Date.now()<stop){
        try { const x=await fn(); if(x) return x; } catch(error) { last=error.message; }
        await delay(90);
    }
    throw Error(label+(last?': '+last:''));
}
function watch(room){
    occupied.add(room);
    room.onMessage('*',()=>{});
    return room;
}
const snap=s=>({room:s.roomId,mode:s.gameMode,turn:s.turnVersion,board:s.board,score:s.players.map(p=>p.score),order:s.playerOrder,index:s.currentPlayerIndex});
async function playAndReconnect(mode,roomMode,roomVisibility){
    const team=roomMode==='team';
    const accounts=await Promise.all(sessions.map(s=>auth(s,mode)));
    assert.equal(new Set(accounts.map(x=>x.id)).size,4);
    const {sdk:owner}=accounts[0];
    const host=watch(await owner.create('domino',{gameMode:mode,playerCount:4,aiCount:0,stakeKey:'free',
        isTeamMode:team,roomMode,roomVisibility,instantWinEnabled:false}));
    const initial=await state(host,'room_state');
    assert.equal(initial.gameMode,mode);
    assert.equal(initial.humanPlayers,1);
    if(roomVisibility==='open') await wait(async()=>(await publicRooms()).some(x=>x.roomId===host.roomId && x.gameMode===mode),'public table with matching mode');
    else assert.ok(!(await publicRooms()).some(x=>x.roomId===host.roomId),'private table not in public browser');
    const clients=[host];
    for(let i=1;i<4;i++){
        const client=watch(await accounts[i].sdk.joinById(host.roomId,{gameMode:mode}));
        clients.push(client);
        if(team) client.send('choose_seat',{seatIndex:[0,2,1,3][i]});
    }
    const live=await wait(async()=>{const s=await state(host);return s.gameActive && s;},'four genuine human seats start');
    assert.equal(live.gameMode,mode);
    assert.equal(live.isTeamMode,team);
    const order=(team?[0,2,1,3]:[0,1,2,3]).map(i=>clients[i].sessionId);
    assert.deepEqual(live.playerOrder,order);
    assert.deepEqual(live.players.map(p=>p.seatIndex),[0,1,2,3]);
    assert.ok(live.players.every(p=>p.isConnected&&!p.isBot&&p.handCount>0));
    if(team){
        const roster=await state(host,'room_state');
        assert.deepEqual(roster.teams.map(t=>t.memberSessionIds),[[order[0],order[2]],[order[1],order[3]]]);
    }
    await delay(5300); // Exercise the real SDK minimum uptime, not a timer override.
    const acted=new Set();
    let version=-1, id=0;
    const end=Date.now()+35000;
    while(acted.size<4 && Date.now()<end){
        const s=await state(host);
        if(!s.gameActive || s.turnVersion===version){ await delay(100); continue; }
        const client=clients.find(c=>c.sessionId===s.playerOrder[s.currentPlayerIndex]);
        assert.ok(client);
        const own=client===host?s:await state(client);
        if(own.turnVersion!==s.turnVersion) continue;
        version=s.turnVersion;
        const move=own.turnInfo?.validMoves?.[0];
        const action=move?'play':own.boneyardCount?'draw':'pass';
        client.send(action,{...(move||{}),turnVersion:own.turnVersion,actionId:`ordinary-${mode}-${++id}`});
        await wait(async()=>{const next=await state(host);return next.turnVersion>version||!next.gameActive;},'legal ordinary turn committed');
        acted.add(client.sessionId);
    }
    assert.equal(acted.size,4);
    const next=await state(host);
    if (next.gameActive && next.currentPlayerIndex===0) {
        const move=next.turnInfo?.validMoves?.[0];
        host.send(move?'play':next.boneyardCount?'draw':'pass',
            {...(move||{}),turnVersion:next.turnVersion,actionId:`ordinary-${mode}-${++id}`});
    }
    const pauseFrom=await wait(async()=>{
        const s=await state(host);
        return s.gameActive && s.currentPlayerIndex!==0 && s;
    },'nonhost owns the current turn');
    const returning=clients.find(x=>x.sessionId===order[pauseFrom.currentPlayerIndex]);
    assert.ok(returning && returning!==host);
    await new Promise((resolve,reject)=>{
        const t=setTimeout(()=>reject(Error('Native reconnect did not return')),12000);
        returning.onReconnect(()=>{clearTimeout(t);resolve();});
        returning.connection.close(4010);
    });
    const recovered=await wait(async()=>{
        const s=await state(host);
        return s.players.some(p=>p.sessionId===returning.sessionId&&p.isConnected)&&s;
    },'same human seat recovered');
    assert.deepEqual(snap(recovered),snap(pauseFrom));
    assert.equal(recovered.stakeKey,'free');
    console.log(`PASS ${mode} ${roomMode}/${roomVisibility}: four separately authenticated human seats, every seat acts, team assignments and same authoritative board/score after one WS returns`);
    for(const client of clients) client.send('explicit_leave',{reason:'local_qa_done'});
    await Promise.all(clients.map(c=>c.leave()));
}
try {
    await playAndReconnect('telefon','ffa','open');
    await playAndReconnect('classic101','team','closed');
} finally {
    await Promise.all([...occupied].filter(r=>r.connection?.isOpen).map(r=>r.leave().catch(()=>{})));
}
