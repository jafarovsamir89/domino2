const { resolvePlatformApiUrl } = require("./economyConfig");

const CASUAL_GAME_MODES = Object.freeze(["telefon", "classic101"]);
const CASUAL_ROOM_NAME = "casual_bots";
const HUMAN_CAPACITY = 2;
const TABLE_SIZE = 4;

function casualBotsEnabled() {
    return process.env.DOMINO_CASUAL_BOTS_ENABLED === "true";
}

function readValidatedProfiles(value) {
    if (!Array.isArray(value) || value.length !== TABLE_SIZE - 1) return [];
    const seen = new Set();
    const profiles = [];
    for (const entry of value) {
        const id = String(entry?.id || "");
        const displayName = String(entry?.displayName || "").trim();
        if (entry?.isBot !== true || !/^casual-[a-z0-9-]{1,32}$/.test(id)
            || seen.has(id) || !/^[\p{L}\p{N}][\p{L}\p{N} -]{0,23}$/u.test(displayName)) return [];
        seen.add(id);
        profiles.push({ id, displayName, isBot: true });
    }
    return profiles;
}

async function loadBotProfiles(fetchProfiles = globalThis.fetch) {
    if (!casualBotsEnabled()) return [];
    try {
        const base = resolvePlatformApiUrl(process.env.PLATFORM_API_URL);
        const response = await fetchProfiles(`${base}/api/realtime/casual-bot-profiles`, {
            signal: AbortSignal.timeout(1200),
            redirect: "error"
        });
        if (!response.ok) return [];
        return readValidatedProfiles((await response.json())?.items);
    } catch {
        return [];
    }
}

function makeCasualTables(profiles, filters = {}) {
    if (!profiles.length || String(filters.includeCasualBots) !== "true") return [];
    const visibility = String(filters.visibility || filters.roomVisibility || "open").toLowerCase();
    const stake = String(filters.stakeKey || "").toLowerCase();
    const roomMode = String(filters.roomMode || filters.mode || "").toLowerCase();
    const gameMode = String(filters.gameMode || filters.game_mode || "").toLowerCase();
    const search = String(filters.search || filters.q || "").trim().toLowerCase();
    if (!["open", "all"].includes(visibility) || !["", "all", "free"].includes(stake)
        || !["", "all", "ffa"].includes(roomMode) || Number(filters.minPlayers || 0) > 0) return [];
    return CASUAL_GAME_MODES
        .filter(mode => ["", "all", mode].includes(gameMode))
        .filter(mode => !search || [mode, mode === "classic101" ? "101" : "telefon", ...profiles.map(p => p.displayName)]
            .join(" ").toLowerCase().includes(search))
        .map(gameMode => ({
            casualTableKey: `casual-${gameMode}`,
            gameMode,
            roomMode: "ffa",
            roomVisibility: "open",
            stakeKey: "free",
            stakeAmount: 0,
            // This is a repeatable playlist entry, not a report of occupied live seats.
            humanSeats: HUMAN_CAPACITY,
            totalPlayers: TABLE_SIZE,
            minBots: TABLE_SIZE - HUMAN_CAPACITY,
            maxBots: TABLE_SIZE - 1,
            botProfiles: profiles,
            joinable: true
        }));
}

module.exports = { CASUAL_GAME_MODES, CASUAL_ROOM_NAME, HUMAN_CAPACITY, TABLE_SIZE,
    casualBotsEnabled, readValidatedProfiles, loadBotProfiles, makeCasualTables };
