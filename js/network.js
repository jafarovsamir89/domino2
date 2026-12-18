// js/network.js
// Networking using Colyseus 0.17

const dominoEndpoints = globalThis.DOMINO_ENDPOINTS || {
    API_BASE: "https://apid.simplesoft.az/api",
    GAME_HTTP_BASE: "https://gamed.simplesoft.az",
    GAME_WS_URL: "wss://gamed.simplesoft.az"
};

if (!globalThis.DOMINO_ENDPOINTS) {
    globalThis.DOMINO_ENDPOINTS = dominoEndpoints;
}

function isDebugLoggingEnabled() {
    if (typeof window === 'undefined') return false;
    try {
        const stored = window.localStorage?.getItem("dominoDebugLogs");
        if (stored === "false") return false;
        return true; // Enabled by default now!
    } catch {
        return true;
    }
}

function debugLog(...args) {
    if (isDebugLoggingEnabled()) console.log(...args);
}

function getBoardStartAxis() {
    if (typeof window === 'undefined') return 'horizontal';
    try {
        const urlParams = new URLSearchParams(window.location.search);
        const queryParam = urlParams.get('boardStart');
        if (queryParam === 'vertical' || queryParam === 'horizontal') {
            return queryParam;
        }
        const storageParam = window.localStorage?.getItem('dominoBoardStartAxis');
        if (storageParam === 'vertical' || storageParam === 'horizontal') {
            return storageParam;
        }
    } catch (e) {
        // ignore
    }
    return 'horizontal';
}

var NetworkManager = globalThis.NetworkManager || class NetworkManager {
    constructor(game) {
        this.game = game;
        this.client = null;
        this.room = null;
        this.isMultiplayer = false;
        this.isHost = false;
        this.isGuest = false;
        this.reconnectionTokenKey = "dominoRoomReconnectionToken";
        this.manualLeaveRequested = false;
        this.lastNetworkLeaveRoomExplicit = null;
        this.lastExplicitLeaveSentAt = 0;
        this.lastAccidentalDisconnectAt = 0;
        this.reconnectTimer = null;
        this.reconnectAttempt = 0;
        this.maxReconnectAttempts = 10;
        this.reconnectInProgress = false;
        this.reconnectEpoch = 0;
        this.completedRoomSnapshots = new WeakSet();
        this.reconnectFlight = null;
        this.awaitingReconnectState = false;
        this.voiceConfig = null;
        this.voiceConfigPromise = null;
        this.actionCounter = 0;

        if (typeof window !== 'undefined') {
            window.addEventListener('online', () => {
                if (this.room) {
                    if (this.awaitingReconnectState) this.sendSyncRequest();
                    else this.requestResumeControlIfNeeded('online');
                    return;
                }
                if (!this.room && !this.manualLeaveRequested) {
                    const token = this.getStoredReconnectionToken();
                    if (token) this.scheduleReconnect(token, this.game.account?.getStoredGameResumeState?.(), 0);
                }
            });
        }
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState !== 'visible' || this.manualLeaveRequested) return;
                if (this.room) {
                    if (this.awaitingReconnectState) this.sendSyncRequest();
                    else this.requestResumeControlIfNeeded('visibilitychange');
                    return;
                }
                const token = this.getStoredReconnectionToken();
                if (token) {
                    this.scheduleReconnect(token, this.game.account?.getStoredGameResumeState?.(), 0);
                }
            });
        }
    }

    async initClient() {
        if (this.client) return true;
        const ColyseusLib = globalThis.Colyseus || (typeof window !== 'undefined' ? window.Colyseus : undefined);
        if (!ColyseusLib) {
            console.error('Colyseus not available');
            return false;
        }
        const endpoint = this.getGameRealtimeUrl();
        debugLog('[Network] Using server endpoint:', endpoint);
        this.client = new ColyseusLib.Client(endpoint);
        return true;
    }

    getServerUrl() {
        return this.getGameHttpBase();
    }

    getGameHttpBase() {
        const fallbackUrl = String(dominoEndpoints.GAME_HTTP_BASE || "https://gamed.simplesoft.az").trim();
        if (typeof window === 'undefined') return fallbackUrl;

        const override = this.getServerOverride();
        if (override) return override;

        const { hostname, host } = window.location;
        const isCapacitor = !!window.Capacitor;
        const isLocal = hostname === "localhost" || hostname === "127.0.0.1";

        if (isCapacitor) {
            return fallbackUrl;
        }

        if (isLocal && host !== "localhost:2567" && host !== "127.0.0.1:2567") {
            return "http://localhost:2567";
        }
        return fallbackUrl;
    }

    getGameRealtimeUrl() {
        return String(dominoEndpoints.GAME_WS_URL || "wss://gamed.simplesoft.az").trim();
    }

    getServerOverride() {
        if (typeof window === 'undefined') return null;

        const isLocalHost = (hostname) => hostname === 'localhost' || hostname === '127.0.0.1';
        const isTrustedHost = (hostname) => {
            const host = String(hostname || '').toLowerCase();
            return isLocalHost(host)
                || host === 'gamed.simplesoft.az'
                || host === 'apid.simplesoft.az'
                || host === 'admind.simplesoft.az';
        };

        try {
            const params = new URLSearchParams(window.location.search);
            const queryValue = params.get("server");
            if (queryValue) {
                const normalized = this.normalizeServerUrl(queryValue);
                if (normalized && isTrustedHost(new URL(normalized).hostname)) return normalized;
            }

            const storedValue = window.localStorage?.getItem("dominoServerUrl");
            if (storedValue) {
                const normalized = this.normalizeServerUrl(storedValue);
                if (normalized && isTrustedHost(new URL(normalized).hostname)) return normalized;
                window.localStorage?.removeItem("dominoServerUrl");
            }
        } catch (e) {
            console.warn("Failed to read server override", e);
        }

        if (window.DOMINO_SERVER_URL) {
            const normalized = this.normalizeServerUrl(window.DOMINO_SERVER_URL);
            if (normalized && isTrustedHost(new URL(normalized).hostname)) return normalized;
        }

        return null;
    }

    normalizeServerUrl(value) {
        if (!value) return null;
        const raw = String(value).trim();
        if (!raw) return null;

        const isLocalHost = (hostname) => hostname === 'localhost' || hostname === '127.0.0.1';
        const normalizeFromUrl = (input) => {
            const parsed = new URL(input);
            if (parsed.protocol === 'ws:') parsed.protocol = 'http:';
            if (parsed.protocol === 'wss:') parsed.protocol = 'https:';
            if (parsed.protocol === 'http:' && !isLocalHost(parsed.hostname)) {
                parsed.protocol = 'https:';
            }
            return parsed.toString();
        };

        if (/^[a-z]+:\/\//i.test(raw)) {
            try {
                return normalizeFromUrl(raw);
            } catch {
                return null;
            }
        }

        try {
            return normalizeFromUrl(`https://${raw}`);
        } catch {
            return null;
        }
    }

    getStoredReconnectionToken() {
        try {
            return window.localStorage?.getItem(this.reconnectionTokenKey) || "";
        } catch {
            return "";
        }
    }

    setStoredReconnectionToken(token) {
        try {
            if (token) window.localStorage?.setItem(this.reconnectionTokenKey, token);
            else window.localStorage?.removeItem(this.reconnectionTokenKey);
        } catch {}
    }

    isSeatReservationExpired(error) {
        const text = String(error?.message || error || '').toLowerCase();
        // An HTTP gateway timeout can also use 524. Require the matchmaker's wording.
        const code = Number(error?.code || error?.status || 0);
        return text.includes('seat reservation expired')
            || (code === 524 && /^(reconnection token invalid or expired\.?|failed to reconnect|already consumed)$/.test(text));
    }

    isCasualSeatUnavailable(error, snapshot) {
        const code = Number(error?.code || 0);
        const message = String(error?.message || '').trim();
        const roomId = String(snapshot?.roomId || '').trim();
        // Only a definite response from matchmaking is terminal. The same
        // HTTP numbers are also used by gateways during transient outages.
        return (code === 522 && roomId && message === `room "${roomId}" has been disposed.`)
            || (code === 524 && /^(reconnection token invalid or expired|seat reservation expired)\.?$/i.test(message));
    }

    isResumeFailureTerminal(error, snapshot) {
        if (snapshot?.casualBotTable === true && error?.code === 'CASUAL_SESSION_UNAVAILABLE') return true;
        const message = String(error?.message || '').trim().toLowerCase();
        // HTTP 525 is also used by gateways; only the room's explicit denial is terminal.
        if (message === 'auth_required') return true;
        const hasDurableLookup = Boolean(String(snapshot?.roomCode || '').trim() && String(snapshot?.sessionId || '').trim());
        return !hasDurableLookup && this.isSeatReservationExpired(error);
    }

    clearReconnectState() {
        this.clearReconnectTimer();
        this.reconnectAttempt = 0;
        this.reconnectInProgress = false;
    }

    cancelReconnect() {
        // A pending transport open can resolve even after its retry timer is cleared.
        this.reconnectEpoch += 1;
        this.reconnectFlight = null;
        this.awaitingReconnectState = false;
        this.clearReconnectState();
    }

    assertReconnectCurrent(epoch, room = null, snapshot = null) {
        if (epoch === this.reconnectEpoch && !this.manualLeaveRequested
            && this.game.canUseOnlineResumeAccount?.(snapshot) !== false) return;
        if (room && room !== this.room) {
            try {
                void Promise.resolve(room.leave(false)).catch(() => {});
            } catch {}
        }
        const error = new Error("Reconnect cancelled");
        error.code = "RECONNECT_CANCELLED";
        throw error;
    }

    hostGame(onReady, onError, extraOptions = {}) {
        this.connect("create", onReady, onError, null, extraOptions);
    }

    joinGame(code, onReady, onError, options = {}) {
        this.connect("join", onReady, onError, code, options);
    }

    joinCasualBotGame(gameMode, onReady, onError) {
        return this.connect("casual", onReady, onError, null, { gameMode });
    }

    buildJoinOptions(extra = {}) {
        return {
            name: extra.name || this.game.getOnlineDisplayName?.() || this.game.playerName,
            authToken: this.game.account?.getRoomAuthToken?.() || '',
            avatarUrl: this.game.accountProfile?.avatarUrl
                || this.game.accountProfile?.image
                || this.game.accountProfile?.providerImage
                || '',
            isTeamMode: this.game.isTeamMode,
            playerCount: this.game.onlinePlayerCount,
            aiCount: this.game.onlineAiCount,
            roomVisibility: this.game.onlineRoomVisibility === "open" ? "open" : "closed",
            stakeKey: this.game.onlineStakeKey || "stake_200",
            gameMode: this.game.getSelectedGameMode?.() || this.game.mode || "telefon",
            instantWinEnabled: document.getElementById('online-instant-win-setting')?.checked !== false,
            dlossThreshold: parseInt(document.getElementById('dloss-setting')?.value || '255', 10),
            boardStartAxis: getBoardStartAxis(),
            ...extra
        };
    }

    clearReconnectTimer() {
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
    }

    activateRoom(room, { isHost = false, isGuest = false, notifyReconnect = false } = {}) {
        this.clearReconnectTimer();
        this.room = room;
        this.awaitingReconnectState = notifyReconnect;
        this.isMultiplayer = true;
        this.isHost = isHost;
        this.isGuest = isGuest;
        this.manualLeaveRequested = false;
        this.reconnectAttempt = 0;
        this.reconnectInProgress = false;
        if (this.room?.reconnectionToken) {
            this.setStoredReconnectionToken(this.room.reconnectionToken);
        }
        this.setupListeners();
        void this.game?.voice?.prefetchIceConfig?.();
        setTimeout(() => {
            if (this.room === room && !this.manualLeaveRequested) {
                this.game?.requestRealtimeSync?.('room-activated');
            }
        }, 0);
        if (notifyReconnect) {
            this.game.onNetworkReconnected?.();
        }
        return this.room.roomId || this.room.id;
    }

    getLocalTurnVersion() {
        const gameTurnVersion = Number(this.game?.turnVersion || 0);
        if (gameTurnVersion > 0) return gameTurnVersion;
        return Number(this.room?.state?.turnVersion || 0);
    }

    getLocalRoomPlayerState() {
        const sessionId = String(this.room?.sessionId || '').trim();
        if (!sessionId) return null;
        const players = Array.isArray(this.game?.currentRoomState?.players) ? this.game.currentRoomState.players : [];
        return players.find((player) => String(player?.sessionId || '').trim() === sessionId) || null;
    }

    isLocalSeatBotControlled() {
        const player = this.getLocalRoomPlayerState();
        return Boolean(player && (player.takeoverActive || player.controller === 'bot'));
    }

    requestResumeControlIfNeeded(source = 'resume-check') {
        if (!this.room) return false;
        if (!this.isLocalSeatBotControlled()) return false;
        debugLog('[CLIENT_DEBUG] network:resume_control:auto', {
            source,
            sessionId: this.room?.sessionId || ''
        });
        return this.sendResumeControl();
    }

    async resolveRoomPreview(code) {
        const roomCode = String(code || '').trim().toUpperCase();
        if (!roomCode) return null;
        const endpoint = this.getGameHttpBase().replace(/\/$/, '');
        try {
            const response = await fetch(`${endpoint}/room-id/${encodeURIComponent(roomCode)}`, { cache: "no-store" });
            if (!response.ok) return null;
            const data = await response.json();
            if (!data?.roomId || String(data.code || roomCode).toUpperCase() !== roomCode) return null;
            const gameMode = ["telefon", "classic101"].includes(data.gameMode) ? data.gameMode : null;
            return { roomId: String(data.roomId), gameMode };
        } catch (e) {
            console.warn('Failed to resolve room code:', e);
            return null;
        }
    }

    async resolveRoomId(code) {
        return (await this.resolveRoomPreview(code))?.roomId || null;
    }

    async resolveRoomCode(roomId) {
        const id = String(roomId || '').trim();
        if (!id) return null;
        const endpoint = this.getGameHttpBase().replace(/\/$/, '');
        try {
            const response = await fetch(`${endpoint}/room-code/${encodeURIComponent(id)}`);
            if (!response.ok) return null;
            const data = await response.json();
            return data?.roomCode || null;
        } catch (e) {
            console.warn('Failed to resolve room id:', e);
            return null;
        }
    }

    cancelPendingRoomJoin() {
        this._entryEpoch = (this._entryEpoch || 0) + 1;
        this._cancelSeatWait?.();
    }

    async waitForOwnRoomState(room, gameMode, expectCasual = false) {
        // Don't activate the transport or persist its token until the server confirms
        // our own human seat. Attach listeners before requesting state. Cleanup runs
        // even if the SDK immediately replays a cached room_state during subscription.
        const subscriptions = [];
        let resolveSeat;
        const waiting = new Promise(resolve => { resolveSeat = resolve; });
        const fail = () => resolveSeat(null);
        const observe = state => {
            if (state?.roomId === (room.roomId || room.id) && state.gameMode === gameMode
                && (!expectCasual || state.casualBotTable === true)
                && state.players?.some(p => p.sessionId === room.sessionId && p.isConnected && !p.isBot)) {
                resolveSeat(state);
            }
        };
        const sync = () => { try { room.send("sync_request", {}); } catch { fail(); } };
        this._cancelSeatWait = fail;
        const timeout = setTimeout(fail, 9000);
        const retry = setTimeout(sync, 1500);
        try {
            subscriptions.push(room.onMessage("room_state", observe));
            subscriptions.push(room.onMessage("room_closed", fail));
            for (const signal of [room.onError, room.onLeave]) {
                signal(fail);
                subscriptions.push(() => signal.remove?.(fail));
            }
            sync();
            return await waiting;
        } finally {
            clearTimeout(timeout);
            clearTimeout(retry);
            if (this._cancelSeatWait === fail) this._cancelSeatWait = null;
            for (const unsubscribe of subscriptions) {
                if (typeof unsubscribe === "function") unsubscribe();
            }
        }
    }

    async connect(mode, onReady, onError, roomId = null, extraOptions = {}) {
        this.cancelPendingRoomJoin();
        const entryEpoch = this._entryEpoch;
        this.cancelReconnect();
        const initialized = await this.initClient();
        if (!initialized) {
            if (onError) onError('Colyseus not loaded');
            return;
        }
        try {
            if (mode === "casual" && entryEpoch !== this._entryEpoch) {
                throw new Error(this.game.t?.('play-entry-unconfirmed') || 'Table entry not confirmed');
            }
            this.manualLeaveRequested = false;
            this.clearReconnectTimer();
            const { expectedRoomId, ...joinOptions } = extraOptions;
            const options = this.buildJoinOptions(joinOptions);

            debugLog("[CLIENT_DEBUG] network:connect", {
                mode,
                roomId: roomId || "",
                roomVisibility: options.roomVisibility,
                stakeKey: options.stakeKey,
                playerCount: options.playerCount,
                aiCount: options.aiCount,
                isTeamMode: options.isTeamMode,
                hasAuthToken: Boolean(options.authToken)
            });
            debugLog(`Connecting to ${mode}...`);
            let room;
            if (mode === "create") {
                room = await this.client.create("domino", options);
            } else if (mode === "casual") {
                room = await this.client.joinOrCreate("casual_bots", { gameMode: options.gameMode, authToken: options.authToken });
            } else {
                const resolvedRoomId = await this.resolveRoomId(roomId);
                if (!resolvedRoomId || (expectedRoomId && resolvedRoomId !== expectedRoomId)) {
                    throw new Error('Room not found or server unavailable');
                }
                room = await this.client.joinById(resolvedRoomId, options);
            }

            let confirmed = null;
            if ((mode === "join" && expectedRoomId) || mode === "casual") {
                const automatic = room.reconnection?.enabled;
                if (room.reconnection) room.reconnection.enabled = false;
                try {
                    if (entryEpoch === this._entryEpoch) confirmed = await this.waitForOwnRoomState(room, options.gameMode, mode === "casual");
                    if (!confirmed || entryEpoch !== this._entryEpoch || room.connection?.isOpen === false) {
                        throw new Error(this.game.t?.('play-entry-unconfirmed') || 'Table entry not confirmed');
                    }
                    if (room.reconnection) room.reconnection.enabled = automatic;
                } catch (error) {
                    // No explicit_leave, auto-resume, reconnect-token overwrite or orphan socket.
                    if (room.connection?.isOpen !== false) {
                        try { void Promise.resolve(room.leave(false)).catch(() => {}); } catch {}
                    }
                    throw error;
                }
            }
            const connectedRoomId = this.activateRoom(room, {
                isHost: mode === "create" || (mode === "casual" && confirmed?.players?.[0]?.sessionId === room.sessionId),
                isGuest: mode !== "create"
            });
            debugLog("Connected! Room ID:", connectedRoomId);
            this.game.resetOnlineCoinSummary?.();
            if (confirmed) this.game.onRoomStateUpdate(confirmed);
            if (onReady) onReady(connectedRoomId);
            if (mode === "create") {
                this.resolveRoomCode(connectedRoomId).then((inviteCode) => {
                    if (inviteCode) {
                        this.game.onInviteCodeResolved?.(inviteCode);
                    }
                });
            }

        } catch (e) {
            console.error("Connection error:", e);
            if (onError) onError(e.message);
        }
    }

    setupListeners() {
        const activeRoom = this.room;
        if (!activeRoom) return;
        const onlyWhileActive = (handler) => (...args) => {
            if (this.room === activeRoom && !this.manualLeaveRequested) handler(...args);
        };
        const onMessage = (type, handler) => activeRoom.onMessage(type, onlyWhileActive(handler));

        onMessage("room_state", (roomState) => {
            debugLog("[CLIENT_DEBUG] room_state received", {
                roomId: roomState?.roomId,
                roomCode: roomState?.roomCode,
                roomVisibility: roomState?.roomVisibility,
                gameActive: roomState?.gameActive,
                seatSelectionRequired: roomState?.seatSelectionRequired,
                currentPlayers: roomState?.currentPlayers,
                humanPlayers: roomState?.humanPlayers,
                humanSeats: roomState?.humanSeats,
                aiCount: roomState?.aiCount,
                totalPlayers: roomState?.totalPlayers,
                players: Array.isArray(roomState?.players)
                    ? roomState.players.map((player) => ({
                        sessionId: player?.sessionId || "",
                        seatIndex: Number.isInteger(Number(player?.seatIndex)) ? Number(player.seatIndex) : -1,
                        isBot: Boolean(player?.isBot),
                        isConnected: Boolean(player?.isConnected),
                        hasUserId: Boolean(String(player?.userId || "").trim()),
                        hasPlayerId: Boolean(String(player?.playerId || "").trim())
                    }))
                    : []
            });
            this.game.onRoomStateUpdate(roomState);
        });

        // Listen for state changes (the schema)
        activeRoom.onStateChange(onlyWhileActive((state) => {
            // The SDK can apply a schema patch against its pre-drop state.
            // A completed authoritative snapshot for this transport is final.
            if (this.completedRoomSnapshots.has(activeRoom)) return;
            if (this.game?.shouldProcessSchemaState?.(state) !== false) {
                this.game.onNetworkStateUpdate(state);
            }
        }));

        // Listen for discrete messages
        onMessage("full_state", (payload) => {
            if (this.awaitingReconnectState) {
                const roomId = String(activeRoom.roomId || activeRoom.id || "");
                const snapshotRoomId = String(payload?.roomId || "");
                if (roomId && snapshotRoomId && roomId !== snapshotRoomId) return;
                if (!Array.isArray(payload?.playerOrder) || !Array.isArray(payload?.selfHand)) return;
                if (payload.gameActive && !payload.playerOrder.includes(activeRoom.sessionId)) return;
                this.awaitingReconnectState = false;
            }
            const winnerIndex = payload?.gameOverWinnerIndex;
            const completed = payload?.roomId === (activeRoom.roomId || activeRoom.id)
                && payload?.matchOver === true && payload?.gameActive === false
                && payload?.gameOverReason === "completed" && Array.isArray(payload?.playerOrder)
                && payload.playerOrder.includes(activeRoom.sessionId)
                && Number.isInteger(winnerIndex) && winnerIndex >= 0 && winnerIndex < payload.playerOrder.length;
            if (completed) this.completedRoomSnapshots.add(activeRoom);
            else if (this.completedRoomSnapshots.has(activeRoom)) return;
            this.game.onNetworkFullState?.(payload);
        });

        onMessage("game_delta", (payload) => {
            this.game.onNetworkGameDelta?.(payload);
        });

        onMessage("action_ack", (payload) => {
            this.game.onNetworkActionAck?.(payload);
        });

        onMessage("hand", (handData) => {
            this.game.onNetworkHandUpdate(handData);
        });

        onMessage("turn_info", (info) => {
            this.game.onNetworkTurnInfo(info);
        });

        onMessage("reaction:played", (payload) => this.game.soundReactions?.receive(payload));

        onMessage("reaction", (payload) => {
            this.game.onNetworkReaction(payload);
        });

        onMessage("gift", (payload) => {
            this.game.onNetworkGift?.(payload);
        });

        onMessage("voice_signal", (payload) => {
            this.game.onNetworkVoiceSignal?.(payload);
        });

        onMessage("msg", (msg) => {
            debugLog("[CLIENT_DEBUG] msg received", {
                key: msg?.key || "",
                time: Number(msg?.time || 0),
                hasValues: Boolean(msg?.values && Object.keys(msg.values).length)
            });
            this.game.renderer.showMessage(this.game.resolveUiMessage?.(msg) || msg.text || "", msg.time);
        });

        onMessage("bot_takeover", (payload) => {
            this.game.onBotTakeover?.(payload);
        });

        onMessage("bot_resume", (payload) => {
            this.game.onBotResume?.(payload);
        });

        onMessage("sound", (name) => {
            // Placement cues follow confirmed board contact, not the earlier unkeyed packet.
            if (name !== "place" && name !== "gosha") this.game.playSound(name);
        });

        onMessage("round_stage", (payload) => {
            this.game.onNetworkRoundStage?.(payload);
        });

        onMessage("score_popup", (score) => {
            this.game.onNetworkScorePopup?.(score);
        });

        onMessage("deal_end", (data) => {
            this.game.onNetworkDealEnd(data);
        });

        onMessage("round_end", (data) => {
            this.game.onNetworkRoundEnd(data);
        });

        onMessage("timeout_continue_result", (payload) => {
            this.game.onTimeoutContinueResult?.(payload);
        });

        onMessage("room_closed", (payload) => {
            debugLog("[CLIENT_DEBUG] room_closed received", payload || {});
            this.game.onRoomClosed(payload);
        });

        activeRoom.onDrop?.(onlyWhileActive(() => {
            // A native SDK reconnect retains the Room object. Do not carry
            // microphone consent or a peer authorization across that outage.
            this.game.voice?.resetRoom?.({ preserveMutes: true });
            this.game.syncVoiceUi?.();
        }));

        activeRoom.onReconnect?.(onlyWhileActive(() => {
            this.awaitingReconnectState = true;
            // The SDK fires onReconnect before rotating the token and sending
            // its JOIN_ROOM ACK. Request the snapshot on the next turn, once
            // the server can answer on this transport.
            setTimeout(onlyWhileActive(() => {
                if (activeRoom.reconnectionToken) this.setStoredReconnectionToken(activeRoom.reconnectionToken);
                if (typeof this.game.onNetworkReconnected === "function") this.game.onNetworkReconnected();
                else this.sendSyncRequest();
            }), 0);
        }));

        activeRoom.onLeave(onlyWhileActive((code) => {
            this.awaitingReconnectState = false;
            debugLog("Left room, code:", code);
            const token = activeRoom.reconnectionToken || this.getStoredReconnectionToken();
            const snapshot = this.game.account?.getStoredGameResumeState?.();
            const shouldReconnect = !this.manualLeaveRequested && Boolean(token);

            if (shouldReconnect) {
                this.lastAccidentalDisconnectAt = Date.now();
                this.game.onNetworkDisconnected?.({ code, reconnecting: true });
                this.room = null;
                this.scheduleReconnect(token, snapshot);
                return;
            }

            this.isMultiplayer = false;
            this.isHost = false;
            this.isGuest = false;
            this.room = null;
            this.manualLeaveRequested = false;
        }));

        activeRoom.onError(onlyWhileActive((code, message) => {
            if (this.isSeatReservationExpired({ code, message })) {
                debugLog("[CLIENT_DEBUG] room_error_seat_reservation_expired", { code, message });
                this.setStoredReconnectionToken('');
                this.clearReconnectState();
                return;
            }
            console.error("Room error:", code, message);
        }));
    }

    leaveRoom({ explicit = false, reason = "menu" } = {}) {
        debugLog("[CLIENT_DEBUG] network:leaveRoom", {
            hasRoom: Boolean(this.room),
            explicit,
            manualLeaveRequested: this.manualLeaveRequested,
            reconnectInProgress: this.reconnectInProgress
        });
        this.lastNetworkLeaveRoomExplicit = Boolean(explicit);
        this.manualLeaveRequested = true;
        this.cancelPendingRoomJoin();
        this.cancelReconnect();
        if (this.room) {
            const shouldSendExplicitLeave = Boolean(explicit && (
                this.room?.state?.gameActive
                || this.game?.gameActive
                || this.game?.isWaitingInOpenRoom?.()
            ));
            if (shouldSendExplicitLeave) {
                this.lastExplicitLeaveSentAt = Date.now();
                try {
                    this.room.send("explicit_leave", {
                        reason: String(reason || "menu").trim() || "menu",
                        ts: this.lastExplicitLeaveSentAt
                    });
                } catch (error) {
                    console.warn("[Network] Failed to send explicit leave marker:", error);
                }
            }
            this.room.leave(explicit);
        }
        this.room = null;
        this.isMultiplayer = false;
        this.isHost = false;
        this.isGuest = false;
    }

    async resumeRoom(reconnectionToken, snapshot = null) {
        const token = String(reconnectionToken || "").trim();
        if (!token) throw new Error("Missing reconnection token");
        if (this.game.canUseOnlineResumeAccount?.(snapshot) === false) {
            throw Object.assign(new Error("Resume account unavailable"), { code: "RECONNECT_CANCELLED" });
        }
        const existing = this.reconnectFlight;
        if (existing?.token === token) return existing.promise;
        if (existing) this.cancelReconnect();

        this.manualLeaveRequested = false;
        this.clearReconnectTimer();
        this.reconnectInProgress = true;
        const epoch = this.reconnectEpoch;
        const accountPlayerId = snapshot?.accountPlayerId || this.game.getOnlineResumeAccountId?.();
        const trackedSnapshot = accountPlayerId ? { ...snapshot, accountPlayerId } : snapshot;
        const flight = { token, promise: null };
        this.reconnectFlight = flight;
        flight.promise = this.openReconnectRoom(token, trackedSnapshot, epoch);
        try {
            return await flight.promise;
        } finally {
            if (this.reconnectFlight === flight) {
                this.reconnectFlight = null;
                this.reconnectInProgress = false;
            }
        }
    }

    async openReconnectRoom(reconnectionToken, snapshot, epoch) {
        const token = String(reconnectionToken || "").trim();
        if (!token) {
            throw new Error("Missing reconnection token");
        }
        debugLog("[CLIENT_DEBUG] network:reconnect", {
            hasSnapshot: Boolean(snapshot),
            tokenLength: token.length
        });
        const initialized = await this.initClient();
        if (!initialized) {
            throw new Error("Colyseus not loaded");
        }

        this.assertReconnectCurrent(epoch, null, snapshot);
        let room;
        try {
            if (this.client?.http) {
                this.client.http.authToken = this.game.account?.getRoomAuthToken?.() || '';
            }
            room = await this.client.reconnect(token);
        } catch (reconnectError) {
            this.assertReconnectCurrent(epoch, null, snapshot);
            if (snapshot?.casualBotTable === true) {
                // Casual games are live-only: never restore them as a normal,
                // potentially ranked match and never discard them for a transient outage.
                if (this.isCasualSeatUnavailable(reconnectError, snapshot)) {
                    throw Object.assign(new Error('casual-session-unavailable'), { code: 'CASUAL_SESSION_UNAVAILABLE' });
                }
                throw reconnectError;
            }
            const expired = this.isSeatReservationExpired(reconnectError);
            // A short-lived seat can expire while the durable room is still restorable.
            const restoredRoom = await this.restoreRoomFromSnapshot(snapshot, expired ? '' : token, epoch).catch((error) => {
                if (error?.code === "RECONNECT_CANCELLED" || this.isResumeFailureTerminal(error, snapshot)) throw error;
                return null;
            });
            if (restoredRoom) return restoredRoom;
            throw reconnectError;
        }
        this.assertReconnectCurrent(epoch, room, snapshot);
        this.activateRoom(room, { isHost: false, isGuest: true, notifyReconnect: true });
        return this.room;
    }

    getDisconnectDebugState() {
        return {
            lastNetworkLeaveRoomExplicit: this.lastNetworkLeaveRoomExplicit,
            lastExplicitLeaveSentAt: Number(this.lastExplicitLeaveSentAt || 0) || 0,
            lastAccidentalDisconnectAt: Number(this.lastAccidentalDisconnectAt || 0) || 0
        };
    }

    async restoreRoomFromSnapshot(snapshot, reconnectionToken, epoch = this.reconnectEpoch) {
        if (snapshot?.casualBotTable === true) return null;
        const roomCode = String(snapshot?.roomCode || '').trim().toUpperCase();
        const restoreSessionId = String(snapshot?.sessionId || '').trim();
        if (!roomCode || !restoreSessionId) return null;
        debugLog("[CLIENT_DEBUG] network:restoreFromSnapshot", {
            roomId: String(snapshot?.roomId || "").trim(),
            roomCode,
            restoreSessionId: restoreSessionId ? "***" : "",
            hasReconnectionToken: Boolean(String(reconnectionToken || "").trim())
        });

        const options = this.buildJoinOptions({
            name: snapshot.playerName || this.game.playerName,
            restoreRoomCode: roomCode,
            restoreRoomId: String(snapshot.roomId || '').trim(),
            restoreSessionId,
            restoreReconnectionToken: reconnectionToken,
            gameMode: String(snapshot?.gameMode || snapshot?.mode || this.game?.currentRoomState?.gameMode || this.game?.currentRoomState?.mode || this.game?.mode || this.game?.getSelectedGameMode?.() || 'telefon').trim() || 'telefon'
        });

        let room = null;
        const resolvedRoomId = await this.resolveRoomId(roomCode).catch(() => null);
        this.assertReconnectCurrent(epoch, null, snapshot);
        if (resolvedRoomId) {
            room = await this.client.joinById(resolvedRoomId, options).catch(() => null);
            this.assertReconnectCurrent(epoch, room, snapshot);
        }
        if (!room) {
            room = await this.client.create("domino", options);
            this.assertReconnectCurrent(epoch, room, snapshot);
        }

        this.activateRoom(room, { isHost: false, isGuest: true, notifyReconnect: true });
        return this.room;
    }

    scheduleReconnect(token, snapshot = null, delayOverride = null) {
        const nextToken = String(token || '').trim();
        if (!nextToken || this.manualLeaveRequested) return;
        if (this.reconnectTimer || this.reconnectFlight || this.reconnectInProgress) return;

        const delay = delayOverride ?? 1000;
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            void this.tryReconnect(nextToken, snapshot || this.game.account?.getStoredGameResumeState?.());
        }, delay);
    }

    async tryReconnect(token, snapshot = null) {
        if (this.manualLeaveRequested || this.reconnectFlight || this.room) return;
        snapshot ||= this.game.account?.getStoredGameResumeState?.();
        if (this.game.canUseOnlineResumeAccount?.(snapshot) === false) return;
        const epoch = this.reconnectEpoch;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            this.scheduleReconnect(token, snapshot, 1500);
            return;
        }

        this.reconnectInProgress = true;
        this.reconnectAttempt += 1;
        try {
            await this.resumeRoom(token, snapshot);
        } catch (error) {
            if (epoch !== this.reconnectEpoch) return;
            this.reconnectInProgress = false;
            if (error?.code === "RECONNECT_CANCELLED") return;
            if (snapshot && this.game.isCurrentResumeSnapshot?.(snapshot) === false) return;
            if (this.isResumeFailureTerminal(error, snapshot)) {
                this.setStoredReconnectionToken('');
                this.clearReconnectTimer();
                this.clearReconnectState();
                this.isMultiplayer = false;
                this.isHost = false;
                this.isGuest = false;
                this.room = null;
                this.game.onNetworkReconnectFailed?.(error, snapshot);
                return;
            }
            console.warn("Reconnect failed:", error);
            if (this.reconnectAttempt < this.maxReconnectAttempts) {
                this.scheduleReconnect(token, snapshot);
            } else {
                this.isMultiplayer = false;
                this.isHost = false;
                this.isGuest = false;
                this.room = null;
                this.game.onNetworkReconnectFailed?.(error, snapshot);
            }
        }
    }

    isRoomConnectionOpen({ allowReconnectSync = false } = {}) {
        this.lastConnectionOpenCheckAt = Date.now();
        if (!this.room) {
            this.lastConnectionOpenResult = false;
            this.lastConnectionBlockedReason = "no_room";
            return false;
        }
        if (this.reconnectInProgress) {
            this.lastConnectionOpenResult = false;
            this.lastConnectionBlockedReason = "reconnect_in_progress";
            return false;
        }
        if (this.awaitingReconnectState && !allowReconnectSync) {
            this.lastConnectionOpenResult = false;
            this.lastConnectionBlockedReason = "awaiting_reconnect_state";
            return false;
        }
        if (this.manualLeaveRequested) {
            this.lastConnectionOpenResult = false;
            this.lastConnectionBlockedReason = "manual_leave_requested";
            return false;
        }

        const readyState =
            this.room?.connection?.readyState ??
            this.room?.connection?.transport?.ws?.readyState ??
            this.room?.connection?.ws?.readyState;

        if (typeof readyState === 'number') {
            const isOpen = readyState === 1;
            this.lastConnectionOpenResult = isOpen;
            this.lastConnectionBlockedReason = isOpen ? "" : `invalid_readyState_${readyState}`;
            return isOpen;
        }

        const connection = this.room.connection;
        if (connection) {
            const isOpen = (typeof connection.isOpen === 'function' ? connection.isOpen() : connection.isOpen) === true;
            this.lastConnectionOpenResult = isOpen;
            this.lastConnectionBlockedReason = isOpen ? "" : "connection_closed_flag";
            return isOpen;
        }

        this.lastConnectionOpenResult = true;
        this.lastConnectionBlockedReason = "";
        return true;
    }

    nextActionId(prefix = "act") {
        this.actionCounter += 1;
        return `${prefix}-${Date.now().toString(36)}-${this.actionCounter.toString(36)}`;
    }

    sendPlay(tileIndex, openEndIndex, actionId = this.nextActionId("play")) {
        if (!this.isRoomConnectionOpen()) return null;
        try {
            if (this.room) {
                this.room.send("play", {
                    tileIndex,
                    openEndIndex,
                    turnVersion: this.getLocalTurnVersion(),
                    actionId
                });
                return actionId;
            }
            return null;
        } catch (error) {
            console.error("sendPlay failed:", error);
            return null;
        }
    }

    sendDraw(actionId = this.nextActionId("draw")) {
        if (!this.isRoomConnectionOpen()) return null;
        try {
            if (this.room) {
                this.room.send("draw", {
                    turnVersion: this.getLocalTurnVersion(),
                    actionId
                });
                return actionId;
            }
            return null;
        } catch (error) {
            console.error("sendDraw failed:", error);
            return null;
        }
    }

    sendPass(actionId = this.nextActionId("pass")) {
        if (!this.isRoomConnectionOpen()) return null;
        try {
            if (this.room) {
                this.room.send("pass", {
                    turnVersion: this.getLocalTurnVersion(),
                    actionId
                });
                return actionId;
            }
            return null;
        } catch (error) {
            console.error("sendPass failed:", error);
            return null;
        }
    }

    sendGosha(actionId = this.nextActionId("gosha")) {
        if (!this.isRoomConnectionOpen()) return null;
        try {
            if (this.room) {
                this.room.send("gosha", {
                    turnVersion: this.getLocalTurnVersion(),
                    actionId
                });
                return actionId;
            }
            return null;
        } catch (error) {
            console.error("sendGosha failed:", error);
            return null;
        }
    }

    sendNextDeal() {
        if (this.isRoomConnectionOpen() && this.room) this.room.send("next_deal", { turnVersion: this.getLocalTurnVersion() });
    }

    sendChooseSeat(seatIndex) {
        debugLog("[CLIENT_DEBUG] seat selection action", {
            seatIndex: Number(seatIndex)
        });
        if (this.isRoomConnectionOpen() && this.room) this.room.send("choose_seat", {
            seatIndex: Number(seatIndex)
        });
    }

    sendResumeControl() {
        if (!this.isRoomConnectionOpen()) return false;
        try {
            if (this.room) {
                this.room.send("resume_control", {});
                return true;
            }
            return false;
        } catch (error) {
            console.error("sendResumeControl failed:", error);
            return false;
        }
    }

    sendSoundReaction(id) {
        if (!this.isRoomConnectionOpen() || (id !== "wow" && id !== "laugh")) return false;
        try {
            this.room.send("reaction:send", { id });
            return true;
        } catch {
            return false;
        }
    }

    sendReaction(type) {
        if (this.room) this.room.send("reaction", { type });
    }

    sendGift(payload) {
        if (this.room) this.room.send("gift", payload || {});
    }

    sendVoiceSignal(payload) {
        if (this.room) this.room.send("voice_signal", payload || {});
    }

    sendSyncRequest() {
        if (!this.isRoomConnectionOpen({ allowReconnectSync: true })) return false;
        try {
            if (this.room) {
                this.room.send("sync_request", {});
                return true;
            }
            return false;
        } catch (error) {
            console.error("sendSyncRequest failed:", error);
            return false;
        }
    }

    async getVoiceConfig() {
        if (this.voiceConfig) return this.voiceConfig;
        if (this.voiceConfigPromise) return this.voiceConfigPromise;

        this.voiceConfigPromise = (async () => {
            const endpoint = this.getGameHttpBase().replace(/\/$/, "");
            const fallback = {
                iceServers: [
                    { urls: ["stun:stun.l.google.com:19302"] },
                    { urls: ["stun:global.stun.twilio.com:3478"] }
                ],
                iceTransportPolicy: "all",
                iceCandidatePoolSize: 2,
                hasTurn: false
            };

            try {
                const response = await fetch(`${endpoint}/api/voice/config`, {
                    method: "GET",
                    credentials: "include",
                    headers: { Accept: "application/json" }
                });
                if (!response.ok) return fallback;
                const data = await response.json().catch(() => null);
                if (!data || !Array.isArray(data.iceServers) || !data.iceServers.length) return fallback;
                const normalized = {
                    iceServers: data.iceServers
                        .map((server) => ({
                            urls: Array.isArray(server?.urls)
                                ? server.urls.map((url) => String(url || "").trim()).filter(Boolean)
                                : [],
                            ...(server?.username ? { username: String(server.username).trim() } : {}),
                            ...(server?.credential ? { credential: String(server.credential).trim() } : {})
                        }))
                        .filter((server) => server.urls.length > 0),
                    iceTransportPolicy: String(data.iceTransportPolicy || "all").trim() || "all",
                    iceCandidatePoolSize: Number(data.iceCandidatePoolSize || 2) || 2,
                    hasTurn: Boolean(data.hasTurn)
                };
                this.voiceConfig = normalized;
                return normalized;
            } catch (error) {
                console.warn("[Network] Voice config fetch failed:", error);
                return fallback;
            } finally {
                this.voiceConfigPromise = null;
            }
        })();

        return this.voiceConfigPromise;
    }
  };

// Make available globally for ES modules
if (typeof window !== 'undefined') {
    window.NetworkManager = NetworkManager;
}
