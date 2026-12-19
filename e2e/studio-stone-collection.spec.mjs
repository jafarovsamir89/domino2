import { test, expect } from '@playwright/test';
import { CLUB_TILE_SETS } from '../js/cosmetics-catalog.js';

// Existing entitlement IDs, not a new storefront. The API remains the source of prices.
const artNames = ['ivory','onyx','caspian','travertine','celadon','garnet','amethyst','amber','walnut','satin','terrazzo','micarta'];
for (const [i, { key }] of CLUB_TILE_SETS.entries()) {
  test('Stone library: shelf / fitting / restored hand / both table renderers: ' + key, async ({page}) => {
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== '1', 'synthetic local Studio only');
    test.setTimeout(90000);
    const origin = new URL(process.env.DOMINO_STUDIO_DEMO_URL).origin;
    if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(origin)) throw Error('Loopback origin required.');
    const external = [];
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue()
      : (external.push(route.request().url()),route.abort()));
    await page.setViewportSize({ width: i % 2 ? 320 : 390, height: 760 });
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.goto(origin + '/index.html');
    await page.locator('#studio-tester-login').click();
    await page.waitForFunction(()=>window.game?.accountOnline && window.game?.authResolved);
    await page.locator('#start-cosmetics-shop-btn').click();
    if (i % 2) {
      const table = page.locator('#cosmetics-shop-table-skins-grid [data-skin-key="table_skin_02"] .table-skin-action');
      await table.click(); await page.locator('#cosmetic-fitting-confirm').click(); await table.click();
    }
    await page.locator('[data-cosmetic-category="tile"]').click();
    const card = page.locator('#cosmetics-shop-table-skins-grid [data-skin-key="'+key+'"]');
    const face = '/assets/cosmetics/tile/'+artNames[i]+'-face.svg';
    const back = face.replace('-face','-back');
    const background = el => getComputedStyle(el).backgroundImage;
    const verify = async (locator,expected) => expect(await locator.first().evaluate(background)).toContain(expected);
    await verify(card.locator('.stone-face'),face);
    await verify(card.locator('.craft-back-sample'),back);
    await card.locator('.cosmetic-try').click();
    const dialog=page.locator('#cosmetic-fitting');
    await verify(dialog.locator('.stone-face'),face); await verify(dialog.locator('.craft-back-sample'),back);
    const marks = await dialog.locator('.stone-face').evaluateAll(els=>els.map(el=>[...el.querySelectorAll('.tile-half')].map(half=>half.querySelectorAll('.pip:not(.hidden)').length)));
    expect(marks).toEqual([[0,6],[6,4],[4,4]]);
    // Measure the art actually drawn, not just a flat palette swatch. Ignore the narrow
    // sidewall: no pip centre ever falls in it. Test against every pixel of the face.
    const measurement=await dialog.locator('.stone-face').first().evaluate(async(el,src)=>{
      const image=new Image();image.src=src;await image.decode();
      const canvas=document.createElement('canvas');canvas.width=84;canvas.height=42;
      const c=canvas.getContext('2d',{willReadFrequently:true});c.drawImage(image,0,0,84,42);
      const L=rgb=>[0,1,2].reduce((n,i)=>{let v=rgb[i]/255;return n+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4)},0);
      const pip=el.querySelector('.pip:not(.hidden)'), p=L(getComputedStyle(pip).backgroundColor.match(/\d+(?:\.\d+)?/g).map(Number));
      const raw=c.getImageData(0,0,84,39).data; let min=Infinity;
      for(let j=0;j<raw.length;j+=4){const f=L(raw.subarray(j,j+3));min=Math.min(min,(Math.max(p,f)+.05)/(Math.min(p,f)+.05));}
      const rect=pip.getBoundingClientRect();return {min,roundness:Math.abs(rect.width-rect.height)};
    },face);
    expect(measurement.min).toBeGreaterThan(4.5);
    expect(measurement.roundness).toBeLessThan(.2);
    await page.keyboard.press('Escape');
    if(i){const buy=card.locator('.table-skin-action');await buy.click();await page.locator('#cosmetic-fitting-confirm').click();await buy.click();
      await expect(page.locator('html')).toHaveAttribute('data-domino-tile-skin',key);}
    for (const konva of [1,0]) {
      await page.goto(origin+'/index.html?konvaBoard='+konva);
      await page.waitForFunction(()=>window.game?.accountOnline && window.game?.authResolved);
      if(i)await expect(page.locator('html')).toHaveAttribute('data-domino-tile-skin',key);
      await (konva ? page.getByTestId('guest-play') : page.locator('#resume-session-btn')).click();
      await verify(page.locator('#player-hand .stone-face'),face);
      await page.evaluate(async()=>{
        const g=window.game,{Tile}=await import('/js/model.js');++g._turnCycleId;clearTimeout(g._firstTurnTimeout);clearTimeout(g._aiTurnTimeout);
        g.clearTurnTimers();g.clearRoundStage();g.clearNextDealAdvanceTimeout();
        Object.assign(g,{currentPlayer:g.humanPlayerIndex,ais:[],gameActive:true,roundOver:false,matchOver:false,turnInProgress:false,lastMoveRevealPending:false,openingRequiredTileId:'',selectedTileIndex:-1,board:new g.board.constructor()});
        g.board.placeFirst(new Tile(6,6));g.board.placeTile(new Tile(1,6),g.board.openEnds.findIndex(e=>e.value===6));
        g.board.placeTile(new Tile(0,1),g.board.openEnds.findIndex(e=>e.value===1));
        g.hands[g.humanPlayerIndex]=[new Tile(0,0),new Tile(1,1),new Tile(0,6)];g.renderState();
      });
      if(konva) {
        await expect.poll(()=>page.evaluate(()=>{
          const r=game.renderer._konvaBoardRenderer, entries=[...r.tileGroupsById.values()];
          return {src:r.metrics.tileFaceSrc,loaded:entries.every(e=>!!e.tile.getAttr('materialPlate')), dirs:entries.map(e=>e.width>e.height?'h':'v').sort(),
            marks:entries.map(e=>e.pipCircles.filter(p=>p.opacity()===1).length).sort((a,b)=>a-b)};
        })).toEqual({src:face,loaded:true,dirs:['h','h','v'],marks:[1,7,12]});
      } else {
        const dom=page.locator('#board-container .board-layout .tile');await expect(dom).toHaveCount(3);await verify(dom,face);
        expect(await dom.evaluateAll(els=>els.map(el=>el.querySelectorAll('.pip:not(.hidden)').length).sort((a,b)=>a-b))).toEqual([1,7,12]);
      }
    }
    expect(external).toEqual([]);
  });
}
