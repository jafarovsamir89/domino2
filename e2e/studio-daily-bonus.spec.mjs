import { expect, test } from '@playwright/test';

test('Studio wallet offers one sample bonus, persisted across reload', async ({ page }) => {
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== '1', 'requires a local Studio bundle');
    const target = new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    if (target.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) throw new Error('Loopback only');
    await page.route('**/*', route => new URL(route.request().url()).origin === target.origin
        ? route.continue() : route.abort());
    await page.goto(target.href);
    await page.locator('#studio-tester-login').click();
    await page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
    await expect(page.locator('#start-coin-shop-btn')).toBeVisible();
    const balance = () => page.evaluate(() => window.DominoStudioFixture.profile.wallet.balance);
    const claim = page.locator('#daily-bonus-claim-btn');
    await expect(claim).toBeHidden();
    await page.locator('#start-coin-shop-btn').click();
    await expect(claim).toBeEnabled();
    await expect.poll(balance).toBe(25000);
    await claim.click();
    await expect.poll(balance).toBe(25250);
    await expect(claim).toBeDisabled();
    await page.reload();
    await page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
    await page.locator('#start-coin-shop-btn').click();
    await expect(claim).toBeVisible();
    await expect(claim).toBeDisabled();
    await expect.poll(balance).toBe(25250);
});
