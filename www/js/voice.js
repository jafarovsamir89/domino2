const DEFAULT_ICE_SERVERS = [
    { urls: "stun:stun.l.google.com:19302" }
];

function isDebugLoggingEnabled() {
    if (typeof window === "undefined") return false;
    try {
        return window.__DOMINO_DEBUG_LOGS === true || window.localStorage?.getItem("dominoDebugLogs") === "true";
    } catch {
        return false;
    }
}

function debugLog(...args) {
    if (isDebugLoggingEnabled()) console.log(...args);
}

function supportsVoiceChat() {
    return typeof RTCPeerConnection !== "undefined"
        && typeof RTCIceCandidate !== "undefined"
        && typeof RTCSessionDescription !== "undefined"
        && typeof navigator !== "undefined"
        && (typeof window === "undefined" || window.isSecureContext || ["localhost", "127.0.0.1"].includes(window.location?.hostname) || !!window.Capacitor)
        && Boolean(navigator.mediaDevices?.getUserMedia);
}

export class VoiceChatManager {
    constructor(game) {
        debugLog("[VOICE_DEBUG] init");
        this.game = game;
        this.peersBySessionId = new Map();
        this.remoteAudioBySessionId = new Map();
        this.voiceEnabledBySessionId = new Map();
        this.remoteSpeaking = new Map();
        this.roomState = null;
        this.localStream = null;
        this.localAudioTrack = null;
        this.isSpeaking = false;
        this.isEnabled = false;
        this.captureEpoch = 0;
        this.capturePending = false;
        this.voiceRoom = null;
        this.pressToTalkButton = null;
        this.activeTalkInput = null;
        this.stopTalkTimer = null;
        this.releaseOnBlur = () => this.stopSpeaking();
        this.disableOnHidden = () => {
            if (document.visibilityState === "hidden") void this.disableVoice();
        };
        this.disableOnPageHide = () => void this.disableVoice();
        this.statusText = "";
        this.iceConfig = null;
        this.iceConfigPromise = null;
        this.iceConfigError = "";
        this.audioPlaybackBlocked = false;
        this.remoteAudioPlayback = new Map();
        this.mutedPlayers = new Set();
        this.authorizedVoicePeers = new Map();
    }

    isAvailable() {
        return supportsVoiceChat() && Boolean(this.game?.network?.room);
    }

    get mySessionId() {
        return this.game?.network?.room?.sessionId || "";
    }

    getVoiceButton() {
        return document.getElementById("voice-btn");
    }

    getVoiceStatusEl() {
        return document.getElementById("voice-status");
    }

    getVoiceSlot() {
        return document.getElementById("voice-slot");
    }

    getRemoteHumanSessions() {
        const players = Array.isArray(this.roomState?.players) ? this.roomState.players : [];
        return players
            .filter((player) => player && !player.isBot && String(player.sessionId || "").trim())
            .map((player) => String(player.sessionId).trim())
            .filter((sessionId) => sessionId && sessionId !== this.mySessionId);
    }

    getModerationTargets(room) {
        const roomId = room?.roomId || room?.id;
        const players = this.roomState?.players;
        if (!roomId || this.roomState?.roomId !== roomId || !Array.isArray(players)
            || !players.some(p => p?.sessionId === room.sessionId && p.isConnected === true)) return null;
        return players
            .filter(p => p?.isConnected === true && !p.isBot && p.sessionId !== room.sessionId)
            .map(p => ({ sessionId: String(p.sessionId || "").trim(), playerId: String(p.playerId || "").trim() }));
    }

    matchesModerationTargets(room, earlier) {
        const latest = this.getModerationTargets(room);
        return Boolean(latest && latest.length === earlier.length && latest.every(
            target => earlier.some(peer => peer.sessionId === target.sessionId && peer.playerId === target.playerId)));
    }

    async checkModeration(room, targets) {
        const account = this.game?.account;
        if (!targets?.length || targets.some(peer => !peer.sessionId || !peer.playerId)
            || typeof account?.getPlayerModeration !== "function") return null;
        const verified = await Promise.all(targets.map(async ({ sessionId, playerId }) => {
            const decision = await account.getPlayerModeration(playerId).catch(() => null);
            if (decision?.targetPlayerId !== playerId || typeof decision?.blocked !== "boolean"
                || typeof decision?.currentPlayerBanned !== "boolean" || typeof decision?.targetPlayerBanned !== "boolean") return null;
            return { sessionId, playerId, allowed: !decision.blocked && !decision.currentPlayerBanned && !decision.targetPlayerBanned };
        }));
        if (verified.some(peer => !peer) || !this.matchesModerationTargets(room, targets)) return null;
        return new Map(verified.filter(peer => peer.allowed).map(peer => [peer.sessionId, peer.playerId]));
    }

    isAuthorizedVoicePeer(sessionId) {
        const playerId = this.authorizedVoicePeers.get(sessionId);
        return Boolean(playerId && this.voiceRoom === this.game?.network?.room
            && this.roomState?.players?.some(p => p.sessionId === sessionId && p.playerId === playerId && p.isConnected === true && !p.isBot));
    }

    showModerationUnavailable() {
        this.clearCapture();
        const message = this.voiceText("voice-moderation-unavailable", "Voice is temporarily unavailable. Try again.");
        this.setStatus(message);
        this.syncVisibility();
        this.game?.renderer?.showMessage?.(message, 2200);
    }

    isPlayerMuted(sessionId) {
        const key = String(sessionId || "").trim();
        return Boolean(key && this.mutedPlayers.has(key));
    }

    setPlayerMuted(sessionId, muted) {
        const key = String(sessionId || "").trim();
        if (!key || key === this.mySessionId) return false;
        const nextMuted = Boolean(muted);
        if (nextMuted) {
            this.mutedPlayers.add(key);
            this.closePeer(key, "muted");
        } else {
            this.mutedPlayers.delete(key);
            if (this.isEnabled && this.localStream && this.voiceEnabledBySessionId.get(key) === true) {
                this.connectPeer(key);
            }
        }
        this.updateSpeakerUi();
        return true;
    }

    toggleMutePlayer(sessionId) {
        const key = String(sessionId || "").trim();
        if (!key || key === this.mySessionId) return false;
        return this.setPlayerMuted(key, !this.isPlayerMuted(key));
    }

    buildRosterReportIconMarkup(size = 16) {
        return this.game?.buildChatHeaderReportIconMarkup?.(size) || `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 4h10l4 4v12H6z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 8v6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="10" cy="17" r="1" fill="currentColor"/></svg>`;
    }

    buildRosterBlockIconMarkup(size = 16) {
        return this.game?.buildChatHeaderBlockIconMarkup?.(size) || `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.8"/><path d="M8.5 8.5l7 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    }

    buildRosterMuteIconMarkup(size = 16, muted = false) {
        if (muted) {
            return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M11 5.5 7.2 9H4v6h3.2L11 18.5V5.5Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M15.5 9.5 20 14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M20 9.5 15.5 14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
        }
        return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M11 5.5 7.2 9H4v6h3.2L11 18.5V5.5Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M15.2 8.8a4.5 4.5 0 0 1 0 6.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M17.8 6.2a8.1 8.1 0 0 1 0 11.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    }

    syncRoomState(roomState = null) {
        try {
            if (this.voiceRoom && this.voiceRoom !== this.game?.network?.room) {
                this.resetRoom();
            }
            this.roomState = roomState;
            
            if (roomState && Array.isArray(roomState.players)) {
                for (const p of roomState.players) {
                    if (p && p.sessionId && p.sessionId !== this.mySessionId) {
                        this.voiceEnabledBySessionId.set(p.sessionId, Boolean(p.voiceEnabled));
                    }
                }
            }

            if (!this.isAvailable()) {
                this.resetRoom();
                return;
            }

            if (!this.isEnabled) {
                this.syncVisibility();
                this.updateSpeakerUi();
                return;
            }

            const activeRemoteEnabled = new Set();
            if (roomState && Array.isArray(roomState.players)) {
                for (const p of roomState.players) {
                    if (p && p.sessionId && p.sessionId !== this.mySessionId && p.voiceEnabled) {
                        activeRemoteEnabled.add(p.sessionId);
                    }
                }
            }

            for (const sessionId of Array.from(this.peersBySessionId.keys())) {
                if (!activeRemoteEnabled.has(sessionId) || this.isPlayerMuted(sessionId) || !this.isAuthorizedVoicePeer(sessionId)) {
                    this.closePeer(sessionId, "sync-disabled");
                }
            }

            if (this.localStream) {
                for (const sessionId of activeRemoteEnabled) {
                    if (!this.peersBySessionId.has(sessionId) && !this.isPlayerMuted(sessionId)) {
                        this.connectPeer(sessionId);
                    }
                }
            }

            this.syncVisibility();
            this.updateSpeakerUi();
        } catch (error) {
            console.warn("[VOICE] Failed to sync voice state", error);
        }
    }

    voiceText(key, fallback) {
        const translated = this.game?.t?.(key);
        return translated && translated !== key ? translated : fallback;
    }

    ensurePressToTalkButton(slot) {
        if (!slot || !document.createElement || !slot.appendChild) return null;
        if (this.pressToTalkButton?.parentNode === slot) return this.pressToTalkButton;
        const button = document.createElement("button");
        button.type = "button";
        button.id = "voice-ptt-btn";
        button.className = "voice-unlock-btn voice-ptt-btn";
        button.style.touchAction = "none";
        const finish = (input) => {
            if (this.activeTalkInput !== input) return;
            this.stopSpeaking();
        };
        button.addEventListener("pointerdown", (event) => {
            if (event.button !== 0 || event.isPrimary === false || this.activeTalkInput) return;
            if (!this.startSpeaking(`pointer:${event.pointerId}`)) return;
            event.preventDefault();
            try { button.setPointerCapture?.(event.pointerId); } catch {}
        });
        for (const eventType of ["pointerup", "pointercancel", "lostpointercapture"]) {
            button.addEventListener(eventType, (event) => finish(`pointer:${event.pointerId}`));
        }
        button.addEventListener("pointerleave", (event) => {
            if (!button.hasPointerCapture?.(event.pointerId)) finish(`pointer:${event.pointerId}`);
        });
        button.addEventListener("keydown", (event) => {
            if (![" ", "Enter"].includes(event.key)) return;
            event.preventDefault();
            if (!event.repeat && !this.activeTalkInput) this.startSpeaking(`key:${event.key}`);
        });
        button.addEventListener("keyup", (event) => {
            if (![" ", "Enter"].includes(event.key)) return;
            event.preventDefault();
            finish(`key:${event.key}`);
        });
        button.addEventListener("blur", () => this.stopSpeaking());
        button.addEventListener("contextmenu", (event) => event.preventDefault());
        slot.appendChild(button);
        this.pressToTalkButton = button;
        return button;
    }

    syncVisibility() {
        if (this.voiceRoom && this.voiceRoom !== this.game?.network?.room) this.resetRoom();
        const slot = this.getVoiceSlot();
        const button = this.getVoiceButton();
        const online = Boolean(this.game?.network?.room);
        const available = this.isAvailable();
        if (slot) slot.classList.toggle("is-hidden", !online);
        if (button) {
            button.disabled = !available || this.capturePending;
            button.classList.toggle("is-ready", available);
            button.classList.toggle("is-speaking", available && this.isSpeaking);
            button.setAttribute("aria-pressed", String(available && this.isEnabled));
            button.setAttribute("aria-busy", String(this.capturePending));
        }
        if (!online) {
            this.setStatus("");
        } else if (!available) {
            this.setStatus(this.voiceText("voice-unavailable", "Voice unavailable"));
        } else if (!this.statusText) {
            this.setStatus(this.voiceText("voice-join-muted", "Join voice with microphone muted"));
        }
        const talkButton = this.isEnabled ? this.ensurePressToTalkButton(slot) : this.pressToTalkButton;
        if (talkButton) {
            const title = this.voiceText("voice-push-to-talk", "Hold to talk");
            talkButton.hidden = !available || !this.isEnabled;
            talkButton.disabled = !available || !this.isEnabled;
            talkButton.classList.toggle("is-speaking", this.isSpeaking);
            talkButton.textContent = title;
            talkButton.title = title;
            talkButton.setAttribute("aria-label", title);
        }
        this.updateAudioUnlockUi();
    }

    setStatus(text = "") {
        this.statusText = String(text || "");
        const el = this.getVoiceStatusEl();
        if (el) {
            el.setAttribute?.("aria-live", "polite");
            if (el.textContent !== this.statusText) el.textContent = this.statusText;
        }
        const button = this.getVoiceButton();
        if (button) {
            const title = this.isEnabled
                ? this.voiceText("voice-leave", "Leave voice chat")
                : (this.statusText || this.voiceText("voice-join-muted", "Join voice with microphone muted"));
            button.title = title;
            button.setAttribute("aria-label", title);
        }
    }

    sendLocalVoiceState() {
        try {
            this.game?.network?.sendVoiceSignal?.({
                kind: "state",
                enabled: this.isEnabled,
                speaking: this.isSpeaking,
                name: this.game?.playerName || ""
            });
        } catch {
            // Transport can close while releasing the microphone.
        }
    }

    addCaptureListeners() {
        globalThis.window?.addEventListener?.("blur", this.releaseOnBlur);
        globalThis.window?.addEventListener?.("pagehide", this.disableOnPageHide);
        globalThis.document?.addEventListener?.("visibilitychange", this.disableOnHidden);
    }

    removeCaptureListeners() {
        globalThis.window?.removeEventListener?.("blur", this.releaseOnBlur);
        globalThis.window?.removeEventListener?.("pagehide", this.disableOnPageHide);
        globalThis.document?.removeEventListener?.("visibilitychange", this.disableOnHidden);
    }

    releaseTracks(stream = this.localStream) {
        for (const track of stream?.getTracks?.() || stream?.getAudioTracks?.() || []) {
            try { track.enabled = false; } catch {}
            try { track.stop(); } catch {}
        }
    }

    startSpeaking(input = "external") {
        const track = this.localAudioTrack;
        if (!this.isEnabled || this.isSpeaking || !track || track.readyState === "ended"
            || !this.isAvailable() || this.voiceRoom !== this.game?.network?.room
            || globalThis.document?.visibilityState === "hidden"
            || !Array.from(this.authorizedVoicePeers.keys()).some(id => this.isAuthorizedVoicePeer(id))) return false;
        this.activeTalkInput = input;
        this.isSpeaking = true;
        track.enabled = true;
        this.sendLocalVoiceState();
        this.setStatus(this.voiceText("voice-speaking", "Speaking"));
        this.syncVisibility();
        // Safety cutoff if an operating-system gesture swallows the release event.
        this.stopTalkTimer = setTimeout(() => this.stopSpeaking(), 15000);
        return true;
    }

    stopSpeaking() {
        clearTimeout(this.stopTalkTimer);
        this.stopTalkTimer = null;
        this.activeTalkInput = null;
        const wasSpeaking = this.isSpeaking;
        this.isSpeaking = false;
        if (this.localAudioTrack) this.localAudioTrack.enabled = false;
        if (wasSpeaking && this.voiceRoom === this.game?.network?.room) this.sendLocalVoiceState();
        if (this.isEnabled && wasSpeaking) {
            this.setStatus(this.voiceText("voice-push-to-talk", "Hold to talk"));
            this.syncVisibility();
        }
    }

    async toggleVoice() {
        if (!this.isAvailable() || this.capturePending) return;
        if (this.isEnabled) {
            await this.disableVoice();
        } else {
            await this.enableVoice();
        }
    }

    async enableVoice() {
        if (this.isEnabled || this.capturePending || !this.isAvailable()) return false;
        const room = this.game?.network?.room;
        const epoch = ++this.captureEpoch;
        this.voiceRoom = room;
        this.capturePending = true;
        this.addCaptureListeners();
        this.setStatus(this.voiceText("voice-checking-availability", "Checking voice availability…"));
        this.syncVisibility();

        const targets = this.getModerationTargets(room);
        const authorized = await this.checkModeration(room, targets).catch(() => null);
        if (epoch !== this.captureEpoch || room !== this.game?.network?.room
            || globalThis.document?.visibilityState === "hidden") {
            if (epoch === this.captureEpoch) this.resetRoom();
            return false;
        }
        if (!authorized) {
            this.showModerationUnavailable();
            return false;
        }
        if (!authorized.size) {
            this.clearCapture();
            const message = this.voiceText("voice-unavailable", "Voice unavailable");
            this.setStatus(message);
            this.syncVisibility();
            this.game?.renderer?.showMessage?.(message, 2200);
            return false;
        }
        this.authorizedVoicePeers = authorized;
        this.setStatus(this.voiceText("voice-requesting", "Requesting microphone access"));

        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
                video: false
            });
            if (epoch !== this.captureEpoch || room !== this.game?.network?.room
                || globalThis.document?.visibilityState === "hidden") {
                this.releaseTracks(stream);
                if (epoch === this.captureEpoch) this.resetRoom();
                return false;
            }
            if (!this.matchesModerationTargets(room, targets)) {
                this.releaseTracks(stream);
                this.showModerationUnavailable();
                return false;
            }
            const tracks = stream.getAudioTracks();
            if (!tracks.length) throw Object.assign(new Error("No microphone"), { name: "NotFoundError" });
            for (const track of tracks) track.enabled = false;
            this.localStream = stream;
            this.localAudioTrack = tracks[0];
            this.capturePending = false;
            this.isEnabled = true;
            this.isSpeaking = false;
            const track = this.localAudioTrack;
            track.addEventListener?.("ended", () => {
                if (this.localAudioTrack !== track) return;
                void this.disableVoice();
                this.showCaptureError({ name: "NotReadableError" });
            }, { once: true });
            this.sendLocalVoiceState();

            for (const sessionId of this.getRemoteHumanSessions()) {
                if (this.voiceEnabledBySessionId.get(sessionId) === true) this.connectPeer(sessionId);
            }
            this.setStatus(this.voiceText("voice-push-to-talk", "Hold to talk"));
            this.syncVisibility();
            this.updateSpeakerUi();
            return true;
        } catch (error) {
            if (this.localStream !== stream) this.releaseTracks(stream);
            if (epoch !== this.captureEpoch) return false;
            await this.disableVoice();
            this.showCaptureError(error);
            return false;
        }
    }

    showCaptureError(error) {
        const messages = {
            NotAllowedError: ["voice-denied", "Microphone access denied"],
            SecurityError: ["voice-denied", "Microphone access denied"],
            NotFoundError: ["voice-no-microphone", "No microphone available"],
            NotReadableError: ["voice-microphone-busy", "Microphone unavailable or in use"],
            AbortError: ["voice-microphone-busy", "Microphone unavailable or in use"]
        };
        const [key, fallback] = messages[error?.name] || ["voice-unavailable", "Voice unavailable"];
        const text = this.voiceText(key, fallback);
        this.setStatus(text);
        this.game?.renderer?.showMessage?.(text, 2200);
    }

    async disableVoice() {
        const shouldSignal = this.isEnabled && this.voiceRoom === this.game?.network?.room;
        this.clearCapture();
        if (shouldSignal) this.sendLocalVoiceState();

        for (const sessionId of new Set([...this.peersBySessionId.keys(), ...this.remoteAudioBySessionId.keys()])) {
            this.closePeer(sessionId, "local-disabled");
        }
        this.setStatus(this.voiceText("voice-join-muted", "Join voice with microphone muted"));
        this.syncVisibility();
        this.updateSpeakerUi();
    }

    clearCapture() {
        this.captureEpoch += 1;
        this.capturePending = false;
        this.isEnabled = false;
        this.isSpeaking = false;
        this.voiceRoom = null;
        this.authorizedVoicePeers.clear();
        this.activeTalkInput = null;
        clearTimeout(this.stopTalkTimer);
        this.stopTalkTimer = null;
        this.removeCaptureListeners();
        this.releaseTracks();
        this.localAudioTrack = null;
        this.localStream = null;
    }

    connectPeer(remoteSessionId) {
        const targetSessionId = String(remoteSessionId || "").trim();
        if (!targetSessionId || targetSessionId === this.mySessionId || this.isPlayerMuted(targetSessionId)
            || !this.isAuthorizedVoicePeer(targetSessionId)) return null;

        let peer = this.peersBySessionId.get(targetSessionId);
        if (peer) return peer;

        const initiator = this.mySessionId < targetSessionId;
        debugLog(`[VOICE_DEBUG] peer:create ${this.mySessionId} ${targetSessionId} initiator ${initiator}`);

        try {
            peer = new RTCPeerConnection(this.getPeerConfig());
        } catch (error) {
            console.warn("[VOICE] Failed to create peer connection:", error);
            return null;
        }
        this.peersBySessionId.set(targetSessionId, peer);

        if (this.localStream && this.localAudioTrack) {
            peer.addTrack(this.localAudioTrack, this.localStream);
        }

        peer.onicecandidate = (event) => {
            if (event.candidate && this.peersBySessionId.get(targetSessionId) === peer) {
                debugLog(`[VOICE_DEBUG] ice:send ${targetSessionId}`);
                this.sendSignal(targetSessionId, "candidate", { candidate: event.candidate });
            }
        };

        peer.ontrack = (event) => {
            if (this.peersBySessionId.get(targetSessionId) !== peer || this.isPlayerMuted(targetSessionId)) return;
            debugLog(`[VOICE_DEBUG] remote:ontrack ${targetSessionId}`);
            const stream = event.streams?.[0] || (event.track ? new MediaStream([event.track]) : null);
            if (stream) {
                this.attachRemoteStream(targetSessionId, stream);
            }
        };

        if (initiator) {
            void this.startOffer(targetSessionId);
        }

        return peer;
    }

    async startOffer(remoteSessionId) {
        const peer = this.peersBySessionId.get(remoteSessionId);
        if (!peer) return;
        try {
            const offer = await peer.createOffer();
            await peer.setLocalDescription(offer);
            if (this.peersBySessionId.get(remoteSessionId) !== peer) return;
            debugLog(`[VOICE_DEBUG] offer:send ${remoteSessionId}`);
            this.sendSignal(remoteSessionId, "offer", { description: peer.localDescription });
        } catch (error) {
            console.warn("[Voice] createOffer failed for", remoteSessionId, error);
        }
    }

    async handleSignal(payload = {}) {
        if (!this.isAvailable()) return;
        const fromSessionId = String(payload.fromSessionId || "").trim();
        const targetSessionId = String(payload.targetSessionId || "").trim();
        if (!fromSessionId || fromSessionId === this.mySessionId) return;

        if (payload.kind === "state") {
            const enabled = Boolean(payload.enabled);
            debugLog(`[VOICE_DEBUG] voice:state:receive ${fromSessionId} enabled ${enabled}`);
            this.voiceEnabledBySessionId.set(fromSessionId, enabled);
            if (this.isPlayerMuted(fromSessionId)) {
                this.closePeer(fromSessionId, "muted");
                this.updateSpeakerUi();
                return;
            }
            if (payload.speaking) {
                this.remoteSpeaking.set(fromSessionId, {
                    speaking: true,
                    name: String(payload.name || "").trim()
                });
            } else {
                this.remoteSpeaking.delete(fromSessionId);
            }

            if (enabled) {
                if (this.isEnabled && this.localStream && !this.peersBySessionId.has(fromSessionId)) {
                    this.connectPeer(fromSessionId);
                }
            } else {
                if (this.peersBySessionId.has(fromSessionId)) {
                    this.closePeer(fromSessionId, "remote-disabled");
                }
            }
            this.updateSpeakerUi();
            return;
        }

        if (payload.kind !== "state" && targetSessionId !== this.mySessionId) {
            const logKind = (payload.kind === "candidate" || payload.kind === "ice") ? "ice" : payload.kind;
            debugLog(`[VOICE_DEBUG] ${logKind}:receive ${fromSessionId} ${targetSessionId} ignored`);
            return;
        }

        if (this.isPlayerMuted(fromSessionId) || !this.isAuthorizedVoicePeer(fromSessionId)) {
            debugLog(`[VOICE_DEBUG] ${payload.kind}:receive ${fromSessionId} not authorized locally`);
            return;
        }

        let peer = this.peersBySessionId.get(fromSessionId);
        if (!peer && this.isEnabled && this.localStream && this.voiceEnabledBySessionId.get(fromSessionId) === true) {
            peer = this.connectPeer(fromSessionId);
        }
        if (!peer) return;

        try {
            if (payload.kind === "offer") {
                debugLog(`[VOICE_DEBUG] offer:receive ${fromSessionId} ${targetSessionId} accepted`);
                await peer.setRemoteDescription(new RTCSessionDescription(payload.description || payload.sdp));
                await this.flushQueuedCandidates(peer);
                const answer = await peer.createAnswer();
                await peer.setLocalDescription(answer);
                if (this.peersBySessionId.get(fromSessionId) !== peer) return;
                debugLog(`[VOICE_DEBUG] answer:send ${fromSessionId}`);
                this.sendSignal(fromSessionId, "answer", { description: peer.localDescription });
                return;
            }

            if (payload.kind === "answer") {
                debugLog(`[VOICE_DEBUG] answer:receive ${fromSessionId} ${targetSessionId} accepted`);
                await peer.setRemoteDescription(new RTCSessionDescription(payload.description || payload.sdp));
                await this.flushQueuedCandidates(peer);
                return;
            }

            if (payload.kind === "candidate" || payload.kind === "ice") {
                debugLog(`[VOICE_DEBUG] ice:receive ${fromSessionId} ${targetSessionId} accepted`);
                const candidate = payload.candidate;
                if (candidate) {
                    if (peer.remoteDescription) {
                        await peer.addIceCandidate(new RTCIceCandidate(candidate));
                    } else {
                        peer._queuedCandidates = peer._queuedCandidates || [];
                        peer._queuedCandidates.push(candidate);
                    }
                }
                return;
            }
        } catch (error) {
            console.warn("[Voice] signal handling failed:", error);
        }
    }

    async flushQueuedCandidates(peer) {
        if (!peer?.remoteDescription || !Array.isArray(peer._queuedCandidates) || !peer._queuedCandidates.length) return;
        const queued = peer._queuedCandidates.splice(0);
        for (const item of queued) {
            try {
                await peer.addIceCandidate(new RTCIceCandidate(item));
            } catch (error) {
                console.warn("[Voice] queued candidate failed:", error);
            }
        }
    }

    sendSignal(targetSessionId, kind, data = {}) {
        if (!this.game?.network?.room) return;
        this.game.network.sendVoiceSignal({
            kind,
            targetSessionId,
            ...data
        });
    }

    attachRemoteStream(sessionId, stream) {
        if (!this.isEnabled || this.voiceRoom !== this.game?.network?.room || this.isPlayerMuted(sessionId)) return;
        let audio = this.remoteAudioBySessionId.get(sessionId);
        if (!audio) {
            audio = document.createElement("audio");
            audio.id = "audio-element-" + sessionId;
            audio.autoplay = true;
            audio.playsInline = true;
            audio.preload = "auto";
            audio.className = "voice-remote-audio";
            audio.dataset.sessionId = sessionId;
            audio.style.display = "none";
            audio.muted = false;
            audio.volume = 1;
            document.body.appendChild(audio);
            this.remoteAudioBySessionId.set(sessionId, audio);
        }
        audio.srcObject = stream;
        
        audio.play().then(() => {
            if (this.remoteAudioBySessionId.get(sessionId) !== audio) return;
            debugLog(`[VOICE_DEBUG] audio:play:success ${sessionId}`);
            this.remoteAudioPlayback.set(sessionId, true);
            this.audioPlaybackBlocked = Array.from(this.remoteAudioPlayback.values()).some((playing) => playing === false);
            this.updateAudioUnlockUi();
            this.updateSpeakerUi();
        }).catch((error) => {
            if (this.remoteAudioBySessionId.get(sessionId) !== audio) return;
            this.remoteAudioPlayback.set(sessionId, false);
            this.audioPlaybackBlocked = true;
            debugLog(`[VOICE_DEBUG] audio:play:error ${sessionId} ${error?.name || error}`);
            this.updateAudioUnlockUi();
            this.updateSpeakerUi();
        });
    }

    closePeer(sessionId, reason) {
        debugLog(`[VOICE_DEBUG] peer:close ${sessionId} ${reason}`);
        const peer = this.peersBySessionId.get(sessionId);
        if (peer) {
            try { peer.close(); } catch {}
        }
        this.peersBySessionId.delete(sessionId);
        
        const audio = this.remoteAudioBySessionId.get(sessionId);
        if (audio) {
            try { audio.srcObject = null; } catch {}
            audio.remove();
        }
        this.remoteAudioBySessionId.delete(sessionId);
        this.remoteSpeaking.delete(sessionId);
        this.remoteAudioPlayback.delete(sessionId);
        if (!this.remoteAudioBySessionId.size) {
            this.audioPlaybackBlocked = false;
        }
        this.updateAudioUnlockUi();
        this.updateSpeakerUi();
    }

    resetRoom({ preserveMutes = false } = {}) {
        this.clearCapture();
        this.roomState = null;
        this.setStatus("");
        this.audioPlaybackBlocked = false;
        if (!preserveMutes) this.mutedPlayers.clear();
        for (const sessionId of new Set([...this.peersBySessionId.keys(), ...this.remoteAudioBySessionId.keys()])) {
            this.closePeer(sessionId, "room-reset");
        }
        this.peersBySessionId.clear();
        this.remoteAudioBySessionId.clear();
        this.voiceEnabledBySessionId.clear();
        this.remoteSpeaking.clear();
        this.remoteAudioPlayback.clear();
        this.syncVisibility();
        this.updateSpeakerUi();
    }

    destroy() {
        this.resetRoom();
        this.pressToTalkButton?.remove();
        this.pressToTalkButton = null;
    }

    updateAudioUnlockUi() {
        const button = document.getElementById("voice-unlock-btn");
        if (!button) return;
        const shouldShow = this.audioPlaybackBlocked && this.isAvailable();
        button.classList.toggle("is-hidden", !shouldShow);
        const title = this.game?.t?.("voice-enable-sound") || "Enable sound";
        button.textContent = title;
        button.title = title;
        button.setAttribute("aria-label", title);
    }

    async unlockRemoteAudio() {
        const audioEntries = Array.from(this.remoteAudioBySessionId.entries());
        if (!audioEntries.length) {
            this.audioPlaybackBlocked = false;
            this.updateAudioUnlockUi();
            return true;
        }

        let unlocked = false;
        for (const [sessionId, audio] of audioEntries) {
            if (!audio) continue;
            try {
                audio.muted = false;
                audio.volume = 1;
                await audio.play();
                if (this.remoteAudioBySessionId.get(sessionId) !== audio) continue;
                debugLog(`[VOICE_DEBUG] audio:play:success ${sessionId}`);
                this.remoteAudioPlayback.set(sessionId, true);
                unlocked = true;
            } catch (error) {
                if (this.remoteAudioBySessionId.get(sessionId) !== audio) continue;
                this.remoteAudioPlayback.set(sessionId, false);
                debugLog(`[VOICE_DEBUG] audio:play:error ${sessionId} ${error?.name || error}`);
            }
        }

        this.audioPlaybackBlocked = Array.from(this.remoteAudioPlayback.values()).some((playing) => playing === false);
        this.updateAudioUnlockUi();
        this.updateSpeakerUi();
        return unlocked;
    }

    updateSpeakerUi() {
        const activeNames = [];
        const players = Array.isArray(this.roomState?.players) ? this.roomState.players : [];
        const playerBySession = new Map(players.map((player) => [String(player.sessionId || ""), player]));
        for (const [sessionId, state] of this.remoteSpeaking.entries()) {
            if (!state?.speaking) continue;
            
            const peer = this.peersBySessionId.get(sessionId);
            const isConn = peer && (peer.connectionState === "connected" || peer.iceConnectionState === "connected" || peer.iceConnectionState === "completed");
            if (!isConn) continue;

            if (this.remoteAudioPlayback.get(sessionId) === false) continue;

            const name = playerBySession.get(sessionId)?.name || state.name || "";
            if (name) activeNames.push(name);
        }

        const button = this.getVoiceButton();
        if (button) {
            button.classList.toggle("has-remote-voice", activeNames.length > 0);
            button.dataset.remoteSpeakers = String(activeNames.length);
        }

        const statusEl = this.getVoiceStatusEl();
        if (statusEl) statusEl.textContent = "";

        const visibleSessions = this.getRemoteHumanSessions();
        const rosterToggle = document.getElementById("voice-roster-toggle");
        const rosterPanel = document.getElementById("voice-roster-panel");
        const rosterBadge = rosterToggle?.querySelector(".voice-roster-toggle-badge");
        const rosterTitle = document.getElementById("voice-roster-title");
        const rosterCount = document.getElementById("voice-roster-count");
        const hasVisibleSessions = visibleSessions.length > 0;
        if (rosterToggle) {
            const label = this.game?.t?.("voice-roster-toggle") || "Players";
            rosterToggle.hidden = !hasVisibleSessions;
            rosterToggle.dataset.remoteSpeakers = String(visibleSessions.length);
            rosterToggle.setAttribute("aria-label", hasVisibleSessions ? `${label} (${visibleSessions.length})` : label);
            rosterToggle.setAttribute("title", hasVisibleSessions ? `${label} (${visibleSessions.length})` : label);
            rosterToggle.setAttribute("aria-expanded", String(Boolean(rosterPanel && rosterPanel.classList.contains("open") && !rosterPanel.hidden)));
            rosterToggle.classList.toggle("has-speakers", hasVisibleSessions);
            if (rosterBadge) {
                rosterBadge.textContent = String(visibleSessions.length);
                rosterBadge.hidden = !hasVisibleSessions;
            }
        }
        if (rosterPanel) {
            if (!hasVisibleSessions) {
                rosterPanel.classList.remove("open");
                rosterPanel.hidden = true;
                rosterPanel.setAttribute("aria-hidden", "true");
            } else if (!rosterPanel.hidden && !rosterPanel.classList.contains("open")) {
                rosterPanel.classList.add("open");
                rosterPanel.setAttribute("aria-hidden", "false");
            }
        }
        if (rosterTitle) {
            rosterTitle.textContent = this.game?.t?.("voice-roster-toggle") || "Players";
        }
        if (rosterCount) {
            rosterCount.textContent = String(visibleSessions.length);
        }

        const speakersEl = document.getElementById("voice-speakers");
        if (speakersEl) {
            speakersEl.innerHTML = "";
            const players = Array.isArray(this.roomState?.players) ? this.roomState.players : [];
            const playerBySession = new Map(players.map((player) => [String(player.sessionId || ""), player]));
            if (visibleSessions.length) {
                visibleSessions.forEach((sessionId) => {
                    const player = playerBySession.get(sessionId);
                    const muted = this.isPlayerMuted(sessionId);
                    const speaker = document.createElement("div");
                    speaker.className = `voice-speaker${muted ? " is-muted" : ""}`;
                    const name = player?.name || this.game?.format?.("online-waiting-slot", { index: visibleSessions.indexOf(sessionId) + 1 }) || sessionId;
                    const targetPlayerId = String(player?.playerId || player?.userId || player?.id || "").trim();
                    const label = document.createElement("button");
                    label.type = "button";
                    label.className = "voice-speaker-label";
                    label.textContent = name;
                    label.title = this.game?.t?.("player-profile-open") || "Open profile";
                    label.addEventListener("click", () => {
                        if (!player) return;
                        this.game?.openPlayerProfileModal?.(player);
                    });

                    const actions = document.createElement("div");
                    actions.className = "voice-speaker-actions";

                    const reportBtn = document.createElement("button");
                    reportBtn.type = "button";
                    reportBtn.className = "btn voice-speaker-action-btn voice-speaker-report-btn";
                    reportBtn.innerHTML = this.buildRosterReportIconMarkup(16);
                    reportBtn.title = this.game?.t?.("player-profile-report") || "Report";
                    reportBtn.setAttribute("aria-label", this.game?.t?.("player-profile-report") || "Report");
                    reportBtn.addEventListener("click", () => {
                        if (!player) return;
                        this.game?.openPlayerReportModal?.(player, { category: "voice" });
                    });

                    const blockBtn = document.createElement("button");
                    blockBtn.type = "button";
                    blockBtn.className = "btn voice-speaker-action-btn voice-speaker-block-btn is-danger";
                    blockBtn.innerHTML = this.buildRosterBlockIconMarkup(16);
                    blockBtn.title = this.game?.t?.("player-profile-block") || "Block";
                    blockBtn.setAttribute("aria-label", this.game?.t?.("player-profile-block") || "Block");
                    blockBtn.addEventListener("click", async () => {
                        if (!targetPlayerId) return;
                        try {
                            await this.game?.account?.blockPlayer?.(targetPlayerId);
                            this.setPlayerMuted(sessionId, true);
                            this.game?.renderer?.showMessage?.(this.game?.t?.("player-profile-blocked") || "Blocked", 1400);
                            void (async () => {
                                try {
                                    await this.game?.loadFriendsPage?.();
                                } catch {}
                            })();
                        } catch (error) {
                            this.game?.renderer?.showMessage?.(error?.message || this.game?.t?.("player-profile-block-failed") || "Unable to block", 1800);
                        }
                    });

                    const btn = document.createElement("button");
                    btn.type = "button";
                    btn.className = "btn voice-speaker-action-btn voice-speaker-mute-btn";
                    btn.innerHTML = this.buildRosterMuteIconMarkup(16, muted);
                    const muteLabel = muted
                        ? (this.game?.t?.("voice-unmute-player") || "Unmute")
                        : (this.game?.t?.("voice-mute-player") || "Mute");
                    btn.title = muteLabel;
                    btn.setAttribute("aria-label", muteLabel);
                    btn.addEventListener("click", () => {
                        this.toggleMutePlayer(sessionId);
                    });

                    actions.appendChild(reportBtn);
                    actions.appendChild(blockBtn);
                    actions.appendChild(btn);
                    speaker.appendChild(label);
                    speaker.appendChild(actions);
                    speakersEl.appendChild(speaker);
                });
            }
        }

        const chips = document.querySelectorAll('.room-player-chip[data-session-id]');
        chips.forEach((chip) => {
            const sessionId = String(chip.dataset.sessionId || "");
            const peer = this.peersBySessionId.get(sessionId);
            const isConn = peer && (peer.connectionState === "connected" || peer.iceConnectionState === "connected" || peer.iceConnectionState === "completed");
            const isSpeaking = !this.isPlayerMuted(sessionId) && isConn && (this.remoteSpeaking.get(sessionId)?.speaking || false) && (this.remoteAudioPlayback.get(sessionId) !== false);
            chip.classList.toggle("speaking", isSpeaking);
            chip.classList.toggle("is-muted", this.isPlayerMuted(sessionId));
        });
    }

    async prefetchIceConfig() {
        if (this.iceConfig || this.iceConfigPromise) return this.iceConfig || null;
        this.iceConfigPromise = this.resolveIceConfig().finally(() => {
            this.iceConfigPromise = null;
        });
        return this.iceConfigPromise;
    }

    async resolveIceConfig() {
        const fallback = {
            iceServers: DEFAULT_ICE_SERVERS,
            iceTransportPolicy: "all",
            iceCandidatePoolSize: 2,
            hasTurn: false
        };

        try {
            const config = await this.game?.network?.getVoiceConfig?.();
            if (!config || !Array.isArray(config.iceServers) || !config.iceServers.length) {
                this.iceConfig = fallback;
                return fallback;
            }

            const normalized = {
                iceServers: config.iceServers
                    .map((server) => ({
                        urls: Array.isArray(server?.urls)
                            ? server.urls.map((url) => String(url || "").trim()).filter(Boolean)
                            : [],
                        ...(server?.username ? { username: String(server.username).trim() } : {}),
                        ...(server?.credential ? { credential: String(server.credential).trim() } : {})
                    }))
                    .filter((server) => server.urls.length > 0),
                iceTransportPolicy: String(config.iceTransportPolicy || "all").trim() || "all",
                iceCandidatePoolSize: Number(config.iceCandidatePoolSize || 2) || 2,
                hasTurn: Boolean(config.hasTurn)
            };

            if (!normalized.iceServers.length) {
                this.iceConfig = fallback;
                return fallback;
            }

            this.iceConfig = normalized;
            return normalized;
        } catch (error) {
            this.iceConfigError = String(error?.message || error || "");
            this.iceConfig = fallback;
            return fallback;
        }
    }

    getPeerConfig() {
        const config = this.iceConfig || {
            iceServers: DEFAULT_ICE_SERVERS,
            iceTransportPolicy: "all",
            iceCandidatePoolSize: 2,
            hasTurn: false
        };
        return {
            iceServers: config.iceServers || DEFAULT_ICE_SERVERS,
            iceTransportPolicy: config.iceTransportPolicy || "all",
            iceCandidatePoolSize: config.iceCandidatePoolSize || 2
        };
    }
}
