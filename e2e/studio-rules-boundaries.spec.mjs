import {expect,test} from '@playwright/test';
import {legalSnapshot} from './helpers/legal-studio-deal.mjs';

test.use({hasTouch:true,isMobile:true,viewport:{width:390,height:844},serviceWorkers:'block'});
const marker='#arrow-overlay .board-end-marker';
const hand='#player-hand';
const bone=(page,id)=>page.locator(`${hand} .tile[data-tile-id="${id}"]`);
const bazaar=page=>page.locator('#draw-btn');
const pass=page=>page.locator('#pass-btn');

async function openPractice(page, mode, seats, viewport, prepare,{instant=false}={}){
    const origin=new URL(process.env.DOMINO_STUDIO_DEMO_URL).origin;
    if(!origin.startsWith('http://127.0.0.1:'))throw Error('Use the isolated local Studio bundle');
    await page.context().route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await page.context().routeWebSocket('**/*',r=>r.close());
    await page.addInitScript(()=>{
        sessionStorage.setItem('dominoSplashShown','1');
        localStorage.setItem('domino-lang','en');
        window.Capacitor={getPlatform:()=> 'android'};
    });
    if(viewport)await page.setViewportSize(viewport);
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.goto(origin+'/index.html');
    const modeButton=page.getByTestId(mode==='classic101'?'guest-mode-101':'guest-mode-telefon');
    if(seats===2){
        await modeButton.tap();
        if(prepare)await prepare(page);
        await page.getByTestId('guest-play').tap();
    } else {
        await page.locator('#studio-tester-login').tap();
        await page.waitForFunction(()=>window.game?.authResolved&&window.game.accountOnline);
        await modeButton.tap();
        const solo=page.locator('#open-solo-modal-btn');
        if(!await solo.isVisible()){
            await page.locator('#account-btn').tap();
            await page.locator('[data-profile-tab="settings"]').tap();
        }
        await solo.tap();
        await page.locator(`#player-count-group [data-value="${seats}"]`).tap();
        const name=page.locator('#player-name');
        if(!(await name.inputValue()).trim())await name.fill('QA Player');
        if(mode==='telefon')await page.locator('#instant-win-setting').setChecked(instant);
        await page.locator('#start-game-btn').tap();
    }
    await expect(page.locator('#game-screen.active #player-hand .tile').first()).toBeVisible();
    await expect.poll(()=>page.evaluate(()=>{
        const g=window.game;
        return [g.mode,g.playerCount,g.isTeamMode,Boolean(g.network.isMultiplayer)];
    })).toEqual([mode,seats,false,false]);
}
test.beforeEach(()=>test.skip(process.env.DOMINO_STUDIO_DEMO_QA!=='1','Requires the generated isolated Studio entry'));

async function live(page){
    return page.evaluate(()=>{
        const g=window.game;
        return { nodes:g.board.nodes.map(n=>n.tile.id),hand:g.hands[0].map(t=>t.id), scores:g.scores.slice(),
            wins:g.roundWins.slice(),actor:g.currentPlayer,round:g.matchRound,deal:g.deal, stock:g.boneyard.length,
            match:g.matchOver,roundOver:g.roundOver,active:g.gameActive,id:g.currentMatchSessionId };
    });
}
async function seed(page,{mode,players,seed,stop,scores=null,bots=false}){
    const fixture=legalSnapshot({mode,players,seed,stop});
    return page.evaluate(async({fixture,scores,bots})=>{
        const g=window.game,{Tile}=await import('/js/model.js');
        if(g.mode!==fixture.mode||g.playerCount!==fixture.players)throw Error('User entry did not match fixture mode and seats');
        g._turnCycleId++;g.clearTurnTimers();g.clearNextDealAdvanceTimeout();g.clearRoundStage();
        g.board=g.board.constructor.fromJSON(fixture.board);
        g.hands=fixture.hands.map(hand=>hand.map(([a,b])=>new Tile(a,b)));
        g.boneyard=fixture.bazaar.map(([a,b])=>new Tile(a,b));
        if(!bots)g.ais=[];
        Object.assign(g,{currentPlayer:0,turnInProgress:false,matchOver:false,roundOver:false,gameActive:true,
            openingRequiredTileIndex:-1,openingRequiredTileId:'',selectedTileIndex:-1});
        if(scores)g.scores=scores;
        g.renderState();
        return {count:g.board.nodes.length,hand:g.hands[0].map(t=>t.id),stock:g.boneyard.length};
    },{fixture,scores,bots});
}
async function physicalEnd(page,pip,parent,side){
    const matches=await page.locator(marker).evaluateAll((els,{pip,parent,side})=>els
        .filter(el=>{
            const e=window.game.board.openEnds[Number(el.dataset.openEndIndex)];
            return e?.value===pip&&e.nodeId===parent&&e.side===side;
        }).map(el=>{
            const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
            return {x,y,owned:document.elementFromPoint(x,y)?.closest('.board-end-marker')===el};
        }),{pip,parent,side});
    expect(matches).toHaveLength(1);
    expect(matches[0].owned).toBe(true);
    await page.touchscreen.tap(matches[0].x,matches[0].y);
}
const linked=(page,nodeId,side)=>page.evaluate(({nodeId,side})=>{
    return window.game.board.nodes[nodeId].connections[side]??null;
},{nodeId,side});

for(const mode of ['telefon','classic101'])for(const seats of [2,3,4])test(`user entry ${mode}/${seats} seats deals the full double-six set`,async({page})=>{
    await openPractice(page,mode,seats);
    const observed=await page.evaluate(()=>{
        const g=window.game;
        const all=[...g.hands.flat(),...g.boneyard,...g.board.nodes.map(n=>n.tile)];
        return {racks:g.hands.map(h=>h.length),stock:g.boneyard.length,unique:new Set(all.map(t=>t.id)).size,
            board:g.board.nodes.length,target:g.ruleset.matchTarget,labels:g.playerNames.length};
    });
    expect(observed).toMatchObject({unique:28,board:0,target:mode==='classic101'?101:365,labels:seats});
    expect(observed.racks).toHaveLength(seats);
    expect(observed.racks.every(n=>n>=7)).toBe(true);
    expect(observed.racks.reduce((sum,n)=>sum+n,observed.stock)).toBe(28);
    if(mode==='telefon'||seats===4)expect(observed.racks).toEqual(Array(seats).fill(7));
});

test('101 opening with no positive double: clockwise Bazaar draws ignore 0–0 and require the first 1–1',async({page})=>{
    await openPractice(page,'classic101',2,undefined,p=>p.evaluate(async()=>{
        const {createFullSet}=await import('/js/model.js');
        const all=createFullSet();
        const pick=id=>all.splice(all.findIndex(t=>t.id===id),1)[0];
        const openingDraws=['1-1','2-6','0-0'].map(pick); // from the top: 0–0, 2–6, 1–1
        const ids=all.filter(t=>!t.isDouble).slice(0,14).map(t=>t.id);
        const dealt=ids.map(pick);
        // Seed only the cards. Start, opening decision, rendering and play use the app.
        window.game.dealHandsWithValidation=()=>({hands:[dealt.slice(0,7),dealt.slice(7)],boneyard:[...all,...openingDraws]});
    }));
    await expect(page.locator(`${hand} .tile.playable`)).toHaveCount(1);
    await expect(bone(page,'1-1')).toHaveClass(/\bplayable\b/);
    await expect(bone(page,'0-0')).not.toHaveClass(/\bplayable\b/);
    expect(await page.evaluate(()=>{
        const g=window.game;
        g.ais=[];
        return [g.board.nodes.length,g.hands.map(h=>h.slice(-1)[0].id),g.boneyard.length,g.currentPlayer,g.openingRequiredTileId];
    })).toEqual([0,['1-1','2-6'],11,0,'1-1']);
    const wrong=await bone(page,'0-0').boundingBox();
    expect(wrong).not.toBeNull();
    await page.touchscreen.tap(wrong.x+wrong.width/2,wrong.y+wrong.height/2);
    expect((await live(page)).nodes).toEqual([]);
    await bone(page,'1-1').tap();
    await expect.poll(()=>live(page)).toMatchObject({nodes:['1-1'],actor:1,stock:11,scores:[0,0]});
    expect(await page.evaluate(()=>window.game.openingRequiredTileId)).toBe('');
});

test('101 three seats: two bad Bazaar draws, then only one playable bone and one physical end',async({page})=>{
    await openPractice(page,'classic101',3,{width:320,height:712});
    expect(await seed(page,{mode:'classic101',players:3,seed:33,stop:15})).toEqual({count:16,hand:['0-4','4-6'],stock:6});
    await expect(pass(page)).toBeDisabled();
    for(const [i,id] of ['5-5','4-5','3-4'].entries()){
        await expect(bazaar(page)).toBeEnabled();
        await bazaar(page).tap();
        const s=await live(page);
        expect([s.nodes.length,s.hand.at(-1),s.stock,s.actor]).toEqual([16,id,5-i,0]);
    }
    await expect(bazaar(page)).toBeDisabled();
    await expect(pass(page)).toBeDisabled();
    await expect(page.locator(`${hand} .tile.playable`)).toHaveCount(1);
    await bone(page,'3-4').tap();
    expect(await linked(page,13,'top')).toBe(16);
    await expect(page.locator(marker)).toHaveCount(0);
    await expect.poll(()=>live(page)).toMatchObject({actor:1,stock:3,scores:[0,0,0],hand:['0-4','4-6','5-5','4-5']});
});

test('101 three seats: drain Bazaar without a fitting stone, tap Pass once, settle a blocked deal and start the next',async({page})=>{
    await openPractice(page,'classic101',3);
    expect(await seed(page,{mode:'classic101',players:3,seed:16,stop:20})).toEqual({count:21,hand:['2-2','4-4'],stock:2});
    for(const [i,id] of ['0-2','0-0'].entries()){
        await expect(pass(page)).toBeDisabled();
        await bazaar(page).tap();
        const s=await live(page);
        expect([s.nodes.length,s.hand.at(-1),s.stock,s.actor]).toEqual([21,id,1-i,0]);
    }
    await expect(bazaar(page)).toBeDisabled();
    await expect(pass(page)).toBeEnabled();
    await pass(page).tap();
    const result=page.locator('#round-end-screen.active');
    await expect(result).toBeVisible();
    // Raw hands: 14, 8, 18. Lowest rack takes the opponents' 32, including zero for 0–0 in 101.
    expect(await live(page)).toMatchObject({active:false,roundOver:false,deal:2,round:1,stock:0,scores:[0,32,0],wins:[0,0,0]});
    await expect(result).toContainText('32');
    const rider=await page.evaluate(()=>({last:window.game.lastDealWinner,next:window.game._nextDealAdvanceTimeout!=null}));
    expect(rider).toEqual({last:1,next:true});
    await expect(result).toBeHidden({timeout:9000});
    await expect.poll(()=>live(page)).toMatchObject({active:true,deal:2,round:1,scores:[0,32,0]});
});

test('101 three-seat blocked tie carries all pips forward and does not mark either tied player a winner',async({page})=>{
    await openPractice(page,'classic101',3);
    expect(await seed(page,{mode:'classic101',players:3,seed:2245,stop:18}))
        .toEqual({count:19,hand:['2-5','4-4','2-2','4-5','2-3'],stock:2});
    for(const id of ['0-3','0-2']){
        await bazaar(page).tap();
        expect((await live(page)).hand.at(-1)).toBe(id);
    }
    await pass(page).tap();
    const result=page.locator('#round-end-screen.active');
    await expect(result).toBeVisible();
    expect(await live(page)).toMatchObject({scores:[0,0,0],wins:[0,0,0],deal:2,round:1,stock:0});
    expect(await page.evaluate(()=>{
        const g=window.game;
        return [g.lastClassic101RoundResult.tie,g.lastClassic101RoundResult.scoreDelta,g.matchRuleState.carryPoints];
    })).toEqual([true,0,50]);
    await expect(result.locator('.round-end-winner-row')).toHaveCount(0,{timeout:1000});
    const raw = await result.locator('.club-ledger').allTextContents();
    expect(raw.filter(label=>label.startsWith('Pips remaining')).map(label=>Number(label.split(': ')[1])).sort((a,b)=>a-b))
        .toEqual([6,6,38]);
    await expect(result).toBeHidden({timeout:9000});
    expect(await page.evaluate(()=>window.game.matchRuleState.carryPoints)).toBe(50);
});

test('Telefon 3-seat FFA: a legal last tile pays exactly 365 and visible Rematch starts a clean match',async({page})=>{
    await openPractice(page,'telefon',3,{width:640,height:360});
    const before=await seed(page,{mode:'telefon',players:3,seed:4,stop:18,scores:[350,315,260]});
    expect(before).toEqual({count:19,hand:['1-5'],stock:5});
    const branch=await page.evaluate(()=>{
        const g=window.game;
        return g.validMoves.map(m=>{const {nodeId,side,value}=g.board.openEnds[m.openEndIndex];return [nodeId,side,value];});
    });
    await bone(page,'1-5').tap();
    if(branch.length>1)await physicalEnd(page,1,18,'top');
    expect(await linked(page,18,'top')).toBe(19);
    const result=page.locator('#game-over-screen.active');
    await expect(result).toBeVisible({timeout:8000});
    const final=await live(page);
    expect(final).toMatchObject({match:true,roundOver:true,hand:[],scores:[365,315,260],wins:[1,0,0]});
    await expect(result).toContainText('365');
    await page.locator('#new-game-btn').tap();
    await expect(result).toBeHidden();
    await expect.poll(()=>live(page)).toMatchObject({active:true,match:false,roundOver:false,deal:1,round:1,scores:[0,0,0],wins:[0,0,0]});
    expect((await live(page)).id).not.toEqual(final.id);
});

test('Telefon four-seat FFA: visible Qoşa lands two exact connections and awards twenty only once',async({page})=>{
    await openPractice(page,'telefon',4,{width:640,height:360});
    expect(await seed(page,{mode:'telefon',players:4,seed:27,stop:15,scores:[120,125,90,110]}))
        .toEqual({count:16,hand:['4-4','0-0','2-2'],stock:0});
    const button=page.locator('#gosha-btn');
    await expect(button).toBeVisible();
    await button.tap();
    await expect.poll(()=>live(page)).toMatchObject({hand:['0-0'],scores:[140,125,90,110]});
    expect(await linked(page,9,'right')).toBe(16);
    expect(await linked(page,15,'top')).toBe(17);
    expect((await live(page)).nodes.slice(-2)).toEqual(['2-2','4-4']);
    await expect(button).toHaveCount(0);
    await expect.poll(()=>live(page),{timeout:6000}).toMatchObject({actor:1,scores:[140,125,90,110]});
});

for(const instant of [true,false]) test(`Telefon FFA: a legal 35-point two-bone Qoşa respects the instant setting ${instant}`,async({page})=>{
    await openPractice(page,'telefon',4,undefined,undefined,{instant});
    const initial=await seed(page,{mode:'telefon',players:4,seed:20623,stop:17,scores:[185,255,190,200]});
    expect(initial).toEqual({count:16,hand:['4-4','6-6','1-4','1-1'],stock:0});
    expect(await page.evaluate(()=>window.game.instantWinEnabled)).toBe(instant);
    const actor=await page.evaluate(()=>window.game.playerNames[0]);
    const button=page.locator('#gosha-btn');
    await expect(button).toBeVisible();
    await button.tap();
    await expect.poll(()=>live(page)).toMatchObject({hand:['1-4','1-1'],scores:[220,255,190,200]});
    expect(await linked(page,13,'right')).toBe(16);
    expect(await linked(page,15,'top')).toBe(17);
    expect((await live(page)).nodes.slice(-2)).toEqual(['4-4','6-6']);
    const result=page.locator('#game-over-screen.active');
    if(instant){
        await expect(result).toBeVisible();
        await expect(page.locator('#game-over-title')).toContainText(actor);
        expect(await live(page)).toMatchObject({match:true,scores:[220,255,190,200]});
    } else {
        await expect.poll(()=>live(page),{timeout:6000}).toMatchObject({actor:1,match:false,scores:[220,255,190,200]});
        await expect(result).toHaveCount(0);
    }
});

test('101 3-seat FFA: actual turn timeout presents one result and resets scores only on the next round',async({page})=>{
    await openPractice(page,'classic101',3);
    await seed(page,{mode:'classic101',players:3,seed:33,stop:15});
    const expected=await page.evaluate(()=>{
        const g=window.game;
        // Already on the last second of the normal human clock; no direct settlement calls.
        const match=g.ruleset.createMatchState(3,false);
        for(const [i,n] of [60,55,31].entries())Object.assign(match.sides[i],{scored:n,enteredBoard:true});
        match.carryPoints=18;
        g.syncClassic101ScoreState(match);
        g.deal=4;
        g.renderState();
        g.startTurnTimer(g.getSyncedNow()+650);
        return {winner:g.findTimeoutWinner(0),hand:g.hands[0].map(t=>t.id)};
    });
    expect(expected).toEqual({winner:1,hand:['0-4','4-6']});
    const modal=page.locator('#round-end-screen.active');
    await expect(modal).toBeVisible();
    expect(await live(page)).toMatchObject({roundOver:true,round:2,deal:4,scores:[60,55,31],wins:[0,1,0],hand:expected.hand});
    await expect(modal).toBeHidden({timeout:9000});
    await expect.poll(()=>live(page)).toMatchObject({active:true,round:2,roundOver:false,deal:1,scores:[0,0,0],wins:[0,1,0]});
    expect(await page.evaluate(()=>{
        const g=window.game;
        return [g.matchRuleState.carryPoints,g.matchRuleState.sides.map(side=>side.scored)];
    })).toEqual([0,[0,0,0]]);
});

async function fixNextDeck(page) {
    return page.evaluate(async()=>{
        const {createFullSet}=await import('/js/model.js');
        const all=createFullSet();
        const double=all.splice(all.findIndex(tile=>tile.id==='1-1'),1)[0];
        const hands=[[double,...all.slice(0,6)],all.slice(6,13)],boneyard=all.slice(13);
        window.game.dealHandsWithValidation=()=>({hands,boneyard});
        return {racks:hands.map(h=>h.map(t=>t.id)),stock:boneyard.map(t=>t.id)};
    });
}

for(const continuation of ['auto','next control','cold'])test(`101 timeout: ${continuation} reaches the same clean next round without carrying the previous deal`,async({page})=>{
    await openPractice(page,'classic101',2);
    await seed(page,{mode:'classic101',players:2,seed:3,stop:16,bots:true});
    const expected=await fixNextDeck(page);
    const before=await page.evaluate(()=>{
        const g=window.game, match=g.ruleset.createMatchState(2,false);
        Object.assign(match.sides[0],{scored:58,enteredBoard:true});
        Object.assign(match.sides[1],{scored:44,enteredBoard:true});
        match.carryPoints=17;
        g.syncClassic101ScoreState(match);
        g.deal=5;g.roundWins=[2,1];g.playerMissingSuits[0].add(6);
        g.renderState();
        g.startTurnTimer(g.getSyncedNow()+600);
        return {id:g.currentMatchSessionId,nodes:g.board.nodes.length};
    });
    expect(before.nodes).toBe(17);
    const result=page.locator('#round-end-screen.active');
    await expect(result).toBeVisible();
    expect(await live(page)).toMatchObject({roundOver:true,round:2,deal:5,scores:[58,44],wins:[2,2]});
    let target=page;
    if(continuation==='cold'){
        const context=page.context(),url=page.url();
        await page.close();
        target=await context.newPage();
        await target.addInitScript(()=>sessionStorage.setItem('dominoSplashShown','1'));
        await target.goto(url);
        const resume=target.locator('#resume-session-btn');
        await expect(resume).toBeVisible();
        expect(await fixNextDeck(target)).toEqual(expected);
        await resume.tap();
    } else if(continuation==='next control'){
        // Offline result ordinarily auto-dismisses. Verify the bound legacy
        // control as a DOM action, not as a user-visible touch.
        await expect(page.locator('#next-round-btn')).toBeHidden();
        await page.locator('#next-round-btn').evaluate(button=>button.click());
    }
    await expect(target.locator('#round-end-screen.active')).toHaveCount(0,{timeout:9000});
    await expect.poll(()=>target.evaluate(()=>{
        const g=window.game;return {id:g.currentMatchSessionId,board:g.board.nodes.length,
            racks:g.hands.map(h=>h.map(t=>t.id)),stock:g.boneyard.map(t=>t.id),scores:g.scores.slice(),
            wins:g.roundWins.slice(),round:g.matchRound,deal:g.deal,playing:!g.roundOver&&g.gameActive,
            internalScores:g.matchRuleState.sides.map(side=>side.scored),carry:g.matchRuleState.carryPoints,
            missing:g.playerMissingSuits.map(s=>[...s])};
    })).toEqual({id:before.id,board:0,...expected,scores:[0,0],wins:[2,2],round:2,deal:1,playing:true,
        internalScores:[0,0],carry:0,missing:[[],[]]});
    if(continuation==='auto'){
        // The next independently armed clock still gives one win, not a
        // resumed timer from the old round or a second result for its expiry.
        await expect.poll(()=>target.evaluate(()=>{
            const g=window.game;
            return !g.isInputBlockedByStage()&&g.openingRequiredTileId==='1-1'&&g.turnDeadlineAt>g.getSyncedNow();
        })).toBe(true);
        await expect(bone(target,'1-1')).toHaveClass(/\bplayable\b/);
        await target.evaluate(()=>window.game.startTurnTimer(window.game.getSyncedNow()+600));
        await expect(target.locator('#round-end-screen.active')).toBeVisible();
        expect(await live(target)).toMatchObject({wins:[2,3],round:3,deal:1});
    }
});

async function resumeOnNewPage(page){
    const context=page.context(),url=page.url();
    await page.close();
    const restored=await context.newPage();
    await restored.addInitScript(()=>sessionStorage.setItem('dominoSplashShown','1'));
    await restored.goto(url);
    await restored.waitForFunction(()=>window.game?.authResolved&&window.game.accountOnline);
    await expect(restored.locator('#game-screen')).not.toHaveClass(/\bactive\b/);
    await restored.locator('#resume-session-btn').tap();
    await expect(restored.locator('#game-screen.active')).toBeVisible();
    return restored;
}

for(const phase of ['round','deal','tie'])test(`signed-in free 101 training resumes at ${phase} result to a playable table`,async({page})=>{
    await openPractice(page,'classic101',3);
    expect(await page.evaluate(()=>[window.game.offlinePractice,window.game.soloEconomyMode])).toEqual([false,'free']);
    const round=phase==='round', tie=phase==='tie', initial=tie?[48,37,21]:[60,55,31];
    await seed(page,{mode:'classic101',players:3,seed:round?33:tie?2245:16,stop:round?15:tie?18:20});
    const before=await page.evaluate(({round,initial})=>{
        const g=window.game,rules=g.ruleset.createMatchState(3,false);
        for(const [i,scored] of initial.entries())Object.assign(rules.sides[i],{scored,enteredBoard:true});
        g.syncClassic101ScoreState(rules);g.deal=4;g.renderState();
        if(round)g.startTurnTimer(g.getSyncedNow()+600);
        return {id:g.currentMatchSessionId};
    },{round,initial});
    if(!round){
        await bazaar(page).tap();
        await bazaar(page).tap();
        await pass(page).tap();
    }
    await expect(page.locator('#round-end-screen.active')).toBeVisible();
    const settled=round?{roundOver:true,round:2,deal:4,scores:initial,wins:[0,1,0]}:
        {roundOver:false,round:1,deal:5,scores:tie?initial:[60,87,31],wins:[0,0,0]};
    expect(await live(page)).toMatchObject(settled);
    expect(await page.evaluate(()=>window.game.matchRuleState.carryPoints)).toBe(tie?50:0);
    const restored=await resumeOnNewPage(page);
    const next=round?{round:2,deal:1,scores:[0,0,0],wins:[0,1,0]}:
        {round:1,deal:5,scores:settled.scores,wins:[0,0,0]};
    await expect.poll(()=>live(restored),{timeout:3200}).toMatchObject({
        id:before.id,active:true,roundOver:false,...next,
    });
    expect(await restored.evaluate(()=>window.game.matchRuleState.carryPoints)).toBe(tie?50:0);
});

test('signed-in free 101 training returns to the same active non-paused deal',async({page})=>{
    await openPractice(page,'classic101',3);
    await seed(page,{mode:'classic101',players:3,seed:33,stop:15});
    await page.evaluate(()=>{
        const g=window.game, rules=g.ruleset.createMatchState(3,false);
        Object.assign(rules.sides[0],{scored:48,enteredBoard:true});
        g.syncClassic101ScoreState(rules);g.deal=4;g.renderState();
        g.startTurnTimer(g.getSyncedNow()+22000);
    });
    const before=await live(page);
    const debt=await page.evaluate(()=>window.game.turnDeadlineAt);
    const restored=await resumeOnNewPage(page);
    expect(await live(restored)).toEqual(before);
    expect(await restored.evaluate(()=>({
        deadline:window.game.turnDeadlineAt,hold:window.game._pausedPracticeTurnMs,
    }))).toEqual({deadline:debt,hold:0});
});

test('signed-in free Telefon training resumes a settled deal without awarding its score twice',async({page})=>{
    await openPractice(page,'telefon',3);
    expect(await page.evaluate(()=>[window.game.offlinePractice,window.game.soloEconomyMode])).toEqual([false,'free']);
    await seed(page,{mode:'telefon',players:3,seed:4,stop:18,scores:[185,225,210]});
    await bone(page,'1-5').tap();
    await expect(page.locator('#round-end-screen.active')).toBeVisible();
    const settled=await live(page);
    expect(settled).toMatchObject({active:false,roundOver:false,deal:2,scores:[230,225,210],actor:0});
    const resumed=await resumeOnNewPage(page);
    await expect.poll(()=>live(resumed),{timeout:3200}).toMatchObject({
        id:settled.id,active:true,roundOver:false,deal:2,round:1,scores:[230,225,210],actor:0,nodes:[],
    });
    const fresh=await resumed.locator(`${hand} .tile.playable`).first().getAttribute('data-tile-id');
    await bone(resumed,fresh).tap();
    await expect.poll(()=>live(resumed)).toMatchObject({id:settled.id,nodes:[fresh],deal:2});
});
