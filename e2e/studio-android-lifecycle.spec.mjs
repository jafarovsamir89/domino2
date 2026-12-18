import { devices, expect, test } from "@playwright/test";

const { defaultBrowserType, ...mobile } = devices["Pixel 7"];
test.use({ ...mobile, serviceWorkers: "block" });

async function boot(page) {
  const url = new URL(process.env.DOMINO_STUDIO_DEMO_URL);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("Run against an offline Studio preview on loopback");
  }
  await page.context().route("**/*", route => {
    const target = new URL(route.request().url());
    return target.origin === url.origin && !target.pathname.startsWith("/__studio/api/")
      ? route.continue()
      : route.abort("blockedbyclient");
  });
  await page.addInitScript(() => sessionStorage.setItem("dominoSplashShown", "1"));
  await page.goto(url.origin + "/index.html");
  await expect(page.getByTestId("guest-play")).toBeVisible();
}

test.beforeEach(() => {
  test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== "1", "offline Studio runtime QA");
});

for (const phase of ["deal", "round"]) {
  test(`cold resume continues a solo match saved at ${phase} end`, async ({ page }) => {
    await boot(page);
    await page.getByTestId("guest-mode-telefon").tap();
    await page.getByTestId("guest-play").tap();
    await expect(page.locator("#game-screen.active #player-hand .tile").first()).toBeVisible();
    const saved = await page.evaluate(phase => {
      const g = window.game;
      // Move the running match into its normal result pipeline before it auto-continues.
      if (phase === "round") g.endRound(g.humanPlayerIndex);
      else g.endDeal(g.humanPlayerIndex, false);
      const s = g.account.getStoredGameResumeState();
      return { id: s.sessionId, phase: s.roundOver ? "round" : !s.gameActive ? "deal" : "active",
        scores: s.scores, wins: s.roundWins, nextDeal: s.deal, round: s.matchRound };
    }, phase);
    expect(saved.phase).toBe(phase);
    await expect(page.locator("#round-end-screen")).toHaveClass(/active/);
    const url = page.url();
    const context = page.context();
    // Replace the document and its sessionStorage/timers; preserve only the origin's localStorage.
    await page.close();
    const relaunched = await context.newPage();
    await relaunched.goto(url);
    await expect(relaunched.locator("#resume-session-btn")).toBeVisible();
    await relaunched.locator("#resume-session-btn").tap();
    await expect(relaunched.locator("#game-screen.active #player-hand .tile").first()).toBeVisible();
    await expect.poll(() => relaunched.evaluate(() => {
      const g = window.game;
      return { active: g.gameActive, id: g.currentMatchSessionId, roundOver: g.roundOver,
        deal: g.deal, round: g.matchRound, scores: g.scores, wins: g.roundWins };
    })).toEqual({ active: true, id: saved.id, roundOver: false, round: saved.round,
      deal: phase === "round" ? 1 : saved.nextDeal, scores: phase === "round" ? [0, 0] : saved.scores,
      wins: saved.wins });
    await expect(relaunched.locator("#round-end-screen")).not.toHaveClass(/active/);
  });
}

test("explicit Studio tester reset removes the saved practice match", async ({ page }) => {
  await boot(page);
  await page.locator("#studio-tester-login").tap();
  await page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
  await page.getByTestId("guest-play").tap();
  await expect(page.locator("#game-screen.active #player-hand .tile").first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.game.account.getStoredGameResumeState()?.offlinePractice)).toBe(true);
  await page.reload();
  await expect(page.locator("#resume-session-btn")).toBeVisible();
  await page.locator("#account-btn").tap();
  await page.locator('[data-profile-tab="settings"]').tap();
  await page.locator("#studio-reset-data").tap();
  await page.locator("#studio-reset-confirm").tap();
  await expect(page.locator("#studio-tester-login")).toBeVisible();
  await expect(page.locator("#resume-session-btn")).toBeHidden();
  expect(await page.evaluate(() => window.game.account.getStoredGameResumeState())).toBeNull();
});

async function bootRecorder(page) {
  await page.addInitScript(() => {
    window.__recordingQA = { tracks: [], sent: [], defer: false };
    const qa = window.__recordingQA;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => Boolean(qa.hidden) });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => qa.hidden ? "hidden" : "visible" });
    window.__interruption = (hidden, type = "visibilitychange") => {
      qa.hidden = hidden;
      (type === "pagehide" ? window : document).dispatchEvent(new Event(type));
    };
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: () => {
        const track = new EventTarget();
        track.readyState = "live";
        track.stop = () => { track.readyState = "ended"; };
        qa.tracks.push(track);
        const stream = { getTracks: () => [track] };
        return qa.defer ? new Promise(resolve => { qa.grant = () => resolve(stream); })
          : Promise.resolve(stream);
      }
    });
    window.MediaRecorder = class {
      state = "inactive";
      mimeType = "audio/webm";
      start() { this.state = "recording"; }
      stop() {
        this.state = "inactive";
        queueMicrotask(() => {
          this.ondataavailable?.({ data: new Blob(["x".repeat(256)]) });
          this.onstop?.();
        });
      }
    };
  });
  await boot(page);
  await page.locator("#studio-tester-login").tap();
  await page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
  await page.locator("#open-social-btn").tap();
  await page.locator("#social-tab-friends-btn").tap();
  await page.locator("#social-friends-panel .friend-card").filter({ hasText: "Leyla" })
    .first().locator(".message-action-btn").tap();
  await expect(page.locator("#chat-voice-record-btn")).toBeVisible();
  await page.evaluate(() => {
    window.game.sendDirectMessageWithFallback = async (_, body) => {
      window.__recordingQA.sent.push(JSON.parse(body));
      return {};
    };
  });
}

test("backgrounding during DM recording stops the mic without sending; a new explicit send still works", async ({ page }) => {
  await bootRecorder(page);
  const voice = page.locator("#chat-voice-record-btn");
  const indicator = page.locator("#chat-voice-recording-status");
  await voice.tap();
  await expect(indicator).toBeVisible();
  await page.evaluate(() => window.__interruption(true));
  const interrupted = await page.evaluate(() => ({ recording: window.game._isRecordingVoice,
    mic: window.__recordingQA.tracks[0]?.readyState, sent: window.__recordingQA.sent.length,
    timer: Boolean(window.game._voiceTimerInterval) }));
  expect(interrupted).toEqual({ recording: false, mic: "ended", sent: 0, timer: false });
  await expect(indicator).toBeHidden();

  await page.evaluate(() => window.__interruption(false));
  await voice.tap();
  await expect(indicator).toBeVisible();
  // Simulate a device-side recorder stop, not a tap on the Send button.
  await page.evaluate(() => window.game._mediaRecorder.stop());
  await expect(indicator).toBeHidden();
  expect(await page.evaluate(() => window.__recordingQA.sent.length)).toBe(0);

  await voice.tap();
  await expect(indicator).toBeVisible();
  await voice.tap();
  await expect.poll(() => page.evaluate(() => window.__recordingQA.sent.length)).toBe(1);
  expect(await page.evaluate(() => window.__recordingQA.tracks.map(track => track.readyState))).toEqual(["ended", "ended", "ended"]);
});

test("a microphone grant arriving after pagehide is discarded even after return", async ({ page }) => {
  await bootRecorder(page);
  await page.evaluate(() => { window.__recordingQA.defer = true; });
  await page.locator("#chat-voice-record-btn").tap();
  await expect.poll(() => page.evaluate(() => typeof window.__recordingQA.grant)).toBe("function");
  await page.evaluate(() => {
    window.__interruption(true, "pagehide");
    window.__interruption(false);
    window.__recordingQA.grant();
  });
  await expect.poll(() => page.evaluate(() => window.__recordingQA.tracks[0]?.readyState)).toBe("ended");
  await expect(page.locator("#chat-voice-recording-status")).toBeHidden();
  expect(await page.evaluate(() => window.__recordingQA.sent)).toEqual([]);
});
