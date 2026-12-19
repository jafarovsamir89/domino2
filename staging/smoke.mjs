import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Client} from '@colyseus/sdk';

const app = 'http://127.0.0.1:43167';
const api = 'http://127.0.0.1:43100/api';
const admin = 'http://127.0.0.1:43101';
const live = /(?:gamed|apid|admind)\.simplesoft\.az/i;
async function request(url, opts = {}) {
  assert.equal(new URL(url).hostname, '127.0.0.1');
  return fetch(url, {...opts, redirect: 'manual', signal: AbortSignal.timeout(5000)});
}
async function ready(url, check) {
  let reason = 'unavailable';
  for (let i = 0; i < 60; i++) {
    try {
      const response = await request(url);
      if (response.ok && await check(response)) return;
      reason = 'HTTP ' + response.status + (response.ok ? ', unexpected response' : '');
    } catch (error) {
      reason = error.cause?.code || error.name;
    }
    await new Promise(r => setTimeout(r, 1000));
  }
  throw new Error('Staging readiness failed: ' + url + ' (' + reason + ')');
}
await Promise.all([
  ready(api+'/health',async r => {const j=await r.json();return j.database==='reachable'&&j.redis==='reachable'}),
  ready(app+'/health/ready',async r => {const j=await r.json();return j.status==='ok'&&j.redis==='ready'}),
  ready(admin+'/login',async r => (await r.text()).includes('Войти в аккаунт')),
]);
const assets = ['auth-complete.html','js/endpoints.js','js/account.js','js/network.js','js/app.js'];
for (const asset of assets) {
  const r=await request(app+'/'+asset);
  assert.ok(r.ok, 'failed stage asset: '+asset);
  assert.doesNotMatch(await r.text(), live, 'live fallback in '+asset);
}
console.log('PASS isolated PostgreSQL, Redis, API, web assets and admin login');

async function identity(label) {
  const name = 'Stage '+label;
  const r = await request(api+'/auth/sign-up/email',{
    method:'POST',headers:{origin:app,'content-type':'application/json'},
    body:JSON.stringify({name,email:'domino-stage-'+randomUUID()+'@example.invalid',password:'OnlySynthetic-'+randomUUID()})
  });
  assert.ok(r.ok, 'signup status '+r.status);
  const cookies = r.headers.getSetCookie();
  assert.ok(cookies.length>0);
  assert.ok(cookies.every(c => !/;\s*Domain=simplesoft\.az/i.test(c)));
  const token = await request(api+'/platform/game-token',{headers:{cookie:cookies.map(c=>c.split(';')[0]).join('; ')}});
  assert.ok(token.ok, 'game token status '+token.status);
  const {token:authToken}=await token.json();
  assert.ok(authToken);
  return {name,authToken,playerCount:2,aiCount:0,gameMode:'telefon',isTeamMode:false,roomVisibility:'closed',stakeKey:'free'};
}
const first = await identity('one');
const second = await identity('two');
const client = new Client(app);
let host, guest;
try {
  host = await client.create('domino',first);
  guest = await client.joinById(host.roomId,second);
  assert.ok(host.roomId);
  assert.equal(guest.roomId,host.roomId);
  assert.notEqual(guest.sessionId,host.sessionId);
  console.log('PASS two isolated identities authenticated and joined the same real WebSocket game room');
} finally {
  if (guest) await guest.leave().catch(()=>{});
  if (host) await host.leave().catch(()=>{});
}
