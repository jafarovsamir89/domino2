import { expect, test } from "@playwright/test";

const appOrigin = "http://127.0.0.1:4173";
const unavailableApi = `${appOrigin}/test-api`;

async function enterUnauthenticatedApp(page, { skipSplash = true } = {}) {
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

    // Stabilize the shuffled fixture. The remainder of the game is real code.
    let seed = 0x7e681d21;
    Math.random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
  }, { skipSplash, unavailableApi, appOrigin });

  await page.goto("/index.html");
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

test("guest can play a visible legal tile without signing in", async ({ page }) => {
  await enterUnauthenticatedApp(page);
  await page.getByTestId("guest-mode-telefon").click();
  await page.getByTestId("guest-play").click();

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
  await page.locator(`#player-hand .playable[data-hand-index="${selected.tileIndex}"]`).click();
  await expect.poll(() => page.evaluate(
    (tileId) => window.game?.board?.nodes?.filter(({ tile }) => String(tile.id) === tileId).length,
    selected.tileId
  )).toBe(1);
  await expect.poll(() => page.evaluate(
    (tileId) => window.game?.hands?.[window.game.humanPlayerIndex]?.some(({ id }) => String(id) === tileId),
    selected.tileId
  )).toBe(false);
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
    const c = await caches.open('domino-baku-v1');
    return Boolean(await c.match('/js/app.js?v=baku-1')) && Boolean(await c.match('/shared/domino-rulesets.cjs'));
  })).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await page.getByTestId('guest-mode-telefon').click();
  await page.getByTestId('guest-play').click();
  await expect(page.locator('#player-hand .tile').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.game?.offlinePractice)).toBe(true);
});
