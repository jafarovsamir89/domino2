// Real local UI only: find/add/accept a friend, exchange text, and mute their
// voice in a bot match without enabling WebRTC capture or an external service.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { PrismaClient } from '@prisma/client';

const endpoint=key=>{
    const url=new URL(process.env['DOMINO_LOOPBACK_'+key]);
    assert.equal(url.hostname,'127.0.0.1');
    assert.equal(url.protocol,'http:');
    assert.ok(!url.username && !url.password);
    return url.href.replace(/\/$/,'');
};
assert.equal(process.env.NODE_ENV,'test');
const database=new URL(process.env.DATABASE_URL);
assert.equal(database.hostname,'127.0.0.1');
assert.match(database.pathname,/^\/domino_casual_qa(?:_[a-z0-9_]+)?$/);
const prisma=new PrismaClient();
const web=endpoint('WEB'), api=endpoint('API'), game=endpoint('GAME');
const origins=new Set([web,new URL(api).origin,game]);
const tokens=[process.env.DOMINO_SESSION_A,process.env.DOMINO_SESSION_B];
assert.ok(tokens.every(Boolean) && tokens[0]!==tokens[1]);
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    args:['--no-sandbox','--disable-gpu','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});
async function open(token) {
    const ctx=await browser.newContext({viewport:{width:390,height:844},locale:'ru-RU',hasTouch:true,isMobile:true,
        reducedMotion:'reduce',serviceWorkers:'block'});
    await ctx.route('**/*',route=>origins.has(new URL(route.request().url()).origin)?route.continue():route.abort());
    await ctx.addInitScript(({web,api,game,token})=>{
        if(location.origin!==web)return;
        window.DOMINO_ENDPOINTS={ API_BASE:api, GAME_HTTP_BASE:game, GAME_WS_URL:game.replace('http:','ws:') };
        window.DOMINO_SERVER_URL=game; window.DOMINO_PLATFORM_API_URL=api; window.DOMINO_ENABLE_SOCIAL_SOCKET=true;
        localStorage.setItem('dominoPlatformSessionToken',token);
        localStorage.setItem('domino-lang','ru');
        sessionStorage.setItem('dominoSplashShown','1');
        window.qaMicRequests=0;
        if(navigator.mediaDevices) navigator.mediaDevices.getUserMedia=()=>{
            window.qaMicRequests++;
            return Promise.reject(new DOMException('Synthetic QA has no microphone','NotAllowedError'));
        };
    },{web,api,game,token});
    const page=await ctx.newPage();
    page.setDefaultTimeout(16000);
    await page.goto(web+'/index.html');
    await page.waitForFunction(()=>window.game?.hasAuthenticatedAccount()&&window.game?._socialSocket?.connected);
    return page;
}
const social=page=>page.locator('#social-center-modal');
async function takeTelefonSeat(page) {
    if(!(await page.locator('#open-rooms-btn').isVisible())) await page.locator('#open-online-group-btn').click();
    await page.locator('#open-rooms-btn').click();
    await page.locator('#open-rooms-modal').getByRole('button',{name:/Телефон: войти за стол с ботами/i}).click();
}
try{
    const [a,b]=await Promise.all(tokens.map(open));
    await Promise.all([a,b].map(page=>page.locator('#open-social-btn').click()));
    await Promise.all([a,b].map(page=>social(page).locator('#social-tab-friends-btn').click()));
    const search=social(a).locator('#friends-search-input');
    await search.fill('QA Bravo');
    const requestRow=social(a).locator('#friends-search-results .friend-card').filter({hasText:'QA Bravo'});
    const requested=a.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/social/friends/request'));
    await requestRow.locator('.add-btn').click();
    assert.equal((await requested).status(),201);
    const pending=social(b).locator('#friends-requests-list .request-card').filter({hasText:'QA Alpha'});
    const answered=b.waitForResponse(r=>r.request().method()==='POST' && /\/social\/friends\/[^/]+\/accept$/.test(r.url()));
    await pending.locator('.accept-btn').click();
    assert.equal((await answered).status(),201);
    const card=(page,who)=>social(page).locator('#friends-list .friend-card').filter({hasText:who});
    await Promise.all([card(a,'QA Bravo').waitFor(),card(b,'QA Alpha').waitFor()]);
    console.log('PASS both sides verified new friend request/accept and the resulting friend list');
    await Promise.all([card(a,'QA Bravo').locator('.message-action-btn').click(),card(b,'QA Alpha').locator('.message-action-btn').click()]);
    const first='fixture ordinary friend message', second='fixture ordinary reply';
    async function send(from,to,text){
        await from.locator('#social-chats-panel #account-message-input').fill(text);
        await from.locator('#social-chats-panel #account-message-send-btn').click();
        await to.locator('#social-chats-panel #account-messages-conversation-list .message-text').filter({hasText:text}).waitFor();
        await from.waitForFunction(value=>game.accountMessagesState?.messages?.some(m=>m.text===value && !m.isOptimistic),text);
        assert.equal(await prisma.directMessage.count({where:{text}}),1,'one durable text message, regardless of socket or REST transport');
    }
    await send(a,b,first);
    await send(b,a,second);
    console.log('PASS real friend search/request/accept in both UIs, and ordinary private DM delivered in both directions via the real local social stack');

    await Promise.all([a,b].map(async page=>{
        await page.locator('#social-chats-panel #account-messages-back-btn').click();
        await social(page).locator('#social-center-modal-close').click();
    }));
    await takeTelefonSeat(a);
    const start=a.locator('#casual-bots-start-btn');
    await start.waitFor({state:'visible'});
    // Let the server accept B's normal reservation, but simulate a slow
    // delivery of this one response so A still sees the solo start button.
    const reservationRoute='**/matchmake/joinOrCreate/casual_bots';
    let release, arrived;
    const received=new Promise(resolve=>{arrived=resolve;});
    const hold=new Promise(resolve=>{release=resolve;});
    const delaying=async route=>{
        if(route.request().method()!=='POST') return route.continue();
        const result=await route.fetch();
        arrived(result.ok());
        await hold;
        await route.fulfill({response:result});
    };
    await b.route(reservationRoute,delaying);
    try {
        await takeTelefonSeat(b);
        assert.equal(await Promise.race([received,new Promise((_,reject)=>setTimeout(()=>reject(Error('No real seat reservation')),11000))]),true);
        await start.click();
        await a.locator('#message-area').filter({hasText:'Игрок подключается. Его место сохранено.'}).waitFor();
        assert.equal(await a.evaluate(()=>game.gameActive),false);
    } finally { release(); }
    await Promise.all([a,b].map(page=>page.waitForFunction(()=>game.gameActive && game.currentRoomState?.casualBotTable===true)));
    await b.unroute(reservationRoute,delaying);
    console.log('PASS delayed second human reservation survives the first human pressing Start with bots');
    const actualA=await a.evaluate(()=>({room:game.network.room.roomId,session:game.network.room.sessionId}));
    const actualB=await b.evaluate(()=>({room:game.network.room.roomId,session:game.network.room.sessionId}));
    assert.equal(actualA.room,actualB.room);
    assert.notEqual(actualA.session,actualB.session);
    await b.locator('#voice-roster-toggle').click();
    const roster=b.locator('#voice-roster-panel');
    await roster.waitFor();
    assert.equal(await roster.locator('.voice-speaker').count(),1,'only the other human, no bots');
    const mute=roster.locator('.voice-speaker-mute-btn');
    const initialLabel=await mute.getAttribute('aria-label');
    await mute.click();
    await b.waitForFunction(sid=>game.voice?.isPlayerMuted(sid),actualA.session);
    assert.notEqual(await mute.getAttribute('aria-label'),initialLabel);
    assert.equal(await roster.locator('.voice-speaker.is-muted').count(),1);
    await mute.click();
    await b.waitForFunction(sid=>!game.voice?.isPlayerMuted(sid),actualA.session);
    assert.equal(await mute.getAttribute('aria-label'),initialLabel);
    for(const page of [a,b]) {
        const state=await page.evaluate(()=>({live:game.gameActive,mic:window.qaMicRequests,
            enabled:Boolean(game.voice?.isEnabled),humans:game.currentRoomState?.players?.filter(p=>!p.isBot&&p.isConnected).length}));
        assert.deepEqual(state,{live:true,mic:0,enabled:false,humans:2});
    }
    console.log('PASS casual Telefon voice roster includes only the other human, toggles mute/unmute accessibly, never captures microphone, and leaves both human seats intact');
} finally { await browser.close(); await prisma.$disconnect(); }
