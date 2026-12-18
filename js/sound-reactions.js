import { captureStudioReactionPlayback, playStudioVoiceSample } from "./sounds.js?v=baku-audio-3";

const reactions = Object.freeze({ wow: "😮", laugh: "😄" });
const text = {
    az: { wow: "Vau!", laugh: "Ha-ha!", title: "Səsli reaksiyalar", enable: "Rəqiblərin səsli reaksiyaları", theirs: "Rəqib", yours: "Sən" },
    ru: { wow: "Вау!", laugh: "Ха-ха!", title: "Звуковые реакции", enable: "Звуковые реакции соперников", theirs: "Соперник", yours: "Вы" },
    en: { wow: "Wow!", laugh: "Ha-ha!", title: "Sound reactions", enable: "Opponent sound reactions", theirs: "Opponent", yours: "You" }
};
const file = id => new URL(`../assets/sounds/reactions/${id}.mp3`, import.meta.url);

export function installSoundReactions(app) {
    const root = document.getElementById("sound-reaction-slot");
    if (!root) return null;
    const opener = root.querySelector("#sound-reaction-btn");
    const picker = root.querySelector("#sound-reaction-picker");
    const status = document.getElementById("sound-reaction-status");
    const muteLabels = [...document.querySelectorAll("[data-sound-reaction-enabled-label]")];
    const buttons = [...picker.querySelectorAll("[data-sound-reaction]")];
    const locale = () => text[app.currentLang] || text.en;
    const active = () => Boolean(app.network?.isMultiplayer && app.gameActive && !app.matchOver);
    const canSend = () => active() && app.network.isRoomConnectionOpen?.();
    const samples = new Map();
    let hideTimer, cooldownTimer, cooldown = 0, lastRoom = null;
    let cueSerial = 0, renderedLocale = null;
    const newestBySeat = new Map();
    const recentLegacyByCue = new Map();
    let receiptScope = null;
    const receiveScope = () => {
        const room = app.network?.room;
        return room?.roomId || room?.id || room || null;
    };
    function advanceScope() {
        const next = receiveScope();
        if (!next || next === receiptScope) return;
        receiptScope = next;
        newestBySeat.clear();
        recentLegacyByCue.clear();
    }
    function invalidatePlayback() { ++cueSerial; }
    document.addEventListener("visibilitychange", invalidatePlayback);
    window.addEventListener("pagehide", invalidatePlayback);
    function close(focus = false) {
        const wasOpen = !picker.hidden;
        picker.hidden = true;
        opener.setAttribute("aria-expanded", "false");
        if (wasOpen && focus && !opener.disabled && !root.hidden) opener.focus();
    }
    function prepare() {
        for (const id of Object.keys(reactions)) {
            if (samples.has(id)) continue;
            samples.set(id, fetch(file(id)).then(res => res.ok ? res.arrayBuffer() : null).catch(() => null));
        }
    }
    function refresh() {
        advanceScope();
        const room = app.network?.room || null;
        if (room !== lastRoom) {
            lastRoom = room;
            cooldown = 0;
            clearTimeout(cooldownTimer);
            close();
            status.textContent = "";
            delete status.dataset.reaction;
            ++cueSerial;
        }
        const lang = locale();
        if (lang !== renderedLocale) {
            opener.setAttribute("aria-label", lang.title);
            opener.title = lang.title;
            picker.setAttribute("aria-label", lang.title);
            for (const label of muteLabels) label.textContent = lang.enable;
            for (const btn of buttons) btn.textContent = `${reactions[btn.dataset.soundReaction]} ${lang[btn.dataset.soundReaction]}`;
            renderedLocale = lang;
        }
        root.hidden = !active();
        opener.disabled = !canSend() || performance.now() < cooldown;
        if (!active()) {
            close();
            status.textContent = "";
            delete status.dataset.reaction;
        } else prepare();
    }
    function cue(id, source) {
        const lang = locale();
        ++cueSerial;
        status.textContent = `${reactions[id]} ${lang[source]}: ${lang[id]}`;
        status.dataset.reaction = id;
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
            status.textContent = "";
            delete status.dataset.reaction;
        }, 2400);
    }
    opener.addEventListener("click", () => {
        if (!canSend() || performance.now() < cooldown) return;
        const next = picker.hidden;
        if (!next) return close();
        picker.hidden = false;
        opener.setAttribute("aria-expanded", "true");
        buttons[0]?.focus();
    });
    for (const btn of buttons) btn.addEventListener("click", () => {
        const id = btn.dataset.soundReaction;
        if (!Object.hasOwn(reactions, id) || !canSend() || performance.now() < cooldown) return;
        if (!app.network.sendSoundReaction(id)) return;
        close(true);
        cooldown = performance.now() + 2050;
        cue(id, "yours");
        refresh();
        cooldownTimer = setTimeout(refresh, 2060);
    });
    document.addEventListener("pointerdown", event => { if (!root.contains(event.target)) close(); });
    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && !picker.hidden) {
            event.preventDefault();
            event.stopPropagation();
            close(true);
        }
    }, true);
    return {
        refresh,
        receive(payload) {
            advanceScope();
            const id = payload?.id;
            const seat = payload?.seat;
            if (!active() || !Object.hasOwn(reactions, id) || !Number.isInteger(seat)
                || seat < 0 || seat > 3 || seat === app.humanPlayerIndex) return;
            const now = performance.now();
            const sequence = payload?.sequence;
            if (Number.isSafeInteger(sequence) && sequence > 0) {
                if (sequence <= (newestBySeat.get(seat) || 0)) return;
                newestBySeat.set(seat, sequence);
            } else {
                // Older servers supplied only seat + preset. Their 2s cooldown
                // means an identical echo this soon cannot be a fresh send.
                const cueKey = `${seat}:${id}`;
                if (now - (recentLegacyByCue.get(cueKey) ?? -Infinity) < 1800) return;
                recentLegacyByCue.set(cueKey, now);
            }
            if (document.hidden) return; // Count receipt, never queue for return.
            cue(id, "theirs");
            const serial = cueSerial, room = app.network.room;
            const stillAllowed = captureStudioReactionPlayback();
            const allowed = () => stillAllowed?.() && !document.hidden && canSend() && room === app.network.room
                && cueSerial === serial && performance.now() - now < 1200;
            if (!allowed()) return;
            prepare();
            void samples.get(id).then(bytes => {
                if (bytes && allowed()) return playStudioVoiceSample(bytes, allowed);
            }).catch(() => {});
        },
    };
}
