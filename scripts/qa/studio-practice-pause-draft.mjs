// Unlaunched QA draft. Read game state only; all gameplay uses existing DOM controls.
const SOURCE='d658d5bb610c5569a8d5316cb8e307bf242d47ae';
const TREE='a8d20dc19fa1ed8c9547f55c8aeec1a1b5229ebf';
const PKG='az.simplesoft.dominotelefon.studio';
const SOURCE_GAME='telefon';
const fn=(body,arg)=>'('+body.toString()+')('+JSON.stringify(arg)+')';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
class Stop extends Error {}
const need=(proof,code)=>{ if (!proof) throw new Stop(code); };

function inspect() {
    const g=window.game;
    const visible=sel=>{
        const el=document.querySelector(sel);
        return !!el?.getClientRects().length && !el.closest('[hidden],[inert],.is-hidden') &&
            getComputedStyle(el).visibility==='visible';
    };
    const signature=s=>{
        if (!s?.sessionId || s.kind!=='solo' || s.offlinePractice!==true || !Array.isArray(s.board?.nodes) ||
            !Array.isArray(s.hands?.[s.humanPlayerIndex]) || !Array.isArray(s.scores)) return null;
        const b=s.board;
        // Logical tiles, faces, links and open ends; no renderer coordinates.
        return JSON.stringify([s.sessionId,s.gameMode,s.matchRound,s.deal,s.currentPlayer,s.humanPlayerIndex,
            s.gameActive,s.matchOver,s.roundOver,s.scores,s.roundWins,s.hands,s.boneyard,
            b.nodes.map(n=>[n.tile.a,n.tile.b,n.displayA,n.displayB,Object.entries(n.connections||{}).sort()]),
            b.openEnds.map(e=>[e.nodeId,e.side,e.value]),b.crossNodeId,b.crossSidesClosed]);
    };
    const live=g?.gameActive ? g.buildGameResumeSnapshot() : null;
    const stored=g?.account?.getStoredGameResumeState?.();
    return {
        ready:g?.authResolved===true && !visible('#splash-screen'),
        fixture:g?.accountOnline===true && window.Capacitor?.getPlatform?.()==='android' &&
            document.querySelector('meta[name="domino-studio-build"]')?.content==='offline-tester',
        source:window.DOMINO_CLIENT_BUILD?.gitCommit,
        documentTime:performance.timeOrigin,
        home:visible('#start-screen.active'),
        game:visible('#game-screen.active'),
        pausedMenu:visible('#menu-screen.active #menu-resume'),
        timerVisible:visible('#game-screen.active #turn-timer-slot'),
        resume:visible('#start-screen.active #resume-session-btn') && !document.querySelector('#resume-session-btn')?.disabled,
        telefonSelected:document.querySelector('#start-screen [data-mode-toggle="telefon"]')?.getAttribute('aria-pressed')==='true',
        online:!!(g?.network?.isMultiplayer || g?.network?.room || g?.network?.getStoredReconnectionToken?.()),
        active:g?.gameActive===true,
        playableHuman:!!(live && g.offlinePractice && !g.network.isMultiplayer && g.mode==='telefon' &&
            g.currentPlayer===g.humanPlayerIndex && !g.roundOver && !g.matchOver && !g.turnInProgress && !g.isInputBlockedByStage()),
        remaining:g?.turnDeadlineAt>0 ? g.turnDeadlineAt-g.getSyncedNow() : 0,
        deadline:Number(g?.turnDeadlineAt||0),
        timeout:g?.turnTimeoutMs,
        livePaused:Number(g?._pausedPracticeTurnMs||0),
        storedPaused:Number(stored?.pausedPracticeTurnMs||0),
        storedDeadline:Number(stored?.turnDeadlineAt||0),
        storedExists:!!stored,
        match:signature(live),
        saved:signature(stored),
        boardSize:live?.board?.nodes?.length ?? 0,
    };
}

function clickAt(selector) {
    const el=document.querySelector(selector);
    if (!el?.getClientRects().length || el.disabled || el.closest('[hidden],[inert],.is-hidden') ||
        getComputedStyle(el).visibility!=='visible') return null;
    const now=window.game.getSyncedNow();
    el.click();
    return {now};
}

function openingTouchPoint() {
    const g=window.game;
    if (!g?.gameActive || !g.offlinePractice || g.network.isMultiplayer || g.mode!=='telefon' ||
        g.currentPlayer!==g.humanPlayerIndex || g.turnInProgress || g.roundOver || g.matchOver ||
        g.isInputBlockedByStage() || g.board?.nodes?.length!==0) return null;
    const selector='.tile.playable[data-hand-index]';
    for (const tile of document.querySelectorAll('#game-screen.active #player-hand '+selector)) {
        if (!tile.getClientRects().length || tile.closest('[hidden],[inert],.is-hidden') ||
            getComputedStyle(tile).visibility!=='visible') continue;
        const {left,top,width,height}=tile.getBoundingClientRect();
        const x=left+width/2, y=top+height/2;
        if (width>0 && height>0 && x>=0 && y>=0 && x<innerWidth && y<innerHeight &&
            document.elementFromPoint(x,y)?.closest(selector)===tile) return {x,y};
    }
    return null;
}

export async function runPracticePauseDraft({evaluate,touchAt,waitFor,focus,shell,emit,source,tree,api}) {
    let stage='pause-draft-preflight';
    const read=()=>evaluate(fn(inspect));
    const click=selector=>evaluate(fn(clickAt,selector));
    const foreground=row=>row?.ready && row.fixture && row.source===SOURCE && !row.online;
    try {
        need(source===SOURCE && tree===TREE && api==='36' && shell('getprop','ro.build.version.sdk')==='36',
            'INCONCLUSIVE_PAUSE_WRONG_PIN');
        const home=await waitFor(async()=>{const row=await read();return foreground(row) && row.home ? row : null;},12000);
        need(home && !home.game && !home.storedExists,'INCONCLUSIVE_PAUSE_NEEDS_FRESH_SIGNED_HOME');
        stage='pause-draft-natural-turn';
        if (!home.telefonSelected) {
            need(await click('#start-screen.active [data-mode-toggle="telefon"]'),'INCONCLUSIVE_TELEFON_CONTROL');
            need(await waitFor(async()=> (await read()).telefonSelected,5000),'INCONCLUSIVE_TELEFON_SELECTION');
        }
        need(await click('#start-screen.active #quick-practice-btn'),'INCONCLUSIVE_PRACTICE_CONTROL');
        const first=await waitFor(async()=>{
            const row=await read();return row.game && row.playableHuman && row.remaining>14000 ? row : null;
        },35000);
        need(first,'INCONCLUSIVE_NATURAL_HUMAN_TURN');
        // If the human opened, play one actual legal leading stone so the board
        // is nonempty. A bot opening requires no extra move.
        if (first.boardSize===0) {
            // Android binds the hand to PointerEvent; HTMLElement.click alone cannot play it.
            need(await touchAt(fn(openingTouchPoint,null)),'INCONCLUSIVE_NATURAL_OPENING_TILE');
        }
        const before=await waitFor(async()=>{
            const row=await read();
            return row.game && row.playableHuman && row.timeout===30000 && row.boardSize>0 &&
                row.match && row.remaining>=15000 && row.remaining<=23000 ? row : null;
        },35000);
        need(before,'INCONCLUSIVE_STABLE_NONEMPTY_HUMAN_TURN');
        emit(stage,'PASS',{boardTiles:before.boardSize,remainingSeconds:Math.round(before.remaining/1000)});

        stage='pause-draft-persist';
        need(await click('#game-screen.active #menu-btn.pause-menu-btn'),'INCONCLUSIVE_PAUSE_CONTROL');
        const frozen=await read();
        need(frozen.pausedMenu && frozen.game && !frozen.timerVisible && frozen.match===before.match && frozen.deadline===0 &&
            frozen.saved===before.match && frozen.storedDeadline===0 && frozen.storedPaused===frozen.livePaused &&
            frozen.storedPaused>=13000 && frozen.storedPaused<=before.remaining+500,'FAILED_PRACTICE_CLOCK_NOT_PERSISTED');
        emit(stage,'PASS',{remainingSeconds:Math.round(frozen.storedPaused/1000)});

        stage='pause-draft-cold-home';
        const until=Date.now()+frozen.storedPaused+1200;
        shell('am','force-stop',PKG);
        await sleep(350);
        need(/^Status:\s*ok$/m.test(shell('am','start','-W','-n',PKG+'/az.simplesoft.dominotelefon.MainActivity')),
            'INCONCLUSIVE_PRACTICE_RELAUNCH');
        const restoredHome=await waitFor(async()=>{const row=await read();return foreground(row)?row:null;},22000);
        need(restoredHome && await waitFor(focus,5000),'INCONCLUSIVE_PRACTICE_HOME_AFTER_RELAUNCH');
        const stillPaused=row=>foreground(row) && row.documentTime!==frozen.documentTime && row.home && !row.game && !row.active &&
            row.resume && row.deadline===0 && row.saved===before.match && row.storedDeadline===0 && row.storedPaused===frozen.storedPaused;
        need(stillPaused(restoredHome),'FAILED_MATCH_MOVED_OR_PAUSE_LOST_BEFORE_RESUME');
        let samples=1;
        do {
            await sleep(Math.max(150,Math.min(1200,until-Date.now())));
            need(stillPaused(await read()),'FAILED_MATCH_MOVED_OR_PAUSE_LOST_BEFORE_RESUME');
            samples++;
        } while(Date.now()<until);
        emit(stage,'PASS',{unchangedSamples:samples,heldThroughOldDeadline:true});

        stage='pause-draft-explicit-resume';
        // Cold Home calls this “Вернуться в игру”; this is not the in-game Pause menu button.
        const requested=await click('#start-screen.active #resume-session-btn');
        need(requested,'INCONCLUSIVE_EXPLICIT_RESUME_CONTROL');
        const resumed=await waitFor(async()=>{const row=await read();return row.game && row.active && row.deadline>0 ? row:null;},8000);
        need(resumed,'FAILED_PRACTICE_DID_NOT_RESUME');
        need(resumed.playableHuman && resumed.match===before.match && resumed.saved===before.match && !resumed.pausedMenu &&
            resumed.documentTime===restoredHome.documentTime,'FAILED_RESUMED_MATCH_CHANGED');
        const budget=resumed.deadline-requested.now;
        need(resumed.remaining>0 && budget<27000 && Math.abs(budget-frozen.storedPaused)<=1500,'FAILED_RESUMED_CLOCK_BUDGET');
        await sleep(700);
        const ticking=await read();
        need(ticking.timerVisible && ticking.match===before.match && ticking.deadline===resumed.deadline &&
            ticking.remaining>0 && ticking.remaining<resumed.remaining && await waitFor(focus,5000),'FAILED_RESUMED_CLOCK_NOT_TICKING');
        emit(stage,'PASS',{savedSeconds:Math.round(frozen.storedPaused/1000),restoredSeconds:Math.round(budget/1000)});
        return true;
    } catch(error) {
        emit(stage,error instanceof Stop ? error.message : 'INCONCLUSIVE_PRACTICE_PROBE_IO');
        return false;
    }
}
