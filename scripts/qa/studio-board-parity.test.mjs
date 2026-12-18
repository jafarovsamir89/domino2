import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {rngFrom,packOf,Tile,Board,getRuleset,tilesAsPairs} from '../../e2e/helpers/legal-studio-deal.mjs';

const require=createRequire(import.meta.url);
const webRules=require('../../www/shared/domino-rulesets.cjs').getRuleset;
// Browser-distributed Board/model as ESM, not the server wrappers.
const previous=globalThis.window;
globalThis.window={performance};
const {Board:WebBoard}=await import('../../www/js/board.js');
const {Tile:WebTile}=await import('../../www/js/model.js');
if(previous===undefined)delete globalThis.window;else globalThis.window=previous;

const clone=v=>JSON.parse(JSON.stringify(v));
const side=(player,team)=>team?player%2:player;
const signature=b=>b.toJSON();
const exact=(b,placements,before)=>{
    for(const [i,{nodeId,side,tile}] of placements.entries()){
        assert.equal(b.nodes[nodeId].connections[side],before+i);
        assert.deepEqual([b.nodes[before+i].tile.a,b.nodes[before+i].tile.b],[tile.a,tile.b]);
    }
};
const available=(b,hand)=>b.openEnds.flatMap(({value},ei)=>hand.flatMap((t,ti)=>t.a===value||t.b===value?[`${ti}:${ei}`]:[])).sort();
const plainMove=(old,board,ti,ei)=>{
    const {nodeId,side}=old.openEnds[ei],t=old.hand[ti];
    exact(board,[{nodeId,side,tile:t}],old.nodes.length);
};
const SEEDS=Array.from({length:24},(_,i)=>i+1);
const add=(value,key,n=1)=>{value[key]=(value[key]||0)+n;};

for(const mode of ['classic101','telefon'])for(const [n,team] of [[2,false],[3,false],[4,false],[4,true]])
for(const instant of mode==='telefon'?[false,true]:[false]){
    test(`${mode}/${n}/${team?'2×2':'FFA'}${instant?' / instant 35':''}: browser and server seeded rule parity`,()=>{
        const count={matches:0,deals:0},rules=getRuleset(mode),wr=webRules(mode),is101=mode==='classic101';
        const teams=i=>Array.from({length:n},(_,seat)=>seat).filter(seat=>side(seat,team)===i);
        const scoreFac=winner=>team?teams(winner):[winner];
        for(const seed of SEEDS){
            const random=rngFrom(seed);
            let ms=rules.createMatchState?.(n,team)??null;
            let scores=new Array(team?2:n).fill(0),priorWinner=null;
            let done=false;
            for(let deal=0;!done&&deal<75;deal++){
                add(count,'deals');
                let hands,stock;
                let attempts=0;
                do {
                    stock=packOf(Tile);
                    hands=Array.from({length:n},()=>Array.from({length:7},()=>stock.splice(random(stock.length),1)[0]));
                    attempts++;
                } while(attempts<128&&hands.some(hand=>rules.needsRedeal(hand)));
                assert.ok(hands.every(hand=>!rules.needsRedeal(hand)),'no legal opening within the bounded shuffle');
                const whands=hands.map(h=>h.map(t=>new WebTile(t.a,t.b)));
                const wstock=stock.map(t=>new WebTile(t.a,t.b));
                const startAxis=seed%2?'vertical':'horizontal';
                const board=new Board(), web=new WebBoard();
                board.startAxis=web.startAxis=startAxis;
                board.telephoneEnabled=web.telephoneEnabled=board.scoringEnabled=web.scoringEnabled=!is101;
                let opening=priorWinner==null?rules.determineFirstPlayer(hands):{player:priorWinner,tileIndex:random(hands[priorWinner].length)};
                if(priorWinner==null)assert.deepEqual(wr.determineFirstPlayer(whands),opening);
                if(opening.drawToOpen){
                    opening=rules.drawToOpen({hands,boneyard:stock,startPlayer:0});
                    assert.deepEqual(wr.drawToOpen({hands:whands,boneyard:wstock,startPlayer:0}),opening);
                    add(count,'openingDraws',opening.draws);
                }
                const first=hands[opening.player].splice(opening.tileIndex,1)[0],wfirst=whands[opening.player].splice(opening.tileIndex,1)[0];
                assert.equal(first.id,wfirst.id);
                board.placeFirst(first);web.placeFirst(wfirst);
                add(count,'normalTiles');
                const firstAward=rules.openingPlayScore(first,scores[side(opening.player,team)]);
                assert.equal(firstAward,wr.openingPlayScore(wfirst,scores[side(opening.player,team)]));
                if(first.isDouble)add(count,'openingDoubles');
                scores[side(opening.player,team)]+=firstAward;
                let p=(opening.player+1)%n, settlement=null;
                for(let turn=0;turn<76&&!settlement;turn++,p=(p+1)%n){
                    assert.deepEqual(signature(web),signature(board));
                    assert.deepEqual(whands.map(tilesAsPairs),hands.map(tilesAsPairs));
                    assert.deepEqual(tilesAsPairs(wstock),tilesAsPairs(stock));
                    const all=[...board.nodes.map(node=>node.tile),...hands.flat(),...stock];
                    assert.equal(all.length,28);
                    assert.equal(new Set(all.map(t=>t.id)).size,28);
                    const context=(layout,racks,bazaar,score=0,isGosha=false)=>({board:layout,hands:racks,boneyard:bazaar,
                        playerIndex:p,hand:racks[p],score,isGosha,instantWinEnabled:instant,matchState:clone(ms),isTeamMode:team,getTeamMembers:teams});
                    const a=hands[p], w=whands[p];
                    while(stock.length && !board.canPlayAny(a)){
                        assert.equal(web.canPlayAny(w),false);
                        a.push(stock.pop()); w.push(wstock.pop());add(count,'draws');
                    }
                    const valid=board.getValidMoves(a);
                    assert.deepEqual(web.getValidMoves(w),valid);
                    assert.deepEqual(valid.map(m=>`${m.tileIndex}:${m.openEndIndex}`).sort(),available(board,a));
                    if(!valid.length){
                        add(count,'passes');
                        assert.equal(stock.length,0);
                        const blocked=rules.resolveBlocked(context(board,hands,stock));
                        assert.deepEqual(wr.resolveBlocked(context(web,whands,wstock)),blocked);
                        if(blocked?.blocked){
                            settlement=blocked; add(count,'blocked');
                        }
                        continue;
                    }
                    const combo=!is101?board.getGoshaCombo(a):null;
                    if(!is101)assert.deepEqual(web.getGoshaCombo(w),combo);
                    let score=0, isGosha=false;
                    if(combo&&random(4)===0){
                        const firstStage=board.stageGosha(a,combo.matches), secondStage=web.stageGosha(w,combo.matches);
                        assert.ok(firstStage&&secondStage);
                        assert.deepEqual(firstStage.placements,secondStage.placements);
                        exact(firstStage.board,firstStage.placements,board.nodes.length);
                        exact(secondStage.board,secondStage.placements,web.nodes.length);
                        assert.equal(firstStage.score,secondStage.score);
                        // Qoşa is a single award for all placements, not a score per bone.
                        score=firstStage.score;
                        Object.assign(board,firstStage.board);Object.assign(web,secondStage.board);
                        hands[p]=firstStage.hand;whands[p]=secondStage.hand;
                        add(count,'qosha');add(count,'qoshaTiles',firstStage.placements.length);isGosha=true;
                    } else {
                        const move=valid[random(valid.length)];
                        const matches=valid.filter(m=>m.tileIndex===move.tileIndex);
                        if(matches.length===1)add(count,'oneEnd');
                        else {
                            add(count,'multipleEnds');
                            if(new Set(matches.map(m=>board.openEnds[m.openEndIndex].value)).size<matches.length)add(count,'samePipEnds');
                        }
                        const before={openEnds:board.openEnds.slice(),nodes:board.nodes.slice(),hand:a.slice()};
                        const firstScore=board.placeTile(a.splice(move.tileIndex,1)[0],move.openEndIndex);
                        const secondScore=web.placeTile(w.splice(move.tileIndex,1)[0],move.openEndIndex);
                        assert.equal(firstScore,secondScore);
                        plainMove(before,board,move.tileIndex,move.openEndIndex);
                        plainMove(before,web,move.tileIndex,move.openEndIndex);
                        score=is101?rules.scoreDuringPlay(board):firstScore;
                        assert.equal(score,is101?wr.scoreDuringPlay(web):secondScore);
                        add(count,'normalTiles');
                    }
                    if(score>0){scores[side(p,team)]+=score;add(count,'scoringMoves');}
                    const event=rules.resolveRoundEnd(context(board,hands,stock,score,isGosha));
                    assert.deepEqual(wr.resolveRoundEnd(context(web,whands,wstock,score,isGosha)),event);
                    if(event?.dealEnd||event?.isInstantWin){
                        settlement=event;
                        if(event.fish)add(count,'blocked');
                        else if(event.isInstantWin)add(count,'instant');
                        else add(count,'rackFinished');
                    } else if(scores.some(s=>s>=rules.matchTarget))add(count,'targetBeforeDealEnd');
                }
                assert.ok(settlement,`seed ${seed}: no legal result before upper bound`);
                assert.deepEqual(signature(web),signature(board));
                if(is101){
                    ms=settlement.matchState;
                    scores=team?settlement.teamScores:settlement.scoreboard;
                    if(settlement.tie)add(count,'ties');
                    if(settlement.dryWin)add(count,'dryWins');
                } else if(!settlement.isInstantWin) {
                    const winning=side(settlement.winnerIndex,team);
                    const eligible=scoreFac(winning);
                    const raw=hands.reduce((n,h,i)=>eligible.includes(i)?n:n+rules.handPoints(h),0);
                    const bonus=Math.min(Math.round(raw/5)*5,Math.max(0,300-scores[winning]));
                    scores[winning]+=bonus;
                }
                priorWinner=settlement.winnerIndex;
                done=Boolean(settlement.isInstantWin)||scores.some(s=>s>=rules.matchTarget);
                if(done){
                    if(scores.some(s=>s===rules.matchTarget))add(count,'exactTargets');
                    if(scores.filter(s=>s>=rules.matchTarget).length>1)add(count,'multipleLeadersOverTarget');
                }
            }
            assert.ok(done,`seed ${seed}: aborted before modeled match target`);
            add(count,'matches');
        }
        console.log(JSON.stringify({mode,players:n,team,instant,...count}));
        assert.equal(count.matches,SEEDS.length);
    });
}
