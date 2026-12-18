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

test("a cold return from Pause keeps the late Telefon board, turn and remaining time", async ({page})=>{
    await boot(page);
    await page.getByTestId("guest-mode-telefon").tap();
    await page.getByTestId("guest-play").tap();
    await expect(page.locator("#game-screen.active #player-hand .tile").first()).toBeVisible();
    await page.evaluate(async()=>{
        const g=window.game,{createFullSet}=await import("/js/model.js");
        g.playerCount=4;g.isTeamMode=true;
        await g.startNewGame({offlinePractice:true});
        g._turnCycleId++;
        g.clearTurnTimers();g.clearRoundStage();g.clearNextDealAdvanceTimeout();
        g.openingRequiredTileId="";
        const b=g.configureBoardForCurrentMode(new g.board.constructor()), pack=createFullSet();
        // One complete legal 2×2 deal, not a partial board disconnected from the racks.
        let seed=1;
        const next=n=>{seed=(Math.imul(seed,1664525)+1013904223)|0;return (seed>>>0)%n;};
        const hands=Array.from({length:4},()=>Array.from({length:7},()=>pack.splice(next(pack.length),1)[0]));
        if(g.ruleset.needsRedeal(hands)) throw Error("Invalid Telefon opening");
        const {player,tileIndex}=g.ruleset.determineFirstPlayer(hands);
        const first=hands[player].splice(tileIndex,1)[0];
        const scores=[0,0];
        b.placeFirst(first);scores[player%2]=g.ruleset.openingPlayScore(first,0);
        let pi=(player+1)%4;
        for(let turn=0;turn<32&&(pi!==0||b.nodes.length<20);turn++,pi=(pi+1)%4){
            const valid=b.getValidMoves(hands[pi]);
            if(!valid.length){
                if(b.isBlocked(hands,pack)) throw Error("Fixture blocked before the saved turn");
                continue;
            }
            const move=valid[next(valid.length)];
            b.placeTile(hands[pi].splice(move.tileIndex,1)[0],move.openEndIndex);
            scores[pi%2]+=g.ruleset.scoreDuringPlay(b);
            if(!hands[pi].length)throw Error("Fixture ended before the saved turn");
        }
        if(pi!==0||b.nodes.length!==20)throw Error("Fixture missed the late human turn");
        g.board=b;g.hands=hands;g.boneyard=pack;g.currentPlayer=pi;g.teamScores=scores;
        g.renderState();
        g.startTurnTimer(g.getSyncedNow()+4000);
    });
    const state=entry=>entry.evaluate(()=>{
        const g=window.game;
        return {id:g.currentMatchSessionId,mode:g.mode,active:g.gameActive,roundOver:g.roundOver,
            board:g.board.toJSON(),hands:g.hands.map(h=>h.map(t=>t.id)), score:g.teamScores.slice(),
            player:g.currentPlayer,deal:g.deal,round:g.matchRound};
    });
    const saved=await state(page);
    expect(saved).toMatchObject({mode:"telefon",active:true,roundOver:false,
        hands:[["2-6","4-4"],["1-4","0-3"],["2-2","3-6"],["6-6","2-4"]],score:[15,15],player:0});
    expect(saved.board.nodes).toHaveLength(20);
    const initialDeadline=await page.evaluate(()=>window.game.turnDeadlineAt);
    const menu=page.locator("#menu-btn");
    await expect(menu).toHaveAttribute("aria-label","Pause");
    await menu.tap();
    const menuResume=page.locator("#menu-resume");
    await expect(menuResume).toBeVisible();
    // Destroy this document with a real contact still down on its Resume button.
    const r=await menuResume.boundingBox();
    const context=page.context();
    const touch=await context.newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:r.x+r.width/2,y:r.y+r.height/2}]});
    await page.close();
    const relaunched=await context.newPage();
    await boot(relaunched);
    const resume=relaunched.locator("#resume-session-btn");
    await expect(resume).toBeVisible();
    // More time passes than was left before pausing. Only the durable snapshot survives.
    await relaunched.waitForTimeout(Math.max(0,initialDeadline-Date.now())+150);
    await expect(relaunched.locator("#game-screen")).not.toHaveClass(/\bactive\b/);
    expect(await relaunched.evaluate(()=>window.game.account.getStoredGameResumeState()?.sessionId)).toBe(saved.id);
    await resume.tap();
    await expect(relaunched.locator("#game-screen.active")).toBeVisible();
    await relaunched.waitForTimeout(300); // lets a stale zero-delay timeout run, if one was armed
    expect(await state(relaunched)).toEqual(saved);
    const timeLeft=await relaunched.evaluate(()=>{
        const g=window.game;return g.turnDeadlineAt-g.getSyncedNow();
    });
    expect(timeLeft).toBeGreaterThan(1500);
    expect(timeLeft).toBeLessThan(4000);
    await expect(relaunched.locator("#round-end-screen.active")).toHaveCount(0);
});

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
