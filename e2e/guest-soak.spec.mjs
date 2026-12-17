import { performance } from "node:perf_hooks";
import { devices, expect, test } from "@playwright/test";

test("foreground offline guest gameplay soak", async ({ browser, baseURL }, info) => {
  test.skip(process.env.DOMINO_SOAK !== "1", "opt in with DOMINO_SOAK=1 and run serially");
  const mode = process.env.DOMINO_SOAK_MODE ?? "101";
  if (!["101", "telefon"].includes(mode)) throw Error("expected 101 or telefon");
  const seconds = Number(process.env.DOMINO_SOAK_SECONDS ?? 610);
  if (!(seconds >= 600)) throw Error("minimum credited soak is 600 real seconds");
  test.setTimeout((seconds + 60) * 1000);
  const origin = new URL(baseURL).origin;
  const { defaultBrowserType, ...device } = devices["Pixel 7"];
  const context = await browser.newContext({ ...device, baseURL, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [], failedLocal = [], blocked = new Set(), backend = [];
  let consoleErrors = 0, started = 0, navigating = 0;
  page.on("pageerror", e => errors.push(String(e.stack || e)));
  page.on("console", message => { if (message.type() === "error") consoleErrors++; });
  page.on("response", res => { if (res.status() >= 400 && res.url().startsWith(origin) && res.request().resourceType() === "script") failedLocal.push([res.status(), res.url()]); });
  page.on("requestfailed", req => { if (req.url().startsWith(origin) && !req.url().includes("/test-api/")) failedLocal.push([req.failure()?.errorText, req.url()]); });
  page.on("framenavigated", frame => { if (started && frame === page.mainFrame()) navigating++; });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { blocked.add(url.hostname); return route.abort("blockedbyclient"); }
    if (url.pathname.startsWith("/test-api")) {
      if (started) backend.push(url.pathname);
      return route.fulfill({ status: 503, json: { error: "offline soak" } });
    }
    return route.continue();
  });
  await context.addInitScript(({ origin }) => {
    window.DOMINO_SERVER_URL = origin;
    window.DOMINO_ENDPOINTS = { API_BASE: origin + "/test-api", GAME_HTTP_BASE: origin, GAME_WS_URL: origin.replace(/^http/, "ws") };
    localStorage.setItem("dominoDebugLogs", "false");
    sessionStorage.setItem("dominoSplashShown", "1");
    window.__soakHiddenEvents = 0;
    document.addEventListener("visibilitychange", () => { if (document.hidden) window.__soakHiddenEvents++; });
  }, { origin });

  const counters = { tiles: 0, chooseEnd: 0, draw: 0, pass: 0, nextDeal: 0, autoDeal: 0, rematch: 0 };
  const secondsAt = () => Math.round((performance.now() - started) / 10) / 100;
  const screenshotErrors = [];
  const capture = async name => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await page.screenshot({ path: info.outputPath(name + ".png"), timeout: 2500 });
        return true;
      } catch (err) {
        screenshotErrors.push([name, String(err).split("\n")[0]]);
        await new Promise(resolve => setTimeout(resolve, 150));
      }
    }
    return false;
  };
  const read = () => page.evaluate(() => {
    const g = window.game;
    const active = id => !!document.getElementById(id)?.classList.contains("active");
    const visible = el => !!el?.getClientRects().length;
    const ready = g?.currentPlayer === g?.humanPlayerIndex && !g?.turnInProgress && !g?.isInputBlockedByStage?.();
    const btn = id => { const el = document.getElementById(id); return visible(el) && !el.disabled; };
    const hand = g?.hands?.[g?.humanPlayerIndex];
    const tile = ready && [...document.querySelectorAll("#player-hand .playable[data-hand-index]")].find(el => visible(el) && (!g.board?.isEmpty || !g.openingRequiredTileId || hand?.[Number(el.dataset.handIndex)]?.id === g.openingRequiredTileId));
    const arrow = [...document.querySelectorAll("#game-screen .konva-open-end-highlight, #arrow-overlay .arrow-btn")].some(visible);
    return {
      timeOrigin: performance.timeOrigin, hidden: document.hidden, hiddenEvents: window.__soakHiddenEvents, focus: document.hasFocus(), offline: g?.offlinePractice,
      network: g?.network?.isMultiplayer, round: active("round-end-screen"), match: active("game-over-screen"), nextEnabled: btn("next-round-btn"), deal: g?.deal,
      game: active("game-screen"), room: g?.mode, current: g?.currentPlayer, own: g?.humanPlayerIndex,
      busy: g?.turnInProgress, phase: g?.roundStage?.phase ?? null, tile: tile?.dataset?.handIndex ?? null,
      required: g?.openingRequiredTileId, arrow, draw: ready && btn("draw-btn"), pass: ready && btn("pass-btn"),
      board: g?.board?.nodes.map(node => node.tile.id), hand: hand?.map(t => t.id),
      scores: g?.scores, bazaar: g?.boneyard?.length,
      renderer: g?.renderer?.shouldUseKonvaBoard?.() ? "konva" : "dom",
    };
  });

  let last = null, lastMove = 0, nextPing = 0, gotBoard = false, gotResult = false, lastCapture = -10;
  const stamp = label => console.log("DOMINO_SOAK", JSON.stringify({ label, seconds: secondsAt(), counters, state: last, pageErrors: errors.length, consoleErrors, failedLocal: failedLocal.length, backendRequests: backend.length }));
  try {
    await page.goto("/index.html");
    await page.bringToFront();
    await page.getByTestId("guest-mode-" + mode).tap();
    await capture("lobby");
    await page.getByTestId("guest-play").tap();
    await expect(page.locator("#game-screen")).toHaveClass(/\bactive\b/);
    last = await read();
    const initialOrigin = last.timeOrigin;
    started = performance.now();
    lastMove = started;
    await capture("start");
    let oldProgress = "", wasRound = false;
    let unchangedAction = "";
    while (secondsAt() < seconds) {
      last = await read();
      if (wasRound && !last.round && !last.match) counters.autoDeal++;
      wasRound = last.round;
      if (last.hidden || last.hiddenEvents || !last.focus || last.timeOrigin !== initialOrigin || navigating || !last.offline || last.network || !last.game || errors.length)
        throw Error("lost foreground offline game or unhandled page error");
      const progress = JSON.stringify([last.board, last.hand, last.bazaar, last.current, last.scores, last.round, last.match, last.arrow, last.phase]);
      if (progress !== oldProgress) { oldProgress = progress; lastMove = performance.now(); }
      if (performance.now() - lastMove > 18000) throw Error("no actual progress for 18 seconds");
      if (!gotBoard && last.board?.length >= 5 && !last.busy && secondsAt() - lastCapture > 5) { lastCapture = secondsAt(); gotBoard = await capture("board"); }
      if (!gotResult && last.match) { gotResult = await capture("match"); }
      let selection;
      if (last.match) selection = ["rematch", "#game-over-screen.active #new-game-btn"];
      else if (last.round) {
        if (last.nextEnabled) selection = ["nextDeal", "#round-end-screen.active #next-round-btn:visible"];
      }
      else if (last.arrow) selection = ["chooseEnd", "#game-screen .konva-open-end-highlight:visible, #arrow-overlay .arrow-btn:visible"];
      else if (last.tile !== null) selection = ["tiles", '#player-hand .playable[data-hand-index="' + last.tile + '"]'];
      else if (last.draw) selection = ["draw", "#draw-btn:enabled"];
      else if (last.pass) selection = ["pass", "#pass-btn:enabled"];
      if (selection && unchangedAction !== JSON.stringify([progress, selection])) {
        await page.locator(selection[1]).first().tap({ timeout: 4500 });
        counters[selection[0]]++;
        unchangedAction = JSON.stringify([progress, selection]);
        console.log("DOMINO_ACTION", JSON.stringify({ seconds: secondsAt(), action: selection[0], board: last.board?.length, score: last.scores, tile: last.tile !== null ? last.hand?.[Number(last.tile)] : null, bazaar: last.bazaar }));
      }
      if (secondsAt() >= nextPing) { stamp("heartbeat"); nextPing += 30; }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await capture("final");
    stamp("complete");
    expect(secondsAt()).toBeGreaterThanOrEqual(600);
    expect(counters.tiles).toBeGreaterThan(25);
    expect(counters.nextDeal + counters.autoDeal + counters.rematch).toBeGreaterThan(0);
    expect(errors).toEqual([]);
    expect(failedLocal.filter(([status, url]) => typeof status === "number" && url.includes(".js"))).toEqual([]);
    expect(backend.filter(path => /economy|game\/|match|presence|result|settle|reserve/i.test(path))).toEqual([]);
  } catch (err) {
    stamp("failure");
    console.log("DOMINO_FAILURE", JSON.stringify({ errors, failedLocal, backend, blocked: [...blocked] }));
    try { await capture("failure"); } catch {}
    throw err;
  } finally {
    console.log("DOMINO_ENVELOPE", JSON.stringify({ browser: browser.version(), mode, errors, failedLocal, screenshotErrors, backend, blocked: [...blocked] }));
    await context.close();
  }
});
