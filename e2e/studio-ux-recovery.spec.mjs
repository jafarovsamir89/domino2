import { test, expect } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true, serviceWorkers: 'block', reducedMotion: 'reduce' });

async function boot(page, { lang, width, height }) {
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== '1', 'Requires the isolated Studio fixture');
    const origin = new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    expect(origin.protocol).toBe('http:');
    expect(['127.0.0.1', 'localhost', '[::1]']).toContain(origin.hostname);
    const external = [];
    await page.route('**/*', route => {
        const target = new URL(route.request().url());
        if (target.origin === origin.origin && !target.pathname.startsWith('/__studio/api')) return route.continue();
        external.push(target.origin + target.pathname);
        return route.abort();
    });
    await page.setViewportSize({ width, height });
    await page.addInitScript(language => {
        sessionStorage.setItem('dominoSplashShown', '1');
        localStorage.setItem('domino-lang', language);
    }, lang);
    await page.goto(origin.origin + '/index.html');
    await page.waitForFunction(() => window.game?.authResolved);
    return external;
}

for (const [lang, width, height, mode, label] of [
    ['ru', 320, 712, 'telefon', 'Вернуться в игру'],
    ['az', 390, 867, 'classic101', 'Oyuna qayıt'],
]) {
    test(`Cold ${mode} resume is named and resumes the same match in ${lang}`, async ({ page }, info) => {
        const external = await boot(page, { lang, width, height });
        await page.locator(`[data-mode-toggle="${mode}"]`).tap();
        await page.getByTestId('guest-play').tap();
        const hand = page.locator('#game-screen.active #player-hand .tile').first();
        await expect(hand).toBeVisible();
        await page.locator('#menu-btn').tap();
        await expect(page.locator('#menu-resume')).toBeVisible();
        await expect.poll(() => page.evaluate(() => game.account.getStoredGameResumeState()?.gameMode)).toBe(mode);
        const matchId = await page.evaluate(() => game.account.getStoredGameResumeState().sessionId);
        await page.reload();
        const resume = page.locator('#resume-session-btn');
        await expect(resume).toBeVisible();
        await expect(resume).toHaveAccessibleName(label);
        expect((await resume.boundingBox()).height).toBeGreaterThanOrEqual(44);
        await page.screenshot({ path: info.outputPath(`localized-${mode}-${lang}.png`) });
        await resume.tap();
        await expect(hand).toBeVisible();
        await expect.poll(() => page.evaluate(() => ({ id: game.currentMatchSessionId, mode: game.mode, active: game.gameActive })))
            .toEqual({ id: matchId, mode, active: true });
        expect(external).toEqual([]);
    });
}

for (const [lang, width, height, category, key, label] of [
    ['ru', 320, 712, 'tile', 'tiles_walnut', 'Попробовать снова'],
    ['az', 640, 360, 'table', 'table_skin_02', 'Yenidən cəhd et'],
]) {
    test(`Recover the ${category} catalogue on the same screen without spending coins (${lang}, ${width})`, async ({ page }, info) => {
        const external = await boot(page, { lang, width, height });
        await page.locator('#studio-tester-login').tap();
        await page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
        await page.locator('#start-cosmetics-shop-btn').tap();
        const tab = page.locator(`[data-cosmetic-category="${category}"]`);
        await tab.tap();
        const card = page.locator(`#cosmetics-shop-table-skins-grid [data-skin-key="${key}"]`);
        await expect(card).toBeVisible();
        const snapshot = () => page.evaluate(category => {
            const model = category === 'tile' ? game.tileSkinShop : game.tableSkinShop;
            const catalog = category === 'tile' ? model.tileSkins : model.tableSkins;
            return {
                balance: DominoStudioFixture.profile.wallet.balance,
                equipped: model.equippedKey,
                owned: catalog.filter(item => item.owned).map(item => item.key),
            };
        }, category);
        const before = await snapshot();

        await page.evaluate(async category => {
            const account = game.account;
            const request = account.platformRequest.bind(account);
            const tableRequest = account.getTableSkinShop.bind(account);
            const gate = window.uxCatalogGate = { calls: 0, purchasePosts: [], next: 'fail' };
            const intercept = async backend => {
                if (gate.next === 'fail') throw new Error('Synthetic catalogue load error');
                gate.calls++;
                const recovered = await new Promise(resolve => { gate.release = resolve; });
                if (!recovered) throw new Error('Synthetic catalogue retry error');
                return backend();
            };
            account.platformRequest = (path, options) => {
                if (/\/purchase$/.test(path)) gate.purchasePosts.push(path);
                return category === 'tile' && path === '/economy/cosmetics/tile-skins'
                    ? intercept(() => request(path, options)) : request(path, options);
            };
            if (category === 'table') account.getTableSkinShop = () => intercept(tableRequest);
            if (category === 'tile') await game.loadTileSkinShop();
            else await game.loadTableSkinShop();
        }, category);
        const retry = page.getByRole('button', { name: label, exact: true });
        await expect(retry).toBeVisible();
        const scale = await retry.evaluate(el => {
            const before = parseFloat(getComputedStyle(el).fontSize);
            el.style.setProperty('font-size', (before * 2) + 'px', 'important');
            return { before, after: parseFloat(getComputedStyle(el).fontSize) };
        });
        expect(scale.after).toBe(scale.before * 2);
        await retry.scrollIntoViewIfNeeded();
        const bounds = await retry.boundingBox();
        expect(bounds.width).toBeLessThanOrEqual(width);
        expect(bounds.height).toBeGreaterThanOrEqual(44);
        expect(await retry.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
        await expect(card.locator('.table-skin-action')).toBeDisabled();
        await page.screenshot({ path: info.outputPath(`retry-visible-${lang}.png`) });

        await page.evaluate(() => { uxCatalogGate.next = 'pending'; });
        await retry.focus();
        await page.keyboard.press('Enter');
        await expect(retry).toHaveAttribute('aria-disabled', 'true');
        await page.keyboard.press('Enter');
        await expect.poll(() => page.evaluate(() => uxCatalogGate.calls)).toBe(1);
        await page.evaluate(() => uxCatalogGate.release(false));
        await expect(retry).toHaveAttribute('aria-disabled', 'false');
        await expect(retry).toBeFocused();
        expect(await snapshot()).toEqual(before);

        await page.keyboard.press('Enter');
        await expect.poll(() => page.evaluate(() => uxCatalogGate.calls)).toBe(2);
        await page.evaluate(() => uxCatalogGate.release(true));
        await expect(retry).toBeHidden();
        await expect(page.locator('#cosmetics-shop-modal')).toBeVisible();
        await expect(card.locator('.table-skin-action')).toBeEnabled();
        await expect(tab).toBeFocused();
        expect(await snapshot()).toEqual(before);
        expect(await page.evaluate(() => uxCatalogGate.purchasePosts)).toEqual([]);
        expect(external).toEqual([]);
    });
}
