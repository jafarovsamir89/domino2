// Functions below are serialized into the disposable Studio WebView by CDP.
// No fixture dispatches an Android Back event or fakes an IME observation.
export const expression = (fn, ...args) => `(${fn.toString()})(${args.map(x => JSON.stringify(x)).join(',')})`;

export function trackBack(token) {
    if (window.__studioQA) return window.__studioQA.token===token;
    window.__studioQA = {token, count:0, sendAttempts:0};
    window.addEventListener('domino-android-back', () => window.__studioQA.count++);
    return true;
}

export function matchFixtureOwnership(action) {
    const key = 'domino.qa.native.practice-owner';
    const app = window.game;
    if (!document.querySelector('meta[name="domino-studio-build"][content="offline-tester"]') ||
        !app?.authResolved || !app.account || !app.network) return 'STUDIO_UNAVAILABLE';
    if (app.network.isMultiplayer || app.network.room || app.network.getStoredReconnectionToken?.()) return 'ONLINE_RESUME_PROTECTED';
    const saved = app.account.getStoredGameResumeState?.();
    try {
        if (action==='mark') {
            if (!app.gameActive || !app.offlinePractice || !app.currentMatchSessionId) return 'PRACTICE_NOT_STARTED';
            if (saved?.sessionId && (saved.kind!=='solo' || saved.offlinePractice!==true || saved.sessionId!==app.currentMatchSessionId))
                return 'UNKNOWN_RESUME_PROTECTED';
            localStorage.setItem(key,app.currentMatchSessionId);
            return 'OWNED_PRACTICE_MARKED';
        }
        if (action!=='prepare' || app.gameActive) return 'ACTIVE_MATCH_PROTECTED';
        if (!saved?.sessionId) return 'PRACTICE_READY';
        if (saved.kind!=='solo' || saved.offlinePractice!==true || saved.roomId || saved.reconnectionToken ||
            localStorage.getItem(key)!==saved.sessionId) return 'UNKNOWN_RESUME_PROTECTED';
        app.account.clearStoredGameResumeState();
        if (app.account.getStoredGameResumeState()?.sessionId) return 'PRACTICE_RESET_NOT_CONFIRMED';
        app.refreshResumeBanner(null);
        localStorage.removeItem(key);
        return 'OWNED_PRACTICE_RESET';
    } catch { return 'PRACTICE_STORAGE_UNAVAILABLE'; }
}

export async function installFixedChoice() {
    const {Tile} = await import('/js/model.js');
    const app = window.game;
    if (!window.__studioQA || !app?.gameActive || !app.offlinePractice || app.network.isMultiplayer ||
        typeof app.currentMatchSessionId!=='string' || !app.currentMatchSessionId) return false;
    // Freeze only the disposable local practice deal so a bot or clock cannot
    // mutate the hand between slow ADB/WebView snapshots. This is not a rules test.
    app._turnCycleId++;
    clearTimeout(app._firstTurnTimeout);
    clearTimeout(app._aiTurnTimeout);
    app.clearTurnTimers();
    app.clearRoundStage();
    app.currentPlayer = app.humanPlayerIndex;
    app.turnInProgress = false;
    app.openingRequiredTileId = '';
    app.board = new app.board.constructor();
    app.board.placeFirst(new Tile(4,6));
    app.board.placeTile(new Tile(1,4),app.board.openEnds.findIndex(end=>end.value===4));
    app.hands[app.humanPlayerIndex] = [[1,6],[2,4],[5,3],[0,1],[3,3],[2,5],[0,0]].map(([a,b])=>new Tile(a,b));
    app.renderState();
    window.__studioQA.readMatch = () => JSON.stringify([
        app.currentMatchSessionId, app.matchRound, app.deal, app.currentPlayer,
        app.board.nodes.map(node=>node.tile.id), app.board.openEnds.map(end=>end.value),
        app.hands[app.humanPlayerIndex]?.map(tile=>tile.id), app.teamScores, app.scores,
    ]);
    window.__studioQA.match = window.__studioQA.readMatch();
    return true;
}

export function readMatch(token) {
    const qa = window.__studioQA;
    if (qa?.token !== token) return {documentSame:false};
    const visible = selector => {
        const element = document.querySelector(selector);
        return !!element?.getClientRects().length && !element.closest('[hidden],[inert],.is-hidden')
            && getComputedStyle(element).visibility === 'visible';
    };
    let matchSame = null;
    try { matchSame = typeof qa.readMatch === 'function' && qa.readMatch() === qa.match; } catch {}
    const app = window.game;
    return {documentSame:true, callbacks:qa.count, matchSame,
        matchActive:app?.gameActive === true && visible('#game-screen.active'),
        choiceVisible:visible('#game-screen.active #arrow-overlay .board-end-marker'),
        choiceCount:document.querySelectorAll('#game-screen.active #arrow-overlay .board-end-marker').length,
        selected:Number.isInteger(app?.selectedTileIndex) ? app.selectedTileIndex >= 0 : null,
        menuVisible:visible('#menu-screen.active #menu-resume')};
}

export function trackComposer(draft) {
    const app = window.game;
    const qa = window.__studioQA;
    const input = document.getElementById('account-message-input');
    // A fresh, empty Studio conversation only; never overwrite a saved draft.
    if (!qa || !input || input.value || app.socialCenterView !== 'conversation' ||
        !app.accountMessagesState?.activePlayerId || typeof app.sendDirectMessageWithFallback !== 'function') return false;
    qa.draft = draft;
    qa.conversation = app.accountMessagesState.activePlayerId;
    app.sendDirectMessageWithFallback = async () => {
        // An attempted send fails the probe and never forwards even the test draft.
        qa.sendAttempts++;
        throw Error('Native Back QA blocked an unexpected message send');
    };
    return true;
}

export function readComposer(token) {
    const qa = window.__studioQA;
    if (qa?.token !== token) return {documentSame:false};
    const visible = selector => {
        const element = document.querySelector(selector);
        return !!element?.getClientRects().length && !element.closest('[hidden],[inert],.is-hidden')
            && getComputedStyle(element).visibility === 'visible';
    };
    const app = window.game;
    const input = document.getElementById('account-message-input');
    return {documentSame:true, callbacks:qa.count, sendAttempts:qa.sendAttempts,
        chatVisible:visible('#social-chats-panel'),
        friendsVisible:visible('#social-center-modal.active #social-friends-panel'),
        sameConversation:typeof qa.conversation === 'string' && app?.accountMessagesState?.activePlayerId === qa.conversation,
        inputFocused:!!input && document.activeElement===input,
        draftSame:!!input && typeof qa.draft === 'string' && input.value===qa.draft};
}

export function visibleCenter(selector) {
    const element = document.querySelector(selector);
    if (!element || element.disabled || element.closest('[hidden],[inert],.is-hidden')) return null;
    element.scrollIntoView({block:'nearest',inline:'nearest'});
    const {left,right,top,bottom} = element.getBoundingClientRect();
    const x = (Math.max(left,0) + Math.min(right,innerWidth))/2;
    const y = (Math.max(top,0) + Math.min(bottom,innerHeight))/2;
    return element.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
}
