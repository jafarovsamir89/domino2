import { expect, test } from "@playwright/test";

const base = process.env.DOMINO_STUDIO_DEMO_URL || "http://127.0.0.1:4173";
const firstTile = "#player-hand .tile.playable[data-hand-index='0']";
const markers = "#arrow-overlay .board-end-marker";

async function openFixture(page, useKonva = true) {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.context().route("**/*", route =>
        new URL(route.request().url()).origin === new URL(base).origin ? route.continue() : route.abort());
    await page.addInitScript(() => {
        sessionStorage.setItem("dominoSplashShown", "1");
        localStorage.setItem("domino-lang", "en");
    });
    await page.goto(base + "/index.html?konvaBoard=" + (useKonva ? "1" : "0"));
    await page.getByTestId("guest-play").click();
    await expect(page.locator("#player-hand .tile")).toHaveCount(7);
    return page.evaluate(async () => {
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
        game.openingRequiredTileId = "";
        game.board = new game.board.constructor();
        game.board.placeFirst(new Tile(4, 6));
        game.board.placeTile(new Tile(1, 4), game.board.openEnds.findIndex(end => end.value === 4));
        game.hands[game.humanPlayerIndex] = [new Tile(1, 6), new Tile(2, 4), new Tile(5, 3), new Tile(0, 1), new Tile(3, 3), new Tile(2, 5), new Tile(0, 0)];
        game.renderState();
        return { originalNodes: game.board.nodes.length, leftTileId: game.board.nodes[1].tile.id, placedId: game.hands[game.humanPlayerIndex][0].id };
    });
}

async function assertMarkerGeometry(page) {
    const result = await page.evaluate((selector) => {
        const game = window.game;
        const stage = document.getElementById("board-container").getBoundingClientRect();
        const tileRects = game.renderer.collectBoardTileRects();
        const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        const buttons = Array.from(document.querySelectorAll(selector));
        return buttons.map((btn, index) => {
            const end = game.board.openEnds[Number(btn.dataset.openEndIndex)];
            const rect = btn.getBoundingClientRect();
            const point = game.renderer.getBoardOpenEndChoicePoint(end, { buttonSize: 44 });
            return {
                number: Number(btn.textContent),
                expected: end.value,
                validHit: btn === document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2)
                    || btn.contains(document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2)),
                area: [rect.width, rect.height],
                clear: tileRects.every(tile => !overlap(tile, rect)) && buttons.slice(0, index).every(other => !overlap(other.getBoundingClientRect(), rect)),
                inStage: rect.left >= stage.left && rect.right <= stage.right && rect.top >= stage.top && rect.bottom <= stage.bottom,
                near: Math.hypot(point.x - (rect.left + rect.right) / 2, point.y - (rect.top + rect.bottom) / 2) < 56,
                hasAnimation: getComputedStyle(btn).animationName !== "none",
            };
        });
    }, markers);
    expect(result.length).toBe(2);
    for (const item of result) {
        expect(item.number).toBe(item.expected);
        expect(item.area).toEqual([44, 44]);
        expect(item).toMatchObject({ validHit: true, clear: true, inStage: true, near: true, hasAnimation: false });
    }
}

test("small Android viewport: tap a numbered legal end, no arrow/rail, and play to that exact end", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
    try {
        const page = await context.newPage();
        const scenario = await openFixture(page);
        await expect(page.locator(markers)).toHaveCount(0);
        await expect(page.locator(".board-open-ends-info")).toHaveCount(0);
        await expect(page.locator("#player-hand .tile.playable")).toHaveCount(2);
        await expect(page.locator(firstTile)).toHaveCSS("animation-name", "none");
        await page.locator(firstTile).tap();
        await expect(page.getByRole("group", { name: "Choose an end" })).toBeVisible();
        await assertMarkerGeometry(page);
        await page.getByRole("button", { name: "Place on 1 · left end" }).tap();
        await expect(page.locator(markers)).toHaveCount(0);
        await expect.poll(() => page.evaluate(({ originalNodes, leftTileId, placedId }) => {
            const board = window.game.board;
            const parent = board.nodes.find(node => node.tile.id === leftTileId);
            return board.nodes.length > originalNodes && board.nodes[parent.connections.left]?.tile.id === placedId;
        }, scenario)).toBe(true);
    } finally { await context.close(); }
});

test("keyboard can cancel and refocus the bone, picker keeps position when the phone rotates", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openFixture(page);
    const tile = page.locator(firstTile);
    await tile.focus();
    await tile.press("Enter");
    await expect(page.locator(markers).first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator(markers)).toHaveCount(0);
    await expect(tile).toBeFocused();
    await tile.press("Space");
    await page.setViewportSize({ width: 844, height: 390 });
    await expect.poll(() => page.evaluate(() => window.game.renderer._konvaBoardRenderer.lastLayout.stageWidth)).toBeGreaterThan(800);
    // Rendering and the marker layout are debounced separately.
    await expect.poll(() => page.evaluate(() => {
        const b = document.querySelector(".board-end-marker").getBoundingClientRect();
        const c = document.querySelector("#board-container").getBoundingClientRect();
        return b.bottom <= c.bottom && b.top >= c.top;
    })).toBe(true);
    await assertMarkerGeometry(page);
});

test("DOM fallback uses the same numbered markers; the hand is not actionable on an opponent's turn", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await openFixture(page, false);
    await page.evaluate(() => {
        const game = window.game;
        game.currentPlayer = 1 - game.humanPlayerIndex;
        game.renderState();
    });
    await expect(page.locator("#player-hand [role=button]")).toHaveCount(0);
    await expect(page.locator(markers)).toHaveCount(0);
    await page.evaluate(() => {
        const game = window.game;
        game.currentPlayer = game.humanPlayerIndex;
        game.renderState();
    });
    await page.locator(firstTile).click();
    await assertMarkerGeometry(page);
    await page.locator("#board-container").click({ position: { x: 12, y: 18 } });
    await expect(page.locator(markers)).toHaveCount(0);
    await expect(page.locator(firstTile)).not.toHaveClass(/selected/);
});
