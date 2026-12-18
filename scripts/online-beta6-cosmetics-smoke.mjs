import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";

const base = new URL(process.env.DOMINO_LOOPBACK_API);
const origin = new URL(process.env.DOMINO_LOOPBACK_WEB);
const db = new URL(process.env.DATABASE_URL);
if (process.env.DOMINO_LOOPBACK_ONLINE !== "1" || base.protocol !== "http:" ||
    base.hostname !== "127.0.0.1" || base.pathname !== "/api" ||
    origin.protocol !== "http:" || origin.hostname !== "127.0.0.1" ||
    db.protocol !== "postgresql:" || db.hostname !== "127.0.0.1") {
  throw new Error("Use the isolated loopback API, web and disposable PostgreSQL stack");
}
const sessions = [process.env.DOMINO_SESSION_A, process.env.DOMINO_SESSION_B, process.env.DOMINO_SESSION_CATALOG];
assert.ok(sessions.every(Boolean) && new Set(sessions).size === 3);

async function call(who, path, body, expected) {
  assert.ok(path.startsWith("/") && !path.startsWith("//"));
  const url = new URL(base.href + path);
  assert.equal(url.origin, base.origin);
  const result = await fetch(url, { redirect: "error", method: body === undefined ? "GET" : "POST", headers: {
    origin: origin.origin, authorization: "Bearer " + sessions[who], "content-type": "application/json"
  }, body: body === undefined ? undefined : JSON.stringify(body) });
  const payload = await result.json();
  if (expected) assert.ok(expected.includes(result.status), path + " status " + result.status);
  else assert.ok(result.ok, path + " status " + result.status + ": " + payload.message);
  return payload;
}
const tilePath = "/economy/cosmetics/tile-skins";
const tablePath = "/economy/cosmetics/table-skins";
const wallet = async who => (await call(who, "/economy/me/wallet")).wallet;
const idA = (await call(0, "/platform/game-token")).player.id;
const idB = (await call(1, "/platform/game-token")).player.id;
assert.notEqual(idA, idB);

const before = await wallet(0);
assert.equal(before.balance, 1000);
const originalTable = await call(0, tablePath);
const current = await call(0, tilePath);
assert.ok(current.equippedKey == null || current.equippedKey === "tiles_default", "default equipped initially");
const onyx = current.tileSkins.find(item => item.key === "tiles_onyx");
const ocean = current.tileSkins.find(item => item.key === "tiles_ocean");
for (const item of [onyx, ocean]) {
  assert.ok(item && item.isActive && Number.isInteger(item.price) && item.price > 0 && !item.owned);
}
await call(0, tilePath + "/equip", { key: onyx.key }, [400, 403, 404]);
await call(0, tilePath + "/purchase", { key: "not-a-catalog-product" }, [400, 403, 404]);
assert.equal((await wallet(0)).balance, before.balance);

await call(0, tilePath + "/purchase", { key: onyx.key });
assert.equal((await wallet(0)).balance, before.balance - onyx.price);
assert.equal((await call(0, tilePath)).equippedKey, current.equippedKey, "purchase does not equip without the player's choice");
await call(0, tilePath + "/purchase", { key: onyx.key }, [200, 201, 400, 409]);
assert.equal((await wallet(0)).balance, before.balance - onyx.price, "already owned is not debited");
assert.equal((await call(0, tilePath + "/equip", { key: onyx.key })).equippedKey, onyx.key);
assert.equal((await call(0, tilePath)).equippedKey, onyx.key);
assert.equal((await call(0, tablePath)).equippedKey, originalTable.equippedKey, "equip does not touch table cover");
const other = await call(1, tilePath);
assert.ok(!other.tileSkins.find(item => item.key === onyx.key).owned);
assert.equal(other.equippedKey, current.equippedKey);

const afterOnyx = (await wallet(0)).balance;
if (ocean.price > afterOnyx) {
  await call(0, tilePath + "/purchase", { key: ocean.key }, [400, 403]);
  assert.equal((await wallet(0)).balance, afterOnyx, "insufficient funds cannot debit");
}
await call(2, "/admin/economy/wallets/" + idA + "/grant", { amount: 2500, reason: "qa-cosmetics-virtual-only" });
const funded = (await wallet(0)).balance;
await call(0, tilePath + "/purchase", { key: ocean.key });
assert.equal((await wallet(0)).balance, funded - ocean.price);
await call(0, tilePath + "/equip", { key: ocean.key });
const dbClient = new PrismaClient();
try {
  const row = await dbClient.player.findUnique({ where: { id: idA }, select: { tileSkinKey: true } });
  assert.equal(row?.tileSkinKey, ocean.key, "equipped set persisted in PostgreSQL");
} finally {
  await dbClient.$disconnect();
}
await call(0, tilePath + "/equip-default", {});
const reset = await call(0, tilePath);
assert.equal(reset.equippedKey, current.equippedKey);
assert.ok(reset.tileSkins.find(item => item.key === onyx.key).owned && reset.tileSkins.find(item => item.key === ocean.key).owned);
assert.equal((await wallet(0)).balance, funded - ocean.price, "equipping and resetting are free");
console.log(JSON.stringify({ purchased: [onyx.key, ocean.key], prices: [onyx.price, ocean.price], defaultRestored: true,
  noDoubleDebit: true, tableCoverIndependent: true, otherPlayerUnaffected: true, databaseConfirmed: true }));
