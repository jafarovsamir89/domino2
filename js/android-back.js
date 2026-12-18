// Android owns IME dismissal and signals exactly one committed system Back.
// This is separate from browser history: Domino's overlays do not change URLs.
export function installAndroidBack(app) {
    if (window.Capacitor?.getPlatform?.() !== 'android') return;
    window.addEventListener('domino-android-back', () => goBack(app));
}

function visible(selector) {
    const element = document.querySelector(selector);
    if (!element || element.closest('[hidden], [inert], .is-hidden') || !element.getClientRects().length) return null;
    return getComputedStyle(element).visibility === 'visible' ? element : null;
}

function clickVisible(selector) {
    const element = visible(selector);
    if (!element || element.disabled) return false;
    element.click();
    return true;
}

function dismissNativeHtmlDialog() {
    // The focused modal is the active top-layer dialog even if an older dialog
    // appears later in document order (e.g. a gift preview over its catalogue).
    const dialogs = document.querySelectorAll('dialog[open]');
    const dialog = document.activeElement?.closest('dialog[open]') || dialogs[dialogs.length - 1];
    if (!dialog) return false;
    // On newer WebViews use the same cancellable close request as Escape.
    if (typeof dialog.requestClose === 'function') dialog.requestClose();
    else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
    return true;
}

function cancelBoardSelection(app) {
    if (!visible('#game-screen.active #arrow-overlay')) return false;
    const selectedId = document.querySelector('#player-hand .tile.selected')?.dataset.tileId;
    app.selectedTileIndex = -1;
    app.renderer.removeArrows();
    const hand = app.network.isMultiplayer ? app.myHand : app.hands[app.humanPlayerIndex];
    if (Array.isArray(hand)) app.renderer.renderHand(hand, app.validMoves, -1);
    app.syncMoveHintSelectionUiState();
    if (selectedId) {
        [...document.querySelectorAll('#player-hand .tile.playable')].find(tile => tile.dataset.tileId === selectedId)
            ?.focus({ preventScroll: true });
    }
    return true;
}

function goBack(app) {
    if (dismissNativeHtmlDialog()) return;

    // Ordered from transient overlays down to the underlying screens. Reuse
    // existing close paths so focus, async UI and source-screen state stay in sync.
    for (const selector of [
        '#chat-image-zoom-modal',
        '#player-report-close',
        '#social-feedback-close',
        '#contextual-room-invite-close',
        '#insufficient-coins-modal-close',
        '#account-avatar-modal-close',
        '#account-name-modal-close',
        '#gift-picker.open #gift-picker-close',
        '#player-profile-modal-close',
        '#voice-roster-panel.open #voice-roster-close-btn',
    ]) {
        if (clickVisible(selector)) return;
    }
    if (visible('#sound-reaction-picker') && clickVisible('#sound-reaction-btn')) return;
    if (visible('#reaction-picker.open')) {
        app.closeReactionPicker();
        return;
    }

    // A lobby is already connected to a room. Its explicit X may abandon the
    // room; system Back must not implicitly leave it.
    if (app.isSeatSelectionUiVisible()) return;
    if (visible('#online-modal.active') && app.network.room) return;

    if (clickVisible('#coin-shop-modal.is-over-social #coin-shop-modal-close')) return;
    if (visible('#social-chats-panel')) {
        if (clickVisible('#chat-voice-recording-status .voice-record-cancel')) return;
        if (visible('#social-chats-panel .chat-emoji-picker') &&
            clickVisible('#social-chats-panel .composer-emoji-btn')) return;
        if (clickVisible('#account-messages-back-btn')) return;
    }

    for (const selector of [
        '#solo-modal-close', '#online-modal-close', '#menu-screen.active #menu-resume',
        '#cosmetics-shop-modal-close', '#coin-shop-modal-close', '#account-modal-close',
        '#leaderboard-modal-close', '#open-rooms-modal-close', '#social-center-modal-close',
        '#friends-modal-close',
    ]) {
        if (clickVisible(selector)) return;
    }

    if (visible('#round-end-screen.active, #game-over-screen.active')) {
        clickVisible('.result-overlay-test.active.review-mode .review-mode-tip');
        return; // Results never trigger Next, Rematch or Quit through Back.
    }

    if (cancelBoardSelection(app)) return;
    if (visible('#game-screen.active') && app.gameActive) {
        clickVisible('#menu-btn'); // Open in-game menu, not the quit confirmation.
        return;
    }

    if (visible('#start-screen.active #online-submenu.is-open')) app.setOnlineSubmenuOpen(false);
    // Main screen and loading state intentionally absorb Back, not exit.
}
