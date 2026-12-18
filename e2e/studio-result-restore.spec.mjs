import { expect, test } from "@playwright/test";

test("last score and winner restore after missed online result, without replaying settlement", async ({ page }) => {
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
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin.origin + "/index.html");
    await page.getByTestId("guest-play").click();
    await expect(page.locator("#game-screen")).toHaveClass(/\bactive\b/);
    const state = await page.evaluate(() => {
        const game = window.game;
        game.network.isMultiplayer = true;
        game.network.room = { sessionId: "a" };
        game.pendingReconnectResolution = true;
        let settlementCalls = 0;
        game.applyOnlineEconomySettlement = () => { settlementCalls++; };
        const payload = {
            playerOrder: ["a", "b", "c", "d"],
            players: [
                { sessionId: "a", name: "Rəşad", score: 365, roundWins: 0, handCount: 2 },
                { sessionId: "b", name: "Aysel", score: 250, roundWins: 0, handCount: 4 },
                { sessionId: "c", name: "Nigar", score: 310, roundWins: 0, handCount: 1 },
                { sessionId: "d", name: "Leyla", score: 375, roundWins: 2, handCount: 3 },
            ],
            playerCount: 4,
            matchRound: 2,
            gameMode: "telefon",
            isTeamMode: false,
            gameActive: false,
            matchOver: true,
            gameOverReason: "completed",
            gameOverWinnerIndex: 3,
            board: game.board.toJSON(),
            selfHand: game.hands[game.humanPlayerIndex].map(({ a, b }) => ({ a, b })),
            turnInfo: { validMoves: [], goshaCombo: null },
        };
        // These are reconnect snapshots from the wire format, not a mock of the result renderer.
        game.onNetworkFullState(payload);
        game.onNetworkFullState(payload);
        return {
            roundOver: game.roundOver,
            matchOver: game.matchOver,
            pending: game.pendingReconnectResolution,
            scores: game.scores,
            settlementCalls,
        };
    });
    expect(state).toEqual({ roundOver: true, matchOver: true, pending: false, scores: [365, 250, 310, 375], settlementCalls: 0 });
    await expect(page.locator("#game-over-screen")).toBeVisible();
    await expect(page.locator("#game-over-title")).toContainText("Leyla");
    await expect(page.locator("#game-over-screen")).toContainText("375");
});
