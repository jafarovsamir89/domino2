// Run inside qa-live/run-real-stack.sh only; never touches a production player.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const urls = Object.fromEntries(["WEB","API","GAME"].map(key => {
    const url = new URL(process.env["DOMINO_LOOPBACK_"+key]);
    assert.equal(url.hostname, "127.0.0.1"); assert.equal(url.protocol,"http:");
    return [key, url];
}));
const origins = new Set(Object.values(urls).map(url=>url.origin));
const session = key => process.env["DOMINO_SESSION_"+key];
const wait = async (fn, label) => {
    const end = Date.now()+18000;
    while (Date.now()<end) { const val=await fn(); if(val) return val; await new Promise(r=>setTimeout(r,100)); }
    throw Error("Timed out: "+label);
};
async function api(key,path,body) {
    const response=await fetch(urls.API.href+path,{
        redirect:"error",method:body?"POST":"GET",
        headers:{origin:urls.WEB.origin,authorization:"Bearer "+session(key),"content-type":"application/json"},
        body:body?JSON.stringify(body):undefined,
    });
    assert(response.ok,path+" "+response.status);
    return response.json();
}
const player = async k => (await api(k,"/platform/game-token")).player.id;
async function befriend(a,b) {
    const row=(await api(a,"/social/friends/request",{playerId:await player(b)})).item;
    if(row.status==="pending") await api(b,"/social/friends/"+row.id+"/accept",{});
}
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    args:["--no-sandbox","--disable-gpu","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"]});
const click=(p,s)=>p.locator(s).first().click();
async function open(key, mode="telefon", path="/") {
    const ctx=await browser.newContext({locale:"ru-RU",serviceWorkers:"block",viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:"reduce"});
    await ctx.route("**/*", route=>origins.has(new URL(route.request().url()).origin)?route.continue():route.abort());
    await ctx.addInitScript(({web,api,game,token,mode})=>{
        if(location.origin!==web)return;
        window.DOMINO_SERVER_URL=game;
        window.DOMINO_PLATFORM_API_URL=api;
        window.DOMINO_ENDPOINTS={API_BASE:api,GAME_HTTP_BASE:game,GAME_WS_URL:game.replace("http:","ws:")};
        window.DOMINO_ENABLE_SOCIAL_SOCKET=true;
        localStorage.setItem("dominoPlatformSessionToken",token);
        localStorage.setItem("domino-lang","ru");
        localStorage.setItem("domino:preferredMode",mode);
        sessionStorage.setItem("dominoSplashShown","1");
    },{web:urls.WEB.origin,api:urls.API.href,game:urls.GAME.origin,token:session(key),mode});
    const p=await ctx.newPage();
    p.setDefaultTimeout(12000);
    await p.goto(urls.WEB.origin+path);
    await p.waitForFunction(()=>window.game?.hasAuthenticatedAccount()&&window.game?._socialSocket?.connected);
    return p;
}
async function host(key,mode,closed=false) {
    const p=await open(key,mode);
    await click(p,'#open-online-group-btn');
    if(closed) {
        await click(p,'#open-online-modal-btn');
        await click(p,'#online-create-choice-btn');
    } else {
        await click(p,'#open-rooms-btn');
        await click(p,'#open-rooms-create-btn');
    }
    await click(p,'#host-game-btn');
    const code=await wait(async()=>{
        const s=await p.locator('#room-code-display').textContent();
        return /^[A-Z2-9]{4}$/.test(s||'')?s:null;
    },"host has a room code");
    const roomId=await p.evaluate(()=>game.network.room.roomId||game.network.room.id);
    const preview=await (await fetch(urls.GAME.origin+"/room-id/"+code)).json();
    assert.deepEqual(Object.keys(preview).sort(),["code","gameMode","roomId"]);
    assert.equal(preview.roomId,roomId);
    assert.equal(preview.gameMode,mode);
    return {p,code,roomId};
}
const inspect = p=>p.evaluate(()=>({mode:game.getSelectedGameMode(),saved:localStorage.getItem("domino:preferredMode"),
    socket:game.network?.room?.roomId||null,confirmed:game.currentRoomState?.roomId||null, code:game.currentRoomState?.roomCode||null,
    self:game.currentRoomState?.players?.some(x=>x.sessionId===game.network?.room?.sessionId&&x.isConnected&&!x.isBot)||false}));
async function assertSeated(p,table,mode,saved) {
    const state=await wait(async()=>{const s=await inspect(p);return s.self&&s.confirmed===table.roomId&&s.mode===mode?s:null;},'authoritative room_state with own seat');
    assert.equal(state.socket,table.roomId);assert.equal(state.saved,saved);assert.equal(state.code,table.code);
    // A server receipt on its own isn't enough: the confirmed peer must get its
    // private hand and see a playable table rather than a blocked modal.
    await p.waitForFunction(()=>game.gameActive && Array.isArray(game.myHand) && game.myHand.length>0
        && document.querySelector('#game-screen.active') && !document.querySelector('#online-modal.active'),
        null,{ timeout:18000 });
}
async function checkDialog(p,code,mode) {
    const dlg=p.locator("#room-mode-confirm[open]");await dlg.waitFor();
    assert((await dlg.innerText()).includes(code));
    assert((await dlg.locator("[value=join]").innerText()).includes(mode));
    assert.equal((await inspect(p)).socket,null);
    return dlg;
}
async function latePrivateInvites() {
    const table = await host('A','telefon',true);
    const reader = await open('B','telefon');
    await click(reader,'[data-testid=guest-mode-101]');
    assert.equal((await inspect(reader)).saved, 'classic101');
    await click(reader,'#open-social-btn');
    await click(reader,'#social-tab-mail-btn');
    const mail = reader.locator('#social-invites-incoming-list .invite-card').filter({ hasText:table.code });
    const guestId = await player('B');
    const invite = (expiresAt = undefined) => api('A','/social/play-invites',{
        inviteePlayerId:guestId, ...(expiresAt ? { expiresAt } : {}),
        payloadJson:{roomId:table.roomId,roomCode:table.code,roomContext:{roomId:table.roomId,roomCode:table.code,
            roomMode:'ffa',gameMode:'telefon',roomVisibility:'closed',stakeKey:'stake_200',stakeAmount:200,humanSeats:2,totalPlayers:2}}
    });

    const expired = (await invite(new Date(Date.now()+15800).toISOString())).item;
    await mail.locator('.accept-invite-btn').waitFor();
    await wait(async()=>((await api('B','/social/play-invites')).incoming.find(row=>row.id===expired.id)?.status === 'expired'),
        'short-lived private invitation expired on the real API');
    // If the old card is still visible when the recipient returns, the ordinary
    // Accept button must not open the obsolete table or the mode dialog.
    const accept = mail.locator('.accept-invite-btn');
    if (await accept.isVisible()) {
        await accept.click();
        await wait(()=>reader.evaluate(id=>!game.acceptingInviteIds.has(id),expired.id),
            'expired invitation response is settled');
    } else {
        await click(reader,'#social-tab-mail-btn');
    }
    assert.equal((await inspect(reader)).socket,null);
    assert.equal((await inspect(reader)).saved,'classic101');
    assert.equal(await reader.locator('#room-mode-confirm[open]').count(),0);
    console.log('PASS expired private Telefon invite from 101 never opens the obsolete table');

    // A second, valid invitation begins the real in-app mode confirmation.
    // Use the first recipient's known per-room card after the mailbox refresh.
    const active = (await invite()).item;
    assert.notEqual(active.id,expired.id);
    await accept.click();
    let dialog = await checkDialog(reader,table.code,'Телефон');
    assert.equal((await api('B','/social/play-invites')).incoming.find(row=>row.id===active.id)?.status,'accepted');

    // Mail can temporarily fail even while the game server is reachable.
    // It must not let a recipient advance blindly or mislabel that as cancellation.
    const mailUrl = url => url.origin === urls.API.origin && url.pathname.endsWith('/social/play-invites');
    const unavailable = route => route.request().method() === 'GET' ? route.abort() : route.fallback();
    await reader.route(mailUrl, unavailable);
    await dialog.locator('[value=join]').click();
    await wait(async()=>/Не удалось проверить приглашение/.test(await reader.locator('#join-status').textContent()),
        'client describes unavailable Mail separately from cancellation');
    assert.equal((await inspect(reader)).socket,null);
    assert.equal((await inspect(reader)).saved,'classic101');
    assert(await reader.locator('#join-status').isVisible());
    assert.equal(await reader.locator('#join-code-input').inputValue(),'');
    assert.equal((await api('B','/social/play-invites')).incoming.find(row=>row.id===active.id)?.status,'accepted');
    console.log('PASS temporarily unavailable Mail is not called cancelled and enters no room');
    await reader.unroute(mailUrl, unavailable);

    await click(reader,'#online-modal-close');
    // In the direct connection flow the first close goes to online options.
    if (await reader.locator('#online-modal.active').count()) await click(reader,'#online-modal-close');
    if (!await reader.locator('#social-center-modal.active').count()) await click(reader,'#open-social-btn');
    await click(reader,'#social-tab-mail-btn');
    await mail.locator('.btn-action').click();
    dialog = await checkDialog(reader,table.code,'Телефон');
    const cancelled = await api('A','/social/play-invites/'+active.id+'/cancel',{});
    assert.equal(cancelled.item.status,'cancelled');
    // Complete the ordinary interaction after the sender's cancellation,
    // not a matchmaking request or an injected invitation event.
    if (await dialog.count()) await dialog.locator('[value=join]').click();
    await wait(async()=>{
        const state = await inspect(reader);
        const rendered = await reader.locator('#join-status').textContent();
        return state.socket || (rendered && /отменен|недоступ|истек|больше/i.test(rendered)) ? state : null;
    },'cancelled invitation no longer offers a seat').then(state=>{
        assert.equal(state.socket,null,'an invitation cancelled during the prompt must not still open its old table');
        assert.equal(state.saved,'classic101');
    });
    assert.match(await reader.locator('#join-status').textContent(), /Приглашение отменено/);
    assert(await reader.locator('#join-status').isVisible());
    assert.equal(await reader.locator('#join-code-input').inputValue(),'');
    assert.equal((await api('B','/social/play-invites')).incoming.find(row=>row.id===active.id)?.status,'cancelled');
    assert.equal((await table.p.evaluate(()=>game.currentRoomState?.players?.filter(row=>row.isConnected&&!row.isBot).length)),1);
    console.log('PASS sender cancels private invitation before confirmation → no seat, 101 preference intact');
    await table.p.context().close();

    const fresh = await host('A','classic101');
    await reader.locator('#join-code-input').fill(fresh.code);
    await click(reader,'#connect-btn');
    await assertSeated(reader,fresh,'classic101','classic101');
    console.log('PASS a manually entered code for a different live 101 table still opens normally');
    await reader.context().close();
    await fresh.p.context().close();
}
async function normalRoomRoutes() {
    const a=await open('A');
    await click(a,'#open-social-btn');
    await a.locator('#social-center-modal #friends-list .friend-card').filter({hasText:'QA Bravo'}).locator('.message-action-btn').click();
    await a.locator('#account-message-input').fill('Synthetic text only');
    await click(a,'#account-message-send-btn');
    await a.locator('#account-messages-conversation-list .message-text').filter({hasText:'Synthetic text only'}).waitFor();
    await click(a,'#chat-header-report-btn');
    assert.equal(await a.locator('#player-report-category').inputValue(),'chat');
    await a.locator('#player-report-message').fill('Synthetic: text context');
    const reported=a.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/social/reports'));
    await click(a,'#player-report-send');
    const rr=await reported;assert.equal(rr.status(),201);
    assert.equal((await rr.json()).item.category,'chat');
    console.log('PASS text conversation → report → HTTP 201 chat');
    await a.context().close();
    const b=await open('B');
    const generic=(await api('A','/social/play-invites',{inviteePlayerId:await player('B'),payloadJson:{source:'qa'}})).item;
    await click(b,'#open-social-btn');await click(b,'#social-tab-mail-btn');
    const card=b.locator('#social-invites-incoming-list .invite-card').first();
    await card.locator('.accept-invite-btn').click();await card.locator('.cancel-invite-btn').waitFor();
    const awaiting=await card.innerText();
    assert.match(awaiting,/Приглашение сыграть/);assert.match(awaiting,/Ожидаем создания комнаты/);assert.match(awaiting,/Отменить/);
    assert.equal((await inspect(b)).socket,null);
    await card.locator('.cancel-invite-btn').click();
    await wait(async()=>(await api('B','/social/play-invites')).incoming.some(i=>i.id===generic.id&&i.status==='cancelled'),'cancel registered');
    console.log('PASS reservation → localized waiting (no seat) → cancellation');
    await b.context().close();

    const t=await host('A','classic101');
    const guest=await open(process.env.DOMINO_TWO_SESSION_QA === '1' ? 'B' : 'CATALOG','telefon','/?room='+t.code);
    await click(guest,'[data-testid=shared-room-review]');await click(guest,'#connect-btn');
    let dialog=await checkDialog(guest,t.code,'101');
    await dialog.locator('[value=cancel]').click();
    assert.equal((await inspect(guest)).socket,null);
    assert.equal((await inspect(guest)).mode,'telefon');
    await click(guest,'#connect-btn');dialog=await checkDialog(guest,t.code,'101');
    await dialog.locator('[value=join]').click();
    await assertSeated(guest,t,'classic101','telefon');
    console.log('PASS public 101 link → cancel leaves Telefon untouched → consent → exact 101 seat');
    await guest.context().close();await t.p.context().close();

    const privateTable=await host('B','telefon',true);
    const reader=await open('A','classic101');
    const inv=(await api('B','/social/play-invites',{inviteePlayerId:await player('A'),note:'synthetic',
        payloadJson:{roomId:privateTable.roomId,roomCode:privateTable.code,roomContext:{roomId:privateTable.roomId,roomCode:privateTable.code,
            roomMode:'ffa',gameMode:'telefon',roomVisibility:'closed',stakeKey:'stake_200',stakeAmount:200,humanSeats:2,totalPlayers:2}}})).item;
    assert.equal(inv.gameMode,'telefon');
    await click(reader,'#open-social-btn');await click(reader,'#social-tab-mail-btn');
    const mail=reader.locator('#social-invites-incoming-list .invite-card').filter({hasText:privateTable.code}).first();
    assert.match(await mail.innerText(),/Telefon|Телефон/i);
    await mail.locator('.accept-invite-btn').click();
    dialog=await checkDialog(reader,privateTable.code,'Телефон');
    await dialog.locator('[value=cancel]').click();
    await mail.locator('.btn-action').waitFor();
    assert.match(await mail.innerText(),/вход не завершён/i);
    await mail.locator('.btn-action').click();
    dialog=await checkDialog(reader,privateTable.code,'Телефон');await dialog.locator('[value=join]').click();
    await assertSeated(reader,privateTable,'telefon','classic101');
    await wait(async()=>(await api('A','/social/play-invites')).incoming.some(i=>i.id===inv.id&&i.status==='joined'),'joined in API');
    console.log('PASS private Telefon mail on 101 → cancel/retry → correct table; persistent invite joined');
    await reader.context().close();await privateTable.p.context().close();

    // Legacy clients send RoomInvitation (not PlayInvite). Accepting the original
    // record must survive a declined mode change without accepting another invite.
    const legacy = await host('B','classic101',true);
    const peer = await open('A','telefon');
    const row = (await api('B','/social/rooms/'+encodeURIComponent(legacy.roomId)+'/invite',{
        inviteePlayerId:await player('A'),roomCode:legacy.code,roomMode:'ffa',
        stakeKey:'stake_200',stakeAmount:200,humanSeats:2,totalPlayers:2,isTeamMode:false,
    })).item;
    assert(row?.id);
    await click(peer,'#open-social-btn');await click(peer,'#social-tab-mail-btn');
    const legacyMail=peer.locator('#social-invites-incoming-list .invite-card').filter({hasText:legacy.code}).first();
    await legacyMail.locator('.accept-invite-btn').click();
    dialog=await checkDialog(peer,legacy.code,'101');
    await dialog.locator('[value=cancel]').click();
    await wait(async()=>/Подключиться/.test(await legacyMail.innerText()),'legacy retry control');
    assert.equal(await legacyMail.locator('.decline-invite-btn').count(),0);
    assert.equal((await inspect(peer)).socket,null);
    await legacyMail.locator('.accept-invite-btn').click();
    dialog=await checkDialog(peer,legacy.code,'101');await dialog.locator('[value=join]').click();
    await assertSeated(peer,legacy,'classic101','telefon');
    assert((await api('A','/social/invitations')).incoming.some(i=>i.id===row.id&&i.status==='accepted'));
    console.log('PASS legacy room mail → cancel → retry through the original accepted invitation');
    await peer.context().close();await legacy.p.context().close();
}
try {
    await befriend('A','B');
    if (process.env.DOMINO_STALE_INVITES_ONLY === '1') await latePrivateInvites();
    else await normalRoomRoutes();
} finally { await browser.close(); }
