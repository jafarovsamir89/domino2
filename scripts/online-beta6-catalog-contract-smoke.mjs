import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";

const api = new URL(process.env.DOMINO_LOOPBACK_API || "");
const db = new URL(process.env.DATABASE_URL || "");
assert.equal(process.env.DOMINO_LOOPBACK_ONLINE, "1");
assert.equal(api.protocol, "http:");
assert.equal(api.hostname, "127.0.0.1");
assert.equal(db.protocol, "postgresql:");
assert.equal(db.hostname, "127.0.0.1");
const A = process.env.DOMINO_SESSION_A, B = process.env.DOMINO_SESSION_B;
assert.ok(A && B && A !== B);
const prisma = new PrismaClient();
const tiles = "/economy/cosmetics/tile-skins";
const tables = "/economy/cosmetics/table-skins";

async function request(path, auth, { key, action, expected = 200 } = {}) {
  const response = await fetch(api.href.replace(/\/$/, "") + path + (action ? "/" + action : ""), {
    method: action ? "POST" : "GET",
    headers: { ...(auth ? { Authorization: "Bearer " + auth } : {}), "Content-Type": "application/json" },
    body: key ? JSON.stringify({ key }) : undefined
  });
  const result = await response.json();
  assert.ok((Array.isArray(expected) ? expected : [expected]).includes(response.status),
    JSON.stringify({ path, action, status: response.status, error: result.message }));
  return result;
}

try {
  const a = (await request("/me", A)).player, b = (await request("/me", B)).player;
  assert.ok(a.id && b.id && a.id !== b.id);
  await request(tiles, null, { expected: 401 });
  await request(tiles, B, { key: "tiles_onyx", action: "equip", expected: 400 });
  await request(tiles, A, { key: "table_skin_02", action: "purchase", expected: 400 });
  await request(tables, A, { key: "tiles_onyx", action: "purchase", expected: 400 });
  const t0 = await request(tiles, A);
  assert.equal(t0.equippedKey, null);
  assert.deepEqual(t0.tileSkins.slice(0, 3).map(x => [x.key, x.price, x.owned, x.equipped, x.isActive]), [
    ["tiles_default", 0, true, true, true], ["tiles_onyx", 450, false, false, true],
    ["tiles_ocean", 600, false, false, true]
  ]);
  const tbl0 = await request(tables, A);
  const tableKey = "table_skin_02";
  const price = tbl0.tableSkins.find(x => x.key === tableKey)?.price;
  assert.ok(Number.isInteger(price) && price > 0);
  await prisma.coinWallet.update({ where: { playerId: a.id }, data: { balance: price + 1000 } });
  await prisma.coinWallet.upsert({ where: { playerId: b.id }, update: { balance: 0 }, create: { playerId: b.id } });
  await request(tiles, B, { key: "tiles_ocean", action: "purchase", expected: 400 });
  const purchase = { key: "tiles_onyx", action: "purchase", expected: [200, 201] };
  const receipts = await Promise.all([request(tiles, A, purchase), request(tiles, A, purchase)]);
  assert.deepEqual(receipts.map(x => x.totalCost).sort((a, b) => a - b), [0, 450]);
  assert.equal(receipts.find(x => x.totalCost === 0).alreadyOwned, true);
  assert.ok(receipts.every(x => x.entitlement.quantity === 1 && x.equippedKey === null));
  const credits = await request(tiles, A);
  assert.equal(credits.wallet.balance, price + 550);
  assert.equal(credits.wallet.spendableBalance, price + 550);
  assert.equal(credits.tileSkins.find(x => x.key === "tiles_onyx").owned, true);
  assert.equal((await request(tiles, A, { key: "tiles_onyx", action: "equip", expected: [200, 201] })).equippedKey, "tiles_onyx");
  assert.equal((await request(tables, A)).equippedKey, null);
  const tblReceipt = await request(tables, A, { key: tableKey, action: "purchase", expected: [200, 201] });
  assert.equal(tblReceipt.totalCost, price);
  await request(tables, A, { key: tableKey, action: "equip", expected: [200, 201] });
  const equipped = (await request("/me", A)).player;
  assert.equal(equipped.tileSkinKey, "tiles_onyx");
  assert.equal(equipped.tableSkinKey, tableKey);
  await request(tiles, A, { action: "equip-default", expected: [200, 201] });
  assert.equal((await request(tiles, A)).equippedKey, null);
  assert.equal((await request(tables, A)).equippedKey, tableKey);
  const stillOwned = await request(tiles, A, purchase);
  assert.equal(stillOwned.alreadyOwned, true);
  assert.equal(stillOwned.wallet.balance, 550);
  const ocean = await prisma.catalogProduct.update({ where: { key: "tiles_ocean" }, data: { isActive: false } });
  await prisma.catalogPrice.updateMany({ where: { productId: ocean.id, currency: "COIN" }, data: { amountMinor: 400 } });
  const stock = (await request(tiles, A)).tileSkins.find(x => x.key === "tiles_ocean");
  assert.equal(stock.isActive, false);
  assert.equal(stock.price, 400);
  await request(tiles, A, { key: "tiles_ocean", action: "purchase", expected: 400 });
  assert.equal((await request(tiles, A)).wallet.balance, 550);
  assert.equal(await prisma.order.count({ where: { playerId: a.id } }), 0);
  assert.equal(await prisma.coinLedgerEntry.count({ where: { playerId: a.id, type: "shop_purchase", referenceId: "tiles_onyx" } }), 1);
  console.log("PASS real isolated PostgreSQL/Nest: catalog, guest, insufficient, cross-category, concurrent purchase, equip/reset, disabled offer and virtual-only receipt");
} finally {
  await prisma.$disconnect();
}
