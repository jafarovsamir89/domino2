import { expect, test } from '@playwright/test';

const studio = process.env.DOMINO_STUDIO_DEMO_URL;
test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== '1', 'Requires the isolated Studio tester.');

for (const lang of ['ru', 'az']) {
    test('standings filters keep complete labels at twice computed size and still apply (' + lang + ')', async ({ page }, info) => {
        const origin = new URL(studio);
        if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1') throw Error('Use the loopback Studio preview.');
        await page.setViewportSize({ width: 320, height: 712 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.route('**/*', route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort());
        await page.addInitScript(language => {
            sessionStorage.setItem('dominoSplashShown', '1');
            localStorage.setItem('domino-lang', language);
        }, lang);
        await page.goto(origin.href);
        await page.locator('#studio-tester-login').click();
        await page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
        await page.locator('#open-leaderboard-btn').click();
        const list = page.locator('#leaderboard-list');
        await expect(list.locator('.leaderboard-name-btn')).toHaveText(['Leyla Demo']);
        await page.evaluate(() => document.fonts.ready);

        const filters = page.locator('#leaderboard-modal .leaderboard-tabs .leaderboard-tab');
        await expect(filters).toHaveCount(5);
        const measure = () => filters.evaluateAll(nodes => nodes.map(button => {
            const range = document.createRange();
            range.selectNodeContents(button);
            const textRects = Array.from(range.getClientRects());
            const rect = button.getBoundingClientRect();
            const css = getComputedStyle(button);
            const insetStart = parseFloat(css.paddingLeft);
            const insetEnd = parseFloat(css.paddingRight);
            return {
                name: button.textContent, font: parseFloat(css.fontSize), top: Math.round(rect.top), height: rect.height,
                inside: rect.left >= 0 && rect.right <= innerWidth + .1,
                textFits: textRects.length > 0 && textRects.every(r =>
                    r.left >= rect.left + insetStart - .6 && r.right <= rect.right - insetEnd + .6
                ),
                lines: new Set(textRects.map(r => Math.round(r.top))).size
            };
        }));
        const original = await measure();
        expect(new Set(original.slice(0, 2).map(item => item.top)).size).toBe(1);
        expect(new Set(original.slice(2).map(item => item.top)).size).toBe(1);
        await filters.evaluateAll(nodes => {
            const sizes = nodes.map(node => parseFloat(getComputedStyle(node).fontSize));
            nodes.forEach((node, i) => node.style.setProperty('font-size', 2 * sizes[i] + 'px', 'important'));
        });

        const activate = async (selector, data) => {
            const button = page.locator('[' + selector + '="' + data + '"]');
            await button.focus(); await button.press('Enter');
            await expect(button).toBeFocused();
            await expect(button).toHaveAttribute('aria-pressed', 'true');
        };
        await activate('data-leaderboard-scope', 'weekly');
        await expect(list).toContainText('+6');
        await expect(list).toContainText('-8');
        await page.screenshot({ path: info.outputPath('standings-' + lang + '-2x.png') });
        await activate('data-leaderboard-mode', 'classic101');
        await expect(list.locator('.leaderboard-card')).toHaveCount(0);
        await activate('data-leaderboard-scope', 'friends');
        await expect(list.locator('.leaderboard-name-btn')).toHaveText(['Bakı Demo', 'Leyla Demo']);
        await expect(list.locator('.leaderboard-card.is-self')).toContainText('1136');
        await expect(page.locator('[data-leaderboard-mode="classic101"]')).toHaveAttribute('aria-pressed', 'true');
        await activate('data-leaderboard-scope', 'overall');
        await expect(list.locator('.leaderboard-name-btn')).toHaveText(['Bakı Demo']);

        const enlarged = await measure();
        enlarged.forEach((item, i) => {
            expect.soft(item.font).toBeCloseTo(original[i].font * 2, 2);
            expect.soft(item.inside, item.name + ' button is within the viewport').toBe(true);
            expect.soft(item.height, item.name + ' has a keyboard/touch target').toBeGreaterThanOrEqual(44);
            expect.soft(item.textFits, item.name + ' label stays inside its padding').toBe(true);
            expect.soft(item.lines, item.name + ' remains one readable word').toBe(1);
        });
    });
}
