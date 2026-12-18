import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.beforeEach(() => {
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== "1", "local Studio Back audit opt-in");
});

async function boot(page, { tester = false, android = true } = {}) {
    const url = new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    if (url.protocol !== "http:" || !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)) {
        throw new Error("Run against the staged Android assets on loopback.");
    }
    await page.context().route("**/*", route =>
        new URL(route.request().url()).origin === url.origin ? route.continue() : route.abort());
    await page.addInitScript(native => {
        if (native) window.Capacitor = { getPlatform: () => "android" };
        sessionStorage.setItem("dominoSplashShown", "1");
    }, android);
    await page.goto(url.origin + "/index.html");
    if (tester) {
        await page.locator("#studio-tester-login").tap();
        await page.waitForFunction(() => window.game?.authResolved && window.game.accountOnline);
        await expect(page.locator("#account-btn")).toBeVisible();
    } else {
        await expect(page.getByTestId("guest-play")).toBeEnabled();
    }
}

// These cases cover the committed event from the Android activity. IME and edge
// gesture delivery are separate Android runtime checks, not browser assertions.
const back = page => page.evaluate(() => window.dispatchEvent(new Event("domino-android-back")));
const selector = (page, sel) => page.locator(sel);
const tap = (page, sel) => selector(page, sel).tap();

test("Back from the root has no effect; in the game opens/resumes the in-game menu without quitting", async ({ page }) => {
    await boot(page);
    const initial = page.url();
    await back(page);
    await back(page);
    await expect(page.getByTestId("guest-play")).toBeVisible();
    expect(page.url()).toBe(initial);
    await page.getByTestId("guest-play").tap();
    const board = page.locator("#game-screen.active");
    await expect(board.locator("#player-hand .tile").first()).toBeVisible();
    await back(page);
    await expect(selector(page, "#menu-resume")).toBeVisible();
    await back(page);
    await expect(selector(page, "#menu-resume")).toBeHidden();
    await expect(board).toBeVisible();
    expect(await page.evaluate(() => window.game.gameActive)).toBe(true);
    expect(page.url()).toBe(initial);
    await tap(page, "#menu-btn");
    page.once("dialog", dialog => dialog.accept());
    await tap(page, "#menu-quit");
    await expect(page.getByTestId("guest-play")).toBeVisible();
});

test("Back cancels tile choice without playing or pausing, then opens the game menu", async ({ page }) => {
    await boot(page);
    await page.getByTestId("guest-play").tap();
    await expect(selector(page, "#player-hand .tile")).toHaveCount(7);
    const hand = await page.evaluate(async () => {
        const { Tile } = await import("/js/model.js");
        const app = window.game;
        app._turnCycleId++;
        clearTimeout(app._firstTurnTimeout);
        clearTimeout(app._aiTurnTimeout);
        app.clearTurnTimers();
        app.clearRoundStage();
        app.currentPlayer = app.humanPlayerIndex;
        app.turnInProgress = false;
        app.openingRequiredTileId = "";
        app.board = new app.board.constructor();
        app.board.placeFirst(new Tile(4, 6));
        app.board.placeTile(new Tile(1, 4), app.board.openEnds.findIndex(end => end.value === 4));
        app.hands[app.humanPlayerIndex] = [[1,6], [2,4], [5,3], [0,1], [3,3], [2,5], [0,0]].map(([a,b]) => new Tile(a,b));
        app.renderState();
        return app.hands[app.humanPlayerIndex].map(tile => tile.id);
    });
    const tile = selector(page, '#player-hand .tile.playable[data-hand-index="0"]');
    await tile.tap();
    await expect(selector(page, "#arrow-overlay .board-end-marker")).toHaveCount(2);
    await back(page);
    await expect(selector(page, "#arrow-overlay")).toHaveCount(0);
    await expect(selector(page, "#menu-resume")).toBeHidden();
    await expect(tile).toBeFocused();
    expect(await page.evaluate(() => {
        const app = window.game;
        return [app.board.nodes.length, app.selectedTileIndex, app.hands[app.humanPlayerIndex].map(tile => tile.id)];
    })).toEqual([2, -1, hand]);
    await back(page);
    await expect(selector(page, "#menu-resume")).toBeVisible();
});

test("Back dismisses stacked gift preview, gift catalogue and skins shop one layer at a time", async ({ page }) => {
    await boot(page, { tester: true });
    await tap(page, "#start-cosmetics-shop-btn");
    await expect(selector(page, "#cosmetics-shop-modal")).toBeVisible();
    await tap(page, "#cosmetics-gifts-open");
    await expect(selector(page, "#gift-shop-dialog[open]")).toBeVisible();
    await tap(page, '#gift-shop-dialog [data-gift-key="gift_003"]');
    await tap(page, "#gift-preview-still");
    await expect(selector(page, "#gift-opening[open]")).toBeVisible();
    await back(page);
    await expect(selector(page, "#gift-opening[open]")).toHaveCount(0);
    await expect(selector(page, "#gift-shop-dialog[open]")).toBeVisible();
    await back(page);
    await expect(selector(page, "#gift-shop-dialog[open]")).toHaveCount(0);
    await expect(selector(page, "#cosmetics-shop-modal")).toBeVisible();
    await back(page);
    await expect(selector(page, "#cosmetics-shop-modal")).toBeHidden();
    await expect(selector(page, "#start-screen")).toBeVisible();
});

test("Back closes a chat picker, then opens friends, then returns home", async ({ page }) => {
    await boot(page, { tester: true });
    await tap(page, "#open-social-btn");
    await page.locator("#social-friends-panel .friend-card").filter({ hasText: "Leyla" }).first().locator(".message-action-btn").tap();
    await expect(selector(page, "#social-chats-panel")).toBeVisible();
    await tap(page, ".composer-emoji-btn");
    await expect(selector(page, ".chat-emoji-picker")).toBeVisible();
    await back(page);
    await expect(selector(page, ".chat-emoji-picker")).toBeHidden();
    await expect(selector(page, "#social-chats-panel")).toBeVisible();
    await back(page);
    await expect(selector(page, "#social-chats-panel")).toBeHidden();
    await expect(selector(page, "#social-center-modal")).toBeVisible();
    await back(page);
    await expect(selector(page, "#social-center-modal")).toBeHidden();
    await expect(selector(page, "#start-screen")).toBeVisible();
});

test("the Android event does not change ordinary browser navigation", async ({ page }) => {
    await boot(page, { tester: true, android: false });
    await tap(page, "#account-btn");
    await expect(selector(page, "#account-modal")).toBeVisible();
    await back(page);
    await expect(selector(page, "#account-modal")).toBeVisible();
});

test("Back cancels a profile edit without saving and closes settings only on the next action", async ({ page }) => {
    await boot(page, { tester: true });
    await tap(page, "#account-btn");
    await tap(page, '[data-profile-tab="settings"]');
    await tap(page, "#account-edit-name-btn");
    await selector(page, "#account-name-modal-input").fill("Unsaved QA");
    await back(page);
    await expect(selector(page, "#account-name-modal")).toBeHidden();
    await expect(selector(page, "#account-profile-name")).toHaveText("Bakı Demo");
    await expect(selector(page, "#account-settings-panel")).toBeVisible();
    await back(page);
    await expect(selector(page, "#account-modal")).toBeHidden();
    await expect(selector(page, "#start-screen")).toBeVisible();
});

test("Back leaves result actions untouched and returns from table review to results", async ({ page }) => {
    await boot(page);
    await page.getByTestId("guest-play").tap();
    await expect(selector(page, "#player-hand .tile")).toHaveCount(7);
    const calls = await page.evaluate(() => {
        const app = window.game;
        app._turnCycleId++;
        clearTimeout(app._firstTurnTimeout);
        clearTimeout(app._aiTurnTimeout);
        app.clearTurnTimers();
        app.clearRoundStage();
        app.clearNextDealAdvanceTimeout();
        // Exercise the actual result controls, without waiting on random draws.
        const counters = { next: 0, rematch: 0, quit: 0 };
        window.resultActionCalls = counters;
        for (const [key, id] of Object.entries({ next: "next-round-btn", rematch: "new-game-btn", quit: "game-over-quit-btn" })) {
            document.getElementById(id).addEventListener("click", () => counters[key]++);
        }
        return counters;
    });
    for (const id of ["round-end-screen", "game-over-screen"]) {
        await page.evaluate(id => document.getElementById(id).classList.add("active"), id);
        await back(page);
        await expect(selector(page, "#" + id)).toBeVisible();
        await tap(page, "#" + id + " .btn-review-toggle");
        await expect(selector(page, "#" + id)).toHaveClass(/review-mode/);
        await back(page);
        await expect(selector(page, "#" + id)).not.toHaveClass(/review-mode/);
        await expect(selector(page, "#" + id + " .btn-review-toggle")).toBeFocused();
        await page.evaluate(id => document.getElementById(id).classList.remove("active"), id);
    }
    expect(await page.evaluate(() => window.resultActionCalls)).toEqual(calls);
});

test("Back cannot abandon a connected waiting room or seat reservation", async ({ page }) => {
    await boot(page, { tester: true });
    await page.evaluate(() => {
        const app = window.game;
        // Model a joined room without connecting Studio to a live service.
        app.network.room = { roomId: "offline-test-reserved-room" };
        window.backLeaveAttempted = 0;
        app.network.leaveRoom = () => { window.backLeaveAttempted++; };
        document.getElementById("online-modal").classList.add("active");
        document.getElementById("seat-selection-overlay").classList.remove("is-hidden");
    });
    await back(page);
    await expect(selector(page, "#seat-selection-overlay")).toBeVisible();
    await page.evaluate(() => window.game.hideSeatSelectionUi());
    await back(page);
    await expect(selector(page, "#online-modal")).toBeVisible();
    expect(await page.evaluate(() => [
        window.game.network.room?.roomId, window.backLeaveAttempted,
    ])).toEqual(["offline-test-reserved-room", 0]);
});
