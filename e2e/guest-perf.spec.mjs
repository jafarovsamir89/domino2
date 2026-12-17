import { devices, expect, test } from "@playwright/test";

const modes = [
  { key: "normal", cpu: 1, reducedMotion: "no-preference" },
  { key: "reduced", cpu: 1, reducedMotion: "reduce" },
  { key: "cpu4", cpu: 4, reducedMotion: "no-preference" },
  { key: "cpu4-reduced", cpu: 4, reducedMotion: "reduce" },
];
const quantile = (xs, p) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted.length ? Math.round(sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] * 100) / 100 : null;
};

test.describe("opt-in guest performance, Android Chromium emulation", () => {
  test.skip(process.env.DOMINO_PERF !== "1", "Set DOMINO_PERF=1 and run this file alone with --workers=1");

  for (const profile of modes) {
    test(profile.key, async ({ browser, browserName, baseURL }, testInfo) => {
      test.skip(browserName !== "chromium", "CPU rate is set via Chromium CDP");
      test.setTimeout(120_000);
      const rounds = Number(process.env.DOMINO_PERF_TRIALS ?? 3);
      if (!Number.isInteger(rounds) || rounds < 2 || rounds > 8) {
        throw new Error("DOMINO_PERF_TRIALS must be an integer from 2 to 8");
      }
      const origin = new URL(baseURL).origin;
      const apiBase = `${origin}/perf-api`;
      const { defaultBrowserType: _browserType, ...pixel } = devices["Pixel 7"];
      const samples = [];

      for (let i = 0; i < rounds; i += 1) {
        const context = await browser.newContext({ ...pixel, baseURL, reducedMotion: profile.reducedMotion, serviceWorkers: "block" });
        try {
          const externalHosts = new Set();
          await context.route("**/*", async (route) => {
            const url = new URL(route.request().url());
            if (url.origin !== origin) {
              externalHosts.add(url.hostname);
              return route.abort("blockedbyclient");
            }
            if (url.pathname.startsWith("/perf-api/")) {
              return route.fulfill({ status: 503, json: { error: "offline benchmark" } });
            }
            return route.continue();
          });
          await context.addInitScript(({ origin, apiBase }) => {
            window.DOMINO_SERVER_URL = origin;
            window.DOMINO_ENDPOINTS = {
              API_BASE: apiBase,
              GAME_HTTP_BASE: origin,
              GAME_WS_URL: origin.replace(/^http/, "ws"),
            };
            localStorage.setItem("domino-lang", "az");
            localStorage.setItem("dominoDebugLogs", "false");
            sessionStorage.setItem("dominoSplashShown", "1");
            let state = 0x7e681d21;
            Math.random = () => {
              state = (Math.imul(1664525, state) + 1013904223) >>> 0;
              return state / 0x100000000;
            };
          }, { origin, apiBase });

          const page = await context.newPage();
          const cdp = await context.newCDPSession(page);
          await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });
          const startupWall = Date.now();
          await page.goto("/index.html", { waitUntil: "domcontentloaded" });
          await page.getByTestId("guest-mode-telefon").tap();
          await page.getByTestId("guest-play").tap();
          await expect(page.locator("#game-screen")).toHaveClass(/\bactive\b/);

          const position = await page.waitForFunction(() => {
            const game = window.game;
            if (!game?.offlinePractice || !game.gameActive || game.currentPlayer !== game.humanPlayerIndex
              || game.isInputBlockedByStage?.() || game.turnInProgress) return null;
            const tileChoice = game.validMoves.find(({ tileIndex }) => {
              const tile = game.hands[game.humanPlayerIndex][tileIndex];
              if (!tile) return false;
              if (game.board.isEmpty) return !game.openingRequiredTileId || tile.id === game.openingRequiredTileId;
              const ends = game.board.openEnds.filter(({ value }) => tile.hasValue(value));
              return ends.length === 1
                || (ends.length > 1 && game.board.nodes.length === 1 && game.board.nodes[0].tile.isDouble);
            });
            if (!tileChoice) return null;
            return {
              tileIndex: tileChoice.tileIndex,
              tileId: String(game.hands[game.humanPlayerIndex][tileChoice.tileIndex].id),
              boardNodes: game.board.nodes.length,
            };
          }, null, { timeout: 15_000 });
          const initial = await position.jsonValue();
          const firstHumanReadyWallMs = Date.now() - startupWall;

          await page.evaluate(({ tileId, tileIndex }) => {
            const game = window.game;
            const ownSeat = game.humanPlayerIndex;
            const tileSelector = `#player-hand [data-hand-index="${tileIndex}"]`;
            window.__dominoPerf = { pointer: null, ack: null, paintProxy: null, otherSeat: null, nextTurn: null,
              frames: [], longTasks: [], profilerComplete: false };
            const outcome = window.__dominoPerf;
            let prevFrame = null;
            let observer;
            let paintedQueued = false;
            try {
              observer = new PerformanceObserver((list) => {
                for (const entry of list.getEntries()) {
                  if (outcome.pointer !== null && entry.startTime >= outcome.pointer) outcome.longTasks.push(entry.duration);
                }
              });
              observer.observe({ type: "longtask" });
            } catch {}
            const markInput = (event) => {
              if (outcome.pointer === null && event.target instanceof Element && event.target.closest(tileSelector)) {
                // performance.now() at capture; no OS-to-browser latency claim.
                outcome.pointer = performance.now();
                document.removeEventListener("pointerup", markInput, true);
              }
            };
            document.addEventListener("pointerup", markInput, true);
            function frame(now) {
              if (outcome.pointer !== null) {
                const elapsed = performance.now() - outcome.pointer;
                if (prevFrame !== null) outcome.frames.push(now - prevFrame);
                prevFrame = now;
                if (outcome.ack === null && game.board.nodes.some(({ tile }) => String(tile.id) === tileId)) {
                  outcome.ack = elapsed;
                  if (!paintedQueued) {
                    paintedQueued = true;
                    requestAnimationFrame(() => { outcome.paintProxy = performance.now() - outcome.pointer; });
                  }
                }
                if (game.currentPlayer !== ownSeat && outcome.otherSeat === null) outcome.otherSeat = elapsed;
                if (outcome.otherSeat !== null && outcome.nextTurn === null && game.currentPlayer === ownSeat
                  && !game.turnInProgress && !game.isInputBlockedByStage?.()) outcome.nextTurn = elapsed;
                if ((outcome.nextTurn !== null && elapsed >= 1000) || elapsed > 15_000) {
                  outcome.profilerComplete = true;
                  observer?.disconnect();
                  return;
                }
              }
              requestAnimationFrame(frame);
            }
            requestAnimationFrame(frame);
          }, initial);

          await page.locator(`#player-hand .playable[data-hand-index="${initial.tileIndex}"]`).tap();
          await expect.poll(() => page.evaluate(() => window.__dominoPerf?.profilerComplete), { timeout: 17_000 }).toBe(true);
          const outcome = await page.evaluate((tileId) => ({
            ...window.__dominoPerf,
            selectedTileCount: window.game.board.nodes.filter(({ tile }) => String(tile.id) === tileId).length,
          }), initial.tileId);

          // Functional/sampling guards only; do not make a CI host a timing gate.
          expect(outcome.selectedTileCount).toBe(1);
          expect(outcome.ack).not.toBeNull();
          expect(outcome.paintProxy).not.toBeNull();
          expect(outcome.otherSeat).not.toBeNull();
          expect(outcome.nextTurn).not.toBeNull();
          expect(outcome.frames.length).toBeGreaterThan(10);
          samples.push({ trial: i + 1, beforeMoveBoardNodes: initial.boardNodes, firstHumanReadyWallMs,
            ackMs: outcome.ack, nextRafAfterAckMs: outcome.paintProxy,
            botSeatHandoffMs: outcome.otherSeat, nextHumanTurnMs: outcome.nextTurn,
            frameCount: outcome.frames.length, frameP50Ms: quantile(outcome.frames, 0.5),
            frameP95Ms: quantile(outcome.frames, 0.95), over33ms: outcome.frames.filter((v) => v > 33.3).length,
            longTasks: outcome.longTasks, blockedExternalHosts: [...externalHosts] });
        } finally {
          await context.close();
        }
      }

      const summary = {
        build: process.env.DOMINO_PERF_LABEL || "unlabelled",
        browserVersion: browser.version(),
        viewport: pixel.viewport,
        profile,
        samples,
        medianAcrossTrials: Object.fromEntries(
          ["firstHumanReadyWallMs", "ackMs", "nextRafAfterAckMs", "botSeatHandoffMs", "nextHumanTurnMs",
            "frameP50Ms", "frameP95Ms", "over33ms"].map((key) => [key, quantile(samples.map((row) => row[key]), 0.5)])
        ),
      };
      await testInfo.attach("guest-perf.json", { body: Buffer.from(JSON.stringify(summary, null, 2)), contentType: "application/json" });
      console.log("DOMINO_PERF", JSON.stringify(summary));
    });
  }
});
