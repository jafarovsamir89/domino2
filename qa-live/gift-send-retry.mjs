// Invoke through run-real-stack.sh on a fresh disposable DB; never use a live service.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const api = new URL(process.env.DOMINO_LOOPBACK_API);
const web = new URL(process.env.DOMINO_LOOPBACK_WEB);
if ([api,web].some(url=>url.protocol!=='http:'||url.hostname!=='127.0.0.1') || api.pathname!=='/api') throw Error('Loopback only');
const auth = [process.env.DOMINO_SESSION_A,process.env.DOMINO_SESSION_B,process.env.DOMINO_SESSION_CATALOG];
if (!auth.every(Boolean) || new Set(auth).size!==3) throw Error('Synthetic sessions required');
const request = async (who,path,body,status) => {
  const r=await fetch(api.href+path,{redirect:'error',method:body?'POST':'GET',headers:{origin:web.origin,authorization:'Bearer '+auth[who],'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
  const value=await r.json(); assert.equal(r.status,status || (body?201:200), path+': '+JSON.stringify(value)); return value;
};
const a=(await request(0,'/platform/game-token')).player.id;
const b=(await request(1,'/platform/game-token')).player.id;
const catalog=(await request(0,'/social/gifts/catalog')).items;
const gift=catalog.find(x=>x.coinCost>0&&x.coinCost<=1000);
const funds=async who=>(await request(who,'/economy/me/wallet')).wallet.balance;
const inventory=async who=>(await request(who,'/social/gifts/inventory')).items.find(x=>x.catalog.key===gift.key)?.quantity || 0;
const send='/social/gifts/send', history='/social/gifts/history';
const original=await funds(0);
const p={recipientPlayerId:b,giftKey:gift.key,contextType:'shop',operationId:randomUUID(),expectedCoinCost:gift.coinCost};
assert.deepEqual(await request(0,'/social/gifts/send-status/'+p.operationId),{status:'unknown'});
const receipts=await Promise.all(Array.from({length:5},()=>request(0,send,p)));
receipts.forEach(r=>assert.deepEqual(r,receipts[0]));
assert.deepEqual(await request(0,'/social/gifts/send-status/'+p.operationId),{status:'committed',giftId:receipts[0].gift.id});
assert.deepEqual(await request(1,'/social/gifts/send-status/'+p.operationId),{status:'unknown'});
await request(0,send,{...p,expectedSenderPlayerId:b},403);
await request(0,send,{...p,contextType:'chat'},409);
await request(0,send,{...p,operationId:randomUUID(),expectedCoinCost:gift.coinCost+1},409);
assert.equal(await funds(0),original-gift.coinCost);
assert.equal(await inventory(1),1);
assert.equal((await request(1,history)).received.length,1);
assert.equal((await request(1,'/social/inbox')).items.filter(i=>i.type==='gift_received').length,1);
const beforeStockSend=await funds(1);
const stock={...p,recipientPlayerId:a,fromInventory:true,expectedCoinCost:0,operationId:randomUUID()};
const [r1,r2]=await Promise.all([request(1,send,stock),request(1,send,stock)]);
assert.deepEqual(r1,r2);
assert.equal(await inventory(1),0);assert.equal(await inventory(0),1);
assert.equal(await funds(1),beforeStockSend);
assert.equal((await request(1,history)).sent.length,1);
console.log('PASS: 5 simultaneous keyed coin sends / 1 charge, 1 item, 1 inbox row; conflict and stale price rejected; 2 inventory replays / 1 transfer and no charge.');

const shop='/economy/cosmetics';
const freshTables=(await request(0,shop+'/table-skins')).tableSkins;
assert.ok(!freshTables.some(s=>['table_skin_06','table_skin_08','table_skin_09'].includes(s.key)));
const beforeCosmetic=await funds(0);
await request(0,shop+'/table-skins/purchase',{key:'table_skin_08'},400);
await request(0,shop+'/tile-skins/purchase',{key:'tiles_onyx',expectedCoinCost:1},409);
assert.equal(await funds(0),beforeCosmetic);
console.log('PASS: fresh shop excludes 3 archives; no new archived purchase; stale cosmetic price cannot debit.');

const craft = (await request(1,shop+'/tile-skins')).tileSkins.filter(s=>['tiles_walnut','tiles_satin','tiles_terrazzo','tiles_micarta'].includes(s.key));
assert.deepEqual(craft.map(s=>[s.key,s.price,s.owned,s.isActive]), [
  ['tiles_walnut',800,false,true],['tiles_satin',900,false,true],['tiles_terrazzo',1050,false,true],['tiles_micarta',1150,false,true]
]);
const craftBefore=await funds(1);
const order=await request(1,shop+'/tile-skins/purchase',{key:'tiles_walnut',expectedCoinCost:800});
assert.equal(order.totalCost,800);assert.equal(await funds(1),craftBefore-800);
assert.equal((await request(1,shop+'/tile-skins/equip',{key:'tiles_walnut'})).equippedKey,'tiles_walnut');
console.log('PASS: four physical materials priced by the migrated API; exact 800 virtual coins for walnut, independently equipped.');

const beforeExchange = await funds(0);
const x = await request(0, '/social/gifts/exchange', {giftKey:gift.key,quantity:1});
assert.equal(await inventory(0),0);
assert.equal(await funds(0),beforeExchange+x.gift.exchangeValue);
const mixed=(await request(0,history)).items;
assert.equal(mixed.filter(row=>row.id===x.gift.id).length,1);
assert.equal(mixed.find(row=>row.id===x.gift.id).status,'exchanged');
await request(0, '/social/gifts/exchange', {giftKey:gift.key,quantity:1},400);
assert.equal(await funds(0),beforeExchange+x.gift.exchangeValue);
console.log('PASS: one cash-in of a synthetic gift grants the catalog exchange value and one timeline entry; empty inventory cannot be exchanged.');
