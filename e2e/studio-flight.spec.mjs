import { expect, test } from "@playwright/test";

async function openPractice(page, { konva = true, reduced = false } = {}) {
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== "1", "generated offline Studio bundle only");
    const origin = new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    expect(["localhost", "127.0.0.1", "[::1]"]).toContain(origin.hostname);
    await page.route("**/*", r => new URL(r.request().url()).origin === origin.origin ? r.continue() : r.abort());
    await page.addInitScript(() => {
        sessionStorage.setItem("dominoSplashShown", "1");
        localStorage.setItem("domino-lang", "az");
    });
    await page.setViewportSize({ width: 390, height: 867 });
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
    await page.goto(origin.origin + "/index.html?konvaBoard=" + Number(konva));
    await page.getByTestId("guest-play").click();
    await expect(page.locator("#player-hand .tile").first()).toBeVisible();
    await page.evaluate(async () => {
        const { Tile } = await import("/js/model.js");
        const g = window.game;
        ++g._turnCycleId;
        clearTimeout(g._firstTurnTimeout); clearTimeout(g._aiTurnTimeout);
        g.clearTurnTimers(); g.clearRoundStage(); g.clearNextDealAdvanceTimeout();
        Object.assign(g, { currentPlayer: g.humanPlayerIndex, ais: [], turnInProgress: false,
            postMoveWindowActive: false, lastMoveRevealPending: false, openingRequiredTileId: "",
            selectedTileIndex: -1, board: new g.board.constructor(), boneyard: [], scores: [0, 0] });
        g.board.placeFirst(new Tile(2,3));
        g.hands[g.humanPlayerIndex] = [new Tile(2,2), new Tile(3,3), new Tile(1,6)];
        g.hands[1-g.humanPlayerIndex] = [new Tile(2,6), new Tile(1,3)];
        g.renderState();
        const r = g.renderer, info = window.__flight = { events: [], frames: [], measure: false, distances: [] };
        const event = (type, key) => info.events.push({ type, key, t: performance.now() });
        const travel = r.animateTileTravel.bind(r);
        r.animateTileTravel = (id, opts) => {
            event("flight", id);
            return travel(id, opts).then(() => event("end", id));
        };
        const sound = g.playSound.bind(g);
        g.playSound = name => {
            event("sound", name);
            if (name === "place" || name === "gosha") {
                const k = r._konvaBoardRenderer;
                if (k) {
                    for (const id of k.activeTileAnimations.keys()) {
                        const group = k.tileGroupsById.get(id).group;
                        const p = group.getAbsolutePosition(), dest = k.tileRects.get(id);
                        info.distances.push([id, Math.hypot(p.x-dest.centerX, p.y-dest.centerY)]);
                    }
                }
            }
            return sound(name);
        };
        const score = g.showScoreFeedback.bind(g);
        g.showScoreFeedback = (n, options) => { event("score", n); return score(n, options); };
        function tick(t) {
            if (info.measure) {
                const k = r._konvaBoardRenderer;
                info.frames.push({ t, active: k ? k.activeTileAnimations.size : document.querySelectorAll("[data-tile-toss]").length });
            }
            requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
    });
}

for (const konva of [true, false]) for (const reduced of [false, true]) {
    test(`Qoşa: both flights; one contact and score (Konva=${konva}, reduced=${reduced})`, async ({ page }) => {
        await openPractice(page, { konva, reduced });
        await page.evaluate(() => window.__flight.measure = true);
        await page.locator("#gosha-btn").click();
        await page.waitForFunction(() => window.__flight.events.some(e => e.type === "score"));
        const result = await page.evaluate(() => ({ ...window.__flight, count: window.game.board.nodes.length,
            points: window.game.scores[window.game.humanPlayerIndex] }));
        expect(result.count).toBe(3);
        expect(result.points).toBe(10);
        expect(result.events.filter(e => e.type === "flight").map(e => e.key)).toEqual(["2-2","3-3"]);
        expect(result.events.filter(e => e.type === "score").map(e => e.key)).toEqual([10]);
        const sounds = result.events.filter(e => e.type === "sound");
        expect(sounds.map(e => e.key)).toEqual(["gosha"]);
        expect(result.events.find(e => e.type === "score").t).toBeGreaterThanOrEqual(sounds[0].t);
        if (reduced) expect(result.frames.every(f => f.active === 0)).toBe(true);
        else {
            expect(result.frames.some(f => f.active === 2)).toBe(true);
            expect(sounds[0].t - result.events.find(e => e.type === "flight").t).toBeGreaterThan(130);
            if (konva) expect(result.distances.find(([id]) => id === "3-3")[1]).toBeLessThanOrEqual(2);
        }
    });
}

test("replaying a confirmed network Qoşa yields two trajectories, one sound and one score", async ({ page }) => {
    await openPractice(page);
    const r = await page.evaluate(async () => {
        const g = window.game, info = window.__flight;
        g.network.isMultiplayer = true;
        const [left,right] = g.board.openEnds;
        const payload = { action: "gosha", actorIndex: 1 - g.humanPlayerIndex,
            currentPlayerIndex: g.humanPlayerIndex, matchRound: 1, deal: 1, turnVersion: 2,
            gameActive: true, scoreDelta: 10, scoreSource: "table", teamScores: [0,0],
            playerStats: [], boardDelta: { kind: "gosha", placements: [left,right].map(end => ({
                tile: { a: end.value, b: end.value }, nodeId: end.nodeId, side: end.side })) }};
        g.onNetworkGameDelta(payload);
        g.onNetworkGameDelta(payload);
        await g.getBoardAnimationPromise();
        await new Promise(resolve => setTimeout(resolve, 10));
        g.onNetworkGameDelta(payload);
        g.network.isMultiplayer = false;
        return { events: info.events, count: g.board.nodes.length };
    });
    expect(r.count).toBe(3);
    expect(r.events.filter(e=>e.type==="flight").map(e=>e.key)).toEqual(["2-2","3-3"]);
    expect(r.events.filter(e=>e.type==="score").map(e=>e.key)).toEqual([10]);
    expect(r.events.filter(e=>e.type==="sound").map(e=>e.key)).toEqual(["gosha"]);
});

for (const konva of [true, false]) {
    test(`full snapshot supersedes in-flight and buffered Qoşa without replay (Konva=${konva})`, async ({ page }) => {
        await openPractice(page,{konva});
        const result = await page.evaluate(async ()=>{
            const g = window.game, trace = window.__flight;
            g.network.isMultiplayer = true; g.network.room = { sessionId:"a" };
            const payload = { action:"gosha", actorIndex:1, currentPlayerIndex:0, matchRound:1, deal:1, turnVersion:8,
                gameActive:true, scoreDelta:10, scoreSource:"table", playerStats:[],
                boardDelta:{kind:"gosha",placements:g.board.openEnds.map(e=>({tile:{a:e.value,b:e.value},nodeId:e.nodeId,side:e.side}))} };
            g.onNetworkGameDelta(payload);
            const state={playerOrder:["a","b"],players:[{sessionId:"a",name:"A",score:0,handCount:2},
                {sessionId:"b",name:"B",score:10,handCount:1}],playerCount:2,matchRound:1,deal:1,turnVersion:8,
                gameMode:"telefon",gameActive:true,isTeamMode:false,board:g.board.toJSON(),selfHand:[{a:1,b:6},{a:0,b:0}],
                turnInfo:{validMoves:[],goshaCombo:null}};
            // A replacement socket has no receipts. The full snapshot itself
            // must fence a buffered delta already present in that snapshot.
            g.network.room={sessionId:"a-new"};
            g.onNetworkFullState(state);g.onNetworkGameDelta(payload);
            await new Promise(ok=>setTimeout(ok,350));
            const r=g.renderer;
            return {tiles:g.board.nodes.map(n=>n.tile.id),scores:g.scores.slice(),sound:trace.events.filter(e=>e.type==="sound"),
                pop:trace.events.filter(e=>e.type==="score").length,pending:r._batchTileTravels.size,
                active: r._konvaBoardRenderer?.activeTileAnimations.size ?? r._activeDomTravels.size,
                visible:g.board.nodes.every(({tile})=>r.shouldUseKonvaBoard()?r._konvaBoardRenderer.tileGroupsById.get(tile.id).group.visible()
                    : getComputedStyle(r.getBoardTileElement(tile.id)).visibility!=="hidden")};
        });
        expect(result).toEqual({tiles:["2-3","2-2","3-3"],scores:[0,10],sound:[],pop:0,pending:0,active:0,visible:true});
    });
}

test("cold resume during local Qoşa handoff does not grant a second turn or duplicate score", async ({ page })=>{
    await openPractice(page);
    const snapshot=await page.evaluate(()=>{
        const g=window.game;
        // Act on the very same button, then capture on this stack before RAF;
        // the on-device equivalent is WebView recreation during the toss.
        document.querySelector("#gosha-btn").click();
        return g.account.getStoredGameResumeState();
    });
    expect(snapshot.pendingComboHandoff.tileIds).toEqual(["2-2","3-3"]);
    await page.reload();
    const state=await page.evaluate(async snapshot=>{
        const g=window.game;
        const cues=[];g.playSound=(name)=>cues.push(name);
        const ok=g.restoreSoloSnapshot(snapshot);
        return {ok,actor:g.currentPlayer,nodes:g.board.nodes.length,score:g.scores[snapshot.humanPlayerIndex],
            duplicatedCues:cues.filter(n=>["place","gosha","score"].includes(n)),pending:g.buildGameResumeSnapshot().pendingComboHandoff ?? null};
    },snapshot);
    expect(state).toEqual({ok:true,actor:1-snapshot.humanPlayerIndex,nodes:3,score:10,duplicatedCues:[],pending:null});
});

for (const outcome of ["reject", "confirm-before-contact", "confirm-after-contact"]) {
    test(`optimistic play: ${outcome} gates the single contact cue`, async ({ page }) => {
        await openPractice(page);
        const tileId = await page.evaluate(() => {
            const g=window.game;
            g.myHand = g.hands[g.humanPlayerIndex];
            g.network.isMultiplayer = true;
            g.canSendMultiplayerAction = () => true; // isolate transport; do not open a socket
            g.network.sendPlay=()=>true;
            g.validMoves = g.board.getValidMoves(g.myHand);
            g.renderState();
            return g.myHand[0].id;
        });
        await page.locator('#player-hand .tile[data-hand-index="0"]').click();
        await page.waitForFunction(() => window.game.pendingOnlineAction?.type === "play");
        if (outcome === "confirm-after-contact") {
            await page.waitForFunction(() => window.__flight.events.some(e=>e.type==="end"));
            expect(await page.evaluate(()=>window.__flight.events.filter(e=>e.type==="sound" && e.key==="place"))).toEqual([]);
        }
        const r = await page.evaluate(async ({ outcome, tileId })=> {
            const g=window.game, id=g.pendingOnlineAction.actionId;
            if(outcome==="reject") {
                g.onNetworkActionAck({ actionId:id, accepted:false, reason:"stale_turn" });
            } else {
                const delta={ action:"play",actorIndex:g.humanPlayerIndex,currentPlayerIndex:1-g.humanPlayerIndex,
                    gameActive:true,matchRound:1,deal:1,turnVersion:55,boneyardCount:0,
                    boardDelta:{kind:"play",tile:{a:2,b:2,id:tileId},openEndIndex:0},playerStats:[] };
                g.onNetworkGameDelta(delta);g.onNetworkGameDelta(delta);
                g.onNetworkActionAck({ actionId:id,accepted:true });
            }
            await g.getBoardAnimationPromise();
            await new Promise(resolve => setTimeout(resolve,100));
            g.network.isMultiplayer=false;
            return { board:g.board.nodes.map(n=>n.tile.id), hand:g.hands[g.humanPlayerIndex].map(t=>t.id),
                cues:window.__flight.events.filter(e=>e.type==="sound" && e.key==="place").length };
        }, {outcome,tileId});
        expect(r.cues).toBe(outcome==="reject" ? 0 : 1);
        expect(r.board.filter(id=>id===tileId)).toHaveLength(outcome==="reject" ? 0 : 1);
        expect(r.hand.includes(tileId)).toBe(outcome==="reject");
    });
}

test.describe("late chain benchmark", () => {
if (process.env.DOMINO_MOTION_ANDROID_PROFILE === "1") {
    test.use({userAgent:"Mozilla/5.0 (Linux; Android 13; QA) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36",hasTouch:true,isMobile:true,deviceScaleFactor:2.5});
}
test("23→24 stone throw: exact contact, static layer stays idle, report frame intervals", async ({ page, browser }, testInfo) => {
    await openPractice(page);
    const runs = [];
    for (let run = 0; run < 7; ++run) {
        const played = await page.evaluate(async () => {
            const g = window.game, { Tile } = await import("/js/model.js");
            const info = window.__flight; info.events=[]; info.frames=[]; info.distances=[]; info.measure=false;
            g.clearTurnTimers(); g.clearRoundStage(); clearTimeout(g._firstTurnTimeout); clearTimeout(g._turnAdvanceTimeout);
            g.currentPlayer=g.humanPlayerIndex; g.turnInProgress=false; g.postMoveWindowActive=false;
            g.gameActive=true; g.roundOver=false; g.matchOver=false; g.selectedTileIndex=-1; g.lastMoveRevealPending=false;
            g.board = new g.board.constructor(); let pack;
            for (let seed=1; seed<500; ++seed) {
                let n=seed; const rand=len=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n%len;};
                const board=new g.board.constructor(); pack=[];
                for(let i=0;i<=6;i++)for(let j=i;j<=6;j++)pack.push(new Tile(i,j));
                board.placeFirst(pack.splice(rand(pack.length),1)[0]);
                while(board.nodes.length<23){
                    const moves=board.getValidMoves(pack);if(!moves.length)break;
                    const m=moves[rand(moves.length)];board.placeTile(pack.splice(m.tileIndex,1)[0],m.openEndIndex);
                }
                const ti=pack.findIndex(t=>board.openEnds.filter(e=>t.hasValue(e.value)).length===1);
                if(board.nodes.length===23 && ti>=0) { const t=pack.splice(ti,1)[0]; pack.unshift(t); g.board=board; break; }
            }
            if(g.board.nodes.length!==23)throw Error("could not seed legal position");
            g.hands[g.humanPlayerIndex]=pack.splice(0,2); g.hands[1-g.humanPlayerIndex]=pack;
            const k=g.renderer._konvaBoardRenderer;
            // The fixture is an established table, not a newly entered 23rd stone.
            for(const {tile} of g.board.nodes) k.animatedTileIds.add(tile.id);
            g.scores=[0,0];g.renderState();
            info.staticDraws=0;k.layer.off("beforeDraw.flightTest");
            k.layer.on("beforeDraw.flightTest",()=>{if(info.measure && k.activeTileAnimations.size)info.staticDraws++;});
            info.measure=true; return g.hands[g.humanPlayerIndex][0].id;
        });
        await page.locator('#player-hand .tile[data-hand-index="0"]').click();
        await page.waitForFunction(() => window.__flight.events.some(e=>e.type==="end"));
        const sample=await page.evaluate(()=>{
            const i=window.__flight;i.measure=false;
            const a=i.events.find(e=>e.type==="flight").t, b=i.events.find(e=>e.type==="end").t;
            const ticks=i.frames.filter(f=>f.t>=a&&f.t<=b).map(f=>f.t), intervals=ticks.slice(1).map((t,j)=>t-ticks[j]);
            return { events:i.events, distances:i.distances, intervals, staticDraws:i.staticDraws, count:window.game.board.nodes.length,
                flightLayer:Boolean(window.game.renderer._konvaBoardRenderer.flightLayer) };
        });
        expect(sample.count).toBe(24);
        expect(sample.flightLayer).toBe(true);
        expect(sample.events.filter(e=>e.type==="sound" && e.key==="place")).toHaveLength(1);
        expect(sample.distances.find(([id])=>id===played)[1]).toBeLessThanOrEqual(2);
        expect(sample.staticDraws).toBeLessThanOrEqual(6); // no 20+ settled faces repainted throughout the airborne phase
        runs.push(sample);
    }
    const intervals = runs.slice(1).flatMap(r=>r.intervals).sort((a,b)=>a-b);
    expect(intervals.length).toBeGreaterThan(5);
    const summary = { chromium: browser.version(), mobileEmulated: process.env.DOMINO_MOTION_ANDROID_PROFILE === "1", viewport: "390x867", fixture:"23→24", measuredThrows:6,
        rafIntervals:intervals.length, p50Ms:intervals[Math.floor(intervals.length*.5)],
        p95Ms:intervals[Math.ceil(intervals.length*.95)-1], intervalsOver25Ms:intervals.filter(n=>n>25).length,
        estimatedMissed60HzOpportunities:intervals.reduce((a,n)=>a+Math.max(0,Math.round(n/(1000/60))-1),0),
        actualAndroidFpsMeasured:false, staticLayerDrawsPerThrow:runs.slice(1).map(r=>r.staticDraws),
        contactErrorPx:runs.slice(1).map(r=>r.distances), dateUTC:new Date().toISOString() };
    console.log("Studio flight benchmark:", JSON.stringify(summary));
    await testInfo.attach("flight-metrics.json", { body: JSON.stringify(summary,null,2), contentType:"application/json" });
});
});
