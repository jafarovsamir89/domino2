const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("voice stun config does not contain invalid transport query strings", () => {
    const files = [
        path.resolve(__dirname, "../../js/voice.js"),
        path.resolve(__dirname, "../../www/js/voice.js"),
        path.resolve(__dirname, "../../js/network.js"),
        path.resolve(__dirname, "../../www/js/network.js"),
        path.resolve(__dirname, "../../server/index.js")
    ];

    for (const file of files) {
        const source = fs.readFileSync(file, "utf8");
        assert.equal(source.includes("stun:global.stun.twilio.com:3478?transport=udp"), false, `${path.basename(file)} still contains invalid STUN URL`);
    }
});

test("voice syncRoomState and ensurePeer fail soft when RTCPeerConnection throws", async () => {
    const originalDocument = global.document;
    const originalNavigator = global.navigator;
    const originalRTCPeerConnection = global.RTCPeerConnection;
    const originalRTCIceCandidate = global.RTCIceCandidate;
    const originalRTCSessionDescription = global.RTCSessionDescription;
    const warnings = [];

    Object.defineProperty(global, "document", {
        value: {
            getElementById(id) {
                if (id === "voice-slot" || id === "voice-btn" || id === "voice-status") {
                    return {
                        classList: {
                            toggle() {},
                            add() {},
                            remove() {}
                        },
                        disabled: false,
                        title: "",
                        textContent: "",
                        setAttribute() {}
                    };
                }
                return null;
            },
            querySelectorAll() {
                return [];
            }
        },
        configurable: true
    });
    Object.defineProperty(global, "navigator", {
        value: {
            mediaDevices: {
                getUserMedia: async () => ({ getAudioTracks: () => [] })
            }
        },
        configurable: true
    });
    global.RTCPeerConnection = class {
        constructor() {
            throw new Error("bad ice");
        }
    };
    global.RTCIceCandidate = class {};
    global.RTCSessionDescription = class {};

    const originalWarn = console.warn;
    console.warn = (...args) => {
        warnings.push(args.map((value) => String(value)).join(" "));
    };

    try {
        const { VoiceChatManager } = await import("../../js/voice.js");
        const game = {
            network: {
                room: { roomId: "table", sessionId: "session-me" },
                getVoiceConfig: async () => ({
                    iceServers: [{ urls: ["stun:global.stun.twilio.com:3478"] }],
                    iceTransportPolicy: "all",
                    iceCandidatePoolSize: 2,
                    hasTurn: false
                })
            },
            t: (key) => key,
            renderer: {
                showMessage() {}
            }
        };
        const voice = new VoiceChatManager(game);

        assert.doesNotThrow(() => voice.syncRoomState({
            roomId: "table",
            players: [
                { sessionId: "session-me", isBot: false, playerId: "me", isConnected: true },
                { sessionId: "session-other", isBot: false, playerId: "other", isConnected: true }
            ]
        }));
        voice.voiceRoom = game.network.room;
        voice.authorizedVoicePeers.set("session-other", "other");
        assert.equal(voice.connectPeer("session-other"), null);
        assert.ok(warnings.some((entry) => entry.includes("[VOICE] Failed to create peer connection:")));
    } finally {
        console.warn = originalWarn;
        if (typeof originalDocument !== "undefined") {
            Object.defineProperty(global, "document", { value: originalDocument, configurable: true });
        } else {
            delete global.document;
        }
        if (typeof originalNavigator !== "undefined") {
            Object.defineProperty(global, "navigator", { value: originalNavigator, configurable: true });
        } else {
            delete global.navigator;
        }
        global.RTCPeerConnection = originalRTCPeerConnection;
        global.RTCIceCandidate = originalRTCIceCandidate;
        global.RTCSessionDescription = originalRTCSessionDescription;
    }
});


test("voice relay withholds unrecognized moderation results and recovers without caching a temporary failure", async () => {
    const source = fs.readFileSync(path.resolve(__dirname, "../DominoRoom.js"), "utf8");
    const start = source.indexOf("    async canRelayVoiceBetweenSessions(");
    const end = source.indexOf("    async relayVoiceSignal(", start);
    assert.ok(start >= 0 && end > start);
    let calls = 0;
    let status = "503";
    let now = 100_000;
    const decide = vm.runInNewContext("({" + source.slice(start, end) + "}).canRelayVoiceBetweenSessions", {
        process: { env: {} },
        Date: { now: () => now },
        console: { warn() {} },
        fetch: async () => {
            calls++;
            if (status === "network") throw new Error("temporary local failure");
            if (status === "503") return { ok: false };
            const decision = { targetPlayerId: "peer", blocked: status === "blocked", currentPlayerBanned: false, targetPlayerBanned: false };
            if (status === "incomplete") delete decision.currentPlayerBanned;
            if (status === "wrong-recipient") decision.targetPlayerId = "somebody-else";
            return { ok: true, json: async () => ({ item: decision }) };
        }
    });
    const participants = {
        sender: { playerId: "owner", authToken: "local-fixture" },
        listener: { playerId: "peer", authToken: "local-fixture" }
    };
    const room = {
        voiceModerationCache: new Map(),
        getVoiceModerationCacheKey: (a,b) => a + ":" + b,
        getPlayerIdentityForSession: id => participants[id] || {}
    };
    const check = () => decide.call(room, "sender", "listener");
    for (const state of ["503", "network", "wrong-recipient", "incomplete"]) {
        status = state;
        assert.equal(await check(), false, state);
        assert.equal(room.voiceModerationCache.size, 0);
    }
    status = "healthy";
    assert.equal(await check(), true);
    const requestsAtGrant = calls;
    now += 9_999;
    assert.equal(await check(), true);
    assert.equal(calls, requestsAtGrant, "known decisions retain the existing 10s window");
    now += 2;
    status = "blocked";
    assert.equal(await check(), false);
    const requestsAtDeny = calls;
    status = "healthy";
    assert.equal(await check(), false);
    assert.equal(calls, requestsAtDeny, "known denial is cached too");
    now += 10_001;
    assert.equal(await check(), true);
    participants.sender.authToken = "";
    assert.equal(await check(), false);
});
