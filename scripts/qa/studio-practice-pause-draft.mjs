// Unlaunched QA draft. Read game state only; all gameplay uses existing DOM controls.
import {randomUUID} from 'node:crypto';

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
            s.openingRequiredTileId||'',s.openingRequiredTileIndex??-1,s.openingRequiredPlayerIndex??-1,
            b.nodes.map(n=>[n.tile.a,n.tile.b,n.displayA,n.displayB,Object.entries(n.connections||{}).sort()]),
            b.openEnds.map(e=>[e.nodeId,e.side,e.value]),b.crossNodeId,b.crossSidesClosed]);
    };
    const live=g?.gameActive ? g.buildGameResumeSnapshot() : null;
    const stored=g?.account?.getStoredGameResumeState?.();
    const angleText=document.querySelector('#turn-timer-ring')?.style.getPropertyValue('--turn-angle').trim();
    const timerAngle=angleText && /^\d+(?:\.\d+)?deg$/.test(angleText) ? Number.parseFloat(angleText) : null;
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
        timerAngle,
        resume:visible('#start-screen.active #resume-session-btn') && !document.querySelector('#resume-session-btn')?.disabled,
        telefonSelected:document.querySelector('#start-screen [data-mode-toggle="telefon"]')?.getAttribute('aria-pressed')==='true',
        online:!!(g?.network?.isMultiplayer || g?.network?.room || g?.network?.getStoredReconnectionToken?.()),
        active:g?.gameActive===true,
        offlineTelefon:g?.offlinePractice===true && g.mode===SOURCE_GAME,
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

function queuePracticeClick({key,ticket}) {
    const selector='#start-screen.active #quick-practice-btn';
    const usable=el=>!!el?.isConnected && !!el.getClientRects().length && !el.disabled &&
        !el.closest('[hidden],[inert],.is-hidden') && getComputedStyle(el).visibility==='visible';
    const button=document.querySelector(selector);
    if (!usable(button)) return 'CONTROL_UNAVAILABLE';
    if (window[key]) return 'REQUEST_ALREADY_PRESENT';
    const request={ticket,phase:'QUEUED'};
    window[key]=request;
    // Return the queue receipt without waiting for the application's click
    // listeners or the first game render. This never retries the action.
    window.setTimeout(()=>{
        if (document.querySelector(selector)!==button || !usable(button)) {
            request.phase='CONTROL_CHANGED';
            return;
        }
        request.phase='CLICK_STARTED';
        try { button.click(); request.phase='CLICK_RETURNED'; }
        catch { request.phase='CLICK_THROWN'; }
    },0);
    return 'QUEUED';
}

function observePracticeRequest({key,ticket}) {
    const request=window[key];
    const phases=['QUEUED','CONTROL_CHANGED','CLICK_STARTED','CLICK_RETURNED','CLICK_THROWN'];
    const phase=request?.ticket===ticket && phases.includes(request.phase) ? request.phase : 'NOT_PRESENT';
    const game=window.game;
    const screen=document.querySelector('#game-screen.active.is-offline-practice');
    const active=!!screen?.getClientRects().length && !screen.closest('[hidden],[inert],.is-hidden') &&
        getComputedStyle(screen).visibility==='visible' && game?.gameActive===true &&
        game.offlinePractice===true && game.mode==='telefon' && !game.network?.isMultiplayer && !game.network?.room;
    return {phase,active};
}

export async function runPracticePauseDraft({evaluate,waitFor,focus,shell,emit,source,tree,api}) {
    let stage='pause-draft-preflight';
    let op='pinned-avd';
    let quickAck='NOT_REQUESTED', quickPhase='UNOBSERVED';
    const read=()=>evaluate(fn(inspect));
    const click=selector=>evaluate(fn(clickAt,selector));
    const foreground=row=>row?.ready && row.fixture && row.source===SOURCE && !row.online;
    try {
        need(source===SOURCE && tree===TREE && api==='36' && shell('getprop','ro.build.version.sdk')==='36',
            'INCONCLUSIVE_PAUSE_WRONG_PIN');
        op='signed-home';
        const home=await waitFor(async()=>{const row=await read();return foreground(row) && row.home ? row : null;},12000);
        need(home && !home.game && !home.storedExists,'INCONCLUSIVE_PAUSE_NEEDS_FRESH_SIGNED_HOME');
        emit(stage,'PASS');

        stage='pause-draft-mode';
        if (!home.telefonSelected) {
            op='telefon-click-ack';
            need(await click('#start-screen.active [data-mode-toggle="telefon"]'),'INCONCLUSIVE_TELEFON_CONTROL');
            op='telefon-selection';
            need(await waitFor(async()=> (await read()).telefonSelected,5000),'INCONCLUSIVE_TELEFON_SELECTION');
        }
        emit(stage,'PASS',{selectedBy:home.telefonSelected?'ALREADY_SELECTED':'UI'});

        stage='pause-draft-quick-practice';
        op='quick-practice-queue-ack';
        const request={key:'__studioPauseDraftPracticeRequest',ticket:randomUUID()};
        quickAck='ACK_UNAVAILABLE';
        try {
            const ack=await evaluate(fn(queuePracticeClick,request));
            if (['QUEUED','CONTROL_UNAVAILABLE','REQUEST_ALREADY_PRESENT'].includes(ack)) quickAck=ack;
        } catch { /* A lost response is not proof that the click was not queued. */ }
        need(quickAck!=='CONTROL_UNAVAILABLE','INCONCLUSIVE_PRACTICE_CONTROL');
        need(quickAck!=='REQUEST_ALREADY_PRESENT','INCONCLUSIVE_PRACTICE_REQUEST_ALREADY_PRESENT');
        op='quick-practice-observe-active';
        const opened=await waitFor(async()=>{
            const row=await evaluate(fn(observePracticeRequest,request));
            quickPhase=row.phase;
            if (['CONTROL_CHANGED','CLICK_THROWN'].includes(quickPhase)) return row;
            return row.active && ['CLICK_STARTED','CLICK_RETURNED'].includes(quickPhase) ? row : null;
        },8000);
        need(quickPhase!=='CONTROL_CHANGED','INCONCLUSIVE_PRACTICE_CONTROL_CHANGED_BEFORE_CLICK');
        need(quickPhase!=='CLICK_THROWN','INCONCLUSIVE_PRACTICE_CLICK_DISPATCH');
        need(opened?.active,quickPhase==='UNOBSERVED' ? 'INCONCLUSIVE_PRACTICE_WEBVIEW_AFTER_QUEUE' :
            quickPhase==='NOT_PRESENT' ? 'INCONCLUSIVE_PRACTICE_QUEUE_NOT_OBSERVED' :
            quickPhase==='QUEUED' ? 'INCONCLUSIVE_PRACTICE_CLICK_NOT_OBSERVED' : 'INCONCLUSIVE_PRACTICE_NOT_STARTED');
        emit(stage,'PASS',{ack:quickAck,request:quickPhase,observed:'ACTIVE_OFFLINE_TELEFON'});

        stage='pause-draft-natural-turn';
        op='observe-human-turn';
        // Accept a natural opening position, including an empty board. No shot,
        // touch injection or model mutation is necessary to test force-stop.
        const before=await waitFor(async()=>{
            const row=await read();
            return row.game && row.playableHuman && row.timeout===30000 &&
                row.match && row.remaining>=15000 && row.remaining<=23000 ? row : null;
        },35000);
        need(before,'INCONCLUSIVE_STABLE_NATURAL_HUMAN_TURN');
        emit(stage,'PASS',{boardTiles:before.boardSize,remainingSeconds:Math.round(before.remaining/1000)});

        stage='pause-draft-persist';
        op='pause-click-ack';
        const pauseClick=await click('#game-screen.active #menu-btn.pause-menu-btn');
        need(pauseClick,'INCONCLUSIVE_PAUSE_CONTROL');
        op='pause-time-budget';
        const budgetAtPause=before.deadline-pauseClick.now;
        need(Number.isFinite(budgetAtPause) && budgetAtPause>=8000,'INCONCLUSIVE_PAUSE_BUDGET_SPENT_BY_TRANSPORT');
        op='observe-frozen-snapshot';
        const frozen=await read();
        need(frozen.pausedMenu && frozen.game && !frozen.timerVisible && frozen.match===before.match && frozen.deadline===0 &&
            frozen.saved===before.match && frozen.storedDeadline===0 && frozen.storedPaused===frozen.livePaused &&
            Math.abs(frozen.storedPaused-budgetAtPause)<=1000,'FAILED_PRACTICE_CLOCK_NOT_PERSISTED');
        emit(stage,'PASS',{remainingSeconds:Math.round(frozen.storedPaused/1000)});

        stage='pause-draft-cold-home';
        const until=Date.now()+frozen.storedPaused+1200;
        op='adb-force-stop';
        shell('am','force-stop',PKG);
        await sleep(350);
        op='adb-start';
        need(/^Status:\s*ok$/m.test(shell('am','start','-W','-n',PKG+'/az.simplesoft.dominotelefon.MainActivity')),
            'INCONCLUSIVE_PRACTICE_RELAUNCH');
        op='observe-cold-home';
        const restoredHome=await waitFor(async()=>{const row=await read();return foreground(row)?row:null;},22000);
        need(restoredHome && await waitFor(focus,5000),'INCONCLUSIVE_PRACTICE_HOME_AFTER_RELAUNCH');
        const stillPaused=row=>foreground(row) && row.documentTime!==frozen.documentTime && row.home && !row.game && !row.active &&
            row.resume && row.deadline===0 && row.saved===before.match && row.storedDeadline===0 && row.storedPaused===frozen.storedPaused;
        need(stillPaused(restoredHome),'FAILED_MATCH_MOVED_OR_PAUSE_LOST_BEFORE_RESUME');
        let samples=1;
        op='observe-cold-checkpoint-through-deadline';
        do {
            await sleep(Math.max(150,Math.min(1200,until-Date.now())));
            need(stillPaused(await read()),'FAILED_MATCH_MOVED_OR_PAUSE_LOST_BEFORE_RESUME');
            samples++;
        } while(Date.now()<until);
        emit(stage,'PASS',{unchangedSamples:samples,heldThroughOldDeadline:true});

        stage='pause-draft-explicit-resume';
        // Cold Home calls this “Вернуться в игру”; this is not the in-game Pause menu button.
        op='resume-click-ack';
        const requested=await click('#start-screen.active #resume-session-btn');
        need(requested,'INCONCLUSIVE_EXPLICIT_RESUME_CONTROL');
        op='observe-resumed-match';
        const resumed=await waitFor(async()=>{const row=await read();return row.game && row.active && row.deadline>0 ? row:null;},8000);
        need(resumed,'FAILED_PRACTICE_DID_NOT_RESUME');
        need(resumed.playableHuman && resumed.match===before.match && resumed.saved===before.match && !resumed.pausedMenu &&
            resumed.documentTime===restoredHome.documentTime,'FAILED_RESUMED_MATCH_CHANGED');
        const budget=resumed.deadline-requested.now;
        need(resumed.remaining>0 && budget<27000 && Math.abs(budget-frozen.storedPaused)<=1500,'FAILED_RESUMED_CLOCK_BUDGET');
        op='observe-ticking-clock';
        await sleep(700);
        const ticking=await read();
        need(await waitFor(focus,5000),'INCONCLUSIVE_RESUME_FOCUS');
        need(ticking.match===before.match && ticking.deadline===resumed.deadline &&
            ticking.remaining>0 && ticking.remaining<resumed.remaining,'FAILED_RESUMED_CLOCK_NOT_TICKING');
        op='observe-rendered-ring';
        need(Number.isFinite(resumed.timerAngle) && Number.isFinite(ticking.timerAngle),'INCONCLUSIVE_TIMER_RING_OBSERVATION');
        need(ticking.timerVisible && ticking.timerAngle>resumed.timerAngle,'FAILED_RESUMED_TIMER_RING_NOT_ADVANCING');
        emit(stage,'PASS',{savedSeconds:Math.round(frozen.storedPaused/1000),restoredSeconds:Math.round(budget/1000),ringAdvances:true});
        return true;
    } catch(error) {
        emit(stage,error instanceof Stop ? error.message : 'INCONCLUSIVE_PRACTICE_PROBE_IO',
            stage==='pause-draft-quick-practice' ? {op,ack:quickAck,request:quickPhase} : {op});
        return false;
    }
}
