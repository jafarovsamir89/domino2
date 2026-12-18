import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== "1", "requires a generated offline Studio bundle");
    const origin = new URL(process.env.DOMINO_STUDIO_DEMO_URL || "");
    expect(origin.protocol).toBe("http:");
    expect(["localhost", "127.0.0.1", "[::1]"]).toContain(origin.hostname);
    await page.context().route("**/*", route => {
        const url = new URL(route.request().url());
        return url.origin !== origin.origin || url.pathname.startsWith("/__studio/api")
            ? route.abort("blockedbyclient") : route.continue();
    });
    await page.addInitScript(() => {
        sessionStorage.setItem("dominoSplashShown", "1");
        localStorage.setItem("domino-lang", "ru");
    });
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(origin.origin + "/index.html");
    await page.getByTestId("guest-play").click();
    await expect(page.locator("#game-screen")).toHaveClass(/\bactive\b/);
    await expect(page.locator("#player-hand .tile").first()).toBeVisible();
});

// Seed a legal position in the live app, not in the shipped APK.
// All assertions then use its actual Qoşa button, board and turn logic.
async function seedPosition(page, { opening = [2, 3], doubles = [2, 3], knockout = null, opponent = [2, 6] } = {}) {
    await page.evaluate(async ({ opening, doubles, knockout, opponent }) => {
        const { Tile } = await import("/js/model.js");
        const game = window.game;
        game.clearTurnTimers();
        game.clearRoundStage();
        game.currentPlayer = game.humanPlayerIndex;
        game.openingRequiredTileId = "";
        game.turnInProgress = false;
        game.lastMoveRevealPending = false;
        game.selectedTileIndex = -1;
        game.ais = []; // Let the opposing seat receive the turn without its bot immediately moving.
        game.scores = [0, 0];
        game.board = new game.board.constructor();
        game.board.placeFirst(new Tile(...opening));
        if (knockout !== null) {
            game.instantWinEnabled = knockout;
            for (const [side, n] of [["left", 4], ["right", 5], ["top", 6], ["bottom", 2]]) {
                game.board.placeTile(new Tile(1, n), game.board.findOpenEndIndex(0, side));
            }
            game.board.placeTile(new Tile(2, 5), game.board.openEnds.findIndex(end => end.value === 2));
        }
        game.hands[game.humanPlayerIndex] = doubles.map(n => new Tile(n, n)).concat(new Tile(0, 3));
        game.hands[1 - game.humanPlayerIndex] = [new Tile(...opponent)];
        game.renderState();
    }, { opening, doubles, knockout, opponent });
}

test("Qoşa mobile button plays two doubles at once and scores 10 once", async ({ page }, info) => {
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await seedPosition(page);
    const combo = page.getByRole("button", { name: "Гоша · 2 кости · +10", exact: true });
    await expect(combo).toBeVisible();
    await expect(combo).toBeEnabled();
    const box = await combo.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    await page.screenshot({ path: info.outputPath("qosha-01-available.png") });
    await combo.click();
    await expect(combo).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => {
        const game = window.game;
        return {
            board: game.board.nodes.map(({ tile }) => tile.id),
            hand: game.hands[game.humanPlayerIndex].map(tile => tile.id),
            score: game.scores[game.humanPlayerIndex],
            passedTurn: game.currentPlayer !== game.humanPlayerIndex,
        };
    })).toEqual({ board: ["2-3", "2-2", "3-3"], hand: ["0-3"], score: 10, passedTurn: true });
    await page.screenshot({ path: info.outputPath("qosha-02-placed-two-scored-once.png") });
    expect(errors).toEqual([]);
});

test("Qoşa is not offered if the final score would be zero", async ({ page }) => {
    await seedPosition(page, { opening: [2, 4], doubles: [2, 4] });
    await expect(page.locator("#gosha-btn")).toHaveCount(0);
    expect(await page.evaluate(() => window.game.validMoves.length)).toBeGreaterThanOrEqual(2);
});

test("online client rejects invalid Qoşa delta without applying just the first stone", async ({ page }) => {
    await seedPosition(page);
    await expect(page.locator("#gosha-btn")).toBeVisible();
    const state = await page.evaluate(() => {
        const game = window.game;
        const [left, right] = game.board.openEnds;
        const good = { nodeId: left.nodeId, side: left.side, tile: { a: 2, b: 2 } };
        const bad = { nodeId: 999, side: right.side, tile: { a: 3, b: 3 } };
        const score = game.board.getOpenEndsScore();
        const badAccepted = game.applyBoardDelta({ kind: "gosha", placements: [good, bad] });
        if (game.board.nodes.length !== 1 || game.board.getOpenEndsScore() !== score) throw new Error("partially applied");
        const goodAccepted = game.applyBoardDelta({ kind: "gosha", placements: [good, { ...bad, nodeId: right.nodeId }] });
        return { badAccepted, goodAccepted, count: game.board.nodes.length, table: game.board.getOpenEndsScore() };
    });
    expect(state).toEqual({ badAccepted: false, goodAccepted: true, count: 3, table: 10 });
});

for (const enabled of [false, true]) {
    test(`35-point Qoşa follows the instant-win option ${enabled ? "on" : "off"}`, async ({ page }) => {
        await seedPosition(page, { opening: [1, 1], doubles: [4, 5, 6], knockout: enabled, opponent: [3, 6] });
        await page.getByRole("button", { name: "Гоша · 3 кости · +35", exact: true }).click();
        await expect.poll(() => page.evaluate(() => ({
            points: window.game.scores[window.game.humanPlayerIndex],
            awaitingWin: window.game.lastMoveRevealPending || window.game.matchOver,
            boardCount: window.game.board.nodes.length,
        }))).toEqual({ points: 35, awaitingWin: enabled, boardCount: 9 });
    });
}
