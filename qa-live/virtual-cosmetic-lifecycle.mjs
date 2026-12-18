// Two disposable, freshly signed-up players. Caller must launch a fresh loopback stack.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const api = new URL(process.env.DOMINO_LOOPBACK_API);
const web = new URL(process.env.DOMINO_LOOPBACK_WEB);
if ([api,web].some(u=>u.protocol!=='http:' || u.hostname!=='127.0.0.1') || api.pathname!=='/api') throw Error('Loopback only');
const sessions = [process.env.DOMINO_SESSION_A,process.env.DOMINO_SESSION_B];
if (sessions.some(token=>!token) || sessions[0]===sessions[1]) throw Error('Two synthetic sessions required');
async function request(actor,path,body,status=body?201:200) {
    const response = await fetch(api.href+path,{method:body?'POST':'GET',redirect:'error',
        headers:{origin:web.origin,authorization:'Bearer '+sessions[actor],'content-type':'application/json'},
        body:body?JSON.stringify(body):undefined});
    const result=await response.json();
    assert.equal(response.status,status,path+': '+String(result.message || result.reason || response.statusText));
    return result;
}

const shop='/economy/cosmetics/tile-skins', social='/social/gifts', inbox='/social/inbox';
const wallet=async actor=>(await request(actor,'/economy/me/wallet')).wallet.balance;
const ownership=async (actor,key)=>(await request(actor,shop)).tileSkins.find(row=>row.key===key);
const player0=(await request(0,'/platform/game-token')).player.id;
const player1=(await request(1,'/platform/game-token')).player.id;
assert.notEqual(player0,player1);
const before=[await wallet(0),await wallet(1)];
assert.deepEqual(before,[1000,1000],'The test requires fresh starter wallets');
const purchase={key:'tiles_walnut',expectedCoinCost:800};
const order=await request(0,shop+'/purchase',purchase);
assert.equal(order.totalCost,800);
assert.equal(order.entitlement.quantity,1);
assert.equal((await ownership(0,purchase.key)).owned,true);
assert.equal((await ownership(0,purchase.key)).equipped,false);
assert.equal((await ownership(1,purchase.key)).owned,false);
await request(1,shop+'/equip',{key:purchase.key},400);
assert.equal(await wallet(1),before[1]);

// Restoration here is the owner's persisted entitlement, not a second purchase or a Play refund.
await request(0,shop+'/equip',{key:purchase.key});
assert.equal((await ownership(0,purchase.key)).equipped,true);
await request(0,shop+'/equip-default',{});
assert.equal((await ownership(0,'tiles_default')).equipped,true);
assert.equal((await ownership(0,purchase.key)).owned,true);
assert.equal((await request(0,shop+'/purchase',purchase)).totalCost,0);
await request(0,shop+'/equip',{key:purchase.key});
assert.equal((await ownership(0,purchase.key)).equipped,true);
assert.equal(await wallet(0),200);

await request(0,shop+'/purchase',{key:'tiles_onyx',expectedCoinCost:450},400);
assert.equal((await ownership(0,'tiles_onyx')).owned,false);
assert.equal(await wallet(0),200);

const catalog=(await request(1,social+'/catalog')).items;
const gift = catalog.find(row=>row.coinCost<=before[1] && row.coinCost>200 && row.exchangeValue>=250);
assert.ok(gift,'No suitable transfer sample in the fresh catalog');
const transfer={recipientPlayerId:player0,giftKey:gift.key,expectedCoinCost:gift.coinCost,operationId:randomUUID(),contextType:'shop'};
const reverse={...transfer,recipientPlayerId:player1,operationId:randomUUID()};
const go=actor=>request(actor,social+'/send',actor===0?reverse:transfer,actor===0?400:201);
const stock=async actor=>(await request(actor,social+'/inventory')).items.find(row=>row.catalog.key===gift.key)?.quantity||0;
const history=async actor=>(await request(actor,social+'/history')).items;
assert.equal((await request(0,social+'/send-status/'+reverse.operationId)).status,'unknown');
await go(0);
assert.equal((await request(0,social+'/send-status/'+reverse.operationId)).status,'unknown');
assert.equal(await stock(1),0);assert.equal((await history(1)).length,0);assert.equal(await wallet(0),200);
const giftOrder=await go(1);
assert.equal(await stock(0),1);
assert.equal(await wallet(0),200);
assert.equal(await wallet(1),before[1]-gift.coinCost);
const notification=(await request(0,inbox)).items.find(row=>row.type==='gift_received' && row.payloadJson?.transactionId===giftOrder.gift.id);
assert.ok(notification);
await request(1,inbox+'/'+notification.id+'/read',{},404);
assert.equal((await request(0,inbox+'/'+notification.id+'/read',{})).item.status,'read');
assert.equal((await request(0,inbox+'/'+notification.id+'/read',{})).item.status,'read');
assert.equal((await request(0,inbox+'/'+notification.id+'/claim',{})).item.status,'claimed');
assert.equal((await request(0,inbox+'/'+notification.id+'/claim',{})).item.status,'claimed');
assert.equal(await stock(0),1);
await request(0,inbox+'/'+notification.id+'/delete',{});
assert.equal((await request(0,inbox)).items.some(row=>row.id===notification.id),false);
assert.equal(await stock(0),1);
assert.equal(await wallet(0),200);
assert.equal((await history(0)).filter(row=>row.id===giftOrder.gift.id).length,1);

const vested=await request(0,social+'/exchange',{giftKey:gift.key,quantity:1});
assert.equal(vested.gift.exchangeValue,gift.exchangeValue);
assert.equal(await wallet(0),200+gift.exchangeValue);
assert.equal(await stock(0),0);
assert.equal((await history(0)).filter(row=>row.id===vested.gift.id).length,1);
await request(0,social+'/exchange',{giftKey:gift.key,quantity:1},400);
assert.equal(await wallet(0),200+gift.exchangeValue);
await request(0,shop+'/purchase',{key:'tiles_onyx',expectedCoinCost:450});
assert.equal((await ownership(0,'tiles_onyx')).owned,true);
assert.equal(await wallet(0),200+gift.exchangeValue-450);
assert.equal(await wallet(1),before[1]-gift.coinCost);
console.log('PASS: two fresh, isolated accounts: insufficient skin/gift do not debit or grant; equip/reset/re-equip preserves entitlement; inbox read/delete does not reverse or re-grant; exchange enables previously unaffordable purchase.');
