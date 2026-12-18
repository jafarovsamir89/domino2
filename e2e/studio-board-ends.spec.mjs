import { expect, test } from '@playwright/test';

const tile = '#player-hand .tile.playable[data-hand-index="0"]';
const ends = '#arrow-overlay .board-end-marker';

async function boot(page, viewport, kind, konva = true) {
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
    await page.getByTestId('guest-mode-telefon').tap();
    await page.evaluate(async playerCount => {
        const g = window.game; g.playerCount = playerCount; g.isTeamMode = playerCount === 4;
        await g.startNewGame({ offlinePractice: true });
    }, kind === 'short' ? 2 : 4);
    await page.waitForSelector('#player-hand .tile');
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
