const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const test = require("node:test");

const load = import("../../js/sounds.js");
function store(entries = {}) {
    const data = new Map(Object.entries(entries));
    return { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
}

function fakeContext() {
    const sources = [];
    const params = [];
    const calls = [];
    const connect = () => ({ connect(next) { this.connectedTo = next; return next; }, disconnect() {} });
    const ctx = {
        state: "suspended", currentTime: 2, destination: {}, sources, params, calls,
        createGain() {
            const param = {
                value: 1, setValueAtTime(value) { this.value = value; },
                setTargetAtTime(value) { this.value = value; },
                exponentialRampToValueAtTime() {}
            };
            const result = { ...connect(), gain: param }; params.push(param); return result;
        },
        createBuffer(_, length) { const data = new Float32Array(length); return { getChannelData: () => data }; },
        source(kind) {
            const result = { ...connect(), kind, frequency: {}, starts: 0, stops: 0,
                start() { this.starts++; }, stop() { this.stops++; this.onended?.(); } };
            sources.push(result);
            return result;
        },
        createBufferSource() { return this.source("buffer"); },
        async decodeAudioData() { return { duration: .35 }; },
        createOscillator() { return this.source("oscillator"); },
        async resume() { calls.push("resume"); this.state = "running"; },
        async suspend() { calls.push("suspend"); this.state = "suspended"; },
        async close() { calls.push("close"); this.state = "closed"; }
    };
    return ctx;
}

test("optional music defaults off; legacy explicit consent and bounded independent preferences survive reload", async () => {
    const { StudioAudio, AUDIO_PREFS_KEY, readAudioPreferences } = await load;
    assert.equal(readAudioPreferences(store()).music, false);
    assert.equal(readAudioPreferences(store({ domino_music_muted: "false" })).music, true);
    const storage = store();
    const first = new StudioAudio({ storage });
    first.setPreference("effects", false);
    first.setPreference("effectsVolume", 135);
    first.setPreference("music", true);
    first.setPreference("musicVolume", -5);
    assert.deepEqual(new StudioAudio({ storage }).getPreferences(), {
        effects: false, effectsVolume: 100, music: true, musicVolume: 0
    });
    assert.equal(readAudioPreferences(store({ [AUDIO_PREFS_KEY]: "{" })).music, false);
});

test("untrusted background events never acquire context; trusted gesture starts muted-opt-in, cues and ducking", async () => {
    const { StudioAudio } = await load;
    const context = fakeContext();
    let creations = 0;
    let hidden = false;
    const mixer = new StudioAudio({ createContext: () => { creations++; return context; }, isHidden: () => hidden });
    assert.equal(await mixer.unlock(), false);
    assert.equal(mixer.play("place"), false);
    assert.equal(creations, 0);
    assert.equal(await mixer.unlock({ gesture: true }), true);
    assert.equal(creations, 1);
    assert.equal(context.sources.length, 0);
    mixer.setPreference("music", true);
    assert.equal(context.sources[0].kind, "buffer");
    assert.equal(context.sources[0].loop, true);
    assert.equal(context.sources[0].starts, 1);
    mixer.armScene("game");
    assert.equal(context.sources.filter(s => s.kind === "buffer").length, 1);
    const unducked = context.params[1].value;
    mixer.setVoiceActive(true);
    assert.ok(context.params[1].value < unducked / 4);
    assert.equal(mixer.play("place"), true);
    assert.equal(mixer.play("place"), false);
    mixer.setPreference("effects", false);
    assert.equal(mixer.play("score"), false);
    assert.equal(context.params[0].value, 0);
    assert.ok(context.params[1].value > 0);
    hidden = true;
    mixer.pauseAudio();
    assert.equal(context.sources[0].stops, 1);
    assert.equal(context.state, "suspended");
    assert.equal(await mixer.unlock({ gesture: true }), false);
    hidden = false;
    assert.equal(await mixer.resumePageAudio(), true);
    assert.equal(context.sources.filter(s => s.kind === "buffer").length, 2);
    mixer.destroy();
    assert.equal(context.state, "closed");
});

test("effects, optional music and reactions use independent buses and survive reload", async () => {
    const { StudioAudio } = await load;
    const preferenceStore = store();
    const context = fakeContext();
    const mixer = new StudioAudio({ storage: preferenceStore, createContext: () => context });
    mixer.setPreference("effects", false);
    mixer.setPreference("effectsVolume", 0);
    assert.equal(await mixer.unlock(), false);
    assert.equal(await mixer.unlock({ gesture: true }), true);
    assert.equal(mixer.play("place"), false);
    assert.equal(await mixer.playReaction(new ArrayBuffer(4)), true);
    const reaction = context.sources[0];
    assert.equal(reaction.connectedTo, mixer.buses.reactions);
    assert.equal(context.params[0].value, 0);
    assert.equal(context.params[1].value, 0); // background music stays off
    mixer.setReactionsEnabled(false);
    assert.equal(reaction.stops, 1);
    assert.equal(context.params[2].value, 0);
    assert.equal(await mixer.playReaction(new ArrayBuffer(4)), false);
    mixer.setPreference("effectsVolume", 55);
    mixer.setPreference("effects", true);
    mixer.setPreference("music", true);
    assert.equal(mixer.play("place"), true);
    assert.ok(context.params[0].value > 0);
    assert.ok(context.params[1].value > 0);
    const restored = new StudioAudio({ storage: preferenceStore });
    assert.equal(restored.reactionsEnabled, false);
    assert.equal(restored.getPreferences().effects, true);
    assert.equal(restored.getPreferences().music, true);
});

test("returning from background or toggling mute does not play a delayed reaction", async () => {
    const { StudioAudio } = await load;
    const context = fakeContext();
    let settleDecode;
    context.decodeAudioData = () => new Promise(resolve => { settleDecode = resolve; });
    const mixer = new StudioAudio({ createContext: () => context });
    assert.equal(await mixer.unlock({ gesture: true }), true);
    const oldSound = mixer.playReaction(new ArrayBuffer(4));
    mixer.pauseAudio();
    assert.equal(mixer.play("place"), false);
    await mixer.resumePageAudio();
    settleDecode({ duration: .35 });
    assert.equal(await oldSound, false);
    const pending = mixer.playReaction(new ArrayBuffer(8));
    mixer.setReactionsEnabled(false);
    mixer.setReactionsEnabled(true);
    settleDecode({ duration: .35 });
    assert.equal(await pending, false);
    assert.equal(context.sources.length, 0);
});

test("browser-blocked context resume remains silent and fails soft", async () => {
    const { StudioAudio } = await load;
    const context = fakeContext();
    context.resume = () => Promise.reject(new Error("NotAllowedError"));
    const mixer = new StudioAudio({ createContext: () => context });
    mixer.setPreference("music", true);
    assert.equal(await mixer.unlock({ gesture: true }), false);
    assert.equal(mixer.play("win"), false);
    assert.equal(context.sources.length, 0);
});

test("original instrumental samples are bounded, deterministic and loop without a hard seam", async () => {
    const { renderStudioLoop } = await load;
    const first = renderStudioLoop();
    const second = renderStudioLoop();
    assert.equal(first.length, 522144);
    assert.deepEqual(first, second);
    const peak = first.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    const rms = Math.sqrt(first.reduce((sum, value) => sum + value * value, 0) / first.length);
    assert.ok(peak < .29 && peak > .08, `peak ${peak}`);
    assert.ok(rms > .014 && rms < .08, `rms ${rms}`);
    assert.ok(Math.abs(first[0] - first.at(-1)) < .01);
});

test("offline and Android asset paths refer only to synchronized local audio code", async () => {
    const root = path.resolve(__dirname, "../..");
    for (const file of ["index.html","js/app.js","js/sounds.js","js/translations.js","css/baku.css","sw.js"]) {
        assert.equal(fs.readFileSync(path.join(root, file), "utf8"), fs.readFileSync(path.join(root, "www", file), "utf8"), file);
    }
    const source = fs.readFileSync(path.join(root, "js/sounds.js"), "utf8");
    assert.doesNotMatch(source, /getUserMedia|assets\/sounds\//);
    const app = fs.readFileSync(path.join(root, "js/app.js"), "utf8");
    const worker = fs.readFileSync(path.join(root, "sw.js"), "utf8");
    const reactions = fs.readFileSync(path.join(root, "js/sound-reactions.js"), "utf8");
    const soundEntry = app.match(/sounds\.js\?v=[a-z0-9-]+/i)?.[0];
    assert.ok(soundEntry && worker.includes("/js/" + soundEntry) && reactions.includes("./" + soundEntry));
    for (const id of ["wow", "laugh"]) {
        const clip = "assets/sounds/reactions/" + id + ".mp3";
        const content = fs.readFileSync(path.join(root, clip));
        assert.ok(content.length > 100 && content.length < 20_000, "bundled voice cue stays small");
        assert.deepEqual(content, fs.readFileSync(path.join(root, "www", clip)));
        assert.ok(worker.includes("/" + clip));
    }
});
