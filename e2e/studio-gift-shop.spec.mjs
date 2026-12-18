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
