const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const voicePath = path.resolve(__dirname, "../../js/voice.js");
const voiceSource = fs.readFileSync(voicePath, "utf8");
const appSource = fs.readFileSync(path.resolve(__dirname, "../../js/app.js"), "utf8");

function element() {
    const listeners = new Map();
    const attributes = new Map();
    return {
        listeners, attributes, style: {}, dataset: {}, textContent: "",
        classList: { toggle() {}, remove() {}, contains() { return false; } },
        setAttribute(key, value) { attributes.set(key, value); },
        addEventListener(type, fn) { listeners.set(type, fn); },
        dispatch(type, event = {}) { return listeners.get(type)?.({ preventDefault() {}, stopPropagation() {}, ...event }); },
        appendChild(child) { child.parentNode = this; },
        remove() { this.parentNode = null; },
        setPointerCapture() {},
        hasPointerCapture() { return true; }
    };
}

function audioStream() {
    const track = { enabled: true, readyState: "live", stopCalls: 0, stop() { this.stopCalls++; this.readyState = "ended"; } };
    return { track, getAudioTracks: () => [track], getTracks: () => [track] };
}

const permitted = id => ({ targetPlayerId: id, blocked: false, currentPlayerBanned: false, targetPlayerBanned: false });
const roster = (roomId, sessionId) => ({ roomId, players: [
    { sessionId, playerId: "me", isConnected: true },
    { sessionId: "other", playerId: "peer", isConnected: true }
] });

function setup(getUserMedia, getPlayerModeration = async (id) => permitted(id)) {
    const elements = Object.fromEntries(["voice-btn", "voice-status", "voice-slot", "voice-unlock-btn"].map(id => [id, element()]));
    const window = { ...element(), isSecureContext: true };
    const document = {
        ...element(), visibilityState: "visible",
        createElement: element,
        getElementById: (id) => elements[id] || null,
        querySelectorAll: () => []
    };
    const signals = [];
    const messages = [];
    const context = {
        window, document,
        navigator: { mediaDevices: { getUserMedia } },
        RTCPeerConnection: class {}, RTCIceCandidate: class {}, RTCSessionDescription: class {},
        clearTimeout, setTimeout, console
    };
    vm.createContext(context);
    vm.runInContext(voiceSource.replace("export class VoiceChatManager", "class VoiceChatManager") + "\nglobalThis.VoiceChatManager = VoiceChatManager;", context);
    const game = {
        network: { room: { roomId: "table", sessionId: "mine" }, isMultiplayer: true, sendVoiceSignal: (s) => signals.push(s) },
        account: { getPlayerModeration },
        renderer: { showMessage(text) { messages.push(text); } },
        t: (key) => key,
        syncVoiceUi() { this.voice.syncVisibility(); }
    };
    const manager = new context.VoiceChatManager(game);
    game.voice = manager;
    manager.syncRoomState(roster("table", "mine"));
    const start = appSource.indexOf("    setupVoiceUI() {");
    const end = appSource.indexOf("    syncVoiceUi() {", start);
    assert.ok(start >= 0 && end > start);
    const liveAppSetup = vm.runInContext("({\n" + appSource.slice(start, end) + "}).setupVoiceUI", context);
    liveAppSetup.call(game);
    return { elements, window, document, manager, game, signals, messages };
}

test("actual app voice click prompts by request only and joins with muted microphone", async () => {
    const stream = audioStream();
    let requests = 0;
    const { manager, elements, signals } = setup(async () => { requests++; return stream; });
    assert.equal(requests, 0);
    assert.equal(signals.length, 0);
    await elements["voice-btn"].dispatch("click");
    assert.equal(requests, 1);
    assert.equal(stream.track.enabled, false);
    assert.equal(manager.isEnabled, true);
    assert.deepEqual(signals.map(({ enabled, speaking }) => [enabled, speaking]), [[true, false]]);
    const ptt = manager.pressToTalkButton;
    assert.equal(ptt.id, "voice-ptt-btn");
    assert.equal(ptt.hidden, false);
    ptt.dispatch("pointerdown", { pointerId: 5, button: 0 });
    assert.equal(stream.track.enabled, true);
    ptt.dispatch("pointerup", { pointerId: 6 });
    assert.equal(stream.track.enabled, true);
    ptt.dispatch("pointercancel", { pointerId: 5 });
    assert.equal(stream.track.enabled, false);
    ptt.dispatch("keydown", { key: " " });
    assert.equal(stream.track.enabled, true);
    ptt.dispatch("keyup", { key: " " });
    assert.equal(stream.track.enabled, false);
    await elements["voice-btn"].dispatch("click");
    assert.equal(stream.track.stopCalls, 1);
    assert.equal(ptt.hidden, true);
    assert.deepEqual(signals.map(({ enabled, speaking }) => [enabled, speaking]), [
        [true, false], [true, true], [true, false], [true, true], [true, false], [false, false]
    ]);
});

test("blur stops outgoing audio; hidden document releases microphone and does not re-prompt", async () => {
    const stream = audioStream();
    let requests = 0;
    const { manager, elements, window, document, signals } = setup(async () => { requests++; return stream; });
    await elements["voice-btn"].dispatch("click");
    assert.equal(manager.startSpeaking(), true);
    window.dispatch("blur");
    assert.equal(stream.track.enabled, false);
    assert.equal(manager.isEnabled, true);
    document.visibilityState = "hidden";
    document.dispatch("visibilitychange");
    assert.equal(stream.track.stopCalls, 1);
    assert.equal(manager.isEnabled, false);
    document.visibilityState = "visible";
    document.dispatch("visibilitychange");
    assert.equal(requests, 1);
    assert.equal(manager.isSpeaking, false);
    assert.equal(signals.at(-1).enabled, false);
});

test("late getUserMedia after a room reset cannot publish and closes captured tracks", async () => {
    const stream = audioStream();
    let resolve, requested;
    const captureRequested = new Promise(r => { requested = r; });
    const { manager, elements, game, signals } = setup(() => new Promise((r) => { resolve = r; requested(); }));
    const waiting = elements["voice-btn"].dispatch("click");
    await captureRequested;
    manager.mutedPlayers.add("other");
    manager.resetRoom({ preserveMutes: true });
    game.network.room = { sessionId: "fresh-session" };
    manager.syncRoomState({ players: [] });
    resolve(stream);
    await waiting;
    assert.equal(stream.track.stopCalls, 1);
    assert.equal(stream.track.enabled, false);
    assert.equal(manager.localStream, null);
    assert.equal(manager.isEnabled, false);
    assert.equal(manager.isPlayerMuted("other"), true);
    assert.deepEqual(signals, []);
});

test("permission denial or absent device does not advertise voice joined", async () => {
    let name = "NotAllowedError";
    const { elements, manager, signals, messages } = setup(async () => {
        throw Object.assign(new Error("unavailable"), { name });
    });
    await elements["voice-btn"].dispatch("click");
    assert.equal(messages.at(-1), "Microphone access denied");
    name = "NotFoundError";
    await elements["voice-btn"].dispatch("click");
    assert.equal(messages.at(-1), "No microphone available");
    assert.equal(manager.capturePending, false);
    assert.equal(manager.isEnabled, false);
    assert.deepEqual(signals, []);
});

test("ordinary room teardown releases mute scope and voice can be explicitly rejoined later", async () => {
    const streams = [audioStream(), audioStream()];
    const { manager, elements, game } = setup(async () => streams.shift());
    const old = streams[0];
    await elements["voice-btn"].dispatch("click");
    manager.mutedPlayers.add("other");
    manager.destroy();
    game.network.room = { roomId: "next", sessionId: "new-room" };
    manager.syncRoomState(roster("next", "new-room"));
    assert.equal(old.track.stopCalls, 1);
    assert.equal(manager.isPlayerMuted("other"), false);
    assert.equal(manager.isEnabled, false);
    await elements["voice-btn"].dispatch("click");
    assert.equal(manager.isEnabled, true);
    assert.equal(manager.isSpeaking, false);
    assert.equal(manager.localAudioTrack.enabled, false);
    manager.destroy();
});

test("a moderation outage does not acquire audio or join voice, and recovery still requires a new click", async () => {
    const stream = audioStream();
    let requests = 0;
    let response = "offline";
    const { manager, elements, signals, messages } = setup(
        async () => { requests++; return stream; },
        async (id) => {
            if (response === "offline") throw new Error("temporary outage");
            if (response === "partial") return { targetPlayerId: id, blocked: false };
            return permitted(id);
        }
    );
    await elements["voice-btn"].dispatch("click");
    assert.equal(requests, 0);
    assert.deepEqual(signals, []);
    assert.equal(messages.at(-1), "Voice is temporarily unavailable. Try again.");
    assert.equal(elements["voice-btn"].attributes.get("aria-pressed"), "false");

    response = "partial";
    await elements["voice-btn"].dispatch("click");
    assert.equal(requests, 0);
    assert.equal(manager.isEnabled, false);
    response = "healthy";
    assert.equal(requests, 0, "network recovery does not opt the player in");
    await elements["voice-btn"].dispatch("click");
    assert.equal(requests, 1);
    assert.equal(manager.isEnabled, true);
    assert.equal(stream.track.enabled, false);
    assert.deepEqual(signals.map(({ enabled, speaking }) => [enabled, speaking]), [[true, false]]);
    assert.equal(manager.startSpeaking(), true);
    manager.stopSpeaking();
    assert.equal(stream.track.enabled, false);
    manager.destroy();
});

test("a known moderation denial does not request capture or announce voice availability", async () => {
    let capture = 0;
    const { elements, manager, messages, signals } = setup(
        async () => { capture++; return audioStream(); },
        async (id) => ({ ...permitted(id), blocked: true })
    );
    await elements["voice-btn"].dispatch("click");
    assert.equal(capture, 0);
    assert.deepEqual(signals, []);
    assert.equal(manager.isEnabled, false);
    assert.equal(messages.at(-1), "Voice unavailable");
});

test("authorization that resolves after leaving cannot start capture", async () => {
    let resolve, audio = 0;
    const { game, manager, elements, signals } = setup(
        async () => { audio++; return audioStream(); },
        () => new Promise(r => { resolve = r; })
    );
    const waiting = elements["voice-btn"].dispatch("click");
    await Promise.resolve();
    manager.resetRoom();
    game.network.room = { roomId: "different", sessionId: "next" };
    manager.syncRoomState(roster("different", "next"));
    if (resolve) resolve(permitted("peer"));
    await waiting;
    assert.equal(audio, 0);
    assert.deepEqual(signals, []);
});

test("a four-seat opt-in does not give blocked or newly seen sessions a voice peer", async () => {
    const { manager, elements } = setup(async () => audioStream(), async id => ({
        ...permitted(id),
        targetPlayerBanned: id === "blocked"
    }));
    const state = roster("table", "mine");
    state.players.push(
        { sessionId: "green", playerId: "permitted", isConnected: true },
        { sessionId: "blocked-seat", playerId: "blocked", isConnected: true }
    );
    manager.syncRoomState(state);
    await elements["voice-btn"].dispatch("click");
    assert.equal(manager.isEnabled, true);
    assert.equal(manager.isAuthorizedVoicePeer("other"), true);
    assert.equal(manager.isAuthorizedVoicePeer("green"), true);
    assert.equal(manager.isAuthorizedVoicePeer("blocked-seat"), false);
    state.players[3] = { sessionId: "new-seat", playerId: "new-account", isConnected: true };
    manager.syncRoomState(state);
    assert.equal(manager.isAuthorizedVoicePeer("new-seat"), false);
    assert.equal(manager.connectPeer("new-seat"), null);
    manager.destroy();
});

test("Capacitor web bundle uses the same voice code", () => {
    assert.equal(fs.readFileSync(path.resolve(__dirname, "../../www/js/voice.js"), "utf8"), voiceSource);
});
