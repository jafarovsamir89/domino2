import { expect, test } from "@playwright/test";

const enabled = process.env.DOMINO_LOOPBACK_ONLINE === "1";
function loopback(value, protocols = ["http:"]) {
  const u = new URL(value);
  if (!protocols.includes(u.protocol) || !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname))
    throw Error("This test accepts only explicit loopback destinations");
  return u;
}

test("two authenticated browsers join a private 1v1 and share a verified move", async ({ browser, baseURL }) => {
  test.skip(!enabled, "Requires real isolated loopback Nest API, Colyseus and two disposable sessions");
  test.setTimeout(100_000);
  const web = loopback(process.env.DOMINO_LOOPBACK_WEB || baseURL);
  const api = loopback(process.env.DOMINO_LOOPBACK_API);
  const game = loopback(process.env.DOMINO_LOOPBACK_GAME);
  const ws = new URL(game);
  ws.protocol = "ws:";
  const origins = new Set([web.origin, api.origin, game.origin]);
  const sessions = [process.env.DOMINO_SESSION_A, process.env.DOMINO_SESSION_B];
  if (sessions.some(v => !v) || sessions[0] === sessions[1]) throw Error("Provide two distinct test session tokens");
  const contexts = [];
  const boot = async session => {
    const ctx = await browser.newContext({ serviceWorkers: "block", locale: "en-US" });
    contexts.push(ctx);
    await ctx.route("**/*", route => origins.has(new URL(route.request().url()).origin)
      ? route.continue() : route.abort("blockedbyclient"));
    await ctx.addInitScript(({ api, game, ws, session, web }) => {
      if (window.location.origin !== web) return;
      window.DOMINO_SERVER_URL = game;
      window.DOMINO_PLATFORM_API_URL = api;
      window.DOMINO_ENDPOINTS = { API_BASE: api, GAME_HTTP_BASE: game, GAME_WS_URL: ws };
      localStorage.setItem("dominoPlatformSessionToken", session);
      sessionStorage.setItem("dominoSplashShown", "1");
    }, { api: api.href.replace(/\/$/, ""), game: game.origin, ws: ws.origin, session, web: web.origin });
    const p = await ctx.newPage();
    p.setDefaultTimeout(12000);
    const trace = [];
    p.on("websocket", socket => {
      const url = new URL(socket.url());
      trace.push(["socket", url.origin, url.pathname]);
      socket.on("socketerror", error => trace.push(["socketerror", String(error).slice(0, 120)]));
    });
    p.on("console", msg => {
      if (msg.type() === "error") {
        let text = msg.text().replace(/eyJ[\w.-]+/g, "[token]").slice(0, 200);
        trace.push(["console-error", text]);
      }
    });
    p.on("pageerror", err => trace.push(["pageerror", String(err.message).slice(0, 180)]));
    p.on("requestfailed", req => {
      const url = new URL(req.url());
      if (origins.has(url.origin)) trace.push(["requestfailed", url.pathname, req.failure()?.errorText]);
    });
    p.on("response", res => {
      const url = new URL(res.url());
      if (origins.has(url.origin) && (res.status() >= 400 || url.pathname.includes("/platform/game-token")))
        trace.push(["response", url.pathname, res.status()]);
    });
    const auth = p.waitForResponse(r => r.url().startsWith(api.origin) && r.url().includes("/platform/game-token") && r.ok(), { timeout: 15000 });
    await p.goto(new URL("/index.html", web).href, { waitUntil: "domcontentloaded", timeout: 12000 });
    const response = await auth.catch(error => {
      console.log("Local auth failure diagnostics", JSON.stringify(trace));
      throw error;
    });
    const account = await response.json();
    const id = account.user?.id ?? account.profile?.id ?? account.player?.id;
    expect(id, "Nest resolved a real authenticated fixture account").toBeTruthy();
    return { p, id, trace };
  };
  const players = [];
  try {
    players.push(await boot(sessions[0]), await boot(sessions[1]));
    expect(players[0].id).not.toBe(players[1].id);
    console.log("Loopback browser: both authenticated");
    const [host, guest] = players.map(v => v.p);
    for (const p of [host, guest]) {
      if ((await p.evaluate(() => window.game?.getSelectedGameMode())) !== "telefon") {
        await p.getByTestId("guest-mode-telefon").click();
      }
      await p.locator("#open-online-group-btn").click();
      await p.locator("#open-online-modal-btn").click();
    }
    await host.locator("#online-create-choice-btn").click();
    await host.locator("#player-name-online").fill("QABrowserA");
    await host.locator("#host-game-btn").click();
    await expect(host.locator("#room-code-display")).toHaveText(/^[A-Z2-9]{4,8}$/);
    const code = (await host.locator("#room-code-display").textContent()).trim();
    console.log("Loopback browser: host has code");
    await guest.locator("#online-connect-choice-btn").click();
    if (await guest.locator("#player-name-online").isVisible()) await guest.locator("#player-name-online").fill("QABrowserB");
    const invalidCode = code === "ZZZZ" ? "YYYY" : "ZZZZ";
    await guest.locator("#join-code-input").fill(invalidCode);
    const hint = await guest.locator("#join-status").textContent();
    const missing = guest.waitForResponse(r =>
      r.url() === new URL("/room-id/" + invalidCode, game).href && r.status() === 404, { timeout: 10000 });
    await guest.locator("#connect-btn").click();
    await missing;
    console.log("Loopback browser: missing code returns 404");
    await expect(guest.locator("#join-status")).not.toHaveText(hint.trim());
    await expect(guest.locator("#connect-btn")).toBeEnabled();
    await guest.locator("#join-code-input").fill(code);
    await guest.locator("#connect-btn").click();
    for (const p of [host, guest]) await expect(p.locator("#game-screen")).toHaveClass(/\bactive\b/, { timeout: 20000 });
    const read = p => p.evaluate(() => {
      const g = window.game;
      const own = g?.humanPlayerIndex;
      const hand = g?.myHand || g?.hands?.[own];
      const tiles = g?.board?.nodes?.map(n => n.tile.id) || [];
      const choice = g?.validMoves?.find(({ tileIndex }) =>
        hand?.[tileIndex] && (!g.openingRequiredTileId || hand[tileIndex].id === g.openingRequiredTileId));
      return { own, turn: g?.currentPlayer, online: g?.network?.isMultiplayer, room: (g?.network?.room?.roomId || g?.network?.room?.id), tiles,
        move: choice ? { i: choice.tileIndex, id: hand[choice.tileIndex].id } : null,
        ready: Boolean(g?.gameActive && !g?.turnInProgress && !g?.isInputBlockedByStage?.()) };
    });
    await expect.poll(async () => {
      const both = await Promise.all([read(host), read(guest)]);
      return Boolean(both.every(s => s.online && s.room) && both[0].room === both[1].room
        && both.some(s => s.ready && s.own === s.turn && s.move));
    }, { timeout: 15000 }).toBe(true);
    const before = await Promise.all([read(host), read(guest)]);
    const turn = before.findIndex(s => s.ready && s.own === s.turn && s.move);
    expect(turn).not.toBe(-1);
    const p = [host, guest][turn], action = before[turn].move;
    await p.locator('#player-hand .playable[data-hand-index="' + action.i + '"]').click();
    const end = p.locator(".konva-open-end-highlight:visible, #arrow-overlay .arrow-btn:visible").first();
    if (await end.isVisible()) await end.click();
    await expect.poll(async () => (await Promise.all([read(host), read(guest)]))
      .every(s => s.tiles.length > before[turn].tiles.length && s.tiles.includes(action.id)),
      { timeout: 12000 }).toBe(true);
    const after = await Promise.all([read(host), read(guest)]);
    expect(after[0].tiles).toEqual(after[1].tiles);
    expect(after[0].own).not.toBe(after[1].own);
  } catch (error) {
    for (const { p, trace } of players) {
      const current = await p.locator("#host-status, #join-status").allTextContents().catch(() => []);
      console.log("Loopback diagnostics", JSON.stringify({ current, trace: trace.slice(-24) }));
    }
    throw error;
  } finally {
    await Promise.all(contexts.map(ctx => ctx.close()));
  }
});
