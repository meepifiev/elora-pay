import test from "node:test";
import assert from "node:assert/strict";
import { parseGames, readEnvironment } from "../src/config.js";
import { priceLabel } from "../src/service.js";
import { GAMES } from "./helpers.js";

test("games file gives products with prices in kopecks", () => {
  const games = parseGames(GAMES);
  const game = games.get("neon-dash");

  assert.equal(game.title, "Neon Dash");
  assert.equal(game.shop, null);
  assert.deepEqual(game.products.get("coins_100"), { id: "coins_100", title: "100 монет", amountMinor: 9900, currency: "RUB", consumable: true });
  assert.equal(game.products.get("no_ads").amountMinor, 24950);
  assert.equal(game.products.get("no_ads").consumable, false);
  assert.deepEqual(games.get("own-shop").shop, { shopId: "777", secretKey: "own_secret", receipt: null });
});

test("a product without a price or with a bad id is refused", () => {
  assert.throws(() => parseGames(JSON.stringify({ games: { g: { products: [{ id: "a", price: 0 }] } } })), /price above zero/);
  assert.throws(() => parseGames(JSON.stringify({ games: { g: { products: [{ id: "a b", price: 5 }] } } })), /product id/);
  assert.throws(() => parseGames(JSON.stringify({ games: { "bad id": { products: [] } } })), /game id/);
});

test("the common shop comes from the environment only when both values are set", () => {
  assert.equal(readEnvironment({ YOOKASSA_SHOP_ID: "1" }).defaultShop, null);
  assert.deepEqual(readEnvironment({ YOOKASSA_SHOP_ID: "1", YOOKASSA_SECRET_KEY: "s" }).defaultShop, { shopId: "1", secretKey: "s", receipt: null });
  assert.equal(readEnvironment({ PUBLIC_URL: "https://pay.example/" }).publicUrl, "https://pay.example");
});

test("receipt settings come from the environment and from a game's own shop", () => {
  const shop = { YOOKASSA_SHOP_ID: "1", YOOKASSA_SECRET_KEY: "s" };

  assert.equal(readEnvironment({ ...shop, YOOKASSA_RECEIPT: "0" }).defaultShop.receipt, null);
  assert.deepEqual(readEnvironment({ ...shop, YOOKASSA_RECEIPT: "1" }).defaultShop.receipt, { vatCode: 1, taxSystemCode: null, paymentSubject: "service", paymentMode: "full_payment" });
  assert.deepEqual(
    readEnvironment({ ...shop, YOOKASSA_RECEIPT: "true", YOOKASSA_VAT_CODE: "7", YOOKASSA_TAX_SYSTEM_CODE: "2", YOOKASSA_PAYMENT_SUBJECT: "commodity" }).defaultShop.receipt,
    { vatCode: 7, taxSystemCode: 2, paymentSubject: "commodity", paymentMode: "full_payment" }
  );

  const games = parseGames(JSON.stringify({ games: { g: { shop: { shopId: "5", secretKey: "k", receipt: { vatCode: 4 } }, products: [{ id: "a", price: 5 }] } } }));
  assert.deepEqual(games.get("g").shop.receipt, { vatCode: 4, taxSystemCode: null, paymentSubject: "service", paymentMode: "full_payment" });
});

test("prices are shown without kopecks when there are none", () => {
  assert.equal(priceLabel(9900), "99 ₽");
  assert.equal(priceLabel(24950), "249,50 ₽");
});
