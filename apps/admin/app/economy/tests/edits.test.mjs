import test from "node:test";
import assert from "node:assert/strict";
import {makePreview,confirmed,sameSnapshot} from "../edits.ts";
import {urlWith,offsetOf,reasonFrom,auditDetail,dateText} from "../record-utils.ts";
const form=obj=>{const f=new FormData();for(const [k,v] of Object.entries(obj)) f.set(k,String(v));return f;};
const wallet={kind:"wallet",target:{id:"wallet1",playerId:"player1",name:"Тест",balance:80}};
const grant={operation:"grant",amount:"20",reason:"Контрольный пример",note:""};
const plan=val=>makePreview(wallet,form({...grant,...val}));
test("preview never writes and shows amount, target, reason and projected available balance",()=>{
  const p=plan({});assert.match(p.target,/player1/);assert.match(p.lines.join(" "),/80 → 100/);
  assert.equal(p.body.reason,grant.reason);assert.equal(p.endpoint,"/admin/economy/wallets/player1/grant");
});
test("debit validation and signed projection",()=>{assert.match(plan({operation:"spend"}).lines.join(" "),/80 → 60/);assert.throws(()=>plan({operation:"spend",amount:81}));});
for(const [key,val] of Object.entries({amount:1.5,reason:"   ",operation:"wrong",note:"x".repeat(257)})){
  test("reject inappropriate "+key,()=>assert.throws(()=>plan({[key]:val})));
}
test("1000000000 maximum per wallet action",()=>assert.throws(()=>plan({amount:"1000000001"})));
test("confirmation checks returned wallet id, player, amount and actual balance",()=>{
  const p=plan({}),res={wallet:{id:"wallet1",playerId:"player1",balance:105},amount:20};assert.match(confirmed(wallet,p,res),/105/);
  assert.equal(confirmed(wallet,p,{...res,amount:19}),null);assert.equal(confirmed(wallet,p,{...res,wallet:{...res.wallet,id:"wrong"}}),null);
});
test("stale wallet before submit is rejected",()=>{const r={player:{id:"player1"},wallet:{id:"wallet1",playerId:"player1",balance:80}};assert.ok(sameSnapshot(wallet,r));assert.ok(!sameSnapshot(wallet,{...r,wallet:{...r.wallet,balance:79}}));assert.ok(!sameSnapshot(wallet,{}));});
const c={kind:"config",target:{id:"cfg",matchCommissionBps:500,dailyRewards:[20,30]}};
test("config sends only changed properties; not a silent reset",()=>{
  assert.deepEqual(makePreview(c,form({matchCommissionBps:300,dailyRewards:"20, 30"})).body,{matchCommissionBps:300});
  for(const dailyRewards of ["","20,no","3,","-1"])assert.throws(()=>makePreview(c,form({matchCommissionBps:300,dailyRewards})));
  assert.throws(()=>makePreview(c,form({matchCommissionBps:10001,dailyRewards:"20,30"})));
});
test("unchanged config; confirmed change checks destination and echo",()=>{
  assert.throws(()=>makePreview(c,form({matchCommissionBps:500,dailyRewards:"20,30"})));
  const p=makePreview(c,form({matchCommissionBps:300,dailyRewards:"20,30"}));
  assert.ok(confirmed(c,p,{id:"cfg",matchCommissionBps:300}));assert.equal(confirmed(c,p,{id:"cfg",matchCommissionBps:500}),null);
});
const stake={kind:"stake",target:{id:"id1",key:"basic",title:"A",stakeAmount:20,commissionBps:500,sortOrder:1,isFree:false,isActive:true}};
test("stake edit is PATCH by ID and preserves server-owned fields ignored by form",()=>{
  const p=makePreview(stake,form({title:"B",stakeAmount:20,commissionBps:500,sortOrder:1,key:"other",isFree:true,isActive:"on"}));
  assert.deepEqual(p.body,{...(({id,...rest})=>rest)(stake.target),title:"B"});assert.equal(p.endpoint,"/admin/economy/stakes/id1");assert.equal(p.method,"PATCH");assert.equal(p.lines.length,1);
  assert.ok(sameSnapshot(stake,{stakes:[stake.target]}));assert.ok(!sameSnapshot(stake,{stakes:[{...stake.target,sortOrder:99}]}));assert.ok(!sameSnapshot(stake,{stakes:[]}));
});
test("filters preserve Cyrillic input on next page and normalize offsets",()=>{
 const u=new URL(urlWith("/economy",{query:"Ник & +"},25),"http://localhost");assert.equal(u.searchParams.get("query"),"Ник & +");assert.equal(u.searchParams.get("offset"),"25");
 for(const bad of ["-1","Infinity","33bad","99999999999",[]]) assert.equal(offsetOf(bad,25),0);
 assert.equal(offsetOf("28",25),25);
});
test("audit fields are allowlisted; no arbitrary payload, reasons, or dates fabricated",()=>{
 assert.deepEqual(auditDetail({amount:0,privateKey:"hidden",nested:{secret:"hidden"}}),["Сумма в монетах: 0"]);assert.equal(reasonFrom({}),"");assert.equal(reasonFrom({reason:" Тест "}),"Тест");assert.equal(dateText("bogus"),"Дата неизвестна");assert.match(dateText("2025-01-01T00:00:00Z"),/04:00:00/);
});
