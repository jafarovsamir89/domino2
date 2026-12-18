import {expect,test} from '@playwright/test';

const base = process.env.DOMINO_STUDIO_DEMO_URL;
test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== '1', 'Requires the isolated Studio tester.');
for (const lang of ['az','ru']) for (const design of ['club','classic']) {
    test('Qoşa caption and seconds remain separated from controls at 1×/2× ('+lang+'/'+design+')', async({page})=>{
        const origin = new URL(base);
        if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1') throw new Error('Use loopback Studio.');
        await page.setViewportSize({width:320,height:712});
        await page.emulateMedia({reducedMotion:'reduce'});
        await page.route('**/*',r=>new URL(r.request().url()).origin===origin.origin?r.continue():r.abort());
        await page.addInitScript(language=>{
            sessionStorage.setItem('dominoSplashShown','1');localStorage.setItem('domino-lang',language);
        },lang);
        await page.goto(origin.origin+'/index.html?tableDesign='+design);
        await page.getByTestId('guest-play').click();
        await expect(page.locator('#player-hand .tile').first()).toBeVisible();
        await page.evaluate(async()=>{
            const g=window.game,{Tile}=await import('/js/model.js');
            g._turnCycleId++;clearTimeout(g._firstTurnTimeout);clearTimeout(g._aiTurnTimeout);
            g.clearTurnTimers();g.clearRoundStage();g.clearNextDealAdvanceTimeout();
            g.playerCount=2;g.currentRoomState=null;g.humanPlayerIndex=0;g.currentPlayer=0;
            g.playerNames=['Ayla','Nərmin'];g.gameActive=true;g.roundOver=false;g.matchOver=false;
            g.openingRequiredTileId='';g.selectedTileIndex=-1;g.turnInProgress=false;g.lastMoveRevealPending=false;
            g.board=new g.board.constructor();
            g.board.placeFirst(new Tile(4,6));
            g.board.placeTile(new Tile(1,4),g.board.openEnds.findIndex(end=>end.value===4));
            g.hands=[[new Tile(1,6),new Tile(3,4),new Tile(2,2),new Tile(4,4)], [new Tile(5,6)]];
            g.turnDeadlineAt=g.getSyncedNow()+45000;
            g.renderState();
        });
        await page.evaluate(()=>document.fonts.ready);

        const caption=page.locator('#turn-timer-caption');
        const text=page.locator('#turn-timer-caption-text');
        for (const [width,height] of [[320,712],[390,867],[640,360]]) {
            await page.setViewportSize({width,height});
            for (const scale of [1,2]) {
                const {font,board} = await caption.evaluate((element,scale)=>{
                    element.style.removeProperty('font-size');
                    const font=parseFloat(getComputedStyle(element).fontSize);
                    if (scale>1) element.style.setProperty('font-size',(font*scale)+'px','important');
                    const g=window.game;
                    g.postMoveWindowActive=false;g.postMoveWindowEndsAt=0;g.updateTurnTimerHud();
                    const r=document.querySelector('#board-container').getBoundingClientRect();
                    return {font,board:[r.top,r.bottom]};
                },scale);
                await page.evaluate(()=>{
                    const g=window.game;g.scheduleTurnAdvance(g.postMoveAdvanceMs,g._turnCycleId);
                    // Keep this real timer frame from advancing the match inside the fixture.
                    clearTimeout(g._turnAdvanceTimeout);
                    g.updateTurnTimerHud();
                });
                await expect(caption).toHaveAttribute('aria-label',new RegExp(lang==='az'?'pəncərəsi.*2s':'Окно.*2s'));
                await expect(text).toHaveText((lang==='az'?'Qoşa':'Гоша')+' 2s');
                const metric=await text.evaluate(element=>{
                    const range=document.createRange();range.selectNodeContents(element);
                    const rects=[...range.getClientRects()].filter(r=>r.width>0);
                    const board=document.querySelector('#board-container').getBoundingClientRect();
                    const peers=[...document.querySelectorAll('.action-bar button, #arrow-overlay .board-end-marker')]
                        .filter(e=>e.getClientRects().length&&getComputedStyle(e).visibility==='visible')
                        .map(e=>e.getBoundingClientRect());
                    const overlap=(a,b)=>a.left<b.right-.5&&a.right>b.left+.5&&a.top<b.bottom-.5&&a.bottom>b.top+.5;
                    return {font:parseFloat(getComputedStyle(element).fontSize),board:[board.top,board.bottom],
                        lines:new Set(rects.map(r=>Math.round(r.top))).size,
                        fit:rects.every(r=>r.left>=-.1&&r.right<=innerWidth+.1&&r.bottom<=innerHeight+.1&&r.top>=board.bottom+12),
                        noCollision:rects.every(r=>peers.every(p=>!overlap(r,p)))};
                });
                expect(metric.font).toBeCloseTo(font*scale,2);
                expect(metric.lines).toBe(2);
                expect(metric.fit).toBe(true);
                expect(metric.noCollision).toBe(true);
                expect(metric.board[0]).toBeCloseTo(board[0],1);
                expect(metric.board[1]).toBeCloseTo(board[1],1);
            }
        }
    });
}
