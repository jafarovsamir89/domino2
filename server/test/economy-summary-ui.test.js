const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const text = fs.readFileSync(path.join(__dirname, "../../js/app.js"), "utf8");
const start = text.indexOf("    applyOnlineEconomySettlement(economy)");
const end = text.indexOf("    onNetworkRoundEnd(data)", start);
const handler = new Function("return ({" + text.slice(start, end) + "})")().applyOnlineEconomySettlement;
const summary = (result, reservations) => ({ result, stakeAmount: 500, reservations });
const own = (payout) => [{ userId: "fixture-human", payout }];
const cases = [
    ["released stake does not count as lost after win", "win", own(450), { spent: 0, won: 450 }],
    ["confirmed losing reservation counts as lost", "win", own(0), { spent: 500, won: 0 }],
    ["draw returns reserve without counting as win", "draw", own(500), { spent: 0, won: 0 }],
    ["refund returns reserve without counting as win", "refund", own(500), { spent: 0, won: 0 }],
    ["pending does not claim final loss", "pending", [], { spent: 0, won: 0, pending: true }],
    ["another person's reservation is not our loss", "win", [{ userId: "opponent", payout: 0 }], { spent: 0, won: 0 }]
];
for (const [name, result, reservations, expected] of cases) {
    test(name, () => {
        const context = {
            network: { isMultiplayer: true }, onlineEconomyMode: "coins",
            onlineCoinSummary: { spent: 0, won: 0 },
            accountProfile: { profile: { userId: "fixture-human" } }
        };
        handler.call(context, summary(result, reservations));
        const actual = { ...context.onlineCoinSummary };
        if (!expected.pending) delete actual.pending;
        assert.deepEqual(actual, expected);
    });
}
