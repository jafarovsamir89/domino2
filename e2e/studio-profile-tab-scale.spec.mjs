import { expect, test } from '@playwright/test';

const studio = process.env.DOMINO_STUDIO_DEMO_URL;
test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== '1', 'Requires the isolated Studio tester.');

for (const lang of ['az', 'ru']) {
    test('320px profile navigation keeps whole tab names at double computed text (' + lang + ')', async ({ page }) => {
        const origin = new URL(studio);
        if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1') throw Error('Use the loopback Studio preview.');
        await page.setViewportSize({ width: 320, height: 712 });
        await page.route('**/*', route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort());
        await page.addInitScript(language => {
            sessionStorage.setItem('dominoSplashShown', '1');
            localStorage.setItem('domino-lang', language);
        }, lang);
        await page.goto(origin.href);
        await page.locator('#studio-tester-login').click();
        await page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
        await page.locator('#account-btn').click();
        await page.evaluate(()=>document.fonts.ready);

        const tabs = page.locator('#account-profile-tabs button');
        const read = () => tabs.evaluateAll(nodes => nodes.map(button => {
            const range = document.createRange();
            range.selectNodeContents(button);
            const rect = button.getBoundingClientRect();
            return {
                top: Math.round(rect.top),
                height: rect.height,
                right: rect.right,
                font: parseFloat(getComputedStyle(button).fontSize),
                lines: new Set([...range.getClientRects()].map(line => Math.round(line.top))).size,
                fits: button.clientWidth >= button.scrollWidth
            };
        }));
        const regular = await read();
        expect(new Set(regular.map(tab => tab.top)).size).toBe(1);

        await tabs.evaluateAll(nodes => {
            const sizes = nodes.map(button => parseFloat(getComputedStyle(button).fontSize));
            nodes.forEach((button, i) => button.style.setProperty('font-size', 2 * sizes[i] + 'px', 'important'));
        });
        const enlarged = await read();
        expect(new Set(enlarged.map(tab => tab.top)).size).toBeGreaterThan(1);
        enlarged.forEach((tab, i) => {
            expect(tab.font).toBeCloseTo(2 * regular[i].font, 2);
            expect(tab.lines).toBe(1);
            expect(tab.fits).toBe(true);
            expect(tab.right).toBeLessThanOrEqual(320);
            expect(tab.height).toBeGreaterThanOrEqual(44);
        });

        const gifts = page.locator('[data-profile-tab="gifts"]');
        await gifts.focus(); await gifts.press('Enter');
        await expect(gifts).toBeFocused();
        await expect(gifts).toHaveAttribute('aria-pressed', 'true');
        await page.locator('#profile-gift-history summary').press('Enter');
        await expect(page.locator('#profile-gift-history [role=listitem]').first()).toBeVisible();
        const settings = page.locator('[data-profile-tab="settings"]');
        await settings.focus(); await settings.press('Enter');
        await expect(settings).toBeFocused();
        await expect(settings).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#practice-rules-open')).toBeVisible();
    });
}
