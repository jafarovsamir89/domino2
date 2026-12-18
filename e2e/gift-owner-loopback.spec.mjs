import { expect, test } from '@playwright/test';

test('a second signed-in profile sees neither the previous gift intent nor its delayed completion',async({page})=>{
    test.skip(process.env.DOMINO_LOOPBACK_ONLINE!=='1','Only the disposable PostgreSQL/Nest stack');
    test.setTimeout(65000);
    const [web,api,game]=['WEB','API','GAME'].map(k=>new URL(process.env['DOMINO_LOOPBACK_'+k]));
    if([web,api,game].some(url=>url.protocol!=='http:'||url.hostname!=='127.0.0.1'))throw Error('Loopback only');
    const sessions=[process.env.DOMINO_SESSION_A,process.env.DOMINO_SESSION_B];
    if(!sessions.every(Boolean)||sessions[0]===sessions[1])throw Error('Two synthetic profiles required');
    const req=async(actor,path,body)=>{
        const r=await fetch(api.href+path,{redirect:'error',method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
            headers:{origin:web.origin,'content-type':'application/json',authorization:'Bearer '+sessions[actor]}});
        if(!r.ok)throw Error(path+' returned '+r.status);
        return r.json();
    };
    const [alice,bob]=await Promise.all([req(0,'/platform/game-token'),req(1,'/platform/game-token')]);
    const friendship=await req(0,'/social/friends/request',{playerId:bob.player.id});
    await req(1,'/social/friends/'+encodeURIComponent(friendship.item.id)+'/accept',{});
    const allowed=new Set([web.origin,api.origin,game.origin]);
    await page.route('**/*',r=>allowed.has(new URL(r.request().url()).origin)?r.continue():r.abort('blockedbyclient'));
    await page.setViewportSize({width:390,height:844});
    await page.addInitScript(({apiUrl,gameUrl,session})=>{
        window.DOMINO_SERVER_URL=gameUrl;
        window.DOMINO_PLATFORM_API_URL=apiUrl;
        window.DOMINO_ENDPOINTS={API_BASE:apiUrl,GAME_HTTP_BASE:gameUrl,GAME_WS_URL:gameUrl.replace(/^http:/,'ws:')};
        localStorage.setItem('dominoPlatformSessionToken',session);
        localStorage.setItem('domino-lang','ru');
        sessionStorage.setItem('dominoSplashShown','1');
    },{apiUrl:api.href,gameUrl:game.origin,session:sessions[0]});
    await page.goto(web.href);
    await page.waitForFunction(id=>window.game?.authResolved&&window.game?.getCurrentAccountPlayerId()===id,alice.player.id);
    await page.evaluate(()=>{
        const account=game.account, send=account.sendGift.bind(account);
        window.sendObservations={};
        window.giftReplyReleases={};
        account.sendGift=async payload=>{
            const receipt=await send(payload);
            window.sendObservations[payload.expectedSenderPlayerId]=[payload.operationId,receipt.gift.id];
            await new Promise(resolve=>window.giftReplyReleases[payload.expectedSenderPlayerId]=resolve);
            return receipt;
        };
    });
    const openGallery=async()=>{
        await page.locator('#start-cosmetics-shop-btn').click();
        await page.locator('#cosmetics-gifts-open').click();
        await expect(page.locator('#gift-shop-dialog')).toBeVisible();
    };
    const ready=async(name)=>{
        await expect(page.locator('.gift-recipient-chip')).toContainText(name);
        const gift=page.locator('[data-gift-key=gift_001]');
        await expect(gift).toBeEnabled();
        await gift.click();
        await expect(page.locator('#gift-confirm-send')).toBeEnabled();
    };
    await openGallery(); await ready('QA Bravo');
    await page.locator('#gift-confirm-send').click();
    await page.waitForFunction(id=>!!window.giftReplyReleases[id],alice.player.id);
    const oldOperation=await page.evaluate(id=>sendObservations[id][0],alice.player.id);
    const storageKey=actor=>'domino.gift.intent.v1.'+encodeURIComponent(actor.player.id);
    expect(await page.evaluate(k=>localStorage.getItem(k)!==null,storageKey(alice))).toBe(true);
    await page.keyboard.press('Escape');
    await page.locator('#cosmetics-shop-modal-close').click();
    await page.locator('#account-btn').click();
    await page.locator('[data-profile-tab=settings]').click();
    await page.locator('#account-logout-btn').click();
    await page.waitForFunction(()=>!game.hasAuthenticatedAccount());
    // Inject the disposable session in lieu of Google on the isolated public browser build.
    // Do not reload: A's already-committed HTTP reply must finish in this same page.
    await page.evaluate(async token=>{
        game.account.setPlatformSessionToken(token);
        await game.bootstrapAccount();
        game.enterAuthenticatedHome(game.accountDetails);
        await game.loadSocialSummary();
    },sessions[1]);
    await page.waitForFunction(id=>game.getCurrentAccountPlayerId()===id,bob.player.id);
    await openGallery();
    await expect(page.locator('#gift-resume-send')).toHaveCount(0);
    await expect(page.locator('.gift-picker-receipt')).toHaveCount(0);
    expect(await req(1,'/social/gifts/send-status/'+oldOperation)).toEqual({status:'unknown'});
    await ready('QA Alpha');
    await page.locator('#gift-confirm-send').click();
    await page.waitForFunction(id=>!!window.giftReplyReleases[id],bob.player.id);
    await page.evaluate(id=>giftReplyReleases[id](),alice.player.id);
    await expect.poll(()=>page.evaluate(k=>localStorage.getItem(k),storageKey(alice))).toBe(null);
    await expect(page.locator('.gift-picker-receipt')).toHaveCount(0);
    await expect(page.locator('#gift-resume-send')).toHaveCount(0);
    await expect(page.locator('#gift-confirm-send')).toBeDisabled();
    await page.evaluate(id=>giftReplyReleases[id](),bob.player.id);
    await expect(page.locator('.gift-picker-receipt')).toContainText('QA Alpha');
    await expect.poll(()=>page.evaluate(k=>localStorage.getItem(k),storageKey(bob))).toBe(null);
    const bHistory=(await req(1,'/social/gifts/history')).items;
    expect(bHistory.filter(row=>row.senderPlayerId===bob.player.id)).toHaveLength(1);
    expect(bHistory.filter(row=>row.recipientPlayerId===bob.player.id)).toHaveLength(1);
    await page.keyboard.press('Escape');
    await page.locator('#cosmetics-shop-modal-close').click();
    await page.locator('#account-btn').click();
    await expect(page.locator('#account-profile-name')).toHaveText('QA Bravo');
});
