import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { newDb } from "pg-mem";
import { MemoryStore } from "../src/memoryStore.js";
import { PostgresStore } from "../src/postgresStore.js";
import { PLAYER, OTHER_PLAYER } from "./helpers.js";

const stores = {
  memory: async () => ({ store: new MemoryStore(), repeatable: true, close: async () => {} }),
  "postgres emulator": async () => {
    const { Pool } = newDb().adapters.createPg();
    return { store: new PostgresStore(new Pool()), repeatable: false, close: async () => {} };
  }
};

if (process.env.TEST_DATABASE_URL) {
  stores["real postgres"] = async () => {
    const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 2 });
    await pool.query("drop table if exists pay_orders, pay_games, pay_products, pay_settings");
    return { store: new PostgresStore(pool), repeatable: true, close: () => pool.end() };
  };
}

const order = (id, productId = "coins_100", consumable = true, playerId = PLAYER) => ({ id, gameId: "neon-dash", playerId, productId, title: "100 монет", amountMinor: 9900, currency: "RUB", consumable });

for (const [name, create] of Object.entries(stores)) {
  test(`${name}: an order goes created, pending, paid, delivered and never back`, async (context) => {
    const after = (close) => context.after(close);
    const { store, repeatable, close } = await create();
    after(close);
    await store.prepare();

    if (repeatable) {
      await store.prepare();
    }

    await store.createOrder(order("order-1"));

    assert.equal((await store.getOrder("order-1")).status, "created");
    assert.equal(await store.markPaid("order-1"), null);
    const attached = await store.attachPayment("order-1", "pay-1", true, "https://yoomoney.example/1");
    assert.equal(attached.status, "pending");
    assert.equal(attached.confirmationUrl, "https://yoomoney.example/1");
    assert.equal(await store.attachPayment("order-1", "pay-2", true, "https://yoomoney.example/2"), null);
    assert.equal((await store.getOrder("order-1")).confirmationUrl, "https://yoomoney.example/1");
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

  test(`${name}: games, products and settings are kept`, async (context) => {
    const { store, close } = await create();
    context.after(close);
    await store.prepare();

    assert.deepEqual(await store.listGames(), []);
    await store.saveGame({ id: "sky-run", title: "Sky Run" });
    await store.saveGame({ id: "sky-run", title: "Sky Run 2" });
    await store.saveProduct("sky-run", { id: "coins", title: "Монеты", amountMinor: 9900, consumable: true });
    await store.saveProduct("sky-run", { id: "coins", title: "Монеты", amountMinor: 14900, consumable: true });
    await store.saveProduct("sky-run", { id: "no_ads", title: "Без рекламы", amountMinor: 24950, consumable: false });
    await store.saveGame({ id: "other", title: "Other" });
    await store.saveShop("other", "555", "sealed");
    assert.deepEqual((await store.listGames()).map((game) => [game.id, game.shopId, game.shopSecret]), [["sky-run", "", ""], ["other", "555", "sealed"]]);
    await store.saveShop("other", null, null);
    assert.deepEqual((await store.listGames()).map((game) => [game.shopId, game.shopSecret]), [["", ""], ["", ""]]);

    const games = await store.listGames();
    const game = games.find((item) => item.id === "sky-run");
    assert.equal(games.length, 2);
    assert.equal(game.title, "Sky Run 2");
    assert.deepEqual(game.products.find((product) => product.id === "coins"), { id: "coins", title: "Монеты", amountMinor: 14900, consumable: true });
    assert.equal(game.products.length, 2);

    await store.deleteProduct("sky-run", "coins");
    assert.equal((await store.listGames()).find((item) => item.id === "sky-run").products.length, 1);
    await store.deleteGame("sky-run");
    assert.deepEqual((await store.listGames()).map((item) => item.id), ["other"]);
    await store.saveGame({ id: "sky-run", title: "Back" });
    assert.equal((await store.listGames()).find((item) => item.id === "sky-run").products.length, 0, "products of a deleted game do not come back");

    assert.equal(await store.getSetting("key"), null);
    await store.setSetting("key", "one");
    await store.setSetting("key", "two");
    assert.equal(await store.getSetting("key"), "two");
    await store.setSetting("key", null);
    assert.equal(await store.getSetting("key"), null);

    await store.createOrder(order("first"));
    await store.createOrder(order("second"));
    assert.equal((await store.listRecent(1)).length, 1);
    assert.equal((await store.listRecent(10)).length, 2);
  });

  test(`${name}: paid orders are listed per player and delivered ones leave the list`, async (context) => {
    const after = (close) => context.after(close);
    const { store, close } = await create();
    after(close);
    await store.prepare();

    for (const [id, product, consumable, player] of [["a", "coins_100", true, PLAYER], ["b", "no_ads", false, PLAYER], ["c", "coins_100", true, OTHER_PLAYER], ["d", "coins_100", true, PLAYER]]) {
      await store.createOrder(order(id, product, consumable, player));
      await store.attachPayment(id, "pay-" + id, false, "https://yoomoney.example/" + id);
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
