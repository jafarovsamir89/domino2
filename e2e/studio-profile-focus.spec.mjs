import {test,expect} from '@playwright/test';
for(const [width,lang] of [[320,'az'],[390,'ru']]) test('Name editor traps focus and preserves valid profile names at '+width, async({page})=>{
  test.skip(process.env.DOMINO_STUDIO_DEMO_QA!=='1','Loopback Studio only');
  const url=new URL(process.env.DOMINO_STUDIO_DEMO_URL);
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1')throw Error('Loopback only');
  await page.route('**/*',r=>new URL(r.request().url()).origin===url.origin?r.continue():r.abort());
  await page.setViewportSize({width,height:568});
  await page.goto(url.href); await page.locator('#studio-tester-login').click();
  await page.waitForFunction(()=>window.game?.authResolved&&window.game?.accountOnline);
  await page.evaluate(lang=>game.setLanguage(lang,{persist:true}),lang);
  await page.locator('#account-btn').click();await page.locator('[data-profile-tab=settings]').click();
  const edit=page.locator('#account-edit-name-btn'), modal=page.locator('#account-name-modal');
  const input=modal.locator('input'),save=modal.locator('button[type=submit]');
  await edit.click(); await expect(input).toBeFocused();await expect(save).toBeDisabled();
  for (let i=0;i<7;i++) {await page.keyboard.press('Tab');expect(await modal.evaluate(el=>el.contains(document.activeElement))).toBe(true);}
  await page.keyboard.press('Shift+Tab');await page.keyboard.press('Escape'); await expect(modal).toBeHidden();await expect(edit).toBeFocused();
  await edit.click();await input.fill('!?');await expect(save).toBeDisabled();await expect(input).toHaveAttribute('aria-invalid','true');
  await input.fill('Gözəl Bakı oyunçusu'); await save.click();await expect(page.locator('#account-profile-name')).toHaveText('Gözəl Bakı oyunçusu');
});

test('Overview edits return to the same control; gift history handles an empty vault and a failed refresh', async({page})=>{
  test.skip(process.env.DOMINO_STUDIO_DEMO_QA!=='1','Loopback Studio only');
  const url=new URL(process.env.DOMINO_STUDIO_DEMO_URL);
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1')throw Error('Loopback only');
  await page.route('**/*',r=>new URL(r.request().url()).origin===url.origin?r.continue():r.abort());
  await page.setViewportSize({width:320,height:568});
  await page.goto(url.href);await page.locator('#studio-tester-login').click();
  await page.waitForFunction(()=>window.game?.authResolved&&window.game?.accountOnline);
  await page.locator('#account-btn').click();
  const menu=page.locator('#profile-identity-edit summary');
  await menu.click();await page.locator('#profile-overview-name').click();
  await expect(page.locator('#account-name-modal input')).toBeFocused();await page.keyboard.press('Escape');await expect(menu).toBeFocused();
  await menu.click();await page.locator('#profile-overview-avatar').click();
  await expect(page.locator('#account-avatar-modal')).toBeVisible();await page.locator('#account-avatar-modal-cancel').click();await expect(menu).toBeFocused();
  await page.locator('[data-profile-tab=gifts]').click();
  const history=page.locator('#profile-gift-history');
  await history.locator('summary').click();
  await expect(history.getByRole('listitem')).toHaveCount(1);
  await page.locator('.gift-inventory-card').first().getByRole('button',{name:'Обменять'}).click();
  await expect(history.getByRole('listitem')).toHaveCount(2);
  await expect(history.getByRole('listitem').filter({hasText:'Подарок обменян'})).toHaveCount(1);
  await expect.poll(()=>page.evaluate(()=>DominoStudioFixture.profile.wallet.balance)).toBe(25500);
  await page.evaluate(async()=>{
    game.account.getGiftInventory=async()=>({items:[]});
    game.account.getGiftHistory=async()=>{throw Error('Synthetic history unavailable');};
    await game.loadGiftHub();
  });
  await expect(history.getByRole('status')).toContainText('Не удалось');
  await page.evaluate(()=>{game.account.getGiftHistory=async()=>({items:[],sent:[],received:[]});});
  await history.getByRole('button',{name:'Попробовать снова'}).click();
  await expect(history.getByRole('status')).toHaveText('Подарков пока нет.');
  await expect(history.getByRole('listitem')).toHaveCount(0);
});
