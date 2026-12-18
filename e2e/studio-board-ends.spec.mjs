import { expect, test } from '@playwright/test';

const tile = '#player-hand .tile.playable[data-hand-index="0"]';
const ends = '#arrow-overlay .board-end-marker';

async function openPractice(page, viewport, { playerCount, konva = true, mode = 'telefon' }) {
    const origin = new URL(process.env.DOMINO_STUDIO_DEMO_URL || 'http://127.0.0.1:4173').origin;
    if (!['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname)) throw Error('Use a loopback test bundle');
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.addInitScript(() => {
        sessionStorage.setItem('dominoSplashShown','1');
        localStorage.setItem('domino-lang','az');
        window.Capacitor = { getPlatform: () => 'android' };
    });
    await page.goto(origin + '/index.html?konvaBoard=' + Number(konva));
    await page.getByTestId(`guest-mode-${mode}`).tap();
    await page.evaluate(async playerCount => {
        const g = window.game; g.playerCount = playerCount; g.isTeamMode = playerCount === 4;
        await g.startNewGame({ offlinePractice: true });
    }, playerCount);
    await page.waitForSelector('#player-hand .tile');
}

async function boot(page, viewport, kind, konva = true) {
    await openPractice(page, viewport, { playerCount:kind==='short'?2:4, konva });
    return page.evaluate(async kind => {
        const { Tile } = await import('/js/model.js'), g = window.game;
        g._turnCycleId++; clearTimeout(g._firstTurnTimeout); clearTimeout(g._aiTurnTimeout);
        g.clearTurnTimers(); g.clearRoundStage(); g.clearNextDealAdvanceTimeout();
        const players = Array.from({ length: g.playerCount }, (_, i) => ({seatIndex:i,name:'Seat '+i,isBot:i!==g.humanPlayerIndex}));
        Object.assign(g,{currentRoomState:{isTeamMode:g.playerCount===4,players},currentPlayer:g.humanPlayerIndex,
            turnInProgress:false,postMoveWindowActive:false,openingRequiredTileId:'',selectedTileIndex:-1,boneyard:[]});
        const b = new g.board.constructor();
        if (kind === 'late') {
            // The 23-tile legal audit position: two physical ends are both 'top',
            // values 4 and 1, within 3 CSS px before conflict resolution.
            let seed = (53 * 2654435761 + 23 * 2718281) | 0;
            const rng = n => { seed = (Math.imul(seed,1664525) + 1013904223) | 0; return (seed >>> 0) % n; };
            const pack = []; for(let a=0;a<=6;a++) for(let c=a;c<=6;c++) pack.push(new Tile(a,c));
            b.placeFirst(pack.splice(rng(pack.length),1)[0]);
            while(b.nodes.length<23) {
                const moves = b.getValidMoves(pack), m = moves[rng(moves.length)];
                b.placeTile(pack.splice(m.tileIndex,1)[0],m.openEndIndex);
            }
            const t = pack.splice(pack.findIndex(t => t.a===1 && t.b===4),1)[0];
            g.hands[g.humanPlayerIndex]=[t,...pack.splice(0,Math.min(4, Math.floor(pack.length/3)))];
            for(let d=1;d<4;d++) g.hands[(g.humanPlayerIndex+d)%4]=pack.splice(0,Math.ceil(pack.length/(4-d)));
        } else {
            b.placeFirst(new Tile(4,6));
            const pieces = kind === 'short' ? [[4,1]] : [[4,1],[1,2],[2,3],[3,5],[5,2],[2,0]];
            for(const [a,c] of pieces) b.placeTile(new Tile(Math.min(a,c),Math.max(a,c)),b.openEnds.findIndex(e=>e.value===a));
            const other = kind==='short'?1:0;
            g.hands[g.humanPlayerIndex]=[[other,6],[2,4],[1,5],[0,1],[3,3],[4,5],[0,0]].map(([a,c])=>new Tile(a,c));
        }
        g.board=b; g.renderState();
        return { count:b.nodes.length, tile:g.hands[g.humanPlayerIndex][0].id };
    },kind);
}

async function geometry(page) {
    return page.locator(ends).evaluateAll(buttons => buttons.map(btn => {
        const r=btn.getBoundingClientRect(), others=buttons.filter(b=>b!==btn).map(b=>b.getBoundingClientRect());
        const inside=(x,y)=>document.elementFromPoint(x,y)?.closest('.board-end-marker')===btn;
        return { key:btn.dataset.endKey, value:btn.dataset.value, index:Number(btn.dataset.openEndIndex),
            fits:r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,
            w:r.width,h:r.height,clear:others.every(b=>b.left>=r.right||b.right<=r.left||b.top>=r.bottom||b.bottom<=r.top),
            grid:[.15,.5,.85].flatMap(x=>[.15,.5,.85].map(y=>inside(r.left+r.width*x,r.top+r.height*y))).every(Boolean),
            x:r.left+r.width/2,y:r.top+r.height/2 };
    }));
}
test.use({ hasTouch:true, isMobile:true, serviceWorkers:'block' });

for(const [kind,viewport,value] of [
    ['late',{width:640,height:360},4],['late',{width:640,height:360},1],
    ['side',{width:320,height:712},6],['side',{width:320,height:712},0],
]) test(`${kind}: physical tap on ${value} commits at the exact parent and no other`,async({page})=>{
    const before=await boot(page,viewport,kind);
    await page.locator(tile).tap();
    const marks=await geometry(page);
    expect(marks).toHaveLength(2);
    for(const m of marks) {
        expect(m).toMatchObject({clear:true,grid:true,fits:true});
        expect(Math.min(m.w,m.h)).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(()=>[window.scrollX,window.scrollY,document.documentElement.scrollWidth<=innerWidth])).toEqual([0,0,true]);
    const chosen=marks.find(m=>m.value===String(value));
    const parent=await page.evaluate(i=>{const {nodeId,side}=window.game.board.openEnds[i];return {nodeId,side};}, chosen.index);
    await page.touchscreen.tap(chosen.x,chosen.y);
    await expect.poll(()=>page.evaluate(p=>{
        const b=window.game.board;return [b.nodes.length,b.nodes[b.nodes[p.nodeId].connections[p.side]]?.tile.id];
    },parent)).toEqual([before.count+1,before.tile]);
    await expect(page.locator(ends)).toHaveCount(0);
});

for(const [kind,konva] of [['short',true],['side',true],['short',false]]) {
    test(`selection survives 10 resize cycles without a move: ${kind}, Konva ${konva}`,async({page})=>{
        test.setTimeout(45000);
        const before=await boot(page,{width:390,height:844},kind,konva);
        await page.locator(tile).press('Enter');
        const keys=(await geometry(page)).map(m=>m.key).sort();
        expect(keys).toHaveLength(2);
        const focusedKey = await page.evaluate(()=>document.activeElement?.dataset.endKey);
        expect(keys).toContain(focusedKey);
        for(let n=0;n<10;n++){
            await page.setViewportSize(n%2===0?{width:844,height:390}:{width:390,height:844});
            for (const delay of [350,650]) {
                await page.waitForTimeout(delay); // beyond both resize timers; also assert at 1 s
                const actual=await geometry(page);
                expect(actual.map(m=>m.key).sort()).toEqual(keys);
                expect(await page.evaluate(()=>document.activeElement?.dataset.endKey)).toBe(focusedKey);
                for(const mark of actual)expect(mark).toMatchObject({clear:true,fits:true,grid:true});
                expect(await page.evaluate(()=>[window.game.selectedTileIndex,window.game.board.nodes.length])).toEqual([0,before.count]);
            }
        }
        await page.keyboard.press('Escape');
        await expect(page.locator(tile)).toBeFocused();
        await expect(page.locator(ends)).toHaveCount(0);
    });
}

test('cancelled pointer, Android Back event, stale tile, and a reordered end list cannot choose the other end',async({page})=>{
    const before=await boot(page,{width:320,height:712},'side');
    await page.locator(tile).tap();
    const {x,y}= (await geometry(page))[0];
    // Native Android edge-to-Back delivery is a separate emulator/device check.
    const cdp=await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
    await expect(page.locator(ends)).toHaveCount(2);
    await page.evaluate(()=>window.dispatchEvent(new Event('domino-android-back')));
    await expect(page.locator(ends)).toHaveCount(0);
    expect(await page.evaluate(()=>window.game.board.nodes.length)).toBe(before.count);
    await page.locator(tile).tap();
    await page.evaluate(()=>{
        const g=window.game,h=g.hands[g.humanPlayerIndex];
        [h[0],h[1]]=[h[1],h[0]];
    });
    await page.locator(ends).first().tap();
    await expect(page.locator(ends)).toHaveCount(0);
    expect(await page.evaluate(()=>[window.game.selectedTileIndex,window.game.board.nodes.length])).toEqual([-1,before.count]);
    await page.evaluate(()=>{const g=window.game,h=g.hands[g.humanPlayerIndex];[h[0],h[1]]=[h[1],h[0]];g.renderState();});
    await page.locator(tile).tap();
    const selected=page.locator(ends+'[data-value="6"]');
    const parent=await selected.evaluate(el=>window.game.board.openEnds[Number(el.dataset.openEndIndex)].nodeId);
    await page.evaluate(()=>window.game.board.openEnds.reverse());
    await selected.tap();
    expect(await page.evaluate(parent=>{
        const b=window.game.board;return [b.nodes.length,Object.values(b.nodes.at(-1).connections).includes(parent)];
    },parent)).toEqual([before.count+1,true]);
});

async function seedTeam101(page, seed, score) {
    return page.evaluate(async ({seed,score})=>{
        const {createFullSet}=await import('/js/model.js'),g=window.game;
        g._turnCycleId++; clearTimeout(g._firstTurnTimeout); clearTimeout(g._aiTurnTimeout);
        g.clearTurnTimers(); g.clearRoundStage(); g.clearNextDealAdvanceTimeout();
        g.ais=[];
        const b=g.configureBoardForCurrentMode(new g.board.constructor()), pack=createFullSet();
        // Fixed complete double-six deal; replay the actual 101 opening and passes.
        const next=n=>{seed=(Math.imul(seed,1664525)+1013904223)|0;return (seed>>>0)%n;};
        const hands=Array.from({length:4},()=>Array.from({length:7},()=>pack.splice(next(pack.length),1)[0]));
        const opening=g.ruleset.determineFirstPlayer(hands);
        b.placeFirst(hands[opening.player].splice(opening.tileIndex,1)[0]);
        let pi=(opening.player+1)%4;
        for(let ticks=0;ticks<32&&(pi!==0||hands[0].length>1);ticks++,pi=(pi+1)%4) {
            const valid=b.getValidMoves(hands[pi]);
            if(valid.length) {
                const move=valid[next(valid.length)];
                b.placeTile(hands[pi].splice(move.tileIndex,1)[0],move.openEndIndex);
                if(!hands[pi].length) throw Error('Fixture ended before the target turn');
            } else if(b.isBlocked(hands,pack)) throw Error('Fixture was already blocked');
        }
        if(pi!==0||hands[0].length!==1) throw Error('Fixture did not reach the target turn');
        g.board=b; g.hands=hands;g.boneyard=pack;
        g.currentPlayer=g.humanPlayerIndex;
        g.openingRequiredTileId='';g.turnInProgress=false;g.postMoveWindowActive=false;
        const rules=g.ruleset.createMatchState(4,true);
        for(const [i,scored] of score.entries()) Object.assign(rules.sides[i],{scored,enteredBoard:true});
        g.syncClassic101ScoreState(rules);
        g.renderState();
        return {mode:g.mode,nodes:b.nodes.length,hands:hands.map(h=>h.map(t=>t.id)),score:g.teamScores.slice()};
    },{seed,score});
}

test('a legal 23-bone team 101 chain ends at exactly 101 from the chosen physical end', async ({page})=>{
    await openPractice(page,{width:640,height:360},{playerCount:4,mode:'101'});
    // Seat 0 retains 0–5 against the 0 and 5 physical ends.
    const fixture=await seedTeam101(page,19,[83,37]);
    expect(fixture).toEqual({mode:'classic101',nodes:23,hands:[['0-5'],['3-5'],['2-3','2-5'],['5-5']],score:[83,37]});
    await expect(page.locator('#gosha-btn')).toHaveCount(0);
    await page.locator(tile).tap();
    const marks=await geometry(page);
    expect(marks.map(m=>+m.value).sort()).toEqual([0,5]);
    expect(marks.every(m=>m.clear&&m.fits&&m.grid)).toBe(true);
    const chosen=marks.find(m=>m.value==='5'), excluded=marks.find(m=>m.value==='0');
    const anchors=await page.evaluate(indexes=>indexes.map(i=>{
        const {nodeId,side}=window.game.board.openEnds[i];return {nodeId,side};
    }),[chosen.index,excluded.index]);
    await page.touchscreen.tap(chosen.x,chosen.y);
    expect(await page.evaluate(points=>{
        const g=window.game,b=g.board;
        return {id:b.nodes.at(-1).tile.id, nodes:b.nodes.length, beforePayout:g.teamScores.slice(),
            connected:points.map(({nodeId,side})=>b.nodes[nodeId].connections[side]??null),
            remaining:g.hands[0].length};
    },anchors)).toEqual({id:'0-5',nodes:24,beforePayout:[83,37],connected:[23,null],remaining:0});
    await expect(page.locator('#game-over-screen')).toBeVisible({timeout:10000});
    await expect(page.locator('#game-over-details')).toContainText('101');
    expect(await page.evaluate(()=>{
        const g=window.game;
        return {score:g.teamScores,wins:g.teamRoundWins,matchOver:g.matchOver,winner:g.getMatchWinnerIndex()};
    })).toEqual({score:[101,37],wins:[1,0],matchOver:true,winner:0});
});

for(const surface of ['rack','end']) test(`a lifecycle pause must drop a held 101 touch on the ${surface}`,async({page})=>{
    await page.addInitScript(()=>{
        let hidden=false;
        Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});
        Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>hidden?'hidden':'visible'});
        window.replayPlacementVisibility=value=>{
            hidden=value;
            document.dispatchEvent(new Event('visibilitychange'));
        };
    });
    await openPractice(page,{width:320,height:712},{playerCount:4,mode:'101'});
    // The same printed pip identifies two different physical targets for the last double.
    expect(await seedTeam101(page,79,[79,37])).toEqual({
        mode:'classic101',nodes:24,hands:[['4-4'],['5-5'],['0-0'],['6-6']],score:[79,37]
    });
    if(surface==='end') await page.locator(tile).tap();
    const held=surface==='rack'?page.locator(tile):page.locator(ends+'[data-side="bottom"]');
    const marks=surface==='end'?await geometry(page):[];
    if(surface==='end') {
        expect(marks.map(m=>m.value)).toEqual(['4','4']);
        expect(new Set(marks.map(m=>m.key)).size).toBe(2);
    }
    const r=await held.boundingBox();
    expect(r).not.toBeNull();
    const cdp=await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:r.x+r.width/2,y:r.y+r.height/2}]});
    await page.evaluate(surface=>{
        // Deliver a DOM lifecycle event alone: some interruptions also send
        // pointercancel or blur, but neither is assumed by this regression.
        if(surface==='rack') window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
        else {
            window.replayPlacementVisibility(true);
            window.replayPlacementVisibility(false);
        }
    },surface);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    expect(await page.evaluate(()=>{
        const g=window.game;return [g.selectedTileIndex,g.board.nodes.length,g.hands[0].map(t=>t.id),g.teamScores.slice()];
    })).toEqual([surface==='rack'?-1:0,24,['4-4'],[79,37]]);
    await expect(page.locator(ends)).toHaveCount(surface==='rack'?0:2);
    if(surface==='rack') await page.locator(tile).tap();
    const fresh=page.locator(ends+'[data-side="bottom"]');
    const parents=await page.locator(ends).evaluateAll(el=>el.map(e=>{
        const {nodeId,side}=window.game.board.openEnds[+e.dataset.openEndIndex];return {nodeId,side};
    }));
    await fresh.tap();
    expect(await page.evaluate(points=>{
        const b=window.game.board;
        return [b.nodes.length,b.nodes.at(-1).tile.id,points.map(({nodeId,side})=>[side,b.nodes[nodeId].connections[side]??null])];
    },parents)).toEqual([25,'4-4',[['right',null],['bottom',24]]]);
    await expect(page.locator('#game-over-screen')).toBeVisible({timeout:10000});
    expect(await page.evaluate(()=>window.game.teamScores)).toEqual([101,37]);
});

for (const konva of [true,false]) test(`a fixed-camera preview lands within 2 CSS px with matching orientation (Konva ${konva})`, async ({page}) => {
    await boot(page, {width:390,height:844},'side',konva);
    // Scan legal, seeded positions for a move inside the established bounds of the board:
    // a committed move that must expand the bounds instead shows the orientation sample only.
    const picked = await page.evaluate(async () => {
        const {createFullSet}=await import('/js/model.js'), g=window.game;
        for(let seed=1;seed<=24;seed++){
            const b=new g.board.constructor(), pack=createFullSet();
            let s=seed, random=n=>{s=(Math.imul(s,1664525)+1013904223)|0;return (s>>>0)%n;};
            b.placeFirst(pack.splice(random(pack.length),1)[0]);
            const goal=13+seed%9;
            while(b.nodes.length<goal){
                const moves=b.getValidMoves(pack);if(!moves.length)break;
                const m=moves[random(moves.length)];b.placeTile(pack.splice(m.tileIndex,1)[0],m.openEndIndex);
            }
            g.board=b;g.hands[g.humanPlayerIndex]=[...pack];g.renderState();
            const valid=b.getValidMoves(pack);
            for (const m of valid) {
                if(valid.filter(v=>v.tileIndex===m.tileIndex).length<2) continue;
                const t=pack[m.tileIndex];
                g.hands[g.humanPlayerIndex]=[t,...pack.filter(x=>x!==t&&!x.isDouble).slice(0,5)];g.renderState();
                const first=g.renderer.inspectEndPlacement(b,m.openEndIndex,t);
                if(!first?.rect) continue;
                return { before:b.nodes.length, index:m.openEndIndex, id:t.id };
            }
        }
        throw Error('No fixed-frame two-end fixture');
    });
    await page.evaluate(()=>{
        const g=window.game;
        g.turnDeadlineAt=g.getSyncedNow()+12000;
        g.turnDurationMs=15000;
        g.playerNames[g.currentPlayer]='Qonaq Oyuncu';
        g.updateTurnTimerHud();
    });
    await page.locator(tile).press('Enter');
    const button=page.locator(ends+`[data-open-end-index="${picked.index}"]`);
    await button.focus();
    const ghost=page.locator('.board-placement-ghost');
    await expect(ghost).toBeVisible();
    const before=await ghost.evaluate(el=>{
        const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,a:+el.dataset.a,b:+el.dataset.b,orientation:el.dataset.orientation};
    });
    expect(await page.evaluate(()=>window.game.board.nodes.length)).toBe(picked.before);
    const stage=page.locator('#board-container');
    const stageBefore=await stage.boundingBox();
    const ticks=await ghost.evaluate(async el=>{
        const g=window.game, stableNow=g.getSyncedNow;
        const avatar=document.querySelector('#turn-timer-avatar'), ring=document.querySelector('#turn-timer-ring');
        const avatarText=avatar.firstChild, previousAngle=ring.style.getPropertyValue('--turn-angle');
        const initiallyUrgent=ring.classList.contains('is-urgent');
        const original=el.getBoundingClientRect(), time=stableNow.call(g);
        let drift=0;
        try {
            for(let i=1;i<=12;i++) {
                g.getSyncedNow=()=>time+200*i;
                g.updateTurnTimerHud();
                await new Promise(requestAnimationFrame);
                const r=el.getBoundingClientRect();
                drift=Math.max(drift,Math.hypot(r.left+r.width/2-original.left-original.width/2,
                    r.top+r.height/2-original.top-original.height/2));
            }
            return {drift,unchanged:avatar.firstChild===avatarText&&avatar.textContent==='QO',
                progressed:ring.style.getPropertyValue('--turn-angle')!==previousAngle,
                crossedUrgency:!initiallyUrgent&&ring.classList.contains('is-urgent'),
                sameGhost:el.isConnected};
        } finally { g.getSyncedNow=stableNow; }
    });
    expect(ticks).toMatchObject({unchanged:true,progressed:true,crossedUrgency:true,sameGhost:true});
    expect(ticks.drift).toBeLessThanOrEqual(.1);
    console.log(`clock-tick ${konva?'Konva':'DOM'} ghost drift: ${ticks.drift.toFixed(3)} CSS px`);
    await button.press('Enter');
    await expect(ghost).toHaveCount(0);
    await page.evaluate(async () => {
        await window.game._boardAnimationPromise;
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    });
    const result=await page.evaluate(({id,konva})=>{
        const g=window.game,r=g.renderer,node=g.board.nodes.at(-1);
        const rect=konva?r._konvaBoardRenderer.getTileRect(id):r.boardEl.querySelector(`.board-layout .board-tile[data-tile-id="${id}"]`).getBoundingClientRect();
        return {x:rect.left+rect.width/2,y:rect.top+rect.height/2,a:node.displayA,b:node.displayB,orientation:node.orientation,nodes:g.board.nodes.length,id:node.tile.id};
    },{id:picked.id,konva});
    expect(result).toMatchObject({id:picked.id,nodes:picked.before+1,a:before.a,b:before.b,orientation:before.orientation});
    const error=Math.hypot(result.x-before.x,result.y-before.y);
    console.log(`fixed-camera ${konva?'Konva':'DOM'} centre error: ${error.toFixed(3)} CSS px`);
    const stageAfter=await stage.boundingBox();
    expect(stageAfter.height).toBeCloseTo(stageBefore.height,1);
    expect(stageAfter.y).toBeCloseTo(stageBefore.y,1);
    expect(error).toBeLessThanOrEqual(2);
});

test('a camera refit shows an oriented sample, not a misleading spot on the old board', async({page}) => {
    const before=await boot(page,{width:390,height:844},'short');
    await page.locator(tile).press('Enter');
    const button=page.locator(ends+'[data-value="1"]');
    await button.focus();
    await expect(page.locator('#arrow-overlay .board-choice-caption .board-placement-print')).toBeVisible();
    await expect(page.locator('.board-placement-ghost')).toHaveCount(0);
    expect(await page.evaluate(()=>window.game.board.nodes.length)).toBe(before.count);
    const sample=await page.locator('#arrow-overlay .board-placement-print').evaluate(el=>[+el.dataset.a,+el.dataset.b,el.dataset.orientation]);
    await button.press('Space');
    expect(await page.evaluate(()=>{const n=window.game.board.nodes.at(-1);return [n.displayA,n.displayB,n.orientation];})).toEqual(sample);
});

test('640×360: the four-seat rack leaves both the Qoşa control and the table reachable', async({page})=>{
    await boot(page,{width:640,height:360},'side');
    const before=await page.evaluate(async()=>{
        const {Tile}=await import('/js/model.js'),g=window.game;
        g.ais=[]; g.board=new g.board.constructor();g.board.placeFirst(new Tile(2,3));
        g.hands[g.humanPlayerIndex]=[[2,2],[3,3],[0,3]].map(([a,b])=>new Tile(a,b));
        g.teamScores=[60,70];g.renderState();
        return g.teamScores[g.getTeam(g.humanPlayerIndex)];
    });
    const button=page.locator('#gosha-btn');
    await expect(button).toBeVisible();
    const hit=await button.evaluate(btn=>{
        const r=btn.getBoundingClientRect(),b=document.querySelector('#board-container').getBoundingClientRect();
        const h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
        return {visible:r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth,hit:h===btn||btn.contains(h),
                boardHeight:b.height,noPageOverflow:document.documentElement.scrollWidth<=innerWidth};
    });
    expect(hit).toMatchObject({visible:true,hit:true,noPageOverflow:true});expect(hit.boardHeight).toBeGreaterThan(44);
    await button.tap();
    await expect.poll(()=>page.evaluate(()=>{const g=window.game;return [g.board.nodes.length,g.teamScores[g.getTeam(g.humanPlayerIndex)]];})).toEqual([3,before+10]);
});

test('while Qoşa can change the rack, previewing a regular two-end bone never promises a screen point',async({page})=>{
    await boot(page,{width:640,height:360},'side');
    await page.evaluate(async()=>{
        const {Tile}=await import('/js/model.js'),g=window.game;
        g.board=new g.board.constructor();g.board.placeFirst(new Tile(1,2));
        g.board.placeTile(new Tile(1,3),g.board.openEnds.findIndex(e=>e.value===1));
        g.hands[g.humanPlayerIndex]=[[2,3],[2,2],[3,3],[0,0]].map(([a,b])=>new Tile(a,b));
        g.renderState();
    });
    await expect(page.locator('#gosha-btn')).toBeVisible();
    await page.locator(tile).press('Enter');
    await expect(page.locator(ends)).toHaveCount(2);
    for(const button of await page.locator(ends).all()){
        await button.focus();
        await expect(page.locator('.board-choice-caption .board-placement-print')).toBeVisible();
        await expect(page.locator('.board-placement-ghost')).toHaveCount(0);
    }
    expect(await page.evaluate(()=>window.game.board.nodes.length)).toBe(2);
});
