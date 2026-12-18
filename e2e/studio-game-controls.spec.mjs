import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== "1", "for the generated Studio bundle only");
    const origin = new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    expect(origin.protocol).toBe("http:");
    expect(["127.0.0.1", "[::1]", "localhost"]).toContain(origin.hostname);
    await page.context().route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin.origin || url.pathname.startsWith("/__studio/api")) return route.abort("blockedbyclient");
        return route.continue();
    });
    await page.addInitScript(() => {
        sessionStorage.setItem("dominoSplashShown", "1");
        localStorage.setItem("domino-lang", "en");
    });
    await page.goto(origin.origin + "/index.html");
    await page.getByTestId("guest-play").click();
    await expect(page.locator("#game-screen")).toHaveClass(/\bactive\b/);
    await expect(page.locator("#player-hand .tile").first()).toBeVisible();
});

async function quitDialog(page, accept = false) {
    const dialog = new Promise(resolve => page.once("dialog", async prompt => {
        const message = prompt.message();
        if (accept) await prompt.accept();
        else await prompt.dismiss();
        resolve(message);
    }));
    await page.locator("#menu-btn").click();
    await page.locator("#menu-quit").click();
    return dialog;
}

test("free practice warns only about losing progress; coin match warning stays distinct", async ({ page }) => {
    expect(await quitDialog(page)).toMatch(/current game progress will be lost/i);
    expect(await page.locator("#game-screen").isVisible()).toBe(true);
    // The coin condition is a fixture; no purchase, payment, or match settlement occurs here.
    await page.evaluate(() => { window.game.activeMatchEconomyMode = "coins"; });
    expect(await quitDialog(page)).toMatch(/coin match will count as a defeat/i);
    await page.evaluate(() => { window.game.activeMatchEconomyMode = "free"; });
    expect(await quitDialog(page, true)).toMatch(/current game progress will be lost/i);
    await expect(page.getByTestId("guest-play")).toBeVisible();
});

test("keyboard draw and pass act once each on legal turns", async ({ page }) => {
    // A deterministic local board state produces both action buttons without relying on shuffle/AI timing.
    const expected = await page.evaluate(async () => {
        const { Tile } = await import("/js/model.js");
        const game = window.game;
        game._turnCycleId += 1;
        clearTimeout(game._firstTurnTimeout);
        clearTimeout(game._aiTurnTimeout);
        game.clearTurnTimers();
        game.clearRoundStage();
        game.clearNextDealAdvanceTimeout();
        game.currentPlayer = game.humanPlayerIndex;
        game.turnInProgress = false;
        game.board = new game.board.constructor();
        game.board.placeFirst(new Tile(6, 6));
        game.hands[game.humanPlayerIndex] = [new Tile(0, 1)];
        game.hands[1 - game.humanPlayerIndex] = [new Tile(5, 6)];
        game.boneyard = [new Tile(2, 3)];
        game.renderState();
        return { nextPlayer: 1 - game.humanPlayerIndex };
    });
    const draw = page.locator("#draw-btn");
    const pass = page.locator("#pass-btn");
    await expect(draw).toBeEnabled();
    await expect(pass).toBeDisabled();
    await draw.focus();
    await draw.press("Enter");
    await expect.poll(() => page.evaluate(() => {
        const game = window.game;
        return [game.boneyard.length, game.hands[game.humanPlayerIndex].length];
    })).toEqual([0, 2]);
    await expect(draw).toBeDisabled();
    await expect(pass).toBeEnabled();
    await pass.focus();
    await pass.press("Space");
    await expect.poll(() => page.evaluate(() => window.game.currentPlayer)).toBe(expected.nextPlayer);
});

test("game result board review has a named keyboard return and focus restoration", async ({ page }) => {
    // Exercise the existing result renderer using a terminal fixture, not a scored online match.
    await page.evaluate(() => {
        const game = window.game;
        game._turnCycleId += 1;
        clearTimeout(game._firstTurnTimeout);
        clearTimeout(game._aiTurnTimeout);
        game.clearTurnTimers();
        game.clearRoundStage();
        game.clearNextDealAdvanceTimeout();
        game.gameActive = false;
        game.roundOver = true;
        game.matchOver = true;
        game.showMatchResult(game.humanPlayerIndex);
    });
    const result = page.locator("#game-over-screen");
    const opener = result.getByRole("button", { name: "Show board" });
    const closer = result.getByRole("button", { name: "Back to results" });
    await opener.focus();
    await opener.press("Enter");
    await expect(result).toHaveClass(/\breview-mode\b/);
    await expect(closer).toBeFocused();
    await expect(result.locator("#new-game-btn")).not.toBeVisible();
    await closer.press("Escape");
    await expect(opener).toBeFocused();
    await expect(result).not.toHaveClass(/\breview-mode\b/);
    await opener.press("Space");
    await closer.press("Enter");
    await expect(opener).toBeFocused();
    await expect(result.locator("#new-game-btn")).toBeVisible();
    await result.locator("#game-over-quit-btn").click();
    await expect(page.getByTestId("guest-play")).toBeVisible();
});

test("forced opening highlights only the tile that the player can actually play", async ({ page }) => {
    const tileId = await page.evaluate(async () => {
        const { Tile } = await import("/js/model.js");
        const game = window.game;
        game._turnCycleId += 1;
        clearTimeout(game._firstTurnTimeout);
        clearTimeout(game._aiTurnTimeout);
        game.clearTurnTimers();
        game.clearRoundStage();
        game.clearNextDealAdvanceTimeout();
        game.currentPlayer = game.humanPlayerIndex;
        game.turnInProgress = false;
        game.board = new game.board.constructor();
        const required = new Tile(1, 1);
        game.hands[game.humanPlayerIndex] = [new Tile(0, 3), required, new Tile(4, 6)];
        game.openingRequiredPlayerIndex = game.humanPlayerIndex;
        game.openingRequiredTileId = required.id;
        game.openingRequiredTileIndex = 1;
        game.renderState();
        return required.id;
    });
    const legal = page.locator("#player-hand .tile.playable");
    await expect(legal).toHaveCount(1);
    await expect(legal).toHaveAttribute("data-tile-id", tileId);
    await expect(page.locator("#player-hand").getByRole("button")).toHaveCount(1);
    await legal.press("Enter");
    await expect.poll(() => page.evaluate(() => window.game.board.nodes[0]?.tile?.id)).toBe(tileId);
});

test("advanced 101 setup does not offer Telefon-only scoring options", async ({ page }) => {
    await quitDialog(page, true);
    await page.locator("#studio-tester-login").click();
    await page.waitForFunction(() => window.game?.accountOnline);

    const openSolo = async () => {
        const button = page.locator("#open-solo-modal-btn");
        if (!await button.isVisible()) {
            await page.locator("#account-btn").click();
            await page.locator('[data-profile-tab="settings"]').click();
        }
        await button.click();
    };
    const closeSolo = async () => {
        await page.locator("#solo-modal-close").click();
        const closeProfile = page.locator("#account-modal-close");
        if (await closeProfile.isVisible()) await closeProfile.click();
    };

    await page.getByTestId("guest-mode-101").click();
    await openSolo();
    const rules = page.locator("#solo-modal .rule-grid");
    await expect(rules).not.toBeVisible();
    await expect(page.locator("#player-count-group")).toBeVisible();
    await expect(page.locator("#difficulty-group")).toBeVisible();
    await closeSolo();

    await page.getByTestId("guest-mode-telefon").click();
    await openSolo();
    await expect(rules).toBeVisible();
});
