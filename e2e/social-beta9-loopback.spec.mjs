import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const local = value => {
  const url = new URL(value);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") throw new Error("Loopback test only");
  return url;
};

async function fixture(browser, width = 390, socialSocket = true) {
  const web = local(process.env.DOMINO_LOOPBACK_WEB);
  const api = local(process.env.DOMINO_LOOPBACK_API);
  const game = local(process.env.DOMINO_LOOPBACK_GAME);
  const origins = new Set([web.origin, api.origin, game.origin]);
  let contexts = [];
  async function boot(who, withSocket = socialSocket) {
    const token = process.env[`DOMINO_SESSION_${who}`] || "";
    if (who !== "GUEST") expect(token).toBeTruthy();
    const ctx = await browser.newContext({ locale: "ru-RU", serviceWorkers: "block", viewport: { width, height: 844 },
      hasTouch: true, isMobile: true });
    contexts.push(ctx);
    await ctx.route("**/*", route => origins.has(new URL(route.request().url()).origin) ? route.continue() : route.abort());
    await ctx.addInitScript(({ web, api, game, token, withSocket }) => {
      if (location.origin !== web) return;
      window.DOMINO_SERVER_URL = game;
      window.DOMINO_PLATFORM_API_URL = api;
      window.DOMINO_ENDPOINTS = { API_BASE: api, GAME_HTTP_BASE: game, GAME_WS_URL: game.replace("http:", "ws:") };
      window.DOMINO_ENABLE_SOCIAL_SOCKET = withSocket;
      if (token) localStorage.setItem("dominoPlatformSessionToken", token);
      localStorage.setItem("domino-lang", "ru");
      sessionStorage.setItem("dominoSplashShown", "1");
    }, { web: web.origin, api: api.href, game: game.origin, token, withSocket });
    const page = await ctx.newPage();
    page.setDefaultTimeout(9500);
    await page.goto(web.href);
    if (token) {
      await expect.poll(() => page.evaluate(() => window.game?.hasAuthenticatedAccount())).toBe(true);
      if (withSocket) await expect.poll(() => page.evaluate(() => window.game?._socialSocket?.connected), { timeout: 12000 }).toBe(true);
    }
    return page;
  }
  async function request(who, path, body, method = body === undefined ? "GET" : "POST") {
    const r = await fetch(api.href + path, {
      redirect: "error", method,
      headers: { origin: web.origin, authorization: "Bearer " + process.env[`DOMINO_SESSION_${who}`], "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: r.status, body: await r.json() };
  }
  const peerId = async who => (await request(who, "/platform/game-token")).body.player.id;
  return { boot, request, peerId, close: () => Promise.all(contexts.map(c => c.close())) };
}
async function evidence(page, file) {
  const dir = process.env.DOMINO_QA_SOCIAL_CAPTURE;
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: join(dir, file), animations: "allow" });
}
async function openFriends(page) {
  await page.locator("#open-social-btn").click();
  await expect(page.locator("#social-center-modal")).toHaveClass(/active/);
}

test.describe("Real isolated social contract", () => {
  test.skip(process.env.DOMINO_LOOPBACK_ONLINE !== "1", "Requires qa-live/run-real-stack.sh, real sessions and Postgres");

  test("mobile search, cancel, decline, accept; DM, read receipts and reload", async ({ browser }) => {
    test.setTimeout(120_000);
    const f = await fixture(browser, 320);
    try {
      const a = await f.boot("A"), b = await f.boot("B");
      const idA = await f.peerId("A"), idB = await f.peerId("B");
      await openFriends(a); await openFriends(b);
      const searchA = a.locator("#social-center-modal #friends-search-input");
      const requestsA = a.locator("#social-center-modal #friends-requests-list");
      const requestsB = b.locator("#social-center-modal #friends-requests-list");
      const resultA = a.locator("#social-center-modal #friends-search-results");
      await searchA.fill("does-not-exist-social-qa");
      await expect(resultA.locator(".friend-card")).toHaveCount(0);
      await searchA.fill("QA Bravo");
      await expect(resultA).toContainText("QA Bravo");
      await evidence(a, "01-player-search-320.png");
      await resultA.locator(".add-btn").click();
      await expect(requestsA).toContainText("QA Bravo");
      await expect(requestsB).toContainText("QA Alpha");
      expect(await requestsB.locator(".decline-btn").evaluate(el => el.getBoundingClientRect().right <= innerWidth)).toBe(true);
      await evidence(b, "02-friend-request-320.png");
      await requestsA.locator(".cancel-btn").click();
      await expect(requestsB.locator(".request-card")).toHaveCount(0);
      await searchA.fill("#" + idB);
      await resultA.locator(".add-btn").click();
      await requestsB.locator(".decline-btn").click();
      await expect(requestsA.locator(".request-card")).toHaveCount(0);
      await expect(resultA.locator(".add-btn")).toBeVisible();
      await resultA.locator(".add-btn").click();
      await requestsB.locator(".accept-btn").click();
      const cardA = a.locator("#social-center-modal #friends-list .friend-card");
      const cardB = b.locator("#social-center-modal #friends-list .friend-card");
      await expect(cardA).toContainText("QA Bravo");
      await expect(cardB).toContainText("QA Alpha");
      await expect(cardA.locator(".friend-card-status")).toHaveClass(/is-online/);
      await evidence(a, "03-friends-320.png");
      await cardA.locator(".message-action-btn").click();
      await expect(a.locator("#social-chats-panel")).toBeVisible();
      const ia = a.locator("#account-message-input");
      await ia.fill("Привет, QA Bravo");
      await ia.press("Enter");
      await expect(a.locator("#account-messages-conversation-list")).toContainText("Привет, QA Bravo");
      await expect(a.locator(".message-checks.is-sent")).toHaveCount(1);
      await expect.poll(async () => (await f.request("B", "/social/summary")).body.chatUnreadCount).toBe(1);
      await expect(b.locator("#social-mail-unread-badge")).toHaveText("1");
      await cardB.locator(".message-action-btn").click();
      await expect(b.locator("#account-messages-conversation-list")).toContainText("Привет, QA Bravo");
      await expect.poll(async () => (await f.request("B", "/social/summary")).body.chatUnreadCount).toBe(0);
      await expect(a.locator(".message-checks.is-read")).toHaveCount(1);
      await evidence(a, "04-conversation-read-320.png");
      await evidence(b, "05-conversation-320.png");
      const ib = b.locator("#account-message-input");
      await ib.fill("Ответ QA Alpha");
      await ib.press("Enter");
      await expect(a.locator("#account-messages-conversation-list .message-text")).toHaveText(["Привет, QA Bravo", "Ответ QA Alpha"]);
      await expect(b.locator(".message-checks.is-read")).toHaveCount(1);
      await b.reload();
      await expect.poll(() => b.evaluate(() => window.game?.hasAuthenticatedAccount())).toBe(true);
      await openFriends(b);
      await cardB.locator(".message-action-btn").click();
      await expect(b.locator("#account-messages-conversation-list .message-text")).toHaveText(["Привет, QA Bravo", "Ответ QA Alpha"]);
      expect((await f.request("B", "/social/messages/" + idA)).body.items).toHaveLength(2);
      await a.locator("#account-message-input").fill("Личный черновик");
      await a.locator("#account-messages-back-btn").click();
      await expect(a.locator("#social-tab-friends-btn")).toHaveClass(/is-active/);
      await cardA.locator(".message-action-btn").click();
      await expect(a.locator("#account-message-input")).toHaveValue("");
      await a.locator("#chat-header-block-btn").click();
      await expect(a.locator("#account-message-input")).toBeDisabled();
      await expect(b.locator("#account-message-input")).toBeDisabled();
      await expect(a.locator("#account-messages-conversation-list")).not.toContainText("Привет, QA Bravo");
      expect((await f.request("B", "/social/messages/" + idA, { text: "QA blocked message" })).status).toBe(403);
      await expect(a.locator("#chat-header-block-btn")).toHaveAttribute("aria-label", /Разблокировать/);
      await a.locator("#chat-header-block-btn").click();
      await expect(a.locator("#account-message-input")).toBeEnabled();
      await expect(b.locator("#account-message-input")).toBeEnabled();
      await evidence(a, "06-conversation-unblocked-320.png");
    } finally { await f.close(); }
  });

  test("REST fallback accepts attached media, de-duplicates retries and retains the plain-text limit", async ({ browser }) => {
    const f = await fixture(browser);
    try {
      const idB = await f.peerId("B"), idA = await f.peerId("CATALOG");
      const longText = await f.request("CATALOG", "/social/messages/" + idB, { text: "x".repeat(501) });
      expect(longText.status).toBe(400);
      const a = await f.boot("CATALOG", false);
      const png = await a.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 160; canvas.height = 80;
        const g = canvas.getContext("2d");
        for (let y = 0; y < 20; y++) for (let x = 0; x < 40; x++) {
          g.fillStyle = `rgb(${(x*71+y*19)%255} ${(x*31+y*47)%255} ${(x*11+y*101)%255})`;
          g.fillRect(x*4, y*4, 4, 4);
        }
        return canvas.toDataURL();
      });
      expect(png.length).toBeGreaterThan(500);
      const text = JSON.stringify({ type: "image", data: png });
      const req = () => f.request("CATALOG", "/social/messages/" + idB, { text, clientMessageId: "qa-loopback-one-image" });
      const [first, repeat] = await Promise.all([req(), req()]);
      expect(first.status).toBe(201);
      expect(repeat.status).toBe(201);
      expect(repeat.body.item.id).toBe(first.body.item.id);
      const stored = (await f.request("B", "/social/messages/" + idA)).body.items;
      expect(stored.filter(x => x.text === text)).toHaveLength(1);
      const b = await f.boot("B");
      await openFriends(b);
      await b.locator("#social-tab-mail-btn").click();
      await b.locator("#social-inbox-list .inbox-card .friend-card-copy").filter({ hasText: "QA Catalog" }).click();
      const img = b.locator("#account-messages-conversation-list .chat-image-bubble img");
      await expect(img).toBeVisible();
      await expect.poll(() => img.evaluate(el => el.naturalWidth)).toBe(160);
      await evidence(b, "08-image-chat-rest.png");
    } finally { await f.close(); }
  });

  test("restores a queued text once after an offline send", async ({ browser }) => {
    const f = await fixture(browser);
    try {
      const idA = await f.peerId("A"), idB = await f.peerId("B");
      const friendship = (await f.request("A", "/social/friends/request", { playerId: idB })).body.item;
      if (friendship.status === "pending") await f.request("B", "/social/friends/" + friendship.id + "/accept", {});
      const a = await f.boot("A", false);
      await openFriends(a);
      const friend = a.locator("#social-center-modal #friends-list .friend-card").filter({ hasText: "QA Bravo" });
      await friend.locator(".message-action-btn").click();
      const input = a.locator("#account-message-input");
      const text = "Сообщение из офлайна для QA";
      const row = a.locator("#account-messages-conversation-list .message-row").filter({ hasText: text });
      const stored = async () => (await f.request("B", "/social/messages/" + idA)).body.items.filter(m => m.text === text);

      await a.context().setOffline(true);
      await expect.poll(() => a.evaluate(() => navigator.onLine)).toBe(false);
      await input.fill(text);
      await input.press("Enter");
      await expect(row.locator("[aria-label*=очереди]")).toBeVisible();
      expect(await stored()).toHaveLength(0);
      const queued = () => a.evaluate(id => localforage.getItem("chat_outbox_" + id), idA);
      expect(await queued()).toMatchObject([{ targetId: idB, text }]);
      // Deliberately reproduce a stale profile during an account switch: the
      // browser still shows Alpha, but the storage now contains Catalog's token.
      const tokenA = process.env.DOMINO_SESSION_A, tokenOther = process.env.DOMINO_SESSION_CATALOG;
      await a.evaluate(token => localStorage.setItem("dominoPlatformSessionToken", token), tokenOther);
      const observedPosts = [];
      a.on("request", request => {
        if (request.method() === "POST" && request.url().endsWith("/social/messages/" + idB)) observedPosts.push(request);
      });
      await a.context().setOffline(false);
      await a.evaluate(() => window.game.processOfflineOutbox());
      await expect.poll(() => a.evaluate(() => Boolean(window.game._processingOutbox))).toBe(false);
      expect(observedPosts).toHaveLength(0);
      expect(await queued()).toHaveLength(1);
      await a.evaluate(token => localStorage.setItem("dominoPlatformSessionToken", token), tokenA);
      await a.context().setOffline(true);
      await expect.poll(() => a.evaluate(() => navigator.onLine)).toBe(false);
      await a.context().setOffline(false);
      await expect.poll(async () => (await stored()).length, { timeout: 6000 }).toBe(1);
      await expect(row.locator(".message-checks.is-sent")).toBeVisible();
      // Another disconnect/recovery must neither resend the text nor duplicate its bubble.
      await a.context().setOffline(true);
      await a.context().setOffline(false);
      await a.reload();
      await expect.poll(() => a.evaluate(() => window.game?.hasAuthenticatedAccount())).toBe(true);
      await openFriends(a);
      await friend.locator(".message-action-btn").click();
      await expect(row).toHaveCount(1);
      expect(await stored()).toHaveLength(1);
    } finally { await f.close(); }
  });


  test("reuses the committed offline DM ID after a lost reply and sends the second text in order", async ({ browser }) => {
    const f = await fixture(browser);
    try {
      const idA = await f.peerId("A"), idB = await f.peerId("B");
      const friendship = (await f.request("A", "/social/friends/request", { playerId: idB })).body.item;
      if (friendship.status === "pending") await f.request("B", "/social/friends/" + friendship.id + "/accept", {});
      // REST only here: the fault is the HTTP acknowledgement, not a simulated database response.
      const a = await f.boot("A", false);
      await openFriends(a);
      await a.locator("#social-center-modal #friends-list .friend-card").filter({ hasText: "QA Bravo" })
        .locator(".message-action-btn").click();
      const input = a.locator("#account-message-input");
      const messages = ["Первый офлайн QA: ответ теряется", "Второй офлайн QA: ждёт первый"];
      const conversation = a.locator("#account-messages-conversation-list .message-text");
      const stored = async () => (await f.request("B", "/social/messages/" + idA)).body.items.filter(m => messages.includes(m.text));
      const queued = () => a.evaluate(id => localforage.getItem("chat_outbox_" + id), idA);
      const setOffline = async offline => {
        await a.context().setOffline(offline);
        await expect.poll(() => a.evaluate(() => navigator.onLine)).toBe(!offline);
      };

      await setOffline(true);
      for (const text of messages) {
        await input.fill(text);
        await input.press("Enter");
        const row = a.locator("#account-messages-conversation-list .message-row").filter({ hasText: text });
        await expect(row.locator("[aria-label*=очереди]")).toBeVisible();
      }
      const waiting = await queued();
      expect(waiting.map(({ text }) => text)).toEqual(messages);
      expect(waiting[0].tempId).not.toBe(waiting[1].tempId);
      expect(await stored()).toHaveLength(0);

      const attempts = [];
      await a.route(url => url.pathname === "/api/social/messages/" + idB, async route => {
        if (route.request().method() !== "POST") return route.fallback();
        const request = route.request().postDataJSON();
        const result = await route.fetch({ maxRetries: 0 });
        const { item, duplicate } = await result.json();
        attempts.push({ ...request, status: result.status(), id: item?.id, duplicate });
        if (attempts.length === 1) {
          // The real API has already committed to PostgreSQL and replied with
          // 201. The sender alone sees a dropped connection, not the response.
          await route.abort("connectionreset");
        } else {
          await route.fulfill({ response: result });
        }
      });
      await setOffline(false);
      await expect.poll(() => attempts.length).toBe(1);
      await expect.poll(() => a.evaluate(() => Boolean(window.game._processingOutbox))).toBe(false);
      const [created] = attempts;
      expect(created).toMatchObject({ text: messages[0], clientMessageId: waiting[0].tempId, status: 201, duplicate: false });
      expect(created.id).toBeTruthy();
      expect((await stored()).map(row => row.id)).toEqual([created.id]);
      expect((await queued()).map(item => item.tempId)).toEqual(waiting.map(item => item.tempId));

      await setOffline(true);
      await setOffline(false);
      await expect.poll(queued).toEqual([]);
      expect(attempts.map(({ text, clientMessageId, status, duplicate }) => ({ text, clientMessageId, status, duplicate }))).toEqual([
        { text: messages[0], clientMessageId: waiting[0].tempId, status: 201, duplicate: false },
        { text: messages[0], clientMessageId: waiting[0].tempId, status: 201, duplicate: true },
        { text: messages[1], clientMessageId: waiting[1].tempId, status: 201, duplicate: false }
      ]);
      expect(attempts[1].id).toBe(created.id);
      expect((await stored()).map(m => [m.id, m.text])).toEqual([[created.id, messages[0]], [attempts[2].id, messages[1]]]);
      await expect(conversation.filter({ hasText: /офлайн QA:/ })).toHaveText(messages);
      await expect(a.locator(".message-row").filter({ hasText: /офлайн QA:/ })
        .locator(".message-checks.is-sent")).toHaveCount(2);
      await expect(a.locator("#chat-delivery-status")).toBeHidden();
    } finally { await f.close(); }
  });

  test("a queued text rejected by a block never replays after unblocking", async ({ browser }) => {
    const f = await fixture(browser);
    try {
      const idA = await f.peerId("A"), idB = await f.peerId("B");
      const friendship = (await f.request("A", "/social/friends/request", { playerId: idB })).body.item;
      if (friendship.status === "pending") await f.request("B", "/social/friends/" + friendship.id + "/accept", {});
      const a = await f.boot("A", false), b = await f.boot("B");
      await openFriends(a);
      await openFriends(b);
      const card = (p, name) => p.locator("#social-center-modal #friends-list .friend-card").filter({ hasText:name });
      await card(a, "QA Bravo").locator(".message-action-btn").click();
      await card(b, "QA Alpha").locator(".message-action-btn").click();
      const text = "Отложенный QA текст, который блокируют";
      const input = a.locator("#account-message-input");
      await a.context().setOffline(true);
      await expect.poll(() => a.evaluate(() => navigator.onLine)).toBe(false);
      await input.fill(text);
      await input.press("Enter");
      const row = a.locator("#account-messages-conversation-list .message-row").filter({ hasText:text });
      await expect(row.locator("[aria-label*=очереди]")).toBeVisible();
      await b.locator("#chat-header-block-btn").click();
      await expect(b.locator("#account-message-input")).toBeDisabled();
      // The sender was disconnected during the block event; authoritative REST
      // rejection, not cached client state, decides whether to replay queued text.
      const attempt = a.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/social/messages/" + idB));
      await a.context().setOffline(false);
      expect((await attempt).status()).toBe(403);
      await expect.poll(() => a.evaluate(id => localforage.getItem("chat_outbox_" + id), idA)).toEqual([]);
      await expect(a.locator("#chat-delivery-status").filter({ hasText:/Сообщение не отправлено. Возможно, этот чат/ })).toBeVisible();
      await b.locator("#chat-header-block-btn").click();
      await expect(b.locator("#account-message-input")).toBeEnabled();
      await a.context().setOffline(true);
      await a.context().setOffline(false);
      await a.evaluate(() => window.game.processOfflineOutbox());
      const stored = (await f.request("B", "/social/messages/" + idA)).body.items;
      expect(stored.some(message => message.text === text)).toBe(false);
      // Removing the friend through the real Friends tab already works;
      // keep it covered on both participants rather than redesigning it.
      await b.locator("#account-messages-back-btn").click();
      await card(b, "QA Alpha").locator(".remove-action-btn").click();
      await expect(card(b, "QA Alpha")).toHaveCount(0);
      for (const [who, id] of [["A", idB], ["B", idA]]) {
        const list = (await f.request(who, "/social/friends")).body.accepted;
        expect(list.some(item => item.friend.id === id)).toBe(false);
      }
    } finally { await f.close(); }
  });

  test("accept a friend's room invitation through Mail and start on the same table", async ({ browser }) => {
    test.setTimeout(80_000);
    const f = await fixture(browser);
    try {
      const idB = await f.peerId("CATALOG");
      const linked = await f.request("A", "/social/friends/request", { playerId: idB });
      expect([200, 201]).toContain(linked.status);
      if (linked.body.item.status === "pending") await f.request("CATALOG", "/social/friends/" + linked.body.item.id + "/accept", {});
      const host = await f.boot("A"), guest = await f.boot("CATALOG");
      await guest.locator("#open-social-btn").click();
      await guest.locator("#social-tab-mail-btn").click();
      await host.locator("#open-online-group-btn").click();
      await host.locator("#open-online-modal-btn").click();
      await host.locator("#online-create-choice-btn").click();
      await host.locator("#player-name-online").fill("QA Alpha");
      await host.locator("#host-game-btn").click();
      await expect(host.locator("#room-code-display")).toHaveText(/^[A-Z2-9]{4,8}$/);
      await host.locator(".room-slot-invite-btn").first().click();
      await host.locator("#contextual-room-invite-list .contextual-room-invite-card-row")
        .filter({ hasText: "QA Catalog" }).locator(".contextual-room-invite-btn").click();
      const incoming = guest.locator("#social-invites-incoming-list .accept-invite-btn");
      await expect(incoming).toBeVisible();
      await evidence(guest, "09-incoming-room-invite.png");
      await incoming.click();
      for (const p of [host, guest]) await expect(p.locator("#game-screen")).toHaveClass(/\bactive\b/, { timeout: 20000 });
      const room = p => p.evaluate(() => window.game?.network?.room?.roomId || window.game?.network?.room?.id);
      const hostRoom = await room(host);
      expect(hostRoom).toBeTruthy();
      expect(await room(guest)).toBe(hostRoom);
      const left = (await f.request("A", "/social/friends")).body.accepted.find(row => row.friend.id === idB);
      expect((await f.request("A", "/social/friends/" + left.id + "/remove", {})).status).toBe(201);
      expect((await f.request("CATALOG", "/social/friends")).body.accepted).toHaveLength(0);
      await evidence(guest, "10-invite-game.png");
    } finally { await f.close(); }
  });

  test("guest sees account gate, never calls authenticated social API", async ({ browser }) => {
    const f = await fixture(browser);
    try {
      const g = await f.boot("GUEST");
      const calls = [];
      g.on("request", r => { if (r.url().includes("/api/social/")) calls.push(r.url()); });
      await expect(g.getByTestId("guest-play")).toBeVisible();
      await expect(g.locator("#open-social-btn")).toBeHidden();
      await expect(g.locator("#social-center-modal")).not.toHaveClass(/active/);
      expect(calls).toEqual([]);
      await evidence(g, "07-guest-gate.png");
    } finally { await f.close(); }
  });
});
