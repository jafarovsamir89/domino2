import test from "node:test";
import assert from "node:assert/strict";

process.env.BETTER_AUTH_SECRET ||= "b7f4c2d9a1e8f6c3b5a7d0e9f1c4b8a6d2e7f9c1";

const { AdminService } = await import("../src/modules/admin/admin.service.js");

test("AdminService.listSystemAuditLogs filters by action and entity type", async () => {
  const logs = [
    {
      id: "log-1",
      actorType: "system",
      actorUserId: null,
      actorPlayerId: "player-1",
      action: "wallet.reserve",
      entityType: "CoinWallet",
      entityId: "wallet-1",
      payloadJson: { amount: 100 },
      createdAt: new Date("2024-01-01T00:00:00.000Z"),
      actorUser: null,
      actorPlayer: { id: "player-1", displayName: "Alpha" }
    },
    {
      id: "log-2",
      actorType: "system",
      actorUserId: null,
      actorPlayerId: "player-1",
      action: "match.recorded",
      entityType: "Match",
      entityId: "match-1",
      payloadJson: { result: "win" },
      createdAt: new Date("2024-01-02T00:00:00.000Z"),
      actorUser: null,
      actorPlayer: { id: "player-1", displayName: "Alpha" }
    }
  ];

  const prismaMock = {
    systemAuditLog: {
      findMany: async ({ where }: any) => {
        assert.deepEqual(where, {
          action: { contains: "wallet", mode: "insensitive" },
          entityType: { contains: "coinwallet", mode: "insensitive" }
        });
        return [logs[0]];
      }
    }
  } as any;

  const service = new AdminService({
    getSession: async () => ({ user: { id: "admin-1", role: "admin" } })
  } as any, prismaMock);

  const result = await service.listSystemAuditLogs({ authorization: "Bearer admin" } as any, "50", "0", "wallet", "CoinWallet");

  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].action, "wallet.reserve");
  assert.equal(result.pagination.limit, 50);
  assert.equal(result.pagination.offset, 0);
});

test("AdminService.listFeedback filters by status and query", async () => {
  const rows = [
    {
      id: "feedback-1",
      playerId: "player-1",
      message: "Crash when opening social hub",
      category: "bug",
      contactEmail: "alpha@example.com",
      status: "new",
      appVersion: "build-1",
      locale: "az",
      createdAt: new Date("2024-01-01T00:00:00.000Z"),
      resolvedAt: null,
      resolvedByUserId: null,
      player: {
        id: "player-1",
        displayName: "Alpha",
        user: { email: "alpha@example.com" }
      },
      resolvedByUser: null
    },
    {
      id: "feedback-2",
      playerId: null,
      message: "Feature request",
      category: "suggestion",
      contactEmail: null,
      status: "resolved",
      appVersion: null,
      locale: "en",
      createdAt: new Date("2024-01-02T00:00:00.000Z"),
      resolvedAt: new Date("2024-01-03T00:00:00.000Z"),
      resolvedByUserId: "admin-1",
      player: null,
      resolvedByUser: {
        id: "admin-1",
        email: "admin@example.com",
        name: "Admin",
        role: "admin"
      }
    }
  ];

  const prismaMock = {
    feedback: {
      findMany: async () => rows
    }
  } as any;

  const service = new AdminService({
    getSession: async () => ({ user: { id: "admin-1", role: "admin" } })
  } as any, prismaMock);

  const result = await service.listFeedback({ authorization: "Bearer admin" } as any, "new", "crash");
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].id, "feedback-1");
});

test("AdminService.resolveFeedback updates feedback and records an audit log", async () => {
  const auditRows: any[] = [];
  const prismaMock = {
    $transaction: async (callback: any) => callback({
      feedback: {
        update: async ({ data }: any) => ({
          id: "feedback-1",
          playerId: "player-1",
          message: "Crash when opening social hub",
          category: "bug",
          contactEmail: "alpha@example.com",
          status: data.status,
          appVersion: "build-1",
          locale: "az",
          createdAt: new Date("2024-01-01T00:00:00.000Z"),
          resolvedAt: data.resolvedAt,
          resolvedByUserId: data.resolvedByUserId,
          player: {
            id: "player-1",
            displayName: "Alpha",
            user: { email: "alpha@example.com" }
          },
          resolvedByUser: {
            id: data.resolvedByUserId,
            email: "admin@example.com",
            name: "Admin",
            role: "admin"
          }
        })
      },
      adminAuditLog: {
        create: async ({ data }: any) => {
          auditRows.push(data);
          return data;
        }
      }
    })
  } as any;

  const service = new AdminService({
    getSession: async () => ({ user: { id: "admin-1", role: "admin" } })
  } as any, prismaMock);

  const result = await service.resolveFeedback({ authorization: "Bearer admin" } as any, "feedback-1", { status: "resolved" });
  assert.equal(result.feedback.status, "resolved");
  assert.equal(result.feedback.resolvedByUserId, "admin-1");
  assert.equal(auditRows[0].action, "feedback.resolved");
  assert.equal(auditRows[0].entityType, "Feedback");
});

// Only synthetic sessions/rows: no database connection or auth bootstrap.
const operator = { getSession: async () => ({ user: { id: "operator", role: "admin" } }) };

for (const stream of ["admin", "system"] as const) {
  test(`${stream} audit searches before paging; page bounds, tie order and literal text`, async () => {
    const rows = ["unrelated", "CASE_4%", "other", "case_4%", "CASE_4%"].map((action, index) => ({
      id: String(5 - index), action, entityType: "Sample", createdAt: new Date("2025-01-01")
    }));
    const saved = {
      findMany: async ({ where, skip, take, orderBy }: any) => {
        // The DB must receive both predicates and the original literal search;
        // an underscore or percent in an event name is not a wildcard.
        assert.deepEqual(where, {
          action: { contains: "case\\_4\\%", mode: "insensitive" },
          entityType: { contains: "sam", mode: "insensitive" }
        });
        assert.deepEqual(orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
        assert.equal(take, 2);
        return rows.filter(r => r.action.toLowerCase() === "case_4%").slice(skip, skip + take);
      }
    };
    const service = new AdminService(operator as any, { adminAuditLog: saved, systemAuditLog: saved } as any);
    const read = (offset: number) => stream === "admin"
      ? service.listAuditLogs({}, 1, offset, " CASE_4% ", " SAM ")
      : service.listSystemAuditLogs({}, 1, offset, " CASE_4% ", " SAM ");
    const pages = await Promise.all([read(0), read(1), read(2), read(3)]);
    assert.deepEqual(pages.map(p => p.items.map(row => row.id)), [["4"], ["2"], ["1"], []]);
    assert.deepEqual(pages.map(p => p.pagination.hasMore), [true, true, false, false]);
  });
}

test("active, expired and explicitly revoked bans stay distinct across the queue, overview, and player flags", async () => {
  let listCalls = 0;
  const active = (where: any) => {
    assert.equal(where.revokedAt, null);
    assert.deepEqual(where.OR[0], { expiresAt: null });
    assert.ok(where.OR[1].expiresAt.gt instanceof Date);
    const now = where.OR[1].expiresAt.gt.valueOf();
    // At this cutoff permanent and future records are active; equality is not.
    return [null, new Date(now + 1), new Date(now), new Date(now - 1)].filter(t => t === null || t.valueOf() > now).length;
  };
  const count = async () => 0;
  const prisma = {
    playerBan: {
      findMany: async ({ where }: any) => {
        switch (listCalls++) {
          case 0: assert.equal(active(where), 2); break;
          case 1: assert.equal(where.revokedAt, null); assert.ok(where.expiresAt.lte instanceof Date); break;
          case 2: assert.deepEqual(where, { revokedAt: { not: null } }); break;
          case 3: assert.deepEqual(where, {}); break;
          default: assert.fail("unexpected request");
        }
        return [];
      },
      count: async ({ where }: any) => active(where)
    },
    player: { count, findMany: async ({ include }: any) => { assert.equal(active(include.bans.where), 2); return []; } },
    user: { count }, match: { count }, playerReport: { count }, coinStakeTable: { count },
    coinWallet: { count, aggregate: async () => ({ _sum: {} }) }
  };
  const service = new AdminService(operator as any, prisma as any);
  for (const status of ["active", "expired", "revoked", "all"]) await service.listBans({}, status);
  assert.equal(listCalls, 4);
  assert.equal((await service.getOverview({})).metrics.bansActive, 2);
  await service.listPlayers({}, "", 25, 0, "flagged");
});

test("players: exact player ID distinguishes identical display names and retains the existing text search", async () => {
  const rows = ["synthetic-a123", "synthetic-b456"].map(id => ({
    id, displayName: "Same Name", bans: [], reportsIn: [], user: null, stats: null
  }));
  const service = new AdminService(operator as any, { player: { findMany: async () => rows } } as any);
  rows.push({ ...rows[0], id: "third", displayName: "other synthetic-b456 account" });
  const idsFor = async (q: string) => (await service.listPlayers({}, q, 25, 0)).items.map(r => r.id);
  assert.deepEqual(await idsFor(" synthetic-b456 "), ["synthetic-b456"]);
  assert.deepEqual(await idsFor("synthetic-a"), []);
  assert.deepEqual(await idsFor("same"), ["synthetic-a123", "synthetic-b456"]);
});
