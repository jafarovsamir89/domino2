import { expect, test } from "@playwright/test";

const studio = process.env.DOMINO_STUDIO_DEMO_URL || "http://127.0.0.1:4173";

async function setup(browser, setupMode = "long") {
    const context = await browser.newContext({
        viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true,
        reducedMotion: "reduce", serviceWorkers: "block",
    });
    try {
        const page = await context.newPage();
        await context.route("**/*", route => new URL(route.request().url()).origin === new URL(studio).origin
            ? route.continue() : route.abort());
        await page.addInitScript(() => {
            sessionStorage.setItem("dominoSplashShown", "1");
            localStorage.setItem("domino-lang", "en");
        });
        await page.goto(studio + "/index.html");
        await page.getByTestId("guest-play").tap();
        await expect(page.locator("#game-screen")).toHaveClass(/\bactive\b/);
        await page.evaluate(async mode => {
            const { createFullSet } = await import("/js/model.js");
            const game = window.game;
            game._turnCycleId += 1;
            clearTimeout(game._firstTurnTimeout);
            clearTimeout(game._aiTurnTimeout);
            game.clearTurnTimers();
            game.clearRoundStage();
            game.clearNextDealAdvanceTimeout();
            game.currentPlayer = game.humanPlayerIndex;
            const hand = createFullSet().slice(0, mode === "long" ? 17 : 7);
            window.androidSeenTaps = [];
            game.onHandTileClick = index => window.androidSeenTaps.push(index);
            game.renderer.renderHand(hand, hand.map((_, tileIndex) => ({ tileIndex })), -1, true);
            game.renderer.handEl.parentElement.scrollLeft = 0;
        }, setupMode);
        return { context, page };
    } catch (error) {
        await context.close();
        throw error;
    }
}

const tileAt = (page, index) => page.locator(`#player-hand [data-hand-index="${index}"]`);

test("Android-sized tray scrolls natively with a finger, without playing a bone", async ({ browser }) => {
    const { context, page } = await setup(browser);
    try {
        const tray = page.locator("#player-hand").locator("..");
        const first = tileAt(page, 0);
        await first.tap();
        expect(await page.evaluate(() => window.androidSeenTaps)).toEqual([0]);

        const session = await context.newCDPSession(page);
        const box = await first.boundingBox();
        const y = Math.floor(box.y + box.height / 2);
        const point = x => [{ x, y, id: 1 }];
        await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(280) });
        for (const x of [252, 226, 198, 172, 144, 118, 91, 65, 38, 16]) {
            await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(x) });
        }
        await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

        await expect.poll(() => tray.evaluate(el => el.scrollLeft)).toBeGreaterThan(100);
        expect(await page.evaluate(() => window.androidSeenTaps)).toEqual([0]);
        await tileAt(page, 16).tap();
        await first.tap();
        expect(await page.evaluate(() => window.androidSeenTaps)).toEqual([0, 16, 0]);
    } finally {
        await context.close();
    }
});

test("cancelled, secondary, crossed and stale hand presses cannot play another bone", async ({ browser }) => {
    const { context, page } = await setup(browser, "normal");
    try {
        const taps = await page.evaluate(() => {
            const hand = document.getElementById("player-hand");
            const [first, second] = hand.querySelectorAll(".tile.playable");
            const pointAt = tile => {
                const b = tile.getBoundingClientRect();
                return [b.left + b.width / 2, b.top + b.height / 2];
            };
            const fire = (type, tile, id, { point = pointAt(tile), button = 0, primary = true, pointerType = "touch" } = {}) =>
                tile.dispatchEvent(new PointerEvent(type, {
                    pointerId: id, isPrimary: primary, bubbles: true, pointerType, button,
                    clientX: point[0], clientY: point[1],
                }));
            fire("pointerup", first, 11); // No corresponding down.
            fire("pointerdown", first, 12);
            fire("pointercancel", first, 12);
            fire("pointerup", first, 12);
            fire("pointerdown", first, 13);
            fire("pointerdown", second, 14, { primary: false });
            fire("pointerup", second, 14, { primary: false });
            fire("pointerup", first, 13);
            fire("pointerdown", first, 15);
            fire("pointermove", first, 15, { point: pointAt(second) });
            fire("pointerup", first, 15); // Swiped away then back, still not a tap.
            fire("pointerdown", first, 16);
            fire("pointerup", first, 16, { point: pointAt(second) }); // Pointer captured on first stone.
            fire("pointerdown", first, 17, { button: 2, pointerType: "mouse" });
            fire("pointerup", first, 17, { button: 2, pointerType: "mouse" });
            fire("pointerdown", first, 18);
            const replacement = first.cloneNode(true);
            first.replaceWith(replacement);
            fire("pointerup", replacement, 18); // A render installed a replacement mid-press.
            return window.androidSeenTaps;
        });
        expect(taps).toEqual([]);
        await tileAt(page, 1).tap();
        expect(await page.evaluate(() => window.androidSeenTaps)).toEqual([1]);
    } finally {
        await context.close();
    }
});
