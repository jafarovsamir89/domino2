import test from "node:test";
import assert from "node:assert/strict";

const { LeaderboardService } = await import("../src/modules/leaderboard/leaderboard.service.js");

test("LeaderboardService uses mode stats ordering and defaults to telefon", async () => {
  let captured: any = null;
  const prismaMock = {
    playerModeStats: {
      findMany: async (query: any) => {
        captured = query;
        const rows = [
          {
            playerId: "p0",
            rating: 1550,
            points: 60,
            wins: 9,
            losses: 0,
            draws: 0,
            matchesPlayed: 9,
            currentStreak: 1,
            bestStreak: 2,
            player: { displayName: "Ignored" }
          },
          {
            playerId: "p1",
            rating: 1500,
            points: 100,
            wins: 15,
            losses: 1,
            draws: 0,
            matchesPlayed: 16,
            currentStreak: 2,
            bestStreak: 5,
            player: { displayName: "Alpha" }
          },
          {
            playerId: "p2",
            rating: 1400,
            points: 80,
            wins: 12,
            losses: 2,
            draws: 1,
            matchesPlayed: 15,
            currentStreak: 1,
            bestStreak: 4,
            player: { displayName: "Bravo" }
          }
        ];
        const minMatches = Number(query?.where?.matchesPlayed?.gte ?? 0) || 0;
        return rows.filter((row) => row.matchesPlayed >= minMatches);
      }
    }
  } as any;

  const service = new LeaderboardService(prismaMock, {} as any);
  const items = await service.getLeaderboard({} as any, "overall", undefined as any, 5);

  assert.ok(captured);
  assert.equal(captured.where.gameMode, "telefon");
  assert.equal(captured.where.matchesPlayed.gte, 10);
  assert.deepEqual(captured.orderBy, [
    { rating: "desc" },
    { matchesPlayed: "desc" },
    { wins: "desc" },
    { losses: "asc" },
    { playerId: "asc" }
  ]);
  assert.equal(captured.take, 5);
  assert.equal(captured.select.player.select.displayName, true);
  assert.equal(items[0].id, "p1");
  assert.equal(items[0].rank, 1);
  assert.equal(items[0].titleCode, "platinum");
  assert.equal(items[1].id, "p2");
  assert.equal(items[1].rank, 2);
  assert.equal(items.some((item) => item.id === "p0"), false);
});

test("LeaderboardService weekly leaderboard filters by match gameMode", async () => {
  let matchQuery: any = null;
  let modeStatsQuery: any = null;
  const prismaMock = {
    match: {
      findMany: async (query: any) => {
        matchQuery = query;
        return [
          {
            participants: [
              {
                playerId: "p1",
                displayNameSnapshot: "Alpha",
                result: "win",
                ratingDelta: 20
              },
              {
                playerId: "p2",
                displayNameSnapshot: "Bravo",
                result: "loss",
                ratingDelta: -20
              },
              { playerId: "bot-with-id", displayNameSnapshot: "Bot", isBot: true, result: "win", ratingDelta: 99 }
            ]
          },
          {
            result: "win",
            participants: [
              { playerId: "p1", displayNameSnapshot: "Alpha", result: "win", ratingDelta: 0 },
              { playerId: "p2", displayNameSnapshot: "Bravo", result: "loss", ratingDelta: 0 }
            ]
          },
          {
            result: "draw",
            participants: [
              { playerId: "p1", displayNameSnapshot: "Alpha", result: "draw", ratingDelta: 0 },
              { playerId: "p2", displayNameSnapshot: "Bravo", result: "draw", ratingDelta: 0 }
            ]
          },
          {
            result: "refund",
            participants: [
              { playerId: "refund-only", displayNameSnapshot: "Refund", result: "draw", ratingDelta: 0 }
            ]
          }
        ];
      }
    },
    playerModeStats: {
      findMany: async (query: any) => {
        modeStatsQuery = query;
        return [
          {
            playerId: "p1",
            rating: 1325,
            points: 18,
            wins: 4,
            losses: 1,
            draws: 0,
            matchesPlayed: 5,
            player: { displayName: "Alpha" }
          },
          {
            playerId: "p2",
            rating: 1111,
            points: 12,
            wins: 2,
            losses: 3,
            draws: 0,
            matchesPlayed: 5,
            player: { displayName: "Bravo" }
          }
        ];
      }
    }
  } as any;

  const service = new LeaderboardService(prismaMock, {} as any);
  const before = Date.now();
  const items = await service.getLeaderboard({} as any, "weekly", "classic101", 10);
  const after = Date.now();
  assert.ok(matchQuery);
  const since = matchQuery.where.createdAt.gte.getTime();
  const rollingWeek = 7 * 24 * 60 * 60 * 1000;
  assert.ok(since >= before - rollingWeek && since <= after - rollingWeek);
  assert.equal(matchQuery.where.gameMode, "classic101");
  assert.ok(modeStatsQuery);
  assert.equal(modeStatsQuery.where.gameMode, "classic101");
  assert.equal(items[0].id, "p1");
  assert.equal(items[0].weeklyRatingDelta, 20);
  assert.equal(items[0].weeklyMatchesPlayed, 3);
  assert.equal(items[0].weeklyWins, 2);
  assert.equal(items.some((item) => item.id === "bot-with-id" || item.id === "refund-only"), false);
  assert.equal(items[0].rank, 1);
  assert.equal(items[1].id, "p2");
  assert.equal(items[1].rank, 2);
});

test("LeaderboardService friends leaderboard uses mode stats and fills missing rows with the starting rating", async () => {
  const prismaMock = {
    friendConnection: {
      findMany: async () => [
        {
          requesterPlayerId: "p1",
          addresseePlayerId: "p2"
        }
      ]
    },
    player: {
      findMany: async (query: any) => {
        assert.equal(query.where.id.in.length, 2);
        return [
          {
            id: "p1",
            displayName: "Alpha",
            modeStats: [
              {
                playerId: "p1",
                gameMode: "classic101",
                rating: 1450,
                points: 40,
                wins: 10,
                losses: 2,
                draws: 0,
                matchesPlayed: 12
              }
            ]
          },
          {
            id: "p2",
            displayName: "Bravo",
            modeStats: []
          }
        ];
      }
    }
  } as any;
  const authMock = {
    getCurrentProfile: async () => ({
      player: { id: "p1" }
    })
  } as any;

  const service = new LeaderboardService(prismaMock, authMock);
  const items = await service.getLeaderboard({} as any, "friends", "classic101", 10);

  assert.equal(items[0].id, "p1");
  assert.equal(items[0].rating, 1450);
  assert.equal(items[0].isSelf, true);
  assert.equal(items[1].id, "p2");
  assert.equal(items[1].rating, 1000);
  assert.equal(items[1].isSelf, false);
});

test("identical names and scores keep the same boundary rank for friends and weekly", async () => {
  for (const ids of [["p2","p1"],["p1","p2"]]) {
    const prisma = {
      match: {findMany: async () => [{result:"draw", participants:ids.map(playerId => ({
        playerId, displayNameSnapshot:"Bakı", isBot:false, result:"draw", ratingDelta:0
      }))}]},
      playerModeStats: {findMany: async () => []},
      friendConnection: {findMany: async () => [{requesterPlayerId:"p1", addresseePlayerId:"p2"}]},
      player: {findMany: async () => ids.map(id => ({id, displayName:"Bakı", modeStats:[]}))}
    };
    const service = new LeaderboardService(prisma as any, {getCurrentProfile: async () => ({player:{id:"p1"}})} as any);
    for (const scope of ["friends","weekly"]) {
      const rows = await service.getLeaderboard({},scope,"telefon",1);
      assert.deepEqual(rows.map(row => [row.id,row.rank]), [["p1",1]]);
    }
  }
});
