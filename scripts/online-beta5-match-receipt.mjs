import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { PrismaClient } from "@prisma/client";

const dbUrl = new URL(process.env.DATABASE_URL);
if (dbUrl.protocol !== "postgresql:" || dbUrl.hostname !== "127.0.0.1" || !process.argv[2])
  throw new Error("Requires disposable PostgreSQL and a loopback SDK receipt file");
const expected = readFileSync(process.argv[2], "utf8").split("\n").filter(line => line.startsWith('{"mode":'))
  .map(line => JSON.parse(line)).filter(item => item.result === "completed");
assert.ok(expected.length, "SDK emitted a verified match end");

const prisma = new PrismaClient();
try {
  for (const item of expected) {
    const ids = item.localPlayerIds;
    assert.equal(ids?.length, 2);
    let match;
    for (let attempt = 0; attempt < 35; attempt++) {
      match = await prisma.match.findFirst({ where: { roomId: item.room, gameMode: item.mode },
        include: { participants: { orderBy: { result: "desc" } } } });
      if (match) break;
      await delay(250);
    }
    assert.ok(match, "A real platform record must exist for " + item.mode);
    assert.deepEqual(match.participants.map(p => p.playerId).sort(), [...ids].sort());
    assert.ok(match.participants.every(p => !p.isBot), "both rated seats are human");
    assert.equal(match.participants.find(p => p.result === "win")?.playerId, ids[item.winnerIndex]);
    const deltas = match.participants.map(p => p.ratingDelta);
    const win = match.participants.find(p => p.result === "win");
    const loss = match.participants.find(p => p.result === "loss");
    assert.ok(Number.isInteger(win?.ratingDelta) && win.ratingDelta >= 0, "verified winner rating");
    assert.ok(Number.isInteger(loss?.ratingDelta) && loss.ratingDelta < 0, "verified loser rating");
    // The existing anti-farming rule can suppress winner gain against a brand-new opponent.
    const tally = await prisma.playerModeStats.findMany({ where: { gameMode: item.mode, playerId: { in: ids } } });
    assert.equal(tally.length, 2);
    assert.ok(tally.every(p => p.matchesPlayed >= 1));
    let settled;
    if (process.env.DOMINO_FIXTURE_STAKE === "stake_200") {
      let stakes;
      for (let attempt = 0; attempt < 40; attempt++) {
        stakes = await prisma.coinMatchStake.findMany({ where: { roomId: item.room } });
        if (stakes.length === 2 && stakes.every(s => s.status === "settled")) break;
        await delay(250);
      }
      assert.equal(stakes.length, 2, "the synthetic stakes were reserved for both players");
      assert.ok(stakes.every(s => s.status === "settled" && s.stakeAmount === 200));
      const wallets = await prisma.coinWallet.findMany({ where: { playerId: { in: ids } }, orderBy: { balance: "desc" } });
      assert.ok(wallets.every(w => w.reserved === 0), "reservation is cleared after the result");
      const winnerReserve = stakes.find(s => s.playerId === win.playerId);
      const loserReserve = stakes.find(s => s.playerId === loss.playerId);
      assert.equal(winnerReserve.commissionBps, loserReserve.commissionBps);
      const fee = Math.floor(loserReserve.stakeAmount * winnerReserve.commissionBps / 10000);
      const byPlayer = new Map(wallets.map(w => [w.playerId, w.balance]));
      assert.equal(byPlayer.get(win.playerId), 1000 + loserReserve.stakeAmount - fee, "winner keeps their own stake and receives the losing stake less fee");
      assert.equal(byPlayer.get(loss.playerId), 1000 - loserReserve.stakeAmount, "only the losing player spends their stake");
      settled = wallets.map(w => w.balance);
    }
    console.log(JSON.stringify({ persisted: item.mode, results: match.participants.map(p => p.result), ratingDeltas: deltas,
      played: tally.map(p => p.matchesPlayed), fakeCoinBalances: settled }));
  }
} finally {
  await prisma.$disconnect();
}
