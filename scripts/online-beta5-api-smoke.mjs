import assert from "node:assert/strict";

const base = new URL(process.env.DOMINO_LOOPBACK_API);
if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || base.pathname !== "/api")
  throw new Error("Disposable loopback API only");
const origin = new URL(process.env.DOMINO_LOOPBACK_WEB);
if (origin.protocol !== "http:" || origin.hostname !== "127.0.0.1") throw new Error("Invalid local origin");
const auth = {
  A: process.env.DOMINO_SESSION_A, B: process.env.DOMINO_SESSION_B, admin: process.env.DOMINO_SESSION_CATALOG
};
assert.ok(auth.A && auth.B && auth.admin && new Set(Object.values(auth)).size === 3);

async function request(who, path, body, expected) {
  assert.ok(path.startsWith("/") && !path.startsWith("//"));
  const url = new URL(base.href + path);
  assert.equal(url.origin, base.origin);
  const response = await fetch(url, {
    redirect: "error",
    method: body === undefined ? "GET" : "POST",
    headers: { origin: origin.origin, authorization: "Bearer " + auth[who], "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const raw = await response.json();
  if (expected) assert.ok(expected.includes(response.status), path + " unexpected " + response.status);
  else assert.ok(response.ok, path + " returned " + response.status + ": " + (raw?.message || raw?.error || "unknown"));
  return raw;
}
const alpha = (await request("A", "/platform/game-token")).player.id;
const bravo = (await request("B", "/platform/game-token")).player.id;
assert.notEqual(alpha, bravo);
const wallet = async who => (await request(who, "/economy/me/wallet")).wallet;
const starter = await wallet("A");
assert.equal(starter.balance, 1000);
assert.equal(starter.reserved, 0);

const search = await request("A", "/social/players/search?query=" + encodeURIComponent("#" + bravo));
assert.equal(search.items.length, 1);
assert.equal(search.items[0].id || search.items[0].player?.id, bravo);
const requestFriend = await request("A", "/social/friends/request", { playerId: bravo });
assert.ok(requestFriend.item?.id);
const accepted = await request("B", "/social/friends/" + requestFriend.item.id + "/accept", {});
assert.equal(accepted.item?.status, "accepted");
const privateMessage = "Локальный тест чата 101";
await request("A", "/social/messages/" + bravo, { text: privateMessage, clientMessageId: "qa-loopback-message" });
const inbox = await request("B", "/social/messages/" + alpha);
assert.ok(inbox.items.some(message => message.text === privateMessage), "recipient should see the original message");
await request("B", "/social/messages/" + alpha + "/read", {});
const friends = await request("A", "/leaderboard?mode=telefon&scope=friends");
const classic = await request("A", "/leaderboard?mode=classic101&scope=global");
assert.ok(Array.isArray(friends.items) && Array.isArray(classic.items));

const shop = await request("A", "/economy/cosmetics/table-skins");
const skin = shop.tableSkins.find(item => !item.owned && item.isActive && item.price > 0 && item.assetUrl);
assert.ok(skin && skin.price > starter.balance);
await request("A", "/economy/cosmetics/table-skins/purchase", { key: skin.key }, [400, 403]);
assert.equal((await wallet("A")).balance, starter.balance, "rejected purchase never debits");
await request("admin", "/admin/economy/wallets/" + alpha + "/grant", { amount: 2500, reason: "qa-loopback-fake-coins" });
const funded = (await wallet("A")).balance;
assert.equal(funded, starter.balance + 2500);
await request("A", "/economy/cosmetics/table-skins/purchase", { key: skin.key });
assert.equal((await wallet("A")).balance, funded - skin.price);
const equipped = await request("A", "/economy/cosmetics/table-skins/equip", { key: skin.key });
assert.equal(equipped.equippedKey, skin.key);
await request("A", "/economy/cosmetics/table-skins/equip-default", {});

const gift = (await request("A", "/social/gifts/catalog")).items.find(item => item.coinCost > 0);
assert.ok(gift);
const beforeGift = (await wallet("A")).balance;
assert.ok(beforeGift >= gift.coinCost);
const sent = await request("A", "/social/gifts/send", { recipientPlayerId: bravo, giftKey: gift.key, contextType: "profile" });
assert.equal(sent.ok, true);
assert.equal((await wallet("A")).balance, beforeGift - gift.coinCost);
const inventory = await request("B", "/social/gifts/inventory");
assert.equal(inventory.items.find(item => item.catalog?.key === gift.key)?.quantity, 1);
const history = await request("B", "/social/gifts/history");
assert.ok(history.received.some(item => item.id === sent.gift.id));

const beforeBonus = (await wallet("B")).balance;
const first = await request("B", "/economy/daily-bonus/claim", { claimMode: "normal" });
assert.equal(first.claimed, true);
const afterBonus = (await wallet("B")).balance;
assert.ok(afterBonus > beforeBonus);
await request("B", "/economy/daily-bonus/claim", { claimMode: "normal" }, [200, 201, 400, 409]);
assert.equal((await wallet("B")).balance, afterBonus, "daily reward credits only once");
await request("A", "/social/friends/" + requestFriend.item.id + "/remove", {});
const afterSearch = await request("A", "/social/players/search?query=" + encodeURIComponent("#" + bravo));
assert.equal(afterSearch.items[0].friendshipStatus, "none");

console.log(JSON.stringify({ starterCoins: starter.balance, insufficientSkin: "no debit",
  mockGrant: funded - starter.balance, skinDebit: skin.price, skinEquippedAndReset: true, giftDebit: gift.coinCost,
  giftReceived: 1, dailyBonusCredit: afterBonus - beforeBonus, dailyBonusSingleCredit: true, nameOrExactID: true,
  friendsAddedAcceptedRemoved: true, directMessageDeliveredAndRead: true,
  leaderboardTelefonFriendsAnd101Global: true }));
