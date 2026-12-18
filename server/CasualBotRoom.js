const { ServerError } = require("colyseus");
const DominoRoom = require("./DominoRoom");
const { verifyGameToken } = require("./platformAuth");
const { CASUAL_GAME_MODES, HUMAN_CAPACITY, TABLE_SIZE, casualBotsEnabled, loadBotProfiles } = require("./casualBotLobby");

// The room type (not a client-provided boolean on a ranked room) selects the policy.
class CasualBotRoom extends DominoRoom {
    casualBotTable = true;

    static async onAuth(token, options = {}) {
        if (!casualBotsEnabled() || !CASUAL_GAME_MODES.includes(options.gameMode)) {
            throw new ServerError(404, "casual-bots-unavailable");
        }
        const authToken = String(token || options.authToken || "").trim();
        const identity = verifyGameToken(authToken);
        if (!identity) throw new ServerError(401, "auth_required");
        return { ...identity, provider: "platform", authToken };
    }

    async onCreate({ gameMode } = {}) {
        if (!casualBotsEnabled() || !CASUAL_GAME_MODES.includes(gameMode)) {
            throw new ServerError(404, "casual-bots-unavailable");
        }
        this.casualBotProfiles = await loadBotProfiles();
        if (this.casualBotProfiles.length !== TABLE_SIZE - 1) {
            throw new ServerError(503, "casual-bots-unavailable");
        }
        await super.onCreate({
            gameMode,
            playerCount: TABLE_SIZE,
            aiCount: TABLE_SIZE - HUMAN_CAPACITY,
            roomMode: "ffa",
            roomVisibility: "open",
            stakeKey: "free",
            instantWinEnabled: false,
            difficulty: "medium"
        });
        this.onMessage("casual_start", (client) => this.startWithBots(client));
    }

    onJoin(client, options, identity) {
        if (this.state.gameActive || this.matchFinished || this.state.matchOver
            || Array.from(this.identityBySessionId.values()).some(player => player.userId === identity?.userId)) {
            client.send("room_closed", { reasonKey: "casual-bots-unavailable", returnTo: "open_rooms" });
            void client.leave();
            return;
        }
        return super.onJoin(client, { gameMode: this.gameMode }, identity);
    }

    startWithBots(client) {
        if (this.state.playerOrder[0] !== client.sessionId || this.gameStarting || this.matchFinished
            || this.state.gameActive || this.countConnectedHumanPlayers() !== 1) return;
        // An accepted reservation is a promise of a human seat, not a bot slot.
        if (this.clients.length !== 1 || this.hasReachedMaxClients()) {
            client.send("msg", { key: "casual-bots-human-arriving", time: 2200 });
            return;
        }
        // Both changes are synchronous and precede any awaits. A later matcher must
        // put its human in a new waiting table, not replace this match's bot.
        this.maxClients = 1;
        this.humanSeats = 1;
        this.aiCount = TABLE_SIZE - 1;
        this.maybeAutoStartGame();
    }

    async startGame(options) {
        if (this.getAutoStartState().canStart) void this.lock();
        return super.startGame(options);
    }

    // Casual FFA seats are assigned on entry, never left pending on a picker.
    handleChooseSeat() {}
    botProfileForSeat(index) { return this.casualBotProfiles[index]; }

    // Calls shared by normal games: neither rating/history/quests nor economy is written.
    async recordMatchResult() { return true; }
    async recordForfeitMatchResult() { return true; }
    handleGift() {}

    // Keep native reconnect to this live instance. Never restore a casual match
    // through the normal, ranked room factory after a process restart.
    async saveCustomStateToRedis() {}
}

module.exports = CasualBotRoom;
