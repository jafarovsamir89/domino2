import { expect, test } from "@playwright/test";

test("Studio clock advances without replacing unchanged initials and caption", async ({ page }) => {
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== "1", "packaged Studio preview required");
    const origin = new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    expect(origin.protocol).toBe("http:");
    expect(["127.0.0.1", "localhost", "[::1]"]).toContain(origin.hostname);
    await page.route("**/*", route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort());
    await page.addInitScript(() => sessionStorage.setItem("dominoSplashShown", "1"));
    await page.goto(origin.origin + "/index.html");
    await page.getByTestId("guest-play").click();
    await expect(page.locator("#game-screen.active #player-hand .tile").first()).toBeVisible();

    const actual = await page.evaluate(() => {
        const g = window.game;
        g._turnCycleId++;
        g.clearTurnTimers();
        g.clearRoundStage();
        g.clearNextDealAdvanceTimeout();
        clearTimeout(g._firstTurnTimeout);
        clearTimeout(g._aiTurnTimeout);
        const ring = document.getElementById("turn-timer-ring");
        const avatar = document.getElementById("turn-timer-avatar");
        const caption = document.getElementById("turn-timer-caption-text");
        const slot = document.getElementById("turn-timer-slot");

        const originalNow = Date.now;
        const originalSyncedNow = g.getSyncedNow;
        const originalAvatar = g.getResolvedAvatarUrl;
        try {
            let now = 1000;
            Date.now = () => now;
            g.getSyncedNow = () => now;
            g.getResolvedAvatarUrl = () => "";
            g.gameActive = true;
            g.roundOver = g.matchOver = false;
            g.currentPlayer = g.humanPlayerIndex;
            g.playerNames[g.currentPlayer] = "Qonaq Oyuncu";
            g.turnDeadlineAt = 30000;
            g.turnDurationMs = 30000;
            g.postMoveWindowActive = true;
            g.postMoveWindowEndsAt = 3900;
            g.updateTurnTimerHud();
            const originalAngle = ring.style.getPropertyValue("--turn-angle");
            const firstAvatarNode = avatar.firstChild, firstCaptionNode = caption.firstChild;
            now = 1200; // still the same caption second
            g.updateTurnTimerHud();
            const movie = { progressed: ring.style.getPropertyValue("--turn-angle") !== originalAngle,
                avatarStable: avatar.firstChild === firstAvatarNode, captionStable: caption.firstChild === firstCaptionNode };
            now = 3100;
            g.updateTurnTimerHud();
            const captionAdvances = caption.firstChild !== firstCaptionNode && caption.textContent.includes("1");

            g.getResolvedAvatarUrl = () => "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
            g.updateTurnTimerHud();
            const img = avatar.querySelector("img");
            now = 3300;
            g.updateTurnTimerHud();
            const imageStable = !!img && avatar.querySelector("img") === img && img.alt === "Qonaq Oyuncu";
            g.getResolvedAvatarUrl = () => "";
            g.updateTurnTimerHud();
            const backToText = !avatar.querySelector("img") && !avatar.hasAttribute("data-avatar-src") && avatar.textContent === "QO";

            g.gameActive = false;
            g.updateTurnTimerHud();
            const cleared = slot.classList.contains("is-hidden") && avatar.textContent === "?" && caption.textContent === ""
                && ring.style.getPropertyValue("--turn-angle") === "0deg";
            return { ...movie, captionAdvances, imageStable, backToText, cleared };
        } finally {
            Date.now = originalNow;
            g.getSyncedNow = originalSyncedNow;
            g.getResolvedAvatarUrl = originalAvatar;
        }
    });
    expect(actual).toEqual({ progressed: true, avatarStable: true, captionStable: true,
        captionAdvances: true, imageStable: true, backToText: true, cleared: true });
});
