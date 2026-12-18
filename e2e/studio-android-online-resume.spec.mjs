import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.beforeEach(async ({ page }) => {
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== "1", "requires an isolated Studio bundle");
    const origin = new URL(process.env.DOMINO_STUDIO_DEMO_URL || "");
    expect(origin.protocol).toBe("http:");
    expect(["localhost", "127.0.0.1", "[::1]"]).toContain(origin.hostname);
    await page.context().route("**/*", route =>
        new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort("blockedbyclient"));
    await page.addInitScript(() => {
        sessionStorage.setItem("dominoSplashShown", "1");
        localStorage.setItem("domino-lang", "ru");
    });
    await page.goto(origin.origin + "/index.html");
    await expect.poll(() => page.evaluate(() => window.game?.authResolved)).toBe(true);
    await page.evaluate(() => {
        const game = window.game;
        game.account.setPlatformGameToken("qa-only-account");
        game.account.setPlatformProfile({ playerId: "qa-owner" });
        window.qaSnapshot = {
            kind: "online", accountPlayerId: "qa-owner", playerCount: 4, onlineAiCount: 0,
            sessionId: "qa-session", roomId: "qa-room", roomCode: "QA42",
            reconnectionToken: "qa-room:test-token", createdAt: new Date().toISOString()
        };
        game.account.setStoredGameResumeState(window.qaSnapshot);
        game.network.setStoredReconnectionToken(window.qaSnapshot.reconnectionToken);
        game.refreshResumeBanner(window.qaSnapshot);
    });
});

test("offline, a 503 and an absent heartbeat preserve a saved Android session for the next attempt", async ({ page }) => {
    const result = await page.evaluate(async () => {
        const game = window.game;
        const state = () => ({
            sessionId: game.account.getStoredGameResumeState()?.sessionId,
            token: game.network.getStoredReconnectionToken(),
            retryVisible: !document.getElementById("resume-session-banner").classList.contains("is-hidden")
        });
        let networkCalls = 0;
        let presenceCalls = 0;
        let presenceReply = "server-outage";
        const originalFetch = window.fetch;
        window.fetch = (input, options) => {
            if (!String(input).endsWith("/realtime/sessions/qa-session")) return originalFetch(input, options);
            presenceCalls++;
            if (presenceReply === "server-outage") {
                return Promise.resolve(new Response(JSON.stringify({ error: "Service unavailable" }), { status: 503 }));
            }
            return Promise.resolve(new Response(JSON.stringify({ item: null }), { status: 200 }));
        };
        game.network.resumeRoom = async () => {
            networkCalls++;
            if (networkCalls === 1) throw Object.assign(new Error("Gateway timeout"), { code: 524 });
            return { roomId: "qa-room" };
        };
        Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
        const offline = await game.resumeSavedSession();
        const afterOffline = state();
        const callsWhileOffline = [networkCalls, presenceCalls];
        Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
        const afterGateway = await game.resumeSavedSession();
        const stateAfterGateway = state();
        presenceReply = "no-heartbeat";
        const recovered = await game.resumeSavedSession();
        return { offline, afterOffline, callsWhileOffline, afterGateway, stateAfterGateway, recovered, networkCalls, presenceCalls };
    });
    const retained = { sessionId: "qa-session", token: "qa-room:test-token", retryVisible: true };
    expect(result).toEqual({
        offline: false, afterOffline: retained, callsWhileOffline: [0, 0],
        afterGateway: false, stateAfterGateway: retained, recovered: true, networkCalls: 2, presenceCalls: 2
    });
    await expect(page.locator("#game-screen")).toHaveClass(/\bactive\b/);
});

test("an old delayed lookup cannot remove a newer saved table, but a current mismatched room is removed", async ({ page }) => {
    const result = await page.evaluate(async () => {
        const game = window.game;
        let flush;
        const originalFetch = window.fetch;
        window.fetch = (input, options) => {
            if (String(input).endsWith("/realtime/sessions/qa-session")) {
                return new Promise(resolve => { flush = resolve; });
            }
            if (String(input).endsWith("/realtime/sessions/new-session")) {
                return Promise.resolve(new Response(JSON.stringify({ item: { roomId: "unrelated-room" } }), { status: 200 }));
            }
            return originalFetch(input, options);
        };
        const pending = game.validateStoredResumeSnapshot();
        game.account.setStoredGameResumeState({ ...window.qaSnapshot, sessionId: "new-session", roomId: "new-room", reconnectionToken: "new-token" });
        game.network.setStoredReconnectionToken("new-token");
        flush(new Response(JSON.stringify({ item: { roomId: "unrelated-room" } }), { status: 200 }));
        const ignored = (await pending) === null;
        const newerToken = game.network.getStoredReconnectionToken();
        const invalid = (await game.validateStoredResumeSnapshot()) === null;
        return { ignored, newerToken, invalid, state: game.account.getStoredGameResumeState(), token: game.network.getStoredReconnectionToken() };
    });
    expect(result).toEqual({ ignored: true, newerToken: "new-token", invalid: true, state: null, token: "" });
});

test("another account can't reconnect, and only explicit auth denial clears the current saved session", async ({ page }) => {
    const result = await page.evaluate(async () => {
        const game = window.game;
        const originalFetch = window.fetch;
        window.fetch = (input, options) => String(input).endsWith("/realtime/sessions/qa-session")
            ? Promise.resolve(new Response(JSON.stringify({ item: null }), { status: 200 }))
            : originalFetch(input, options);
        let handshakeCalls = 0;
        game.network.client = { http: {}, reconnect: async () => { handshakeCalls++; throw new Error("unexpected handshake"); } };
        game.account.setPlatformProfile({ playerId: "qa-other-account" });
        const wrongAccount = await game.network.resumeRoom(window.qaSnapshot.reconnectionToken, window.qaSnapshot).catch(error => error.code);
        game.account.setPlatformProfile({ playerId: "qa-owner" });
        game.network.resumeRoom = async () => { throw Object.assign(new Error("TLS handshake failed"), { code: 525 }); };
        await game.resumeSavedSession();
        const survivesGateway = game.account.getStoredGameResumeState()?.sessionId === window.qaSnapshot.sessionId;
        game.network.resumeRoom = async () => { throw Object.assign(new Error("auth_required"), { code: 525 }); };
        await game.resumeSavedSession();
        return { wrongAccount, handshakeCalls, survivesGateway, state: game.account.getStoredGameResumeState(), token: game.network.getStoredReconnectionToken() };
    });
    expect(result).toEqual({ wrongAccount: "RECONNECT_CANCELLED", handshakeCalls: 0, survivesGateway: true, state: null, token: "" });
});
