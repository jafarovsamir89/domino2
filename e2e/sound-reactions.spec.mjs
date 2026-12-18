import { expect, test } from "@playwright/test";

test.use({ reducedMotion: "reduce" });

test("sound reactions send presets and suppress audio without losing the visible cue", async ({ page, baseURL }) => {
    const uri = new URL(baseURL);
    expect(["127.0.0.1", "localhost", "[::1]"]).toContain(uri.hostname);
    const origin = uri.origin;
    await page.route("**/*", r => new URL(r.request().url()).origin === origin && !r.request().url().includes("/fixture-api/")
        ? r.continue() : r.abort());
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        window.DOMINO_PLATFORM_API_URL = origin + "/fixture-api";
        window.DOMINO_ENDPOINTS = { API_BASE: window.DOMINO_PLATFORM_API_URL, GAME_HTTP_BASE: origin, GAME_WS_URL: origin.replace("http", "ws") };
        sessionStorage.setItem("dominoSplashShown", "1");
        localStorage.setItem("domino-lang", localStorage.getItem("domino-lang") || "az");
        window.testVoiceStarts = window.testEffectsStarts = window.testMusicStarts = 0;
        const oscillator = OscillatorNode.prototype.start;
        OscillatorNode.prototype.start = function (...args) {
            window.testEffectsStarts++;
            return oscillator.apply(this, args);
        };
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function (...args) {
            if (this.loop) window.testMusicStarts++;
            else if (this.buffer?.duration > .2 && this.buffer.duration < 1.5) window.testVoiceStarts++;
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
        g.network.room = { roomId: "qa-reaction-room", send: (event, payload) => window.testReactionMessages.push([event, payload]) };
        g.soundReactions.refresh();
    });
    await page.locator("#sound-reaction-btn").click();
    await expect(page.locator("[data-sound-reaction=wow]")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("#sound-reaction-btn")).toBeFocused();
    await page.locator("#sound-reaction-btn").click();
    await page.locator("[data-sound-reaction=wow]").click();
    expect(await page.evaluate(() => window.testReactionMessages)).toEqual([["reaction:send", { id: "wow" }]]);
    await expect(page.locator("#sound-reaction-status")).toHaveText(/Sən: Vau!/);
    await expect(page.locator("#sound-reaction-btn")).toBeDisabled();
    const incoming = (id, sequence) => page.evaluate(({ id, sequence }) => window.game.soundReactions.receive({ id, seat: 1, sequence }), { id, sequence });
    await incoming("laugh", 1);
    await expect(page.locator("#sound-reaction-status")).toHaveText(/Rəqib: Ha-ha!/);
    await expect.poll(() => page.evaluate(() => window.testVoiceStarts)).toBe(1);
    expect(await page.evaluate(() => window.testMusicStarts)).toBe(0);
    await page.evaluate(() => {
        const g = window.game;
        // A replacement transport for the same room must not replay its last event.
        g.network.room = { ...g.network.room };
        g.soundReactions.refresh();
        g.setLanguage("ru", { persist: true });
    });
    await incoming("laugh", 1);
    await expect(page.locator("#sound-reaction-status")).toBeEmpty();
    expect(await page.evaluate(() => window.testVoiceStarts)).toBe(1);
    await page.locator("#menu-btn").click();
    await page.locator("#menu-screen .audio-settings summary").click();
    await page.locator("#sound-reaction-enabled").uncheck();
    await expect(page.locator("#start-sound-reaction-enabled")).not.toBeChecked();
    await page.locator("#menu-resume").click();
    await incoming("wow", 2);
    await expect(page.locator("#sound-reaction-status")).toHaveText(/Соперник: Вау!/);
    const beforeEffect = await page.evaluate(() => window.testEffectsStarts);
    await page.evaluate(() => window.game.playSound("place"));
    expect(await page.evaluate(() => window.testEffectsStarts)).toBeGreaterThan(beforeEffect);
    await page.waitForTimeout(350); // Prove no asynchronous buffered sample started after the visible cue.
    expect(await page.evaluate(() => window.testVoiceStarts)).toBe(1);
    await page.locator("#menu-btn").click();
    await page.locator("#sound-reaction-enabled").check();
    await page.locator("#menu-screen [data-audio-pref=effects]").uncheck();
    await page.locator("#menu-resume").click();
    await incoming("laugh", 3);
    await expect(page.locator("#sound-reaction-status")).toHaveText(/Соперник: Ха-ха!/);
    await expect.poll(() => page.evaluate(() => window.testVoiceStarts)).toBe(2);
    const afterMute = await page.evaluate(() => window.testEffectsStarts);
    await page.evaluate(() => window.game.playSound("place"));
    expect(await page.evaluate(() => window.testEffectsStarts)).toBe(afterMute);

    // Visibility events in a real WebAudio context: an incoming cue while the
    // page is hidden is consumed, not queued or repeated at resume.
    await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, value: true });
        Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await incoming("wow", 4);
    await page.evaluate(() => {
        delete document.hidden;
        delete document.visibilityState;
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await incoming("wow", 4);
    await page.waitForTimeout(350);
    expect(await page.evaluate(() => window.testVoiceStarts)).toBe(2);

    await page.locator("#menu-btn").click();
    await page.locator("#sound-reaction-enabled").uncheck();
    await page.reload();
    expect(await page.evaluate(() => ({
        music: JSON.parse(localStorage.getItem("domino_audio_v3")).music,
        effects: JSON.parse(localStorage.getItem("domino_audio_v3")).effects,
        reactions: localStorage.getItem("dominoSoundReactionsEnabled")
    }))).toEqual({ music: false, effects: false, reactions: "0" });
    await expect(page.locator("#start-sound-reaction-enabled")).not.toBeChecked();
    await expect(page.locator("#sound-reaction-enabled")).not.toBeChecked();
    expect(await page.evaluate(() => window.testMusicStarts)).toBe(0);
});
