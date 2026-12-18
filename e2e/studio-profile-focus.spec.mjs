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
