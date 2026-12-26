import test from "node:test";
import assert from "node:assert/strict";
import { newDb } from "pg-mem";
import { MemoryStore } from "../src/memoryStore.js";
import { PostgresStore } from "../src/postgresStore.js";
import { PLAYER, OTHER_PLAYER } from "./helpers.js";

const stores = {
  memory: async () => new MemoryStore(),
  postgres: async () => {
    const { Pool } = newDb().adapters.createPg();
    return new PostgresStore(new Pool());
  }
};

const order = (id, productId = "coins_100", consumable = true, playerId = PLAYER) => ({ id, gameId: "neon-dash", playerId, productId, title: "100 монет", amountMinor: 9900, currency: "RUB", consumable });

for (const [name, create] of Object.entries(stores)) {
  test(`${name}: an order goes created, pending, paid, delivered and never back`, async () => {
    const store = await create();
    await store.prepare();
    await store.createOrder(order("order-1"));

    assert.equal((await store.getOrder("order-1")).status, "created");
    assert.equal(await store.markPaid("order-1"), null);
    assert.equal((await store.attachPayment("order-1", "pay-1", true)).status, "pending");
    assert.equal(await store.attachPayment("order-1", "pay-2", true), null);
    assert.equal((await store.getOrderByPayment("pay-1")).id, "order-1");
    assert.equal(await store.getOrderByPayment("pay-2"), null);
    assert.equal(await store.markDelivered("order-1"), null);

    const paid = await store.markPaid("order-1");
    assert.equal(paid.status, "paid");
    assert.equal(paid.test, true);
    assert.equal(paid.amountMinor, 9900);
    assert.ok(paid.paidAt);
    assert.equal(await store.markPaid("order-1"), null);
    assert.equal(await store.markCanceled("order-1"), null);
    assert.equal((await store.markDelivered("order-1")).status, "delivered");
    assert.equal(await store.markDelivered("order-1"), null);
    assert.equal(await store.getOrder("missing"), null);
  });

  test(`${name}: paid orders are listed per player and delivered ones leave the list`, async () => {
    const store = await create();
    await store.prepare();

    for (const [id, product, consumable, player] of [["a", "coins_100", true, PLAYER], ["b", "no_ads", false, PLAYER], ["c", "coins_100", true, OTHER_PLAYER], ["d", "coins_100", true, PLAYER]]) {
      await store.createOrder(order(id, product, consumable, player));
      await store.attachPayment(id, "pay-" + id, false);
    }

    await store.markPaid("a");
    await store.markPaid("b");
    await store.markPaid("c");
    await store.markCanceled("d");
    assert.deepEqual((await store.listPaid("neon-dash", PLAYER)).map((item) => item.id), ["a", "b"]);

    await store.markDelivered("a");
    assert.deepEqual((await store.listPaid("neon-dash", PLAYER)).map((item) => item.id), ["b"]);
    assert.equal(await store.countSince("neon-dash", PLAYER, new Date(Date.now() - 60_000)), 3);
    assert.equal(await store.countSince("neon-dash", PLAYER, new Date(Date.now() + 60_000)), 0);

    await store.markChecked("b");
    assert.ok((await store.getOrder("b")).checkedAt);
  });
}
