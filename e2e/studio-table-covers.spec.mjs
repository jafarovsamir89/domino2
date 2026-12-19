import { expect, test } from '@playwright/test';

const finishes = ['01-walnut', '01-smoked-oak', '01-mahogany', '02-pomegranate', '02-indigo', '02-quince', '04-green-serpentine', '05-saddle-leather', '05-pine-suede', '05-wine-saffiano', '06-turquoise-rosette', '06-slip-feather', '06-red-terracotta', '07-crimson-rosettes', '07-woven-cedar', '07-copper-steps', '08-aged-bronze', '08-graphite-steel', '08-hammered-copper'];
const origin = () => {
    const url = new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)) throw Error('Offline Studio only');
    return url.origin;
};

test('every cover uses the equipped stones on the shelf and in fitting at phone width', async ({ page }) => {
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== '1', 'requires isolated Studio');
    const base = origin(), leaks = [];
    await page.route('**/*', route => {
        if (new URL(route.request().url()).origin === base) return route.continue();
        leaks.push(route.request().url());
        return route.abort();
    });
    await page.setViewportSize({ width: 320, height: 712 });
    await page.addInitScript(() => {
        const key = 'domino-studio-demo-v1';
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
            balance: 1234, owned: ['tiles_onyx'], tileSkinKey: 'tiles_onyx',
            tableSkinKey: null, inventory: {}, history: [], ledgerSequence: 0, name: 'Demo tester'
        }));
    });
    await page.goto(base);
    await page.locator('#studio-tester-login').click();
    await page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
    await page.locator('#start-cosmetics-shop-btn').click();
    const cards = page.locator('#cosmetics-shop-table-skins-grid article');
    await expect(cards).toHaveCount(finishes.length);
    for (const [i, slug] of finishes.entries()) {
        const card = cards.nth(i), front = card.locator('.shop-table-preview');
        const image = el => getComputedStyle(el).backgroundImage;
        const samples = await front.locator('.tile').evaluateAll(list => list.map(tile =>
            Array.from(tile.querySelectorAll('.tile-half'), side => side.querySelectorAll('.pip:not(.hidden)').length)));
        expect(samples).toEqual([[3, 5], [5, 2]]);
        await expect(front).toHaveAttribute('data-tile-skin-preview', 'tiles_onyx');
        expect(await front.evaluate(image)).toBe('url("' + base + '/assets/cosmetics/table/set-' + slug + '.webp")');
        await card.locator('.cosmetic-try').click();
        const fitting = page.locator('#cosmetic-fitting .cosmetic-fitting-stage');
        await expect(fitting).toBeVisible();
        await expect(fitting).toHaveAttribute('data-tile-skin-preview', 'tiles_onyx');
        expect(await fitting.evaluate(image)).toBe(await front.evaluate(image));
        await page.keyboard.press('Escape');
        await expect(page.locator('#cosmetic-fitting')).toHaveCount(0);
    }
    expect(await page.evaluate(() => {
        const state = JSON.parse(localStorage.getItem('domino-studio-demo-v1'));
        return [state.balance, state.tableSkinKey, state.tileSkinKey];
    })).toEqual([1234, null, 'tiles_onyx']);
    expect(leaks).toEqual([]);
});
