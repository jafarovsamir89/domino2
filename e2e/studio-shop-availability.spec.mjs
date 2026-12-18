import {expect,test} from '@playwright/test';

test('all showroom sections remain truthful when cached catalog data cannot refresh',async({page})=>{
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA!=='1','Loopback Studio only');
    const url=new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    if(url.protocol!=='http:'||url.hostname!=='127.0.0.1')throw Error('Loopback only');
    const outside=[];
    await page.route('**/*',route=>{
        const target=new URL(route.request().url());
        if(target.origin===url.origin&&!target.pathname.startsWith('/__studio/api'))return route.continue();
        outside.push(target.origin+target.pathname);return route.abort();
    });
    await page.setViewportSize({width:320,height:712});
    await page.goto(url.href);
    await page.locator('#studio-tester-login').click();
    await page.waitForFunction(()=>window.game?.authResolved&&window.game?.accountOnline);
    const launcher=page.locator('#start-cosmetics-shop-btn');
    const close=page.locator('#cosmetics-shop-modal-close');
    const table=page.locator('[data-skin-key=table_skin_02]');
    const tiles=page.locator('[data-cosmetic-category=tile]');
    const tables=page.locator('[data-cosmetic-category=table]');
    const tile=page.locator('[data-skin-key=tiles_onyx]');
    const gifts=page.locator('#cosmetics-gifts-open');
    const status=page.locator('#cosmetics-shop-status');
    const gallery=page.locator('#gift-shop-dialog');
    const card=gallery.locator('[data-gift-key=gift_001]');
    await launcher.click();
    await expect(table.locator('.table-skin-action')).toBeEnabled();
    await tiles.click();await expect(tile.locator('.table-skin-action')).toBeEnabled();
    await gifts.click();await expect(card).toBeEnabled();
    await page.keyboard.press('Escape');
    await close.click();
    await page.evaluate(()=>{
        const account=game.account, call=account.platformRequest.bind(account);
        window.qaCatalogUnreachable=true;
        window.qaPurchasePosts=[];
        account.platformRequest=(path,options)=>{
            if(/\/purchase$|\/send$/.test(path))window.qaPurchasePosts.push(path);
            if(window.qaCatalogUnreachable &&
                /^\/(?:economy\/cosmetics\/(?:table|tile)-skins|social\/gifts\/catalog)$/.test(path)){
                throw new TypeError('Synthetic catalog network disconnect');
            }
            return call(path,options);
        };
    });
    await launcher.click();
    await tables.click();
    await expect(table.locator('.table-skin-action')).toBeDisabled();
    await expect(status).toHaveText('Не удалось загрузить варианты оформления');
    await tiles.click();
    await expect(tile.locator('.table-skin-action')).toBeDisabled();
    await expect(status).toHaveText('Не удалось загрузить варианты оформления');
    await tile.locator('.cosmetic-try').click();
    await expect(page.locator('#cosmetic-fitting-confirm')).toBeDisabled();
    await page.keyboard.press('Escape');
    await gifts.click();
    await expect(card).toBeDisabled();
    await expect(gallery.getByRole('status')).toHaveText('Не удалось загрузить подарки');
    await expect(gallery.locator('#gift-confirm-send')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await close.click();
    await page.evaluate(()=>{window.qaCatalogUnreachable=false;});
    await launcher.click();
    await tiles.click();
    await expect(tile.locator('.table-skin-action')).toBeEnabled();
    await gifts.click();
    await expect(card).toBeEnabled();
    await expect(gallery.locator('.gift-picker-status')).toBeHidden();
    expect(await page.evaluate(()=>({wallet:DominoStudioFixture.profile.wallet.balance,posts:qaPurchasePosts})))
        .toEqual({wallet:25000,posts:[]});
    expect(outside).toEqual([]);
});

test('two taps on virtual confirmations buy and send once; an owned item only equips',async({page})=>{
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA!=='1','Loopback Studio only');
    const url=new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    if(url.protocol!=='http:'||url.hostname!=='127.0.0.1')throw Error('Loopback only');
    await page.route('**/*',route=>new URL(route.request().url()).origin===url.origin?route.continue():route.abort());
    await page.setViewportSize({width:320,height:712});
    await page.goto(url.href);
    await page.locator('#studio-tester-login').click();
    await page.waitForFunction(()=>window.game?.authResolved&&window.game?.accountOnline);
    await page.evaluate(()=>{
        const account=game.account, call=account.platformRequest.bind(account);
        window.qaCosmeticActions=[];
        account.platformRequest=(path,options)=>{
            if(/^\/economy\/cosmetics\/tile-skins\/(?:purchase|equip)$|^\/social\/gifts\/send$/.test(path))window.qaCosmeticActions.push(path.split('/').at(-1));
            return call(path,options);
        };
    });
    await page.locator('#start-cosmetics-shop-btn').click();
    await page.locator('[data-cosmetic-category=tile]').click();
    const card=page.locator('[data-skin-key=tiles_walnut]'), order=card.locator('.table-skin-action');
    await order.click();
    const confirm=page.locator('#cosmetic-fitting-confirm');
    await expect(confirm).toHaveText('Купить за 800 монет');
    await confirm.dblclick({delay:15});
    await expect(card).toHaveClass(/is-owned/);
    await expect(card).not.toHaveClass(/is-selected/);
    await expect(page.locator('#cosmetics-shop-balance-value')).toContainText(/24\s+200/);
    await expect(order).toHaveText('Использовать');
    await order.click();
    await expect(card).toHaveClass(/is-selected/);
    expect(await page.evaluate(()=>({wallet:DominoStudioFixture.profile.wallet.balance,operations:qaCosmeticActions})))
        .toEqual({wallet:24200,operations:['purchase','equip']});
    await page.locator('#cosmetics-gifts-open').click();
    const gallery=page.locator('#gift-shop-dialog');
    await gallery.locator('[data-gift-key=gift_001]').click();
    await gallery.locator('#gift-confirm-send').dblclick({delay:15});
    await expect(gallery.locator('.gift-picker-receipt')).toContainText('Leyla Demo');
    const outcomes=await page.evaluate(()=>({
        wallet:DominoStudioFixture.profile.wallet.balance,
        operations:qaCosmeticActions,
        sent:JSON.parse(localStorage.getItem('domino-studio-demo-v1')).history.length
    }));
    expect(outcomes).toEqual({wallet:23200,operations:['purchase','equip','send'],sent:1});
});
