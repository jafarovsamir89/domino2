import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";


const enabled = process.env.DOMINO_LOOPBACK_ONLINE === "1";
async function saveEvidence(page, filename) {
  const dir = process.env.DOMINO_QA_CAPTURE_DIR;
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: join(dir, filename), animations: "allow" });
}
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
    const ctx = await browser.newContext({ serviceWorkers: "block", locale: "ru-RU", viewport: { width: 390, height: 844 } });
    contexts.push(ctx);
    await ctx.route("**/*", route => origins.has(new URL(route.request().url()).origin)
      ? route.continue() : route.abort("blockedbyclient"));
    await ctx.addInitScript(({ api, game, ws, session, web }) => {
      if (window.location.origin !== web) return;
      window.DOMINO_SERVER_URL = game;
      window.DOMINO_PLATFORM_API_URL = api;
      window.DOMINO_ENDPOINTS = { API_BASE: api, GAME_HTTP_BASE: game, GAME_WS_URL: ws };
      localStorage.setItem("dominoPlatformSessionToken", session);
      localStorage.setItem("domino-lang", "ru");
      // Observe native decoding/playback of the packaged cues without substituting test audio.
      const samples = new Map(), decoded = new WeakMap(), sig = bytes => {
        const v = new Uint8Array(bytes);
        const start = Math.min(2048, Math.max(0, v.length - 12));
        return v.length + ":" + Array.from(v.subarray(start, start + 12)).join(",");
      };
      const arrayBuffer = Response.prototype.arrayBuffer;
      Response.prototype.arrayBuffer = async function() {
        const bytes = await arrayBuffer.call(this);
        const which = this.url.match(/\/assets\/sounds\/reactions\/(wow|laugh)\.mp3$/)?.[1];
        if (which) samples.set(sig(bytes), which);
        return bytes;
      };
      const decode = AudioContext.prototype.decodeAudioData;
      AudioContext.prototype.decodeAudioData = function(bytes, ...args) {
        const which = samples.get(sig(bytes));
        const result = decode.call(this, bytes, ...args);
        if (which) result.then(buffer => decoded.set(buffer, which), () => {});
        return result;
      };
      window.qaReactionPlayback = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function(...args) {
        const which = decoded.get(this.buffer);
        if (which) window.qaReactionPlayback.push(which);
        return start.apply(this, args);
      };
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
    return { p, id, trace, playerId: account.player?.id };
  };
  const players = [];
  try {
    players.push(await boot(sessions[0]), await boot(sessions[1]));
    expect(players[0].id).not.toBe(players[1].id);
    console.log("Loopback browser: both authenticated");
    const [host, guest] = players.map(v => v.p);
    if (process.env.DOMINO_LOOPBACK_COSMETICS === "1") {
      const token = process.env.DOMINO_SESSION_CATALOG;
      if (!token || !players[0].playerId) throw Error("Missing disposable catalog fixture");
      const grant = await fetch(api.href + "/admin/economy/wallets/" + players[0].playerId + "/grant", {
        method: "POST", redirect: "error", headers: { origin: web.origin, authorization: "Bearer " + token,
          "content-type": "application/json" }, body: JSON.stringify({ amount: 2500, reason: "qa-beta6-browser-virtual-only" })
      });
      expect(grant.ok).toBe(true);
      await host.locator("#start-cosmetics-shop-btn").click();
      await expect(host.locator("#cosmetics-shop-modal")).toHaveClass(/active/);
      const emerald = host.locator('#cosmetics-shop-modal [data-skin-key="table_skin_03"]');
      await expect(emerald.locator(".table-skin-preview")).toHaveCSS("background-image", /table_skin_03/);
      await emerald.locator(".table-skin-action").click();
      await host.locator("#cosmetic-fitting-confirm").click();
      await expect(emerald).toHaveClass(/is-owned/);
      await emerald.locator(".table-skin-action").click();
      await expect(emerald).toHaveClass(/is-selected/);
      await expect(host.locator("#game-screen")).toHaveAttribute("style", /table_skin_03/);
      await host.locator('#cosmetics-shop-categories [data-cosmetic-category="tile"]').click();
      const onyx = host.locator('#cosmetics-shop-modal [data-skin-key="tiles_onyx"]');
      const ocean = host.locator('#cosmetics-shop-modal [data-skin-key="tiles_ocean"]');
      await expect(onyx.locator(".tile").first()).toBeVisible();
      await expect(ocean.locator(".tile").first()).toBeVisible();
      const gradient = el => el.locator(".tile").first().evaluate(tile => getComputedStyle(tile).backgroundImage);
      expect(await gradient(onyx)).not.toEqual(await gradient(ocean));
      await onyx.locator(".table-skin-action").click();
      await host.locator("#cosmetic-fitting-confirm").click();
      await expect(onyx).toHaveClass(/is-owned/);
      await expect(host.locator("html")).not.toHaveAttribute("data-domino-tile-skin", "tiles_onyx");
      await onyx.locator(".table-skin-action").click();
      await expect(host.locator("html")).toHaveAttribute("data-domino-tile-skin", "tiles_onyx");
      await expect(guest.locator("html")).not.toHaveAttribute("data-domino-tile-skin", "tiles_onyx");
      await expect(host.locator("#cosmetics-shop-status")).toHaveText("Набор костей применён");
      await saveEvidence(host, "domino-beta6-tile-shop.png");
      await host.locator("#cosmetics-shop-modal-close").click();
      console.log("Loopback browser: shop balance, table and tile purchases and independent equip");
    }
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
    if (process.env.DOMINO_LOOPBACK_COSMETICS === "1") {
      // The room opens only after real clicks in both clients, unlocking their WebAudio mixers.
      const send = async (p, id) => {
        await p.locator("#sound-reaction-btn").click();
        await p.locator('[data-sound-reaction="' + id + '"]').click();
      };
      await send(host, "wow");
      await expect(guest.locator("#sound-reaction-status")).toHaveText(/Соперник.*Вау/);
      await expect.poll(() => guest.evaluate(() => window.qaReactionPlayback)).toContain("wow");
      await saveEvidence(guest, "domino-beta6-sound-reaction.png");
      expect(await host.evaluate(() => window.qaReactionPlayback)).not.toContain("wow");
      await send(guest, "laugh");
      await expect(host.locator("#sound-reaction-status")).toHaveText(/Соперник.*Ха-ха/);
      await expect.poll(() => host.evaluate(() => window.qaReactionPlayback)).toContain("laugh");
      await guest.locator("#menu-btn").click();
      await guest.locator("#menu-screen .audio-settings summary").click();
      const mute = guest.locator("#sound-reaction-enabled");
      await mute.uncheck();
      await expect(guest.locator("#start-sound-reaction-enabled")).not.toBeChecked();
      await guest.locator("#menu-resume").click();
      await send(host, "laugh");
      await expect(guest.locator("#sound-reaction-status")).toHaveText(/Соперник.*Ха-ха/);
      expect(await guest.evaluate(() => window.qaReactionPlayback)).toEqual(["wow"]);
      console.log("Loopback browser: real decoded Wow and Laugh received; in-game mute keeps text but prevents play");
      const hostWallet = async () => {
        const r = await fetch(api.href + "/economy/me/wallet", {
          redirect: "error", headers: { origin: web.origin, authorization: "Bearer " + sessions[0] }
        });
        expect(r.ok).toBe(true);
        return (await r.json()).wallet.balance;
      };
      const priorWallet = await hostWallet();
      const giftCatalog = await fetch(api.href + "/social/gifts/catalog", {
        redirect: "error", headers: { origin: web.origin, authorization: "Bearer " + sessions[0] }
      });
      expect(giftCatalog.ok).toBe(true);
      const giftCost = (await giftCatalog.json()).items.find(item => item.key === "gift_001")?.coinCost;
      expect(giftCost).toBeGreaterThan(0);
      await host.locator("#gift-btn").click();
      await host.getByRole("button", { name: "Выбрать подарок" }).first().click();
      const tea = host.locator('#gift-picker [data-gift-key="gift_001"]');
      await expect(tea).toBeEnabled();
      await tea.click();
      await expect(host.locator("#gift-confirm-send")).toBeEnabled();
      expect(await hostWallet()).toBe(priorWallet);
      const sendConfirmed = host.waitForResponse(r => r.url() === api.href + "/social/gifts/send" && r.ok());
      await host.locator("#gift-confirm-send").click();
      const receipt = await (await sendConfirmed).json();
      expect(receipt.ok).toBe(true);
      const notice = guest.locator(".gift-room-notice");
      await expect(notice.locator('.gift-art-object')).toBeVisible();
      expect(await notice.evaluate(el => [el, ...el.querySelectorAll("*")]
        .every(node => getComputedStyle(node).animationName === "none" &&
          getComputedStyle(node).transitionDuration.split(",").every(duration => parseFloat(duration) === 0)))).toBe(true);
      expect(await hostWallet()).toBe(priorWallet - giftCost);
      await guest.reload({ waitUntil: "domcontentloaded" });
      await guest.locator("#open-social-btn").click();
      const inbox = guest.locator('#social-tab-mail-btn');
      if (await inbox.isVisible()) await inbox.click();
      await guest.locator("#social-inbox-list").getByRole("button", { name: "Открыть подарок" }).first().click();
      const opened = guest.locator("#gift-opening");
      await expect(opened).toBeVisible();
      await expect(opened.locator('.gift-art-object')).toHaveJSProperty("complete", true);
      await expect.poll(() => opened.locator('.gift-art-object').evaluate(el => el.naturalWidth)).toBeGreaterThan(0);
      await saveEvidence(guest, "domino-beta6-gift-opening.png");
      await guest.locator("#gift-opening-close").click();
      await expect(guest.locator("#account-gifts-list .gift-inventory-card")).toHaveCount(1);
      console.log("Loopback browser: real gift debited only after confirm, shown without animation for peer, opened from inbox and in vault");

    }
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
