import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 320, height: 712 }, hasTouch: true, isMobile: true });

async function loadPractice(page, reduced) {
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== "1", "offline Studio preview only");
    const origin = new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    expect(origin.protocol).toBe("http:");
    expect(["localhost", "127.0.0.1", "[::1]"]).toContain(origin.hostname);
    await page.route("**/*", route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort());
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
    await page.addInitScript(() => {
        window.Capacitor = { getPlatform: () => "android" };
        sessionStorage.setItem("dominoSplashShown", "1");
    });
    await page.goto(origin.origin + "/index.html?konvaBoard=1");
    await page.getByTestId("guest-mode-telefon").tap();
    await page.getByTestId("guest-play").tap();
    await expect(page.locator("#game-screen.active #player-hand .tile").first()).toBeVisible();
}

const cueNames = events => events.filter(x => ["place", "popup", "score"].includes(x.name)).map(x => x.name);
async function placeBotMove(page, action) {
    if (action === "quit") page.once("dialog", dialog => dialog.accept());
    const expected = await page.evaluate(async action => {
        const { Tile } = await import("/js/model.js");
        const { Board } = await import("/js/board.js");
        const { AIPlayer } = await import("/js/ai.js");
        const g = window.game, board = new Board(), remaining = [];
        let seed = 5;
        const random = length => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % length; };
        for (let a = 0; a < 7; a++) for (let b = a; b < 7; b++) remaining.push(new Tile(a, b));
        board.placeFirst(remaining.splice(random(remaining.length), 1)[0]);
        while (board.nodes.length < 23) {
            const moves = board.getValidMoves(remaining), move = moves[random(moves.length)];
            board.placeTile(remaining.splice(move.tileIndex, 1)[0], move.openEndIndex);
        }
        const double = remaining.find(t => t.id === "1-1");
        const stuck = remaining.find(t => t !== double && !board.openEnds.some(e => t.hasValue(e.value)));
        if (!double || !stuck || board.getValidMoves([double, stuck]).length !== 1) throw Error("changed deterministic fixture");
        const human = remaining.filter(t => t !== double && t !== stuck);
        const moves = board.getValidMoves([double, stuck]), target = board.openEnds[moves[0].openEndIndex];
        g._turnCycleId++;
        g.clearNextDealAdvanceTimeout();
        g.clearTurnTimers();
        g.clearRoundStage();
        clearTimeout(g._firstTurnTimeout);
        clearTimeout(g._aiTurnTimeout);
        clearTimeout(g._turnAdvanceTimeout);
        Object.assign(g, { board, hands: [human, [double, stuck]], gameActive: true, roundOver: false, matchOver: false,
            selectedTileIndex: -1, openingRequiredTileId: "", lastMoveRevealPending: false,
            postMoveWindowActive: false, instantWinEnabled: false, turnInProgress: false,
            isTeamMode: false, currentPlayer: 1, boneyard: [], scores: [30, 45], ais: [new AIPlayer(1, "medium")] });
        const k = g.renderer._konvaBoardRenderer;
        board.nodes.forEach(n => k.animatedTileIds.add(n.tile.id));
        g.renderState();
        g.startTurnTimer();
        const run = window.__botCueRun = { events: [], finished: false, opened: false, activeAtBack: null, resumed: false };
        let gotBack = false;
        const back = () => {
            if (gotBack || action === "plain") return;
            gotBack = true;
            run.activeAtBack = k.activeTileAnimations.size;
            window.dispatchEvent(new Event("domino-android-back"));
            run.opened = document.getElementById("menu-screen").classList.contains("active");
            if (action === "resume") {
                window.dispatchEvent(new Event("domino-android-back"));
                run.resumed = !document.getElementById("menu-screen").classList.contains("active");
            }
            if (action === "quit") document.getElementById("menu-quit").click();
        };
        const sound = g.playSound.bind(g), feedback = g.showScoreFeedback.bind(g);
        const advance = g.advanceTurn.bind(g), travel = g.renderer.animateTileTravel.bind(g.renderer);
        g.playSound = name => { run.events.push({ name }); return sound(name); };
        g.showScoreFeedback = (...args) => { run.events.push({ name: "popup" }); return feedback(...args); };
        g.advanceTurn = (...args) => { run.events.push({ name: "handoff", scores: g.scores.slice() }); return advance(...args); };
        g.renderer.animateTileTravel = (...args) => {
            const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
            run.events.push({ name: "flight" });
            if (reduced) back(); // Reduced motion has no interval between reveal and contact.
            const effect = travel(...args);
            if (!reduced) back(); // The real Konva flight is now live; land/contact has not happened.
            return effect.finally(() => { run.finished = true; });
        };
        g.queueAITurnIfNeeded(0);
        return { node: target.nodeId, side: target.side, botRemaining: stuck.id, session: g.currentMatchSessionId };
    }, action);
    await page.waitForFunction(() => window.__botCueRun?.finished);
    if (action === "quit") await expect(page.getByTestId("guest-play")).toBeVisible();
    await page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))));
    const result = await page.evaluate(expected => {
        const g = window.game, b = g.board, i = b.nodes[expected.node]?.connections?.[expected.side];
        return { ...window.__botCueRun, count: b.nodes.length, played: b.nodes[i]?.tile.id,
            hand: g.hands[1].map(t => t.id), scores: g.scores, clockOwner: g.activeTurnPlayerIndexForTimer,
            active: g.gameActive, session: g.currentMatchSessionId };
    }, expected);
    return { expected, result };
}

for (const reduced of [false, true]) {
    test(`bot cue follows contact without holding the next timer (reduced=${reduced})`, async ({ page }) => {
        await loadPractice(page, reduced);
        const { expected, result } = await placeBotMove(page, "plain");
        expect(result).toMatchObject({ count: 24, played: "1-1", hand: [expected.botRemaining], scores: [30,50], clockOwner: 0, session: expected.session });
        expect(result.events.find(e => e.name === "handoff").scores).toEqual([30,50]);
        expect(result.events.map(e => e.name).indexOf("handoff")).toBeLessThan(result.events.map(e => e.name).indexOf("flight"));
        expect(cueNames(result.events)).toEqual(["place","popup","score"]);
    });

    for (const action of ["resume", "quit"]) {
        test(`Back then ${action} before bot contact suppresses stale effects (reduced=${reduced})`, async ({ page }) => {
            await loadPractice(page, reduced);
            const { expected, result } = await placeBotMove(page, action);
            expect(result).toMatchObject({ count: 24, played: "1-1", hand: [expected.botRemaining],
                scores: [30,50], opened: true, activeAtBack: reduced ? 0 : 1, active: action === "resume" });
            expect(result.events.find(e => e.name === "handoff").scores).toEqual([30,50]);
            expect(cueNames(result.events)).toEqual([]);
            if (action === "resume") expect(result).toMatchObject({ resumed: true, clockOwner: 0, session: expected.session });
        });
    }
}
