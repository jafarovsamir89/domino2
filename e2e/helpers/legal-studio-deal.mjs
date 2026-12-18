import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
export const {Board,cloneBoard}=require('../../server/board.js');
export const {Tile}=require('../../server/model.js');
export const {getRuleset}=require('../../shared/domino-rulesets.cjs');

export const rngFrom=seed=>n=>{seed=(Math.imul(seed,1664525)+1013904223)|0;return (seed>>>0)%n;};
export const packOf=Tile=>Array.from({length:7},(_,a)=>Array.from({length:7-a},(_,d)=>new Tile(a,a+d))).flat();
export const tilesAsPairs=tiles=>tiles.map(t=>[t.a,t.b]);

export function legalSnapshot({mode,players,seed,stop}) {
    const random=rngFrom(seed);
    const board=new Board(), bazaar=packOf(Tile), rules=getRuleset(mode);
    board.telephoneEnabled=board.scoringEnabled=mode==='telefon';
    const hands=Array.from({length:players},()=>Array.from({length:7},()=>bazaar.splice(random(bazaar.length),1)[0]));
    assert.ok(hands.every(h=>!rules.needsRedeal(h)));
    let opening=rules.determineFirstPlayer(hands);
    if(opening.drawToOpen)opening=rules.drawToOpen({hands,boneyard:bazaar,startPlayer:0});
    const first=hands[opening.player].splice(opening.tileIndex,1)[0];
    board.placeFirst(first);
    let player=(opening.player+1)%players;
    for(let i=0;i<=stop;i++,player=(player+1)%players){
        if(i===stop) {
            assert.equal(player,0,'required human turn');
            const all=[...hands.flat(),...bazaar,...board.nodes.map(n=>n.tile)];
            assert.equal(all.length,28);
            assert.equal(new Set(all.map(t=>t.id)).size,28,'complete double-six set with no duplicate tile');
            return {board:board.toJSON(),hands:hands.map(tilesAsPairs),bazaar:tilesAsPairs(bazaar),mode,players,seed};
        }
        const hand=hands[player];
        while(bazaar.length&&!board.canPlayAny(hand))hand.push(bazaar.pop());
        const moves=board.getValidMoves(hand);
        if(!moves.length) {
            assert.equal(board.isBlocked(hands,bazaar),false,'must not replay beyond a blocked deal');
            continue;
        }
        const chosen=moves[random(moves.length)];
        const old=board.nodes.length;
        board.placeTile(hand.splice(chosen.tileIndex,1)[0],chosen.openEndIndex);
        assert.equal(board.nodes.length,old+1);
        assert.ok(hand.length>0);
        assert.equal(board.isBlocked(hands,bazaar),false,'must not replay beyond a blocked deal');
    }
    throw new Error('No legal target step');
}
