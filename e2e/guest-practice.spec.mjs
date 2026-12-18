import { devices, expect, test } from "@playwright/test";

const appOrigin = "http://127.0.0.1:4173";
const unavailableApi = `${appOrigin}/test-api`;

async function enterUnauthenticatedApp(page, { skipSplash = true, urlPath = '/index.html' } = {}) {
  const postBootRequests = [];
  let countRequests = false;

  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== appOrigin) {
      return route.abort("blockedbyclient");
    }
    if (url.pathname === "/test-api" || url.pathname.startsWith("/test-api/")) {
      if (countRequests) postBootRequests.push(url.pathname);
      return route.fulfill({
        status: 503,
        json: { ok: false, error: "QA: backend intentionally unavailable" },
      });
    }
    return route.continue();
  });

  await page.addInitScript(({ skipSplash, unavailableApi, appOrigin }) => {
    window.DOMINO_SERVER_URL = appOrigin;
    window.DOMINO_ENDPOINTS = {
      API_BASE: unavailableApi,
      GAME_HTTP_BASE: appOrigin,
      GAME_WS_URL: "ws://127.0.0.1:4173",
    };
    window.localStorage?.setItem("dominoDebugLogs", "false");
    if (skipSplash) window.sessionStorage?.setItem("dominoSplashShown", "1");

    // Deterministic deals in the test origin. The game uses one Uint32 sample per swap.
    let seed = 0x7e681d21;
    const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
    Math.random = () => next() / 0x100000000;
    const realRandom = crypto.getRandomValues.bind(crypto);
    Object.defineProperty(crypto, "getRandomValues", { configurable: true, value(array) {
      if (!(array instanceof Uint32Array) || array.length !== 1) return realRandom(array);
      array[0] = next();
      return array;
    } });
  }, { skipSplash, unavailableApi, appOrigin });

  await page.goto(urlPath);
  await expect(page.getByTestId("guest-play")).toBeVisible();
  return {
    postBootRequests,
    recordRequests: () => { countRequests = true; },
  };
}

for (const [handle, mode] of [["telefon", "telefon"], ["101", "classic101"]]) {
  test(`guest ${handle} starts practice with the backend unavailable`, async ({ page }, testInfo) => {
    const stub = await enterUnauthenticatedApp(page);
    await page.getByTestId(`guest-mode-${handle}`).click();
    stub.recordRequests();
    await page.getByTestId("guest-play").click();
    await expect(page.locator("#game-screen")).toHaveClass(/\bactive\b/);
    await expect(page.locator("#player-hand .tile").first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => ({
      practice: window.game?.offlinePractice,
      active: window.game?.gameActive,
      mode: window.game?.mode,
      sessionType: Boolean(window.game?.network?.isMultiplayer),
    }))).toEqual({ practice: true, active: true, mode, sessionType: false });
    expect(stub.postBootRequests.filter((url) => /economy|presence|match|result|settle|reserve/i.test(url))).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`guest-${handle}.png`) });
  });
}

async function playFirstLegalMove(page, { touch = false } = {}) {
  // Find a legal single-end move without performing internal game actions.
  // The test only clicks a tile, exactly as a user does on this fixture.
  const position = await page.waitForFunction(() => {
    const game = window.game;
    if (!game?.offlinePractice || !game.gameActive
      || game.currentPlayer !== game.humanPlayerIndex || game.isInputBlockedByStage()) return null;
    const board = game.board;
    const hand = game.hands[game.humanPlayerIndex];
    const choice = game.validMoves.find(({ tileIndex }) => {
      const tile = hand[tileIndex];
      if (!tile) return false;
      if (board.isEmpty) return !game.openingRequiredTileId || tile.id === game.openingRequiredTileId;
      const ends = board.openEnds.filter(({ value }) => tile.hasValue(value));
      return ends.length === 1
        || (ends.length > 1 && board.nodes.length === 1 && board.nodes[0].tile.isDouble);
    });
    if (!choice) return null;
    return {
      tileId: String(hand[choice.tileIndex].id),
      tileIndex: choice.tileIndex,
    };
  });
  const selected = await position.jsonValue();
  const tile = page.locator(`#player-hand .playable[data-hand-index="${selected.tileIndex}"]`);
  if (touch) await tile.tap();
  else await tile.click();
  await expect.poll(() => page.evaluate(
    (tileId) => window.game?.board?.nodes?.filter(({ tile }) => String(tile.id) === tileId).length,
    selected.tileId
  )).toBe(1);
  await expect.poll(() => page.evaluate(
    (tileId) => window.game?.hands?.[window.game.humanPlayerIndex]?.some(({ id }) => String(id) === tileId),
    selected.tileId
  )).toBe(false);
}

test("guest can play a visible legal tile without signing in", async ({ page }) => {
  await enterUnauthenticatedApp(page);
  await page.getByTestId("guest-mode-telefon").click();
  await page.getByTestId("guest-play").click();

  await playFirstLegalMove(page);
});

for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 412, height: 915 }]) {
  test(`guest start and practice fit ${viewport.width}×${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await enterUnauthenticatedApp(page, { skipSplash: viewport.width !== 390 });
    const play = page.getByTestId("guest-play");
    const box = await play.boundingBox();
    expect(box).not.toBeNull();
    expect(box.height).toBeGreaterThanOrEqual(48);
    expect(box.width).toBeGreaterThanOrEqual(viewport.width * 0.78);
    expect(Math.abs(box.x + box.width / 2 - viewport.width / 2)).toBeLessThanOrEqual(4);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width + 1);
    await page.screenshot({ path: testInfo.outputPath("guest-start.png") });
    await play.click();
    await expect(page.locator("#board-container")).toBeVisible();
    await expect(page.locator("#player-hand .tile").first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width + 1);
    await page.screenshot({ path: testInfo.outputPath("guest-board.png") });
  });
}

test("a previously loaded browser can reopen Telefon with no network", async ({ page, context }) => {
  await enterUnauthenticatedApp(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
    }
  });
  await expect.poll(() => page.evaluate(async () => {
    const appScript = document.querySelector('script[src^="js/app.js"]');
    return Boolean(appScript?.src && await caches.match(appScript.src))
      && Boolean(await caches.match('/shared/domino-rulesets.cjs'))
      && Boolean(await caches.match('/js/practice-guide.js'));
  })).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await page.getByTestId('guest-mode-telefon').click();
  await page.getByTestId('guest-play').click();
  await expect(page.locator('#player-hand .tile').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.game?.offlinePractice)).toBe(true);
});


test("quick rules follow selected mode and restore keyboard focus", async ({ page }) => {
  await enterUnauthenticatedApp(page);
  const opener = page.locator("#practice-rules-open");
  const dialog = page.locator("#practice-rules-dialog");
  await page.getByTestId("guest-mode-telefon").click();
  await page.locator("#account-btn").click();
  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("h2")).toContainText("365");
  await expect(dialog).toContainText("2 + 3 = 5");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(opener).toBeFocused();

  await page.locator("#account-modal-close").click();
  await page.getByTestId("guest-mode-101").click();
  await page.waitForFunction(() => !window.game?.startModeFlipLocked);
  await page.locator("#account-btn").click();
  await opener.click();
  await expect(dialog.locator("h2")).toContainText("101");
  await expect(dialog).toContainText("13");
  await expect(dialog).not.toContainText("2 + 3 = 5");
  await dialog.getByRole("button").click();
  await expect(opener).toBeFocused();
});

test("practice difficulty persists and starts the same real bot mode", async ({ page }) => {
  await enterUnauthenticatedApp(page);
  const details = page.locator("#practice-options");
  await page.locator("#account-btn").click();
  await details.locator("summary").click();
  await details.locator("select").selectOption("hard");
  await page.reload();
  await page.locator("#account-btn").click();
  await details.locator("summary").click();
  await expect(details.locator("select")).toHaveValue("hard");
  await page.locator("#account-modal-close").click();
  await page.getByTestId("guest-play").click();
  await expect(page.locator("#game-screen")).toHaveClass(/\bactive\b/);
  await expect.poll(() => page.evaluate(() => ({ difficulty: window.game?.difficulty, offline: window.game?.offlinePractice })))
    .toEqual({ difficulty: "hard", offline: true });
});


test("a private invitation is visible but never joins or signs in by itself", async ({ page }) => {
  await enterUnauthenticatedApp(page, { urlPath: "/index.html?room=ABCD&keep=1" });
  const card = page.locator("#shared-room-preview");
  await expect(card).toContainText("ABCD");
  await expect.poll(() => page.evaluate(() => window.game?.network?.isMultiplayer)).not.toBe(true);
  await page.getByTestId("shared-room-review").click();
  await expect(page.locator("#landing-google-login-btn")).toBeFocused();
  await expect(page.locator("#online-modal")).not.toHaveClass(/\bactive\b/);
  await page.getByTestId("shared-room-dismiss").click();
  await expect(card).toHaveCount(0);
  await expect(page.getByTestId("guest-play")).toBeFocused();
  const url = new URL(page.url());
  expect(url.searchParams.has("room")).toBe(false);
  expect(url.searchParams.get("keep")).toBe("1");
});

test("invalid invitation links show no join prompt", async ({ page }) => {
  await enterUnauthenticatedApp(page, { urlPath: "/index.html?room=I0O1" });
  await expect(page.getByTestId("shared-room-review")).toHaveCount(0);
});


test.describe("Android touch (Pixel 7 emulation)", () => {
  const { defaultBrowserType: _browserType, ...pixel7 } = devices["Pixel 7"];
  test.use(pixel7);

  test("guest can tap a legal tile and replay from match result", async ({ page }, testInfo) => {
    const stub = await enterUnauthenticatedApp(page);
    await page.getByTestId("guest-mode-telefon").tap();
    stub.recordRequests();
    await page.getByTestId("guest-play").tap();
    await playFirstLegalMove(page, { touch: true });
    await expect(page.locator("#board-container")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("android-practice-first-legal-move.png") });

    // Advance directly to the terminal fixture rather than making a full 365-point
    // match timing-dependent. The visible Replay button starts a fresh real match.
    const { previousSessionId, winnerName } = await page.evaluate(() => {
      const game = window.game;
      const winner = game.humanPlayerIndex === 0 ? 1 : 0;
      game.clearNextDealAdvanceTimeout();
      game.clearTurnTimers();
      game._turnCycleId += 1;
      game.gameActive = false;
      game.roundOver = true;
      game.matchOver = true;
      game.scores = game.playerNames.map((_, i) => i === winner ? game.ruleset.matchTarget : 0);
      game.roundWins = game.playerNames.map((_, i) => i === winner ? 1 : 0);
      game.showMatchResult();
      return { previousSessionId: game.currentMatchSessionId, winnerName: game.playerNames[winner] };
    });
    await expect(page.locator("#game-over-screen")).toHaveClass(/\bactive\b/);
    await expect(page.locator("#game-over-title")).toContainText(winnerName);
    await page.locator("#new-game-btn").tap();
    await expect.poll(() => page.evaluate((previousId) => {
      const game = window.game;
      return Boolean(game?.currentMatchSessionId && game.currentMatchSessionId !== previousId
        && game.offlinePractice && game.gameActive && !game.matchOver && !game.roundOver
        && game.hands.every((hand) => hand?.length));
    }, previousSessionId)).toBe(true);
    await expect(page.locator("#game-over-screen")).not.toHaveClass(/\bactive\b/);
    expect(stub.postBootRequests.filter((url) => /economy|presence|match|result|settle|reserve/i.test(url))).toEqual([]);
  });
});


for (const lang of ["az", "ru"]) {
  test(`320px large-text settings and rules stay readable in ${lang}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.addInitScript((value) => window.localStorage.setItem("domino-lang", value), lang);
    await enterUnauthenticatedApp(page);
    await page.addStyleTag({ content: "html { font-size:200%; }" });
    await page.locator("#account-btn").click();
    await page.locator("#practice-options summary").click();
    const picker = page.locator("#practice-difficulty");
    await expect(picker).toBeVisible();
    const bounds = await picker.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(321);
    await page.locator("#practice-rules-open").click();
    const rules = page.locator("#practice-rules-dialog");
    await expect(rules).toBeVisible();
    await expect(rules.locator("h2")).toBeFocused();
    expect(await rules.evaluate((dialog) => dialog.scrollTop)).toBe(0);
    await page.keyboard.press("Escape");
    await expect(page.locator("#practice-rules-open")).toBeFocused();
  });
}

test("practice score cue stays still when reduced motion is enabled", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await enterUnauthenticatedApp(page);
  await page.getByTestId("guest-mode-telefon").click();
  await page.getByTestId("guest-play").click();
  await expect(page.locator("#game-screen")).toHaveClass(/\bis-offline-practice\b/);
  const cue = await page.evaluate(() => {
    window.game.renderer.showScorePopup(10);
    const el = document.querySelector(".score-pop");
    const style = getComputedStyle(el);
    return { text: el.textContent, animation: style.animationName, background: style.backgroundColor };
  });
  expect(cue).toEqual({ text: "+10", animation: "practiceScoreCueStill", background: "rgb(23, 38, 44)" });
  await expect(page.locator(".score-pop")).toHaveCount(0);
});

test("guest music and effects are independent and shared with the pause menu", async ({ page }) => {
  await enterUnauthenticatedApp(page);
  const startAudio = page.locator("#account-settings-panel .audio-settings");
  await page.locator("#account-btn").click();
  await startAudio.locator("summary").click();
  const effects = startAudio.locator("[data-audio-pref='effects']");
  const music = startAudio.locator("[data-audio-pref='music']");
  await expect(effects).toBeChecked();
  await expect(music).not.toBeChecked();
  await music.check();
  await effects.uncheck();

  const values = { music: true, effects: false };
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("domino_audio_v3")))).toMatchObject(values);
  const pauseAudio = page.locator("#menu-screen .audio-settings");
  await expect(pauseAudio.locator("[data-audio-pref='music']")).toBeChecked();
  await expect(pauseAudio.locator("[data-audio-pref='effects']")).not.toBeChecked();

  await page.reload();
  await page.locator("#account-btn").click();
  await startAudio.locator("summary").click();
  await expect(music).toBeChecked();
  await expect(effects).not.toBeChecked();
});

for (const [mode, useKonva] of [["konva", true], ["dom", false]]) {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    test(`guest throw: ${mode}, ${reducedMotion}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      await enterUnauthenticatedApp(page, { urlPath: `/index.html?konvaBoard=${useKonva ? 1 : 0}` });
      await page.getByTestId("guest-play").click();
      await page.waitForFunction(() => window.game?.gameActive && window.game?.offlinePractice);
      const choice = await (await page.waitForFunction(() => {
        const g = window.game;
        if (g.currentPlayer !== g.humanPlayerIndex || g.isInputBlockedByStage() || g.turnInProgress) return null;
        const move = g.validMoves.find(({ tileIndex }) => {
          const tile = g.hands[g.humanPlayerIndex][tileIndex];
          if (g.board.isEmpty) return !g.openingRequiredTileId || tile.id === g.openingRequiredTileId;
          const count = g.board.openEnds.filter(({ value }) => tile.hasValue(value)).length;
          return count === 1 || (count > 1 && g.board.nodes.length === 1 && g.board.nodes[0].tile.isDouble);
        });
        if (!move) return null;
        return { tileIndex: move.tileIndex, tileId: String(g.hands[g.humanPlayerIndex][move.tileIndex].id) };
      })).jsonValue();

      await page.evaluate(({ tileId, useKonva }) => {
        const renderer = window.game.renderer;
        const results = { frames: [], done: false, sounds: 0 };
        window.__throwQA = results;
        const playSound = window.game.playSound.bind(window.game);
        window.game.playSound = (event) => {
          if (event === "place") results.sounds++;
          return playSound(event);
        };
        const started = performance.now();
        function sample() {
          const konva = renderer._konvaBoardRenderer;
          const group = konva?.tileGroupsById.get(tileId)?.group;
          const clone = document.querySelector("[data-tile-toss]");
          if (useKonva && group && konva.activeTileAnimations.has(tileId)) {
            results.frames.push({ x: group.x(), y: group.y(), visible: group.visible(), id: tileId, pending: renderer._pendingBoardTileTravel?.tileId ?? null });
          } else if (!useKonva && clone) {
            const box = clone.getBoundingClientRect();
            const style = getComputedStyle(clone);
            results.frames.push({
              x: box.x, y: box.y,
              visible: style.visibility === "visible" && Number(style.opacity) > 0,
              unique: !clone.hasAttribute("data-tile-id") && clone.getAttribute("aria-hidden") === "true"
            });
          }
          const placedByHuman = window.game.board.nodes.some((node) => String(node.tile.id) === tileId);
          if (!(performance.now() - started > 1500 || (placedByHuman && !window.game.turnInProgress))) {
            requestAnimationFrame(sample);
          } else {
            window.game.playSound = playSound;
            results.done = true;
          }
        }
        requestAnimationFrame(sample);
      }, { ...choice, useKonva });

      await page.locator(`#player-hand .playable[data-hand-index="${choice.tileIndex}"]`).click();
      const final = await (await page.waitForFunction(({ tileId, useKonva }) => {
        if (!window.__throwQA?.done) return null;
        const g = window.game;
        const r = g.renderer;
        const group = r._konvaBoardRenderer?.tileGroupsById.get(tileId)?.group;
        const face = r.getBoardTileElement(tileId);
        return {
          expectedRenderer: r.shouldUseKonvaBoard() === useKonva,
          count: g.board.nodes.filter((node) => String(node.tile.id) === tileId).length,
          revealed: useKonva ? group?.visible() : face && getComputedStyle(face).visibility === "visible",
          frames: window.__throwQA.frames,
          sounds: window.__throwQA.sounds,
        };
      }, { ...choice, useKonva })).jsonValue();
      expect(final).toMatchObject({ expectedRenderer: true, count: 1, revealed: true, sounds: 1 });
      if (reducedMotion === "reduce") {
        expect(final.frames).toEqual([]);
      } else {
        expect(final.frames.length).toBeGreaterThan(2);
        expect(final.frames.every((frame) => frame.visible), JSON.stringify(final.frames)).toBe(true);
        if (!useKonva) expect(final.frames.every((frame) => frame.unique)).toBe(true);
        expect(final.frames.some((frame) => frame.x !== final.frames[0].x || frame.y !== final.frames[0].y)).toBe(true);
      }
    });
  }
}

for (const useKonva of [true, false]) {
  test(`mocked online rejection clears active ${useKonva ? "Konva" : "DOM"} throw`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await enterUnauthenticatedApp(page, { urlPath: `/index.html?konvaBoard=${useKonva ? 1 : 0}` });
    await page.getByTestId("guest-play").click();
    await page.waitForFunction(() => window.game?.gameActive);
    const tileId = await page.evaluate(async () => {
      const { Tile } = await import("/js/model.js");
      const g = window.game;
      g.clearTurnTimers();
      g.clearRoundStage();
      g.clearNextDealAdvanceTimeout();
      clearTimeout(g._firstTurnTimeout);
      clearTimeout(g._aiTurnTimeout);
      g.network.isMultiplayer = true;
      g.canSendMultiplayerAction = () => true;
      g.currentPlayer = g.humanPlayerIndex;
      g.turnInProgress = false;
      g.roundOver = false;
      g.matchOver = false;
      g.board = new g.board.constructor();
      g.board.placeFirst(new Tile(6, 6));
      g.myHand = [new Tile(3, 6), new Tile(0, 0)];
      g.hands[g.humanPlayerIndex] = g.myHand;
      g.validMoves = [{ tileIndex: 0, openEndIndex: 0 }];
      g.renderState();
      if (!g.applyOptimisticOnlinePlay(0, 0, "qa-action")) throw Error("optimistic fixture was refused");
      return g.board.nodes.at(-1).tile.id;
    });
    const result = await (await page.waitForFunction(({ id, useKonva }) => {
      const g = window.game;
      const r = g.renderer;
      const active = () => useKonva ? r._konvaBoardRenderer?.activeTileAnimations.size ?? 0 : Number(!!r._activeTileTravel);
      if (!active()) return null;
      g.clearPendingOnlineAction({ rollback: true });
      return {
        boardCount: g.board.nodes.filter((node) => node.tile.id === id).length,
        restoredHandCount: g.myHand.filter((tile) => tile.id === id).length,
        clones: document.querySelectorAll("[data-tile-toss]").length,
        pending: r._pendingBoardTileTravel,
        active: active(),
      };
    }, { id: tileId, useKonva })).jsonValue();
    expect(result).toEqual({ boardCount: 0, restoredHandCount: 1, clones: 0, pending: null, active: 0 });
  });
}

test("a seventeen-tile hand on a small screen scrolls to both ends", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await enterUnauthenticatedApp(page);
  await page.getByTestId("guest-mode-101").click();
  await page.getByTestId("guest-play").click();
  await page.waitForFunction(() => window.game?.gameActive);
  await page.evaluate(async () => {
    const { Tile, createFullSet } = await import("/js/model.js");
    const g = window.game;
    clearTimeout(g._firstTurnTimeout);
    clearTimeout(g._aiTurnTimeout);
    g.clearTurnTimers();
    g.clearRoundStage();
    const hand = createFullSet().slice(0, 17).map((tile) => new Tile(tile.a, tile.b));
    g.onHandTileClick = (index) => { window.__lastHandTap = index; };
    g.renderer.renderHand(hand, hand.map((_, tileIndex) => ({ tileIndex })), -1, true);
    const tray = document.querySelector("#player-hand").parentElement;
    tray.scrollLeft = 0;
  });
  const first = page.locator('#player-hand [data-hand-index="0"]');
  const last = page.locator('#player-hand [data-hand-index="16"]');
  await first.click();
  await expect.poll(() => page.evaluate(() => window.__lastHandTap)).toBe(0);
  await last.click();
  await expect.poll(() => page.evaluate(() => window.__lastHandTap)).toBe(16);
  await first.click();
  await expect.poll(() => page.evaluate(() => window.__lastHandTap)).toBe(0);
});
