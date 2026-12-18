import { expect, test } from "@playwright/test";

const widths = [{ width: 320, height: 568 }, { width: 390, height: 844 }];
const isNext = process.env.DOMINO_STUDIO_BETA8 === "1";

async function boot(page, viewport, { tester = true } = {}) {
    const url = new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    if (url.protocol !== "http:" || !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)) {
        throw new Error("Run this test against the staged or extracted offline Studio payload on loopback.");
    }
    page.setDefaultTimeout(6000);
    await page.setViewportSize(viewport);
    const remote = [];
    await page.context().route("**/*", async route => {
        const target = new URL(route.request().url());
        if (target.origin !== url.origin || target.pathname.startsWith("/__studio/api/")) {
            remote.push(target.href);
            return route.abort();
        }
        return route.continue();
    });
    await page.addInitScript(() => sessionStorage.setItem("dominoSplashShown", "1"));
    await page.goto(url.origin + "/index.html");
    await expect(page.locator("html")).toHaveClass(/studio-demo-build/);
    if (tester) {
        await page.locator("#studio-tester-login").click();
        await expect.poll(() => page.evaluate(() => window.game?.authResolved && window.game?.accountOnline)).toBe(true);
    } else {
        await expect(page.getByTestId("guest-play")).toBeEnabled();
    }
    return remote;
}

const shot = (page, info, name) => page.screenshot({ path: info.outputPath(name + ".png") });
async function assertFits(page, selector) {
    const result = await page.locator(selector).evaluate(el => ({
        page: document.documentElement.scrollWidth,
        viewport: innerWidth,
        box: el.getBoundingClientRect().toJSON(),
    }));
    expect(result.page).toBeLessThanOrEqual(result.viewport + 1);
    expect(result.box.left).toBeGreaterThanOrEqual(-1);
    expect(result.box.right).toBeLessThanOrEqual(result.viewport + 1);
}
const click = (page, selector) => page.locator(selector).click();
const firstFriendMessage = page => page.locator("#social-friends-panel .friend-card")
    .filter({ hasText: "Leyla" }).first().locator(".message-action-btn");
const titleAndActionsDoNotOverlap = page => page.locator(".social-hub-header").evaluate(el => {
    const title = el.querySelector("h1");
    const actions = el.querySelector(".social-hub-header-right");
    const line = document.createRange();
    line.selectNodeContents(title);
    return line.getBoundingClientRect().right <= actions.getBoundingClientRect().left;
});

test.beforeEach(() => {
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== "1", "local Studio audit opt-in");
});

for (const viewport of widths) {
    test(`guest starts both offline modes and pause/resume works at ${viewport.width}px`, async ({ page }, info) => {
        const remote = await boot(page, viewport, { tester: false });
        await shot(page, info, "01-guest-start");
        for (const [key, expectedMode] of [["telefon", "telefon"], ["101", "classic101"]]) {
            await page.getByTestId("guest-mode-" + key).click();
            await page.getByTestId("guest-play").click();
            await expect(page.locator("#game-screen.active #player-hand .tile").first()).toBeVisible();
            await expect.poll(() => page.evaluate(() => ({ practice: window.game?.offlinePractice, mode: window.game?.mode })))
                .toEqual({ practice: true, mode: expectedMode });
            await click(page, "#menu-btn");
            await expect(page.locator("#menu-resume")).toBeVisible();
            if (key === "telefon") await shot(page, info, "02-guest-pause");
            await click(page, "#menu-resume");
            await expect(page.locator("#menu-resume")).toBeHidden();
            await click(page, "#menu-btn");
            // The quit confirmation is local and does not submit a network result.
            let quitCopy = "";
            page.once("dialog", dialog => {
                quitCopy = dialog.message();
                return dialog.accept();
            });
            await click(page, "#menu-quit");
            expect(quitCopy).not.toMatch(/монет|coin|coinli/i);
            await expect(page.getByTestId("guest-play")).toBeVisible();
        }
        expect(remote).toEqual([]);
    });

    test(`account, name and cosmetics navigation at ${viewport.width}px`, async ({ page }, info) => {
        const remote = await boot(page, viewport);
        await click(page, "#account-btn");
        await expect(page.locator("#account-profile-name")).toContainText("Bakı Demo");
        await assertFits(page, "#account-modal");
        await shot(page, info, "03-profile");
        if (isNext) await click(page, '[data-profile-tab="settings"]');
        await click(page, "#account-edit-name-btn");
        await page.locator("#account-name-modal-input").fill("Studio QA");
        await click(page, "#account-name-modal-save");
        await expect(page.locator("#account-profile-name")).toHaveText("Studio QA");
        await expect(page.locator("#account-name-modal")).toBeHidden();
        if (isNext) {
            await click(page, "#account-edit-name-btn");
            await page.locator("#account-name-modal-input").fill("Do not save");
            await click(page, "#account-name-modal-cancel");
            await expect(page.locator("#account-name-modal")).toBeHidden();
            await expect(page.locator("#account-profile-name")).toHaveText("Studio QA");
        }
        await click(page, "#account-modal-close");
        await click(page, "#start-cosmetics-shop-btn");
        await expect(page.locator("#cosmetics-shop-modal")).toBeVisible();
        await expect(page.locator("#cosmetics-shop-table-skins-grid .table-skin-card").first()).toBeVisible();
        await shot(page, info, "04-tables");
        await click(page, '[data-cosmetic-category="tile"]');
        await expect(page.locator('[data-cosmetic-category="tile"]')).toHaveAttribute("aria-pressed", "true");
        await expect(page.locator('#cosmetics-shop-table-skins-grid [data-skin-key="tiles_onyx"]').first()).toBeVisible();
        if (isNext) {
            await expect.poll(() => page.locator('#cosmetics-shop-table-skins-grid [data-skin-key]').count()).toBeGreaterThanOrEqual(6);
        }
        await shot(page, info, "05-domino-sets");
        await click(page, "#cosmetics-shop-modal-close");
        await expect(page.locator("#cosmetics-shop-modal")).toBeHidden();
        expect(remote).toEqual([]);
    });

    test(`rank and invite controls at ${viewport.width}px`, async ({ page }, info) => {
        const remote = await boot(page, viewport);
        await click(page, "#open-leaderboard-btn");
        await expect(page.locator("#leaderboard-list")).toContainText("Leyla Demo");
        for (const scope of ["overall", "weekly", "friends"]) {
            const tab = page.locator(`[data-leaderboard-scope="${scope}"]`);
            await tab.click();
            await expect(tab).toHaveClass(/is-active/);
        }
        for (const mode of ["classic101", "telefon"]) {
            const tab = page.locator(`[data-leaderboard-mode="${mode}"]`);
            await tab.click();
            await expect(tab).toHaveAttribute("aria-pressed", "true");
        }
        await shot(page, info, "06-ranking");
        await click(page, "#leaderboard-modal-close");
        const onlineGroup = page.locator("#open-online-group-btn");
        if (await onlineGroup.isVisible() && await onlineGroup.getAttribute("aria-expanded") !== "true") await onlineGroup.click();
        await click(page, "#open-online-modal-btn");
        await click(page, "#online-create-choice-btn");
        await expect(page.locator("#host-game-btn")).toHaveAttribute("aria-disabled", "true");
        await click(page, '#online-player-count-group [data-value="4"]');
        await expect(page.locator('#online-player-count-group [data-value="4"]')).toHaveAttribute("aria-pressed", "true");
        await expect(page.locator('#online-player-count-group [data-value="2"]')).toHaveAttribute("aria-pressed", "false");
        await expect(page.locator('#online-player-summary')).toContainText("Людей: 4 · ботов: 0 · всего: 4");
        const title = page.locator("#online-modal .account-modal-title-wrap h2");
        await expect(title).toContainText("Создать закрытую комнату");
        await expect.poll(() => title.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await shot(page, info, "07-room-create");
        await click(page, "#online-modal-close");
        await click(page, "#online-connect-choice-btn");
        await page.locator("#join-code-input").fill("ABCD");
        await expect(page.locator("#join-code-input")).toHaveValue("ABCD");
        await expect(page.locator("#connect-btn")).toHaveAttribute("aria-disabled", "true");
        await click(page, "#online-modal-close");
        await click(page, "#online-modal-close");
        await expect(page.locator("#online-modal.active")).toHaveCount(0);
        expect(remote).toEqual([]);
    });

    test(`social, profile and chat are legible and actionable at ${viewport.width}px and landscape`, async ({ page }, info) => {
        const remote = await boot(page, viewport);
        await click(page, "#open-social-btn");
        if (isNext) {
            await expect.poll(() => titleAndActionsDoNotOverlap(page)).toBe(true);
            await expect(page.locator("#social-feedback-btn")).toHaveAccessibleName(/обратная связь|feedback|rəy/i);
            const balance = page.locator("#social-coin-shop-btn");
            await expect(balance).toHaveRole("button");
            await expect(balance).toHaveAccessibleName(/25\D?000/);
            await balance.click();
            await expect(page.locator("#coin-shop-modal")).toBeVisible();
            await click(page, "#coin-shop-modal-close");
            await expect(page.locator("#social-center-modal")).toBeVisible();
            await expect(balance).toBeFocused();
        }
        const friends = page.locator("#social-tab-friends-btn");
        await click(page, "#social-tab-mail-btn");
        await expect(page.locator("#social-inbox-panel")).toBeVisible();
        await friends.click();
        await expect(firstFriendMessage(page)).toBeVisible();
        const search = page.locator("#social-friends-panel #friends-search-input");
        await search.fill("Leyla");
        await expect(page.locator("#social-friends-panel #friends-search-results")).toContainText("Leyla Demo");
        await search.clear();
        await shot(page, info, "08-friends");
        await firstFriendMessage(page).click();
        const username = page.locator("#account-messages-conversation-title");
        await expect(username).toContainText("Leyla Demo");
        await assertFits(page, ".chat-header");
        if (isNext) {
            await expect.poll(() => username.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        }
        await shot(page, info, "09-chat");
        await click(page, "#account-messages-open-btn");
        await expect(page.locator("#player-profile-name")).toContainText("Leyla");
        await click(page, "#player-profile-modal-close");
        if (!await page.locator("#social-chats-panel").isVisible()) await firstFriendMessage(page).click();
        await click(page, ".composer-emoji-btn");
        const firstEmoji = page.locator(".chat-emoji-picker .emoji-picker-item").first();
        const symbol = await firstEmoji.textContent();
        await firstEmoji.click();
        const composer = page.locator("#account-message-input");
        await expect(composer).toHaveValue(symbol);
        if (isNext) await expect(page.locator("#account-message-send-btn")).toBeVisible();
        await composer.clear();
        await page.setViewportSize({ width: 844, height: 390 });
        await assertFits(page, ".chat-compose-area");
        await shot(page, info, "10-chat-landscape");
        await click(page, "#account-messages-back-btn");
        await expect(page.locator("#social-center-modal")).toBeVisible();
        await click(page, "#social-center-modal-close");
        await expect(page.locator("#social-center-modal")).toBeHidden();
        expect(remote).toEqual([]);
    });
}

for (const viewport of widths) {
    test(`profile settings own language, training, rules and reset at ${viewport.width}px`, async ({ page }, info) => {
        test.skip(!isNext, "these controls moved to the Beta 8 profile");
        const remote = await boot(page, viewport);
        await expect(page.locator("#start-screen #practice-rules-open")).toHaveCount(0);
        await expect(page.locator("#start-screen #practice-difficulty")).toHaveCount(0);
        await click(page, "#account-btn");
        await click(page, '[data-profile-tab="settings"]');
        await expect(page.locator("#account-settings-panel")).toBeVisible();
        await shot(page, info, "11-profile-settings");
        const language = page.locator("#start-lang-select");
        await language.selectOption("az");
        await expect(page.locator("html")).toHaveAttribute("lang", "az");
        await language.selectOption("en");
        await expect(page.locator("html")).toHaveAttribute("lang", "en");
        await language.selectOption("ru");
        await expect(page.locator("html")).toHaveAttribute("lang", "ru");
        const training = page.locator("#practice-difficulty");
        if (!await training.isVisible()) await click(page, "#practice-options > summary");
        await training.selectOption("hard");
        await expect(training).toHaveValue("hard");
        const rules = page.locator("#practice-rules-open");
        await rules.click();
        const dialog = page.locator("#practice-rules-dialog");
        await expect(dialog).toBeVisible();
        await shot(page, info, "12-profile-rules");
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
        await expect(rules).toBeFocused();
        await click(page, "#studio-reset-data");
        await expect(page.locator("#studio-reset-confirm")).toBeVisible();
        await click(page, "#studio-reset-cancel");
        await expect(page.locator("#studio-reset-confirm")).toBeHidden();
        await expect(page.locator("#account-settings-panel")).toBeVisible();
        expect(remote).toEqual([]);
    });

    test(`gift store can be previewed from the shop without finding a chat at ${viewport.width}px`, async ({ page }, info) => {
        test.skip(!isNext, "direct gift browse requires the Beta 8 gift shop");
        const remote = await boot(page, viewport);
        await click(page, "#start-cosmetics-shop-btn");
        await click(page, "#cosmetics-gifts-open");
        const shop = page.locator("#gift-shop-dialog");
        await expect(shop).toBeVisible();
        await shot(page, info, "13-gift-catalog");
        await shop.locator('.gift-choice[data-gift-key="gift_003"]').click();
        await click(page, "#gift-preview-still");
        await expect(page.locator("#gift-opening")).toBeVisible();
        await expect(page.locator("#gift-opening .gift-art-object")).toHaveCSS("animation-name", "none");
        await expect(page.locator("#gift-opening video")).toHaveCount(0);
        await shot(page, info, "14-gift-preview-still");
        await click(page, "#gift-opening-close");
        await expect(shop).toBeVisible();
        expect(remote).toEqual([]);
    });
}
