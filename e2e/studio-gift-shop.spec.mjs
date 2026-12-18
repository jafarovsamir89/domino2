import { expect, test } from '@playwright/test';

const enabled = process.env.DOMINO_STUDIO_DEMO_QA === '1';

for (const [width, reducedMotion] of [[390, 'no-preference'], [320, 'reduce']]) {
    test('Studio gallery sends, previews and receives gifts at ' + width + 'px', async ({ page }, info) => {
        test.skip(!enabled, 'Studio QA is opt-in and loopback only');
        test.setTimeout(45000);
        const origin = new URL(process.env.DOMINO_STUDIO_DEMO_URL);
        if (origin.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) {
            throw new Error('Studio gift test requires a loopback preview');
        }
        const leaks = [];
        const realtimeViolations = [];
        const giftMovies = [];
        page.on('console', msg => {
            if (msg.type() === 'error' && /social\/sse|socket\.io/.test(msg.text())) realtimeViolations.push(msg.text());
        });
        await page.route('**/*', (route) => {
            const target = new URL(route.request().url());
            if (target.pathname.startsWith('/assets/gift/') && /\.(?:webm|mp4|gif)$/i.test(target.pathname)) giftMovies.push(target.pathname);
            if (target.origin === origin.origin && !target.pathname.startsWith('/__studio/api')) return route.continue();
            leaks.push(route.request().url()); return route.abort('blockedbyclient');
        });
        await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
        await page.emulateMedia({ reducedMotion });
        const screenshot = (name) => page.screenshot({ path: info.outputPath(name + '.png') });
        await page.goto(origin.href);
        await page.locator('#studio-tester-login').click();
        await page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
        await page.locator('#start-cosmetics-shop-btn').click();
        const launcher = page.locator('#cosmetics-gifts-open');
        const balance = async () => page.evaluate(() => window.DominoStudioFixture?.profile?.wallet?.balance);
        const gallery = page.locator('#gift-shop-dialog');
        const gift = gallery.locator('[data-gift-key="gift_003"]');
        const confirm = gallery.locator('#gift-confirm-send');
        await expect(launcher).toHaveText('Подарки');
        await launcher.click();
        await expect(gallery).toBeVisible();
        await expect(gallery.locator('.gift-choice')).toHaveCount(12);
        await expect(gallery.locator('.gift-recipient-chip')).toContainText('Leyla Demo');
        await expect(gallery.locator('#gift-shop-catalog')).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        await screenshot('gallery');
        const startBalance = await balance();

        await gift.click();
        const previewButton = gallery.locator('#gift-preview-still');
        await expect(previewButton).toBeFocused();
        await previewButton.click();
        const preview = page.locator('#gift-opening');
        const picture = preview.locator('img.gift-art-object');
        await expect(preview).toBeVisible();
        await expect(preview.locator('h2')).toHaveText('Золотая корона');
        await expect.poll(() => picture.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
        await expect(picture).toHaveCSS('animation-name', 'none');
        await expect(picture).toHaveCSS('transform', 'none');
        await expect(gallery.locator('#gift-picker')).toHaveCSS('transition-duration', '0s');
        await expect(preview.locator('video')).toHaveCount(0);
        await screenshot('still-preview');
        expect(await balance()).toBe(startBalance);
        await page.keyboard.press('Escape');
        await expect(preview).toBeHidden();
        await expect(previewButton).toBeFocused();
        await expect(confirm).toBeEnabled();
        await confirm.click();
        await expect(gallery.locator('.gift-picker-receipt')).toContainText('Leyla Demo');
        await expect.poll(balance).toBe(startBalance - 2800);
        await expect(gallery.locator('.gift-picker-receipt .gift-art-object')).toHaveCSS('animation-name', 'none');
        await screenshot('receipt');
        await page.keyboard.press('Escape');
        await expect(gallery).toBeHidden();
        await expect(launcher).toBeFocused();

        await launcher.click();
        await gallery.locator('#gift-shop-inventory').click();
        await expect(gallery.locator('.gift-choice')).toHaveCount(3);
        await gallery.locator('#gift-shop-inbox').click();
        const unread = page.locator('#social-inbox-list .inbox-card.is-unread');
        await expect(unread).toContainText('Золотая корона');
        await unread.getByRole('button', { name: 'Открыть подарок' }).click();
        await expect(preview).toBeVisible();
        await expect(preview.locator('#gift-opening-copy')).toContainText('Leyla Demo');
        await expect(picture).toHaveCSS('animation-name', 'none');
        await expect(preview.locator('video')).toHaveCount(0);
        await screenshot('incoming-gift');
        await preview.locator('#gift-opening-close').click();
        await expect(page.locator('#account-gifts-panel')).toBeVisible();
        await expect(page.locator('#account-gifts-list')).toContainText('Золотая корона');
        const history = page.locator('#profile-gift-history');
        await history.locator('summary').click();
        const rows=history.getByRole('listitem');
        await expect(rows).toHaveCount(2);
        await expect(rows.nth(0)).toContainText('Кому: Leyla Demo');
        await expect(rows.nth(1)).toContainText('От кого: Leyla Demo');
        await expect(history.locator('time[datetime]')).toHaveCount(2);
        await expect(history.locator('button, video')).toHaveCount(0);
        await rows.last().scrollIntoViewIfNeeded();
        await screenshot('gift-vault');
        expect(await balance()).toBe(startBalance - 2800); // opening inbox gifts is free

        // Persisted read marker, no unrelated network access; no use of a real Google account.
        await page.reload();
        await page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
        await page.locator('#start-cosmetics-shop-btn').click();
        await launcher.click();
        await gallery.locator('#gift-shop-inbox').click();
        await expect(page.locator('#social-inbox-list .inbox-card')).toContainText('Золотая корона');
        await expect(unread).toHaveCount(0);
        expect(giftMovies).toEqual([]);
        expect(leaks).toEqual([]);
        expect(realtimeViolations).toEqual([]);
    });
}

test('lost gift response survives a cold page reload: retry restores exactly one receipt', async ({page})=>{
    test.skip(!enabled,'Isolated Studio only');
    const url = new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    if (url.protocol!=='http:' || url.hostname!=='127.0.0.1') throw Error('Loopback only');
    await page.route('**/*',r=>new URL(r.request().url()).origin===url.origin?r.continue():r.abort());
    await page.setViewportSize({width:320,height:640});
    await page.goto(url.href);
    await page.locator('#studio-tester-login').click();
    await page.waitForFunction(()=>window.game?.authResolved && window.game?.accountOnline);
    const launch=async()=>{await page.locator('#start-cosmetics-shop-btn').click();await page.locator('#cosmetics-gifts-open').click();};
    await launch();
    await page.locator('[data-gift-key="gift_001"]').click();
    await page.evaluate(()=>{
        const account=window.game.account, original=account.sendGift.bind(account);
        account.sendGift=async payload=>{await original(payload);throw Error('Local test: server reply lost');};
    });
    await page.locator('#gift-confirm-send').click();
    await expect(page.locator('#gift-resume-send')).toBeVisible();
    // Another successful virtual purchase, after the lost gift reply but before recovery.
    await page.evaluate(()=>game.account.platformRequest('/economy/cosmetics/tile-skins/purchase',
        {method:'POST',body:{key:'tiles_onyx',expectedCoinCost:450}}));
    await page.reload();
    await page.waitForFunction(()=>window.game?.authResolved && window.game?.accountOnline);
    await launch();
    await page.evaluate(()=>{
        const account=game.account, request=account.platformRequest.bind(account);
        let statusFails=true;
        account.platformRequest=(path,options)=>{
            if (path.startsWith('/social/gifts/send-status/') && statusFails) {
                statusFails=false;
                throw Object.assign(Error('Local simulated missing status route'), {httpStatus:404});
            }
            if (path==='/social/gifts/send') throw Error('No second gift send is needed');
            return request(path,options);
        };
    });
    await page.locator('#gift-resume-send').click();
    await expect(page.locator('#gift-resume-send')).toBeEnabled();
    await page.locator('#gift-resume-send').click();
    await expect(page.locator('.gift-picker-receipt')).toContainText('Leyla Demo');
    const state=await page.evaluate(()=>JSON.parse(localStorage.getItem('domino-studio-demo-v1')));
    expect(state.balance).toBe(23550);
    await expect.poll(()=>page.evaluate(()=>game.accountDetails?.wallet?.balance)).toBe(23550);
    expect(state.history.length).toBe(1);
});

test('Different exchanges stay newest-first after reopening the vault; return from a static receipt keeps gift context', async({page})=>{
    test.skip(!enabled,'Isolated Studio only');
    const url=new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    if (url.protocol!=='http:' || url.hostname!=='127.0.0.1') throw Error('Loopback only');
    await page.route('**/*',r=>new URL(r.request().url()).origin===url.origin?r.continue():r.abort());
    await page.setViewportSize({width:320,height:640});
    await page.addInitScript(()=>{
        const key='domino-studio-demo-v1';
        if(!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify({
            balance:0,owned:['tiles_onyx'],tableSkinKey:null,tileSkinKey:'tiles_onyx',inventory:{gift_001:2,gift_004:1},
            history:[],ledgerSequence:0,name:'Gift Revisit'
        }));
    });
    await page.goto(url.href);
    await page.locator('#studio-tester-login').click();
    await page.waitForFunction(()=>window.game?.authResolved&&window.game?.accountOnline);
    // Match production legacy inbox payload: only the sender ID is in the gift payload.
    await page.evaluate(()=>{
        const account=game.account, original=account.platformRequest.bind(account);
        account.platformRequest=async (path,options)=>{
            const result=await original(path,options);
            if(path.split('?')[0]==='/social/inbox') for(const item of result.items||[]){
                if(item.type!=='gift_received')continue;
                item.payloadJson.transactionId=item.payloadJson.id;
                delete item.payloadJson.sender;
                delete item.payloadJson.senderName;
            }
            return result;
        };
    });
    await page.locator('#start-cosmetics-shop-btn').click();
    await page.locator('#cosmetics-gifts-open').click();
    await page.locator('#gift-shop-inbox').click();
    await page.locator('#social-inbox-list').getByRole('button',{name:'Открыть подарок'}).click();
    const still=page.locator('#gift-opening'), gifts=page.locator('[data-profile-tab=gifts]');
    await expect(still).toBeVisible();
    await expect(still.locator('img')).toHaveCSS('animation-name','none');
    await expect(still.locator('video')).toHaveCount(0);
    await still.locator('#gift-opening-close').click();
    await expect(still).toBeHidden();
    await expect(gifts).toBeFocused();
    await expect(gifts).toHaveAttribute('aria-pressed','true');
    await expect(still.locator('#gift-opening-copy')).toContainText('Leyla Demo');

    const history=page.locator('#profile-gift-history'), rows=history.getByRole('listitem');
    await history.locator('summary').click();
    const exchange=async (title)=>page.locator('.gift-inventory-card').filter({hasText:title}).getByRole('button',{name:'Обменять'}).click();
    await exchange('Чай в армуду');
    await expect(rows.nth(0)).toContainText('Чай в армуду');
    await exchange('Красная роза');
    await expect(rows.nth(0)).toContainText('Красная роза');
    await expect(rows.nth(1)).toContainText('Чай в армуду');
    await expect(rows.nth(2)).toContainText('Золотая корона');
    const afterExchange=await page.evaluate(()=>DominoStudioFixture.profile.wallet.balance);
    expect(afterExchange).toBe(875);

    await page.reload();
    await page.waitForFunction(()=>window.game?.authResolved&&window.game?.accountOnline);
    await page.locator('#account-btn').click();
    await gifts.click();await history.locator('summary').click();
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('Красная роза');
    await expect(rows.nth(1)).toContainText('Чай в армуду');
    const times=await history.locator('time').evaluateAll(els=>els.map(el=>Date.parse(el.dateTime)));
    expect(times).toEqual([...times].sort((a,b)=>b-a));

    await page.locator('#account-modal-close').click();
    await page.locator('#start-cosmetics-shop-btn').click();
    await page.locator('[data-cosmetic-category=tile]').click();
    const unaffordable=page.locator('[data-skin-key=tiles_satin]');
    await expect(unaffordable.locator('.table-skin-action')).toBeDisabled();
    await unaffordable.locator('.cosmetic-try').click();
    await expect(page.locator('#cosmetic-fitting-confirm')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(unaffordable.locator('.cosmetic-try')).toBeFocused();
    await expect(page.locator('html')).toHaveAttribute('data-domino-tile-skin','tiles_onyx');
    expect(await page.evaluate(()=>DominoStudioFixture.profile.wallet.balance)).toBe(875);
});

test('A gift exchange updates the showroom even when both catalog responses were read before the credit', async({page})=>{
    test.skip(!enabled,'Isolated Studio only');
    const url=new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    if(url.protocol!=='http:'||url.hostname!=='127.0.0.1')throw Error('Loopback only');
    await page.route('**/*',r=>new URL(r.request().url()).origin===url.origin?r.continue():r.abort());
    await page.setViewportSize({width:320,height:640});
    await page.addInitScript(()=>{
        const key='domino-studio-demo-v1';
        if(!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify({
            balance:0,owned:[],tableSkinKey:null,tileSkinKey:null,inventory:{gift_001:1},history:[],ledgerSequence:0,name:'Wallet Isolation'
        }));
    });
    await page.goto(url.href);
    await page.locator('#studio-tester-login').click();
    await page.waitForFunction(()=>window.game?.authResolved&&window.game?.accountOnline);
    await page.locator('#account-btn').click();
    await page.locator('[data-profile-tab=gifts]').click();
    await page.waitForFunction(()=>!game.tileSkinLoading&&!game.tableSkinLoading&&!game.giftHubLoading);
    await page.evaluate(()=>{
        const account=game.account, request=account.platformRequest.bind(account);
        window.staleCatalogReads=[];
        const pending=new Promise(resolve=>{window.deliverStaleCatalogs=resolve;});
        account.platformRequest=async (path,options)=>{
            const data=await request(path,options);
            if(/^\/economy\/cosmetics\/(?:table|tile)-skins$/.test(path)&&window.staleCatalogReads.length<2) {
                window.staleCatalogReads.push([path,data.wallet.balance]);
                await pending;
            }
            return data;
        };
        void game.loadTableSkinShop();
    });
    await expect.poll(()=>page.evaluate(()=>staleCatalogReads.map(row=>row[1]))).toEqual([0,0]);
    const tea=page.locator('.gift-inventory-card').filter({hasText:'Чай в армуду'});
    await tea.getByRole('button',{name:'Обменять'}).click();
    await expect.poll(()=>page.evaluate(()=>game.accountDetails?.wallet?.balance)).toBe(500);
    await page.locator('#account-modal-close').click();
    await page.locator('#start-cosmetics-shop-btn').click();
    await page.evaluate(()=>deliverStaleCatalogs());
    await page.waitForFunction(()=>!game.tileSkinLoading&&!game.tableSkinLoading);
    const wallet=page.locator('#cosmetics-shop-balance-value');
    await expect(wallet).toContainText('500');
    await page.locator('[data-cosmetic-category=tile]').click();
    await expect(wallet).toContainText('500');
    await expect(page.locator('[data-skin-key=tiles_onyx] .table-skin-action')).toBeEnabled();
    expect(await page.evaluate(()=>DominoStudioFixture.profile.wallet.balance)).toBe(500);
});
