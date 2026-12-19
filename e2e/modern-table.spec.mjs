import {expect, test} from '@playwright/test';
import {boardPixelRatios} from '../js/konvaBoardRenderer.js';

test('scene and moving stones have independent pixel budgets', () => {
    expect(boardPixelRatios(382,571,3,true)).toEqual({scene:2,flight:1.25});
    expect(boardPixelRatios(382,571,3,true,true)).toEqual({scene:1.25,flight:1.25});
    expect(boardPixelRatios(382,571,1,true)).toEqual({scene:1,flight:1});
    const tablet=boardPixelRatios(960,600,3,true);
    expect(960*600*tablet.scene**2).toBeLessThanOrEqual(1_100_000);
    expect(boardPixelRatios(1920,1080,3,false)).toEqual({scene:2,flight:2});
});

for (const [design,memory,expected] of [['classic',8,2],['club',2,1.25]]) {
    test('Android: '+design+' HUD, synthetic flight and rotation maintain native geometry', async ({browser,baseURL})=>{
        const origin=new URL(baseURL).origin;
        const ctx=await browser.newContext({viewport:{width:360,height:800},deviceScaleFactor:3,
            isMobile:true,hasTouch:true,serviceWorkers:'block',
            userAgent:'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 Chrome/136.0.0.0 Mobile Safari/537.36'});
        try {
            await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
            await ctx.routeWebSocket('**/*',ws=>ws.close());
            await ctx.addInitScript(memory=>{
                Object.defineProperty(navigator,'deviceMemory',{get:()=>memory});
                sessionStorage.setItem('dominoSplashShown','1');
            },memory);
            const page=await ctx.newPage();
            await page.goto(origin+'/index.html?tableDesign='+design+'&konvaBoard=1');
            await page.getByTestId('guest-play').tap();
            await expect(page.locator('#player-hand .tile').first()).toBeVisible();
            await page.evaluate(async()=>{
                const g=window.game,{Tile}=await import('/js/model.js');
                ++g._turnCycleId; clearTimeout(g._firstTurnTimeout); clearTimeout(g._aiTurnTimeout);
                g.clearTurnTimers(); g.clearRoundStage(); g.clearNextDealAdvanceTimeout();
                Object.assign(g,{currentPlayer:0,humanPlayerIndex:0,ais:[],turnInProgress:false,
                    postMoveWindowActive:false,lastMoveRevealPending:false,openingRequiredTileId:'',
                    selectedTileIndex:-1,board:new g.board.constructor(),boneyard:[],scores:[75,110]});
                g.board.placeFirst(new Tile(2,3));
                g.hands[0]=[new Tile(2,2),new Tile(3,3),new Tile(1,6)];
                g.hands[1]=[new Tile(2,6),new Tile(1,3)]; g.renderState();
            });
            const ratio=()=>page.evaluate(()=>window.game.renderer._konvaBoardRenderer.layer.getCanvas().getPixelRatio());
            await expect.poll(ratio).toBe(expected);
            await expect(page.locator('.game-header')).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
            await expect(page.locator('.game-header')).toHaveCSS('border-bottom-width','0px');
            await expect(page.locator('.hand-container')).toHaveCSS('border-top-width','0px');
            await expect(page.locator('#board-container')).toHaveCSS('border-left-width','0px');
            await expect(page.locator('#scores-bar .score-value').first()).toHaveCSS('font-size','24px');
            await expect(page.locator('#game-screen')).toHaveCSS('background-image',/set-02-quince\.webp/);
            // Equipping a different cover must not be masked by a default playfield fill.
            await page.evaluate(()=>window.game.renderer.setTableSkin('/assets/cosmetics/table/set-02-pomegranate.webp'));
            await expect(page.locator('#game-screen')).toHaveCSS('background-image',/set-02-pomegranate\.webp/);
            await expect(page.locator('#game-screen')).not.toHaveCSS('background-image',/quince|gradient/);
            await page.evaluate(()=>window.game.renderer.setTableSkin('/assets/cosmetics/table/table_skin_06.webp'));
            await expect(page.locator('#game-screen')).toHaveCSS('background-image',/gradient.*table_skin_06/);
            await page.evaluate(()=>window.game.renderer.setTableSkin(null));
            await expect(page.locator('#game-screen')).toHaveCSS('background-image',/set-02-quince\.webp/);
            await page.locator('#player-hand [data-tile-id="2-2"]').tap();
            await expect.poll(()=>page.evaluate(()=>window.game.board.nodes.length)).toBe(2);
            if(expected===2) {
                // Model commit precedes its visual handoff by a frame; wait for actual flight start.
                await expect.poll(()=>page.evaluate(()=>window.game.renderer._konvaBoardRenderer.flightLayer?.getCanvas().getPixelRatio())).toBe(1.25);
            }
            await expect.poll(()=>page.evaluate(()=>window.game.renderer._konvaBoardRenderer.activeTileAnimations.size)).toBe(0);
            await page.setViewportSize({width:800,height:360});
            await expect.poll(ratio).toBe(expected);
            await expect.poll(()=>page.evaluate(()=>{
                const r=window.game.renderer._konvaBoardRenderer;
                const canvas=r.layer.getCanvas(), se=canvas._canvas.getBoundingClientRect();
                return se.width>se.height && Math.abs(canvas._canvas.width-se.width*canvas.getPixelRatio())<=1;
            })).toBe(true);
            await page.locator('#menu-btn').tap(); await expect(page.locator('#menu-resume')).toBeVisible();
            await page.locator('#menu-resume').tap(); await expect(page.locator('#menu-resume')).toBeHidden();
        } finally {await ctx.close();}
    });
}
