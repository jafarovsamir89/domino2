// Loopback only: two mobile browser contexts, one real game instance under an
// explicit fixture restart supervisor, and unchanged authenticated Nest/Postgres.
import assert from 'node:assert/strict';
import { access, writeFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { PrismaClient } from '@prisma/client';

function local(name) {
    const url = new URL(process.env[name]);
    assert.equal(url.protocol, 'http:');
    assert.equal(url.hostname, '127.0.0.1');
    assert.ok(!url.username && !url.password);
    return url.href.replace(/\/$/, '');
}
const api = local('DOMINO_LOOPBACK_API'), web = local('DOMINO_LOOPBACK_WEB'), realtime = local('DOMINO_LOOPBACK_GAME');
const pg = new URL(process.env.DATABASE_URL), redis = new URL(process.env.REDIS_URI);
assert.equal(process.env.NODE_ENV, 'test');
assert.ok([pg,redis].every(endpoint => endpoint.hostname === '127.0.0.1'));
assert.match(pg.pathname, /^\/domino_casual_qa(?:_[a-z0-9_]+)?$/);
const stage = await realpath(process.env.DOMINO_QA_GAME_RESTART_DIR);
assert.match(stage, /\/domino-loopback\.[A-Za-z0-9]+$/);
const sessions = [process.env.DOMINO_SESSION_A, process.env.DOMINO_SESSION_B];
assert.ok(sessions.every(Boolean) && sessions[0] !== sessions[1]);
const localOrigins = new Set([new URL(api).origin, web, realtime]);
const prisma = new PrismaClient();
const browser = await chromium.launch({ executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    args:['--no-sandbox','--disable-gpu','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'] });

async function wait(probe, label, ms = 16000) {
    const until = Date.now() + ms;
    let last;
    while (Date.now() < until) {
        try { const result = await probe(); if (result) return result; } catch (error) { last = error.message; }
        await delay(90);
    }
    throw Error('Timed out: ' + label + (last ? ': ' + last : ''));
}
async function nest(index,path,body) {
    const response = await fetch(api+path,{
        method:body ? 'POST' : 'GET', redirect:'error',
        headers:{origin:web, authorization:'Bearer '+sessions[index],'content-type':'application/json'},
        body:body ? JSON.stringify(body) : undefined
    });
    const result = await response.json();
    assert.ok(response.ok,path+' '+response.status+' '+String(result.message || ''));
    return result;
}
async function boot(index) {
    const ctx = await browser.newContext({ locale:'ru-RU', isMobile:true, hasTouch:true, viewport:{width:390,height:844},
        reducedMotion:'reduce', serviceWorkers:'block' });
    await ctx.route('**/*', route => localOrigins.has(new URL(route.request().url()).origin) ? route.continue() : route.abort());
    await ctx.addInitScript(({ api,web,realtime,session })=>{
        if (location.origin !== web) return;
        window.DOMINO_ENDPOINTS={API_BASE:api,GAME_HTTP_BASE:realtime,GAME_WS_URL:realtime.replace(/^http:/,'ws:')};
        window.DOMINO_SERVER_URL=realtime; window.DOMINO_PLATFORM_API_URL=api;
        localStorage.setItem('dominoPlatformSessionToken',session);
        localStorage.setItem('domino-lang','ru');
        sessionStorage.setItem('dominoSplashShown','1');
        window.qaMicRequests=0;
        if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => {
            window.qaMicRequests++;
            return Promise.reject(new DOMException('Only synthetic no-capture QA is allowed','NotAllowedError'));
        };
    },{api,web,realtime,session:sessions[index]});
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    const routes=[];
    page.on('response', async response=>{
        const u=new URL(response.url());
        if (u.origin !== realtime || !u.pathname.startsWith('/matchmake/')) return;
        const item = {path:u.pathname.split('/').slice(0,4).join('/'), status:response.status()};
        if (response.status() >= 400) item.matchmakerCode=Number((await response.json().catch(()=>({})))?.code || 0);
        routes.push(item);
    });
    await page.goto(web+'/index.html');
    await page.waitForFunction(()=>window.game?.hasAuthenticatedAccount());
    return { ctx,page,routes };
}
async function openLobby(page) {
    if (!(await page.locator('#open-rooms-btn').isVisible())) await page.locator('#open-online-group-btn').click();
    await page.locator('#open-rooms-btn').click();
    await page.waitForFunction(()=>window.game?._openRoomsLoadState === 'loaded');
}
async function readSeat(page) {
    return page.evaluate(()=>{
        const r=game.network.room;
        return { roomId:r?.roomId, sessionId:r?.sessionId, active:game.gameActive,
            mode:game.currentRoomState?.gameMode, self:game.humanPlayerIndex, board:game.board?.toJSON(),
            scores:[...game.scores], mic:window.qaMicRequests, material:document.documentElement.dataset.dominoTileSkin,
            voiceRequested:Boolean(game.voice?.enabled || game.voice?.localStream),
            voicePublished:Boolean(game.currentRoomState?.players?.find(p=>p.sessionId===r?.sessionId)?.voiceEnabled),
            matched:game.currentRoomState?.casualBotTable === true };
    });
}
async function gameSocket(page,action='',payload={}) {
    return page.evaluate(({action,payload})=>{
        const r=game.network.room;
        if (!r?.connection?.isOpen) return null;
        if (action) { r.send(action,payload); return true; }
        return new Promise((resolve,reject)=>{
            const off=r.onMessage('full_state', state=>{clearTimeout(t);off();resolve(state);});
            const t=setTimeout(()=>{off();reject(Error('No state from active socket'));},2200);
            r.send('sync_request',{});
        });
    },{action,payload});
}
const fingerprint = state => ({ stones:state.board?.nodes?.map(node=>[node.id,node.tile?.a,node.tile?.b,node.branchType]),
    scores:state.players.map(p=>p.score), mode:state.gameMode, turn:state.turnVersion, owner:state.currentPlayerIndex,
    seats:state.playerOrder });
async function ledgerSnapshot() {
    return Promise.all([prisma.match.count(), prisma.matchParticipant.count(), prisma.playerStats.findMany({orderBy:{id:'asc'}}),
        prisma.playerModeStats.findMany({orderBy:{id:'asc'}}), prisma.coinWallet.findMany({orderBy:{id:'asc'}}),
        prisma.coinLedgerEntry.count(),prisma.coinMatchStake.count()]);
}
let a,b;
try {
    // Equip only a disposable account using the ordinary catalog and virtual currency,
    // then freeze accounting baseline. No purchase is ever done by any bot.
    await nest(1,'/economy/cosmetics/tile-skins');
    await nest(1,'/economy/cosmetics/tile-skins/purchase',{key:'tiles_walnut',expectedCoinCost:800});
    await nest(1,'/economy/cosmetics/tile-skins/equip',{key:'tiles_walnut'});
    assert.equal((await nest(1,'/economy/cosmetics/tile-skins')).equippedKey,'tiles_walnut');
    [a,b]=await Promise.all([boot(0),boot(1)]);
    await Promise.all([openLobby(a.page),openLobby(b.page)]);
    const opening = p=>p.locator('#open-rooms-modal').getByRole('button',{name:/101: войти за стол с ботами/i});
    await Promise.all([opening(a.page).click(),opening(b.page).click()]);
    await Promise.all([a.page.waitForFunction(()=>game.gameActive),b.page.waitForFunction(()=>game.gameActive)]);
    const [sA,sB]=await Promise.all([readSeat(a.page),readSeat(b.page)]);
    assert.ok(sA.roomId && sA.roomId === sB.roomId && sA.sessionId !== sB.sessionId);
    assert.ok(sA.matched && sB.matched && sB.mode === 'classic101');
    assert.equal(sB.material,'tiles_walnut');
    const physicalStone = b.page.locator('#player-hand .tile').first();
    await physicalStone.waitFor();
    assert.match(await physicalStone.evaluate(e=>getComputedStyle(e).backgroundImage), /walnut-face\.svg/);
    const baseline = await ledgerSnapshot();
    let actionNo=0,lastTurn=0, before;
    const limit=Date.now()+40000;
    // Follow only legal, authoritative actions until B has a turn after stones are visible.
    while (Date.now()<limit) {
        const state=await gameSocket(a.page);
        if (!state?.gameActive) break;
        const sid=state.playerOrder[state.currentPlayerIndex];
        if (sid===sB.sessionId && state.board?.nodes?.length >= 2) { before=state; break; }
        if (lastTurn===state.turnVersion || ![sA.sessionId,sB.sessionId].includes(sid)) { await delay(125); continue; }
        const actor=sid===sA.sessionId?a.page:b.page;
        const own=actor===a.page?state:await gameSocket(actor);
        if (own?.turnVersion!==state.turnVersion) continue;
        lastTurn=state.turnVersion;
        const move=own.turnInfo?.validMoves?.[0];
        await gameSocket(actor,move?'play':own.boneyardCount?'draw':'pass',
            {...(move||{}),turnVersion:own.turnVersion,actionId:'casual-reconnect-qa-'+(++actionNo)});
        await delay(100);
    }
    assert.ok(before,'expected a human turn with an established board');
    await b.page.waitForFunction(()=>game.account?.getStoredGameResumeState?.()?.kind==='online');
    await b.ctx.setOffline(true);
    await b.page.evaluate(()=> { try { game.network.room?.connection?.close(4010); } catch {} });
    const gap=await wait(async()=>{
        const state=await gameSocket(a.page);
        return state?.players.find(p=>p.sessionId===sB.sessionId)?.isConnected===false ? state : false;
    },'server observes B disconnected');
    assert.deepEqual(fingerprint(gap),fingerprint(before));
    await b.ctx.setOffline(false);
    const recovered=await wait(async()=>{
        const state=await gameSocket(a.page);
        return state?.players.find(p=>p.sessionId===sB.sessionId)?.isConnected===true ? state : false;
    },'same server room restores B');
    assert.deepEqual(fingerprint(recovered),fingerprint(before));
    const rejoined=await wait(async()=>{
        const current=await readSeat(b.page);
        return current.active && current.board?.nodes?.length===before.board.nodes.length
            && current.sessionId===sB.sessionId ? current : false;
    },'browser shows restored game rather than a new room');
    assert.equal(rejoined.roomId,sB.roomId);
    assert.equal(rejoined.self,sB.self);
    assert.equal(rejoined.mode,'classic101');
    assert.equal(rejoined.material,'tiles_walnut');
    assert.equal(rejoined.mic,0);
    assert.equal(rejoined.voiceRequested,false);
    assert.equal(rejoined.voicePublished,false);
    assert.deepEqual(rejoined.scores,fingerprint(before).scores);
    // The reconnect's authoritative repaint replaces the hand node. Read
    // the attached visible element and its style atomically in the same frame.
    await b.page.waitForFunction(() => {
        const tile = document.querySelector('#player-hand .tile');
        return Boolean(tile?.isConnected && tile.getClientRects().length
            && getComputedStyle(tile).backgroundImage.includes('walnut-face.svg'));
    });
    assert.deepEqual(await ledgerSnapshot(),baseline);
    const painted = await b.page.waitForFunction(() => {
        const konvaTile = game.renderer?._konvaBoardRenderer?.tileGroupsById?.values().next().value?.tile;
        if (konvaTile?.getAttr('materialPlate')?.src?.includes('walnut-face.svg')) return 'Konva';
        const domTile = document.querySelector('#board-container .board-layout .tile');
        if (domTile && getComputedStyle(domTile).backgroundImage.includes('walnut-face.svg')) return 'DOM';
        return false;
    });
    const boardSurface = await painted.jsonValue();
    console.log(`PASS material walnut on hand and ${boardSurface} table after real transport drop/recovery: same seat/ruleset/${before.board.nodes.length} stones/scores and zero microphone captures`);

    // Both browser contexts retain their ordinary persisted state while the
    // test supervisor restarts exactly the game process, not Nest/PG/Redis.
    const materialBefore=await nest(1,'/economy/cosmetics/tile-skins');
    const restartBegin=b.routes.length;
    await b.ctx.setOffline(true);
    await b.page.goto('about:blank'); // suppress the old page's automatic online callback
    await writeFile(join(stage,'restart-game.request'),'resume fixture\n',{flag:'wx'});
    await wait(()=>access(join(stage,'restart-game.complete')).then(()=>true,()=>false),'dedicated worker restarted');
    await b.ctx.setOffline(false);
    await b.page.goto(web+'/index.html');
    await b.page.waitForFunction(()=>window.game?.hasAuthenticatedAccount());
    const resume=b.page.locator('#resume-session-btn');
    await resume.waitFor({state:'visible'});
    const reconnectRoute = '**/matchmake/reconnect/*';
    const unavailable = route => route.request().method() !== 'POST' ? route.continue() : route.fulfill({
        status:503, headers:{'content-type':'application/json','access-control-allow-origin':web,
            'access-control-allow-credentials':'true'},
        body:JSON.stringify({code:503,error:'Fixture gateway temporarily unavailable'})
    });
    await b.page.route(reconnectRoute,unavailable);
    await resume.click();
    await wait(async()=>b.page.evaluate(()=>Boolean(game.resumeLastError) && !game.resumeSavedSessionInProgress),
        'temporary gateway failure reported without ending session');
    assert.ok(await b.page.evaluate(()=>game.account?.getStoredGameResumeState?.()?.casualBotTable === true));
    assert.equal(await resume.isVisible(),true);
    await wait(()=>b.routes.slice(restartBegin).some(r=>r.status===503 && r.matchmakerCode===503),
        'browser received the scoped HTTP 503 rather than a simulated offline setting');
    await b.page.unroute(reconnectRoute,unavailable);
    console.log('PASS ordinary temporary gateway failure does not clear the saved casual seat');
    await resume.click();
    await wait(async()=>b.page.evaluate(()=>game.resumeLastError==='casual-session-unavailable' ||
        (!game.resumeSavedSessionInProgress && Boolean(game.resumeLastError))),'cold return reports outcome');
    const res=await b.page.evaluate(()=>({
        error:game.resumeLastError, saved:!!game.account?.getStoredGameResumeState?.(),
        visible:!document.getElementById('resume-session-banner')?.classList.contains('is-hidden'),
        active:game.gameActive, mic:window.qaMicRequests,
        lostNotice:document.getElementById('casual-session-lost-notice')?.textContent || ''
    }));
    const requests=b.routes.slice(restartBegin);
    const routedToRanked=requests.some(r=>r.path.endsWith('/matchmake/create/domino'));
    console.log('Cold restart normal-UI result:',JSON.stringify({routedToRanked,saved:res.saved,visible:res.visible,
        active:res.active,mic:res.mic,notice:res.lostNotice,requests}));
    assert.equal(routedToRanked,false,'a casual game must never fall back to regular ranked creation');
    assert.equal(res.saved,false,'dead casual snapshot explicitly cleared');
    assert.equal(res.visible,false,'no dead Resume button');
    assert.equal(res.active,false);
    assert.equal(res.mic,0);
    assert.match(res.lostNotice,/Эта партия с ботами больше недоступна/);
    await b.page.locator('#casual-session-lost-notice').waitFor({state:'visible'});
    const warm = await wait(async()=>{
        const notice = a.page.locator('#casual-session-lost-notice');
        return await notice.isVisible() ? await notice.innerText() : null;
    },'visible automatic reconnect outcome without a cold launch',24000);
    assert.match(warm,/Эта партия с ботами больше недоступна/);
    assert.ok(!a.routes.some(r=>r.path.endsWith('/matchmake/create/domino')));
    assert.equal((await readSeat(a.page)).mic,0);
    await b.page.locator('#casual-session-new-game').click();
    await opening(b.page).click();
    await b.page.locator('#casual-bots-start-btn').click();
    await b.page.waitForFunction(()=>game.gameActive);
    const fresh=await readSeat(b.page);
    assert.notEqual(fresh.roomId,sA.roomId);
    assert.equal(fresh.matched,true);
    assert.equal(fresh.material,'tiles_walnut');
    assert.equal(fresh.mic,0);
    assert.equal((await nest(1,'/economy/cosmetics/tile-skins')).equippedKey,materialBefore.equippedKey);
    assert.deepEqual(await ledgerSnapshot(),baseline);
    console.log('PASS process-only restart: never calls ranked recovery, clear explanation and normal fresh bot match, material retained; no rating/ledger changes');
} finally {
    await browser.close();
    await prisma.$disconnect();
}
