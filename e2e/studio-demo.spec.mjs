import { expect, test } from "@playwright/test";

const enabled = process.env.DOMINO_STUDIO_DEMO_QA === "1";
const loopback = input => {
    const url = new URL(input);
    if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
        throw Error("QA preview must use an explicit local HTTP server");
    }
    return url.origin;
};
async function isolate(page, origin, localApiNetwork = []) {
    const outbound = [];
    await page.context().route("**/*", r => {
        const u = new URL(r.request().url());
        if (u.origin === origin && u.pathname.startsWith("/__studio/api")) {
            localApiNetwork.push(`${r.request().method()} ${u.pathname}`);
            return r.abort("blockedbyclient");
        }
        if (u.origin === origin) return r.continue();
        outbound.push(u.origin);
        return r.abort("blockedbyclient");
    });
    if (page.context().routeWebSocket) await page.context().routeWebSocket("**/*", ws => {
        outbound.push(new URL(ws.url()).origin);
        ws.close();
    });
    return outbound;
}

test("normal product has no tester control or embedded studio API", async ({ page }) => {
    test.skip(!enabled, "opt-in QA for separately generated local preview");
    const origin = loopback(process.env.DOMINO_STUDIO_PRODUCT_URL);
    await isolate(page, origin);
    await page.goto(origin + "/index.html");
    await expect(page.getByTestId("guest-play")).toBeVisible();
    await expect(page.locator("#studio-tester-login, #studio-demo-status, #studio-reset-confirm")).toHaveCount(0);
    expect(await page.evaluate(() => Boolean(window.DominoStudioFixture))).toBe(false);
    expect(await page.evaluate(() => [...document.scripts].some(s => s.src.includes("studio-demo/")))).toBe(false);
});

for (const width of [390, 320]) {
    test(`isolated Studio preview: tester, coins, table, tile, gift, reset on ${width}px`, async ({ page }, info) => {
        test.skip(!enabled, "opt-in QA for separately generated local preview");
        test.setTimeout(75000);
        const origin = loopback(process.env.DOMINO_STUDIO_DEMO_URL);
        await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
        const localApiNetwork = [];
        const outbound = await isolate(page, origin, localApiNetwork);
        const screenshot = name => page.screenshot({ path: info.outputPath(`${name}-${width}.png`) });
        const noOverflow = () => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        const tester = page.locator("#studio-tester-login");
        const coin = page.locator("#coin-shop-balance-value");
        const buyTable = page.locator('#cosmetics-shop-table-skins-grid [data-skin-key="table_skin_02"]');
        const buyTile = page.locator('#cosmetics-shop-table-skins-grid [data-skin-key="tiles_onyx"]');
        const modalBalance = page.locator("#cosmetics-shop-balance-value");
        const amount = (locator, expected) => expect.poll(async () => Number((await locator.textContent()).replace(/\D/g, ""))).toBe(expected);
        async function openDecor(kind) {
            await page.locator("#start-cosmetics-shop-btn").click();
            await page.locator(`[data-cosmetic-category="${kind}"]`).click();
        }
        await page.goto(origin + "/index.html");
        await expect(tester).toBeVisible();
        await expect(page.getByTestId("guest-play")).toBeVisible();
        await expect(page.locator("#studio-demo-status")).toBeVisible();
        await noOverflow();
        await screenshot("guest");
        await tester.click();
        await page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
        await page.locator("#open-online-group-btn").click();
        await page.locator("#open-online-modal-btn").click();
        await page.locator("#online-create-choice-btn").click();
        await expect(page.locator("#host-game-btn")).toHaveAttribute("aria-disabled", "true");
        await page.locator("#online-modal-close").click(); // settings → online entry
        await page.locator("#online-connect-choice-btn").click();
        await expect(page.locator("#connect-btn")).toHaveAttribute("aria-disabled", "true");
        await page.locator("#online-modal-close").click(); // join settings → online entry
        await page.locator("#online-modal-close").click(); // online entry → home
        await expect(page.locator("#online-modal")).not.toHaveClass(/\bactive\b/);
        await page.locator("#start-coin-shop-btn").click();
        await amount(coin, 25000);
        await expect(page.locator("#coin-shop-modal")).toBeVisible();
        await expect(page.locator("#coin-shop-packs-grid button:enabled")).toHaveCount(0);
        await noOverflow();
        await screenshot("coins");
        await page.locator("#coin-shop-modal-close").click();
        await openDecor("table");
        await expect(buyTable.locator("button")).toBeEnabled();
        await buyTable.locator("button").click();
        await expect(buyTable).toHaveClass(/is-owned/);
        await amount(modalBalance, 23500);
        if (!(await buyTable.getAttribute("class"))?.includes("is-selected")) await buyTable.locator("button").click();
        await expect(buyTable).toHaveClass(/is-selected/);
        await screenshot("tables");
        await page.locator('[data-cosmetic-category="tile"]').click();
        await expect(buyTile.locator("button")).toBeEnabled();
        await buyTile.locator("button").click();
        await expect(buyTile).toHaveClass(/is-owned/);
        await amount(modalBalance, 23050);
        if (!(await buyTile.getAttribute("class"))?.includes("is-selected")) await buyTile.locator("button").click();
        await expect(buyTile).toHaveClass(/is-selected/);
        await noOverflow();
        await screenshot("tiles");
        await page.locator("#cosmetics-shop-modal-close").click();

        await page.locator("#open-social-btn").click();
        await page.locator("#social-tab-friends-btn").click();
        const friend = page.locator("#social-friends-panel .friend-card").filter({ hasText: "Leyla" }).first();
        await friend.locator(".message-action-btn").click();
        await page.locator("#chat-gift-btn").click();
        const choose = page.getByRole("button", { name: /Hədiyyə seç|Choose gift|Browse gifts|Выбрать подарок|К выбору подарка/i });
        if (await choose.isVisible()) await choose.click();
        const gift = page.locator('#gift-picker [data-gift-key="gift_001"]');
        await gift.click();
        const confirmation = page.locator("#gift-confirm-send");
        await expect(confirmation).toBeVisible();
        await screenshot("gift-confirm");
        await confirmation.click();
        await expect(page.locator(".gift-picker-receipt")).toBeVisible();

        await page.reload();
        await page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
        await openDecor("tile");
        await expect(buyTile).toHaveClass(/is-owned/);
        await expect(buyTile).toHaveClass(/is-selected/);
        const persistedBalance = Number((await modalBalance.textContent()).replace(/\D/g, ""));
        expect(persistedBalance).toBeGreaterThan(0);
        expect(persistedBalance).toBeLessThanOrEqual(23050);
        await page.locator('[data-cosmetic-category="table"]').click();
        await expect(buyTable).toHaveClass(/is-selected/);
        await page.locator("#cosmetics-shop-modal-close").click();
        await page.locator("#studio-demo-status > summary").click();
        await page.locator("#studio-reset-data").click();
        await page.locator("#studio-reset-confirm").click();
        await expect(tester).toBeVisible();
        await tester.click();
        await page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
        await page.locator("#start-coin-shop-btn").click();
        await amount(coin, 25000);
        await page.locator("#coin-shop-modal-close").click();
        await openDecor("table");
        await expect(buyTable).not.toHaveClass(/is-owned/);

        // Foreign *loopback* origin only. Application guard must reject before it reaches the browser router.
        const blocked = await page.evaluate(async () => {
            try { await fetch("http://127.0.0.1:1/studio-loopback-block-probe"); return false; }
            catch { return true; }
        });
        expect(blocked).toBe(true);
        expect(outbound).toEqual([]);
        expect(localApiNetwork).toEqual([]);
    });
}
