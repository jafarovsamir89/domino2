import { expect, test } from "@playwright/test";

test.use({ reducedMotion: "reduce" });

test("sound reactions send presets and suppress audio without losing the visible cue", async ({ page, baseURL }) => {
    const origin = new URL(baseURL).origin;
    await page.route("**/*", r => new URL(r.request().url()).origin === origin && !r.request().url().includes("/fixture-api/")
        ? r.continue() : r.abort());
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        window.DOMINO_PLATFORM_API_URL = origin + "/fixture-api";
        window.DOMINO_ENDPOINTS = { API_BASE: window.DOMINO_PLATFORM_API_URL, GAME_HTTP_BASE: origin, GAME_WS_URL: origin.replace("http", "ws") };
        sessionStorage.setItem("dominoSplashShown", "1");
        window.testVoiceStarts = 0;
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function (...args) {
            if (!this.loop && this.buffer?.duration > .2 && this.buffer.duration < 1.5) window.testVoiceStarts++;
            return start.apply(this, args);
        };
    }, origin);
    await page.goto("/index.html");
    await page.getByTestId("guest-play").click();
    await expect(page.locator("#game-screen")).toHaveClass(/\bactive\b/);
    await expect(page.locator("#sound-reaction-btn")).toBeHidden();
    await page.evaluate(() => {
        const g = window.game;
        // Keep the browser UI and actual sound graph; substitute only a room transport fixture.
        window.testReactionMessages = [];
        g.network.isMultiplayer = true;
        g.network.isRoomConnectionOpen = () => true;
        g.network.room = { send: (event, payload) => window.testReactionMessages.push([event, payload]) };
        g.soundReactions.refresh();
    });
    await page.locator("#sound-reaction-btn").click();
    await expect(page.locator("[data-sound-reaction=wow]")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("#sound-reaction-btn")).toBeFocused();
    await page.locator("#sound-reaction-btn").click();
    await page.locator("[data-sound-reaction=wow]").click();
    expect(await page.evaluate(() => window.testReactionMessages)).toEqual([["reaction:send", { id: "wow" }]]);
    await expect(page.locator("#sound-reaction-status")).toHaveAttribute("data-reaction", "wow");
    await expect(page.locator("#sound-reaction-btn")).toBeDisabled();
    await page.evaluate(() => window.game.soundReactions.receive({ id: "laugh", seat: 1 }));
    await expect(page.locator("#sound-reaction-status")).toHaveAttribute("data-reaction", "laugh");
    await expect.poll(() => page.evaluate(() => window.testVoiceStarts)).toBe(1);
    await page.locator("#menu-btn").click();
    await page.locator("#menu-screen .audio-settings summary").click();
    await page.locator("#sound-reaction-enabled").uncheck();
    await expect(page.locator("#start-sound-reaction-enabled")).not.toBeChecked();
    await page.locator("#menu-resume").click();
    await page.evaluate(() => window.game.soundReactions.receive({ id: "wow", seat: 1 }));
    await expect(page.locator("#sound-reaction-status")).toHaveAttribute("data-reaction", "wow");
    await page.waitForTimeout(350); // Prove no asynchronous buffered sample started after the visible cue.
    expect(await page.evaluate(() => window.testVoiceStarts)).toBe(1);
    await page.locator("#menu-btn").click();
    await page.locator("#sound-reaction-enabled").check();
    await page.locator("#menu-screen [data-audio-pref=effects]").uncheck();
    await page.locator("#menu-resume").click();
    await page.evaluate(() => window.game.soundReactions.receive({ id: "laugh", seat: 1 }));
    await expect(page.locator("#sound-reaction-status")).toHaveAttribute("data-reaction", "laugh");
    await page.waitForTimeout(350);
    expect(await page.evaluate(() => window.testVoiceStarts)).toBe(1);
});
