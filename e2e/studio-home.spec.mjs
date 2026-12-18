import { expect, test } from "@playwright/test";

const studioUrl = process.env.DOMINO_STUDIO_DEMO_URL;
const enabled = process.env.DOMINO_STUDIO_DEMO_QA === "1";
test.describe("Studio home separates play, utilities and settings", () => {
    test.skip(!enabled, "requires the generated Studio bundle on a loopback server");

    for (const width of [320, 390]) {
        test(`home navigation on ${width}px`, async ({ page }, info) => {
            test.setTimeout(55000);
            const origin = new URL(studioUrl).origin;
            if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
                throw Error("Studio preview tests must use a loopback server");
            }

            await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
            await page.emulateMedia({ reducedMotion: "reduce" });
            await page.context().route("**/*", route => new URL(route.request().url()).origin === origin
                ? route.continue()
                : route.abort());
            const capture = name => page.screenshot({ path: info.outputPath(name + ".png"), animations: "disabled" });
            const start = page.locator("#start-screen");
            const root = start.locator(".start-shell");
            const login = page.locator("#studio-tester-login");
            const menu = page.locator("#online-submenu");
            const submenuButton = page.locator("#open-online-group-btn");

            await page.goto(origin + "/index.html");
            await expect(login).toBeVisible({ timeout: 15000 });
            await expect(page.getByTestId("guest-play")).toBeEnabled();
            await expect(root.locator(".home-shortcuts")).toBeHidden();
            await expect(root.locator("#practice-options, #practice-rules-open, .audio-settings, #daily-bonus-card, #open-solo-modal-btn")).toHaveCount(0);
            await capture("guest-home");
            await login.click();
            await page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
            await expect(submenuButton).toBeVisible();
            await expect(root.locator(".home-shortcut")).toHaveCount(4);
            await expect(root.locator(".home-shortcut")).toHaveText([/Сообщения|Mesajlar|Messages/, /Скины|Skinlər|Skins/, /Рейтинг|Reytinq|Rating/, /Монеты|Coinlər|Coins/]);
            await expect(root.locator(".home-shortcut svg")).toHaveCount(4);
            const absoluteButtons = await root.locator(".home-shortcut").evaluateAll(buttons => buttons.map(btn => {
                const { x, y, width, height } = btn.getBoundingClientRect();
                return { x, y, width, height };
            }));
            for (const rect of absoluteButtons) {
                expect(rect.x).toBeGreaterThanOrEqual(0);
                expect(rect.x + rect.width).toBeLessThanOrEqual(width);
                expect(rect.y + rect.height).toBeLessThanOrEqual(width === 320 ? 568 : 844);
                expect(rect.height).toBeGreaterThanOrEqual(44);
            }
            await page.mouse.move(1, 1);
            await capture("signed-in-home");

            await page.getByTestId("guest-mode-101").click();
            await expect(page.getByTestId("guest-mode-101")).toHaveAttribute("aria-pressed", "true");
            await expect(start.locator('[data-mode-face="classic101"]')).toHaveAttribute("aria-hidden", "false");
            await page.getByTestId("guest-mode-telefon").click();
            await expect(page.getByTestId("guest-mode-telefon")).toHaveAttribute("aria-pressed", "true");

            await expect(menu).toHaveAttribute("inert", "");
            await submenuButton.click();
            await expect(submenuButton).toHaveAttribute("aria-expanded", "true");
            await expect(menu).not.toHaveAttribute("inert", "");
            await capture("online-choices");
            await page.locator("#open-online-modal-btn").click();
            await expect(page.locator("#online-modal")).toHaveClass(/\bactive\b/);
            await page.locator("#online-modal-close").click();
            await expect(submenuButton).toHaveAttribute("aria-expanded", "false");

            await submenuButton.click();
            await page.locator("#open-rooms-btn").click();
            await expect(page.locator("#open-rooms-modal")).toHaveClass(/\bactive\b/);
            await page.locator("#open-rooms-modal-close").click();
            await expect(submenuButton).toBeVisible();

            for (const [button, modal, close] of [
                ["open-social-btn", "social-center-modal", "social-center-modal-close"],
                ["start-cosmetics-shop-btn", "cosmetics-shop-modal", "cosmetics-shop-modal-close"],
                ["open-leaderboard-btn", "leaderboard-modal", "leaderboard-modal-close"],
                ["start-coin-shop-btn", "coin-shop-modal", "coin-shop-modal-close"],
                ["account-btn", "account-modal", "account-modal-close"],
            ]) {
                await page.locator("#" + button).click();
                await expect(page.locator("#" + modal)).toHaveClass(/\bactive\b/);
                if (button === "start-coin-shop-btn") {
                    await expect(page.locator("#coin-shop-modal #daily-bonus-card")).toBeVisible();
                }
                await page.locator("#" + close).click();
                await expect(page.locator("#" + button)).toBeVisible();
            }

            await page.getByTestId("guest-play").click();
            await expect(page.locator("#game-screen")).toHaveClass(/\bactive\b/);
            await expect(page.locator("#game-screen")).toHaveClass(/\bis-offline-practice\b/);
        });
    }
});
