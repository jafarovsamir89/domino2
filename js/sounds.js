// Offline procedural audio for Bakı Studio. Never captures audio or touches WebRTC.
export const AUDIO_PREFS_KEY = "domino_audio_v3";
const DEFAULTS = Object.freeze({ effects: true, music: false, effectsVolume: 55, musicVolume: 25 });
const REACTION_PREFS_KEY = "dominoSoundReactionsEnabled";
const VOLUME = { effects: 0.26, music: 0.17, reactions: 0.21 };
const MAX_CUE_AGE_MS = 1200;
const PITCH = (midi) => 440 * 2 ** ((midi - 69) / 12);
const CUES = {
    place: [[178, 0, .086, .58, "triangle"], [279, .008, .040, .18], [132, .030, .055, .18]],
    draw: [[196, 0, .081, .33, "triangle"], [262, .065, .065, .3]],
    pass: [[185, 0, .11, .35], [138, .078, .12, .30]],
    score: [[392, 0, .20, .38], [523, .055, .21, .35], [659, .12, .25, .24]],
    win: [[392, 0, .23, .28], [523, .085, .23, .33], [659, .17, .26, .33], [784, .26, .32, .32]],
    gosha: [[176, 0, .09, .50, "triangle"], [392, .055, .18, .28], [659, .14, .23, .32]]
};

function boundedPercent(value, fallback) {
    return typeof value === "number" && Number.isFinite(value)
        ? Math.round(Math.min(100, Math.max(0, value))) : fallback;
}

export function readAudioPreferences(storage) {
    try {
        const saved = JSON.parse(storage?.getItem(AUDIO_PREFS_KEY) || "null");
        if (saved && typeof saved === "object") return {
            effects: typeof saved.effects === "boolean" ? saved.effects : DEFAULTS.effects,
            music: typeof saved.music === "boolean" ? saved.music : DEFAULTS.music,
            effectsVolume: boundedPercent(saved.effectsVolume, DEFAULTS.effectsVolume),
            musicVolume: boundedPercent(saved.musicVolume, DEFAULTS.musicVolume)
        };
        // Earlier versions opted users into autoplay. Only an explicit historical setting is migrated.
        return { ...DEFAULTS, music: storage?.getItem("domino_music_muted") === "false" };
    } catch {
        return { ...DEFAULTS };
    }
}

// Original chord arpeggiation. No samples, external audio URLs, or audio downloads.
// This output is computed once on demand and reused for both the lobby and table.
export function renderStudioLoop(sampleRate = 22050) {
    const beat = .74;
    const notes = [
        [45,57,64,60], [48,55,62,67], [41,57,65,60], [43,55,62,64],
        [45,60,67,64], [48,55,62,67], [41,57,64,60], [43,59,62,55]
    ];
    const samples = new Float32Array(Math.round(notes.length * 4 * beat * sampleRate));
    for (let bar = 0; bar < notes.length; bar++) {
        notes[bar].forEach((midi, index) => {
            const offset = Math.round((bar * 4 + index * .83) * beat * sampleRate);
            const duration = Math.round((index === 0 ? 2.62 : 1.52) * sampleRate);
            const step = 2 * Math.PI * PITCH(midi) / sampleRate;
            const amplitude = index === 0 ? .14 : .087;
            for (let i = 0; i < duration; i++) {
                const f = i / duration;
                const attack = Math.min(1, f * 35);
                const envelope = attack * (1 - f) ** 3;
                samples[(offset + i) % samples.length] += amplitude * envelope *
                    (Math.sin(step * i) + .14 * Math.sin(step * i * 2));
            }
        });
    }
    return samples;
}

export class StudioAudio {
    constructor({ storage, createContext, isHidden } = {}) {
        this.storage = storage;
        this.createContext = createContext;
        this.isHidden = isHidden || (() => false);
        this.prefs = readAudioPreferences(storage);
        this.reactionsEnabled = true;
        try { this.reactionsEnabled = storage?.getItem(REACTION_PREFS_KEY) !== "0"; } catch {}
        this.decodedReactions = new WeakMap();
        this.reactionSources = new Set();
        this.reactionRevision = 0;
        this.pageSuspended = false;
        this.context = null;
        this.buses = {};
        this.ambientBuffer = null;
        this.ambient = null;
        this.scene = "menu";
        this.lastCueAt = new Map();
        this.activeSources = new Set();
        this.unlocked = false;
        this.duck = false;
        this.resumeFlight = null;
        this.closed = false;
        this.onChange = null;
    }

    getPreferences() {
        return { ...this.prefs };
    }

    canUseAudio() {
        return Boolean(this.createContext && !this.closed);
    }

    setPreference(key, value) {
        if (!(key in DEFAULTS) || !Object.hasOwn(DEFAULTS, key)) return;
        this.prefs[key] = typeof DEFAULTS[key] === "boolean"
            ? Boolean(value)
            : boundedPercent(value, this.prefs[key]);
        if ((key === "effects" || key === "effectsVolume") && (!this.prefs.effects || !this.prefs.effectsVolume)) {
            this.stopSources(this.activeSources);
        }
        try { this.storage?.setItem(AUDIO_PREFS_KEY, JSON.stringify(this.prefs)); } catch {}
        this.applyMix();
        this.refreshMusic();
        this.onChange?.();
    }

    setReactionsEnabled(enabled) {
        const next = Boolean(enabled);
        if (next === this.reactionsEnabled) return;
        this.reactionsEnabled = next;
        if (!next) this.stopReactions();
        try { this.storage?.setItem(REACTION_PREFS_KEY, next ? "1" : "0"); } catch {}
        this.applyMix();
        this.onChange?.();
    }

    audioVisible() {
        return !this.pageSuspended && !this.isHidden() && !this.closed;
    }

    stopSources(sources) {
        for (const source of sources) {
            try { source.stop(); } catch {}
            try { source.disconnect(); } catch {}
        }
        sources.clear();
    }

    stopReactions() {
        ++this.reactionRevision;
        this.stopSources(this.reactionSources);
    }

    armScene(scene) {
        this.scene = scene;
        this.applyMix();
        this.refreshMusic();
    }

    setVoiceActive(active) {
        if (this.duck === Boolean(active)) return;
        this.duck = Boolean(active);
        this.applyMix();
    }

    initContext() {
        if (this.context) return this.context;
        const context = this.createContext?.();
        if (!context) return null;
        this.context = context;
        this.buses.effects = context.createGain();
        this.buses.music = context.createGain();
        this.buses.effects.connect(context.destination);
        this.buses.music.connect(context.destination);
        this.buses.reactions = context.createGain();
        this.buses.reactions.connect(context.destination);
        this.applyMix();
        return context;
    }

    unlock({ gesture = false } = {}) {
        if (!this.canUseAudio() || !this.audioVisible() || (!gesture && !this.unlocked)) return Promise.resolve(false);
        if (!this.reactionsEnabled && (!this.prefs.effects || !this.prefs.effectsVolume) && (!this.prefs.music || !this.prefs.musicVolume)) {
            return Promise.resolve(false);
        }
        if (this.resumeFlight) return this.resumeFlight;
        try {
            const context = this.initContext();
            if (!context) return Promise.resolve(false);
            if (context.state === "running") {
                this.unlocked = true;
                this.refreshMusic();
                return Promise.resolve(true);
            }
            this.resumeFlight = Promise.resolve(context.resume()).then(() => {
                if (!this.audioVisible() || context.state !== "running") {
                    if (!this.audioVisible() && !this.closed) this.pauseAudio();
                    return false;
                }
                this.unlocked = true;
                this.refreshMusic();
                return true;
            }, () => false).finally(() => { this.resumeFlight = null; });
            return this.resumeFlight;
        } catch {
            return Promise.resolve(false);
        }
    }

    applyMix() {
        if (!this.context || this.closed) return;
        const now = this.context.currentTime;
        // Preserve separate voice playback volume; only duck our own music/SFX busses.
        for (const kind of ["effects", "music"]) {
            const gain = this.prefs[kind] && this.audioVisible()
                ? VOLUME[kind] * this.prefs[`${kind}Volume`] / 100
                    * (this.duck ? (kind === "music" ? .18 : .68) : 1)
                    * (kind === "music" && this.scene === "game" ? .78 : 1)
                : 0;
            this.buses[kind].gain.setTargetAtTime(gain, now, .018);
        }
        this.buses.reactions.gain.setTargetAtTime(
            this.reactionsEnabled && this.audioVisible() ? VOLUME.reactions * (this.duck ? .45 : 1) : 0, now, .018
        );
    }

    refreshMusic() {
        const context = this.context;
        if (!this.unlocked || !this.audioVisible() || context?.state !== "running"
            || !this.prefs.music || !this.prefs.musicVolume || !this.scene) {
            this.stopLoop();
            return;
        }
        if (this.ambient) return;
        try {
            if (!this.ambientBuffer) {
                const sampleRate = 22050;
                const samples = renderStudioLoop(sampleRate);
                this.ambientBuffer = context.createBuffer(1, samples.length, sampleRate);
                this.ambientBuffer.getChannelData(0).set(samples);
            }
            const source = context.createBufferSource();
            source.buffer = this.ambientBuffer;
            source.loop = true;
            source.connect(this.buses.music);
            source.start();
            this.ambient = source;
        } catch {
            this.ambient = null;
        }
    }

    stopLoop() {
        const source = this.ambient;
        this.ambient = null;
        if (!source) return;
        try { source.stop(); } catch {}
        try { source.disconnect(); } catch {}
    }

    play(name) {
        const context = this.context;
        const cue = Object.hasOwn(CUES, name) ? CUES[name] : null;
        if (!cue || !this.unlocked || !this.audioVisible() || !this.prefs.effects || !this.prefs.effectsVolume
            || context?.state !== "running") return false;
        const now = context.currentTime;
        if (now - (this.lastCueAt.get(name) ?? -Infinity) < (name === "win" ? .55 : .045)) return false;
        if (this.activeSources.size + cue.length > 24) return false;
        this.lastCueAt.set(name, now);
        try {
            for (const [hz, delay, duration, amplitude, type] of cue) {
                const start = now + delay;
                const tone = context.createOscillator();
                const envelope = context.createGain();
                tone.type = type || "sine";
                tone.frequency.value = hz;
                envelope.gain.setValueAtTime(.0001, start);
                envelope.gain.exponentialRampToValueAtTime(amplitude, start + .007);
                envelope.gain.exponentialRampToValueAtTime(.0001, start + duration);
                tone.connect(envelope).connect(this.buses.effects);
                this.activeSources.add(tone);
                tone.onended = () => {
                    this.activeSources.delete(tone);
                    tone.disconnect();
                    envelope.disconnect();
                };
                tone.start(start);
                tone.stop(start + duration + .01);
            }
            return true;
        } catch {
            return false;
        }
    }

    async playReaction(bytes, allowed = () => true) {
        const { context, reactionRevision } = this;
        const startedAt = performance.now();
        const canPlay = () => allowed() && this.unlocked && this.audioVisible() && this.reactionsEnabled
            && this.reactionRevision === reactionRevision && context?.state === "running"
            && performance.now() - startedAt < MAX_CUE_AGE_MS;
        if (!canPlay()) return false;
        try {
            let decoded = this.decodedReactions.get(bytes);
            if (!decoded) {
                decoded = Promise.resolve(context.decodeAudioData(bytes.slice(0))).catch(error => {
                    this.decodedReactions.delete(bytes);
                    throw error;
                });
                this.decodedReactions.set(bytes, decoded);
            }
            const buffer = await decoded;
            if (!canPlay() || this.reactionSources.size >= 2) return false;
            const source = context.createBufferSource();
            source.buffer = buffer;
            source.connect(this.buses.reactions);
            source.onended = () => { this.reactionSources.delete(source); source.disconnect(); };
            source.start();
            this.reactionSources.add(source);
            return true;
        } catch {
            return false;
        }
    }

    pauseAudio() {
        this.pageSuspended = true;
        this.stopLoop();
        this.stopSources(this.activeSources);
        this.stopReactions();
        this.applyMix();
        const context = this.context;
        if (context && context.state !== "closed") {
            try { void Promise.resolve(context.suspend()).catch(() => {}); } catch {}
        }
    }

    resumePageAudio() {
        this.pageSuspended = false;
        this.applyMix();
        // Only a previously unlocked context can resume here. Effects and
        // reactions are not queued; only explicitly enabled music may resume.
        return this.unlock();
    }

    destroy() {
        this.pauseAudio();
        this.closed = true;
        this.onChange = null;
        try { void Promise.resolve(this.context?.close()).catch(() => {}); } catch {}
    }
}

const ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
const storage = (() => { try { return globalThis.localStorage; } catch { return null; } })();
const mixer = new StudioAudio({
    storage,
    createContext: ctor ? () => new ctor() : null,
    isHidden: () => globalThis.document?.visibilityState === "hidden"
});

let cleanup = null;
export function installAudioControls() {
    if (cleanup || !globalThis.document) return;
    const controls = Array.from(document.querySelectorAll("[data-audio-pref], [data-sound-reaction-enabled]"));
    const render = () => {
        const prefs = mixer.getPreferences();
        for (const control of controls) {
            const key = control.dataset.audioPref;
            const value = key ? prefs[key] : mixer.reactionsEnabled;
            if (typeof value === "boolean") control.checked = value;
            else {
                control.value = String(value);
                const output = control.closest("label")?.querySelector("output");
                if (output) output.value = `${value}%`;
            }
            control.disabled = !mixer.canUseAudio();
        }
        for (const message of document.querySelectorAll("[data-audio-unavailable]")) {
            message.hidden = mixer.canUseAudio();
        }
    };
    const onControl = (event) => {
        const { target } = event;
        const key = target.dataset.audioPref;
        if (key) mixer.setPreference(key, target.type === "checkbox" ? target.checked : Number(target.value));
        else mixer.setReactionsEnabled(target.checked);
        if (event.isTrusted) void mixer.unlock({ gesture: true });
    };
    const unlock = (event) => {
        if (event.isTrusted && !event.repeat) void mixer.unlock({ gesture: true });
    };
    const onVisibility = () => {
        if (document.visibilityState === "hidden") mixer.pauseAudio();
        else void mixer.resumePageAudio();
    };
    const onPageHide = () => mixer.pauseAudio();
    mixer.onChange = render;
    render();
    for (const control of controls) control.addEventListener("input", onControl);
    for (const type of ["pointerdown", "keydown", "click"]) document.addEventListener(type, unlock, true);
    document.addEventListener("visibilitychange", onVisibility);
    globalThis.window?.addEventListener("pageshow", onVisibility);
    globalThis.window?.addEventListener("pagehide", onPageHide);
    cleanup = () => {
        for (const control of controls) control.removeEventListener("input", onControl);
        for (const type of ["pointerdown", "keydown", "click"]) document.removeEventListener(type, unlock, true);
        document.removeEventListener("visibilitychange", onVisibility);
        globalThis.window?.removeEventListener("pageshow", onVisibility);
        globalThis.window?.removeEventListener("pagehide", onPageHide);
        mixer.destroy();
    };
}

export function destroyAudio() { cleanup?.(); }
export function setAudioVoiceActive(active) { mixer.setVoiceActive(active); }
export function startMenuMusic() { mixer.armScene("menu"); }
export function startGameMusic() { mixer.armScene("game"); }
export function stopMusic() { mixer.armScene(null); }
export function sndPlace() { return mixer.play("place"); }
export function sndScore() { return mixer.play("score"); }
export function sndDraw() { return mixer.play("draw"); }
export function sndPass() { return mixer.play("pass"); }
export function sndWin() { return mixer.play("win"); }
export function sndGosha() { return mixer.play("gosha"); }

export function captureStudioReactionPlayback() {
    const revision = mixer.reactionRevision;
    if (!mixer.audioVisible() || !mixer.unlocked || !mixer.reactionsEnabled) return null;
    return () => mixer.reactionRevision === revision && mixer.audioVisible() && mixer.reactionsEnabled;
}
export function playStudioVoiceSample(bytes, allowed) { return mixer.playReaction(bytes, allowed); }
