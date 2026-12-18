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
        await expect(page.locator("#studio-demo-status")).toBeHidden();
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
        await expect(buyTable.locator(".table-skin-action")).toBeEnabled();
        await buyTable.locator(".table-skin-action").click();
        await page.locator("#cosmetic-fitting-confirm").click();
        await expect(buyTable).toHaveClass(/is-owned/);
        await amount(modalBalance, 23500);
        if (!(await buyTable.getAttribute("class"))?.includes("is-selected")) await buyTable.locator(".table-skin-action").click();
        await expect(buyTable).toHaveClass(/is-selected/);
        await screenshot("tables");
        await page.locator('[data-cosmetic-category="tile"]').click();
        await expect(buyTile.locator(".table-skin-action")).toBeEnabled();
        await buyTile.locator(".table-skin-action").click();
        await page.locator("#cosmetic-fitting-confirm").click();
        await expect(buyTile).toHaveClass(/is-owned/);
        await amount(modalBalance, 23050);
        if (!(await buyTile.getAttribute("class"))?.includes("is-selected")) await buyTile.locator(".table-skin-action").click();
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
        await page.locator("#account-btn").click();
        await page.locator("[data-profile-tab=settings]").click();
        await expect(page.locator("#studio-demo-status")).toBeVisible();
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

test("Studio profile tabs and settings work at 320px including local name, avatar, and policy links", async ({ page }, info) => {
    test.skip(!enabled, "opt-in QA for separately generated local preview");
    test.setTimeout(110000);
    const origin = loopback(process.env.DOMINO_STUDIO_DEMO_URL);
    await page.setViewportSize({ width: 320, height: 620 });
    const outbound = await isolate(page, origin);
    const profile = page.locator("#account-modal");
    const tab = key => page.locator(`[data-profile-tab="${key}"]`);
    const afterLoad = () => page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
    const screenshot = name => page.screenshot({ path: info.outputPath(name + ".png") });

    await page.goto(origin + "/index.html");
    await page.locator("#account-btn").click();
    await expect(page.locator("#account-settings-panel")).toBeVisible();
    await expect(page.locator("#account-personal-settings")).toBeHidden();
    await expect(tab("overview")).toBeHidden();
    await expect(page.locator("#google-login-btn, #apple-login-btn")).toHaveCount(2);
    await expect(page.locator("#google-login-btn")).toBeHidden();
    await page.locator("#start-lang-select").selectOption("en");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.locator("#practice-options summary").click();
    await page.locator("#practice-difficulty").selectOption("hard");
    await page.locator("#practice-rules-open").click();
    await expect(page.locator("#practice-rules-dialog")).toBeVisible();
    await expect(page.locator("#practice-rules-heading")).toContainText("365");
    await screenshot("04-rules");
    await page.keyboard.press("Escape");
    await expect(page.locator("#practice-rules-open")).toBeFocused();
    await page.locator("#account-settings-panel .audio-settings summary").click();
    await page.locator('#account-settings-panel [data-audio-pref="music"]').check();
    await page.locator('#account-settings-panel [data-audio-pref="effects"]').uncheck();
    await page.locator("#start-sound-reaction-enabled").uncheck();
    await expect(page.locator("#start-sound-reaction-enabled")).not.toBeChecked();
    await page.locator("#start-lang-select").selectOption("ru");
    await page.locator("#studio-profile-login").click();
    await afterLoad();
    await page.locator("#account-btn").click();
    await expect(profile).toBeVisible();
    await expect(tab("overview")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#account-rating-value")).toHaveText("1248");
    await expect(page.locator("#account-history-list .account-history-chip")).toHaveCount(2);
    await expect(page.locator("#account-coins-value")).toHaveText("25000");
    await screenshot("03-overview");
    await tab("skins").click();
    await expect(page.locator("#account-overview-panel")).toBeHidden();
    await expect(page.locator("#account-skins-list [data-skin-key]")).toHaveCount(1);
    await expect(page.locator("#account-tile-skins-list [data-skin-key]")).toHaveCount(1);
    await screenshot("05-collection");

    await tab("gifts").click();
    await expect(page.locator("#account-gifts-list .gift-inventory-card").first()).toBeVisible();
    await expect(page.locator("#account-skins-list")).toBeHidden();
    const giftContainment = await page.locator("#account-gifts-list .gift-inventory-card").evaluateAll(cards =>
        cards.every(card => {
            const cardRight = card.getBoundingClientRect().right;
            return [...card.querySelectorAll("button")].every(button => button.getBoundingClientRect().right <= cardRight);
        }));
    expect(giftContainment).toBe(true);
    await screenshot("06-gifts");

    await tab("settings").click();
    await expect(page.locator("#start-lang-select")).toHaveValue("ru");
    await page.locator("#practice-options summary").click();
    await expect(page.locator("#practice-difficulty")).toHaveValue("hard");
    await page.locator("#practice-options summary").click();
    await expect(page.locator('#account-settings-panel [data-audio-pref="music"]')).toBeChecked();
    await expect(page.locator('#account-settings-panel [data-audio-pref="effects"]')).not.toBeChecked();
    await expect(page.locator("#start-sound-reaction-enabled")).not.toBeChecked();
    await screenshot("07-settings");
    await page.locator("#open-solo-modal-btn").click();
    await expect(page.locator("#solo-modal")).toBeVisible();
    await page.locator("#solo-modal-close").click();
    await expect(tab("settings")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#open-solo-modal-btn")).toBeFocused();

    const name = page.locator("#account-edit-name-btn");
    await name.click();
    await page.locator("#account-name-modal-input").fill(" ");
    await expect(page.locator("#account-name-modal-save")).toBeDisabled();
    await expect(page.locator("#account-name-modal-status")).not.toBeEmpty();
    await page.locator("#account-name-modal-cancel").click();
    await expect(name).toBeFocused();
    await name.click();
    await page.locator("#account-name-modal-input").fill("Baku QA");
    await page.locator("#account-name-modal-save").click();
    await expect(page.locator("#account-profile-name")).toHaveText("Baku QA");

    const avatar = page.locator("#account-edit-avatar-btn");
    await avatar.click();
    await page.locator("#account-avatar-modal-close").click();
    await expect(avatar).toBeFocused();
    await avatar.click();
    await page.locator("#account-avatar-modal-cancel").click();
    await expect(avatar).toBeFocused();
    await avatar.click();
    await page.locator("#account-avatar-modal-input").setInputFiles({
        name: "local-profile-test.png", mimeType: "image/png",
        buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jU3sAAAAASUVORK5CYII=", "base64")
    });
    await expect(page.locator("#account-avatar-modal-preview img")).toBeVisible();
    await page.locator("#account-avatar-modal-save").click();
    await expect(page.locator("#account-avatar img")).toBeVisible();
    await avatar.click();
    await page.locator("#account-avatar-modal-clear").click();
    await expect(page.locator("#account-avatar-modal-preview img")).toHaveCount(0);
    await page.locator("#account-avatar-modal-save").click();
    await expect(page.locator("#account-avatar img")).toHaveCount(0);

    for (const [file, heading] of [["terms.html", "Terms of Service"], ["privacy.html", "Privacy Policy - Domino Telefon"],
        ["terms.html#conduct", "Rules of Conduct"]]) {
        const popupReady = page.waitForEvent("popup");
        await profile.locator(`a[href="${file}"]`).click();
        const policy = await popupReady;
        await expect(policy.getByRole("heading", { name: heading, exact: true }).first()).toBeVisible();
        await policy.close();
    }
    await page.locator("#studio-reset-data").click();
    await expect(page.locator("#studio-reset-dialog")).toBeVisible();
    await page.locator("#studio-reset-cancel").click();
    await expect(page.locator("#studio-reset-data")).toBeFocused();
    await page.locator("#account-logout-btn").click();
    await expect(page.locator("#account-personal-settings")).toBeHidden();
    const reentry = page.locator("#studio-profile-login");
    await expect(reentry).toBeVisible();
    await reentry.click();
    await afterLoad();
    await page.locator("#account-btn").click();
    await expect(page.locator("#account-profile-name")).toHaveText("Baku QA");
    await page.locator("#account-modal-close").click();
    await expect(page.locator("#account-btn")).toBeFocused();
    expect(outbound).toEqual([]);
});
