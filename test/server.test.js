import test from "node:test";
import assert from "node:assert/strict";
import { MemoryStore } from "../src/memoryStore.js";
import { PayService } from "../src/service.js";
import { createPayServer } from "../src/server.js";
import { YooKassa } from "../src/yookassa.js";
import { FakeYooKassaApi, gamesOf, PLAYER, OTHER_PLAYER } from "./helpers.js";

async function start(options = {}) {
  const api = new FakeYooKassaApi();
  await api.start();
  const clock = { value: Date.now() };
  const games = gamesOf();

  if (!options.noShop) {
    games.find("neon-dash").shop = { shopId: "100500", secretKey: "test_secret", receipt: options.receipt ?? null };
  }

  const service = new PayService({ games, store: new MemoryStore(), yookassa: new YooKassa(api.url), now: () => clock.value });
  const server = createPayServer({ service, publicUrl: "https://pay.example" });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const call = async (method, path, { player = PLAYER, body } = {}) => {
    const headers = {};

    if (player) {
      headers["x-elora-player"] = player;
    }

    if (body) {
      headers["content-type"] = "application/json";
    }

    const response = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: "manual" });
    const text = await response.text();
    return { status: response.status, body: response.headers.get("content-type").startsWith("application/json") ? JSON.parse(text) : text };
  };

  const submit = async (order, email) => {
    const response = await fetch(base + "/checkout", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ order, email }).toString(),
      redirect: "manual"
    });
    return { status: response.status, location: response.headers.get("location"), body: await response.text() };
  };

  const stop = async () => {
    await new Promise((resolve) => server.close(resolve));
    await api.stop();
  };

  return { api, call, clock, stop, submit, base };
}

const buy = (context, product = "coins_100", game = "neon-dash", player = PLAYER) => context.call("POST", "/v1/orders", { player, body: { game, product } });

test("catalog lists the products of a game", async () => {
  const context = await start();

  try {
    const catalog = await context.call("GET", "/v1/catalog?game=neon-dash", { player: null });
    assert.equal(catalog.status, 200);
    assert.deepEqual(catalog.body.products[0], { id: "coins_100", title: "100 монет", price: "99.00", currency: "RUB", label: "99 ₽", consumable: true });
    assert.equal(catalog.body.products[1].price, "249.50");
    assert.equal((await context.call("GET", "/v1/catalog?game=nope", { player: null })).body.error, "unknown_game");
    assert.equal((await context.call("GET", "/health", { player: null })).body.ok, true);
  } finally {
    await context.stop();
  }
});

test("a consumable is bought, paid, restored and consumed once", async () => {
  const context = await start();

  try {
    const created = await buy(context);
    assert.equal(created.status, 201);
    assert.equal(created.body.status, "pending");
    assert.match(created.body.confirmationUrl, /^https:\/\/yoomoney\.example\/checkout/);

    const request = context.api.requests[0];
    assert.equal(request.headers.authorization, "Basic " + Buffer.from("100500:test_secret").toString("base64"));
    assert.equal(request.headers["idempotence-key"], created.body.order);
    assert.deepEqual(request.body.amount, { value: "99.00", currency: "RUB" });
    assert.equal(request.body.capture, true);
    assert.deepEqual(request.body.confirmation, { type: "redirect", return_url: "https://pay.example/return?order=" + created.body.order });
    assert.equal(request.body.description, "Neon Dash: 100 монет");
    assert.deepEqual(request.body.metadata, { order: created.body.order, game: "neon-dash", product: "coins_100" });

    const path = "/v1/orders/" + created.body.order;
    assert.equal((await context.call("GET", path)).body.status, "pending");
    assert.equal((await context.call("GET", path, { player: OTHER_PLAYER })).status, 404);
    assert.equal((await context.call("GET", path, { player: null })).body.error, "bad_player");
    assert.equal((await context.call("POST", path + "/consume")).body.error, "not_paid");
    assert.deepEqual((await context.call("GET", "/v1/purchases?game=neon-dash")).body.purchases, []);

    context.api.settle("pay-1", "succeeded");
    assert.equal((await context.call("GET", path)).body.status, "pending", "a check right after the previous one is not repeated");
    context.clock.value += 2000;
    assert.deepEqual((await context.call("GET", path)).body, { order: created.body.order, product: "coins_100", status: "paid" });
    assert.deepEqual((await context.call("GET", "/v1/purchases?game=neon-dash")).body.purchases, [{ order: created.body.order, product: "coins_100", consumable: true }]);
    assert.deepEqual((await context.call("GET", "/v1/purchases?game=neon-dash", { player: OTHER_PLAYER })).body.purchases, []);

    assert.equal((await context.call("POST", path + "/consume", { player: OTHER_PLAYER })).status, 404);
    assert.equal((await context.call("POST", path + "/consume")).body.status, "delivered");
    assert.equal((await context.call("POST", path + "/consume")).body.status, "delivered");
    assert.deepEqual((await context.call("GET", "/v1/purchases?game=neon-dash")).body.purchases, []);
    assert.equal((await context.call("GET", path)).body.status, "delivered");
  } finally {
    await context.stop();
  }
});

test("a notification marks the order paid only after the payment is read back from YooKassa", async () => {
  const context = await start();

  try {
    const created = await buy(context);
    const forged = await context.call("POST", "/v1/yookassa/webhook", { player: null, body: { type: "notification", event: "payment.succeeded", object: { id: "pay-1", status: "succeeded", paid: true } } });
    assert.equal(forged.status, 200);
    context.clock.value += 2000;
    assert.equal((await context.call("GET", "/v1/orders/" + created.body.order)).body.status, "pending");

    context.api.settle("pay-1", "succeeded");
    await context.call("POST", "/v1/yookassa/webhook", { player: null, body: { type: "notification", event: "payment.succeeded", object: { id: "pay-1" } } });
    assert.equal((await context.call("GET", "/v1/orders/" + created.body.order)).body.status, "paid");

    assert.equal((await context.call("POST", "/v1/yookassa/webhook", { player: null, body: { event: "payment.succeeded", object: { id: "unknown" } } })).status, 200);
    assert.equal((await context.call("POST", "/v1/yookassa/webhook", { player: null, body: { event: "payment.succeeded" } })).status, 400);
  } finally {
    await context.stop();
  }
});

test("a payment with another amount does not pay the order", async () => {
  const context = await start();

  try {
    const created = await buy(context);
    context.api.settle("pay-1", "succeeded");
    context.api.payments.get("pay-1").amount = { value: "1.00", currency: "RUB" };
    context.clock.value += 2000;
    assert.equal((await context.call("GET", "/v1/orders/" + created.body.order)).body.status, "pending");
  } finally {
    await context.stop();
  }
});

test("a canceled payment cancels the order and the return page says so", async () => {
  const context = await start();

  try {
    const created = await buy(context);
    const page = (status) => context.call("GET", "/return?order=" + created.body.order, { player: null }).then((response) => response.body);
    assert.match(await page(), /обрабатывается<\/span>/);

    context.api.settle("pay-1", "canceled");
    context.clock.value += 2000;
    assert.match(await page(), /не прошла<\/span>/);
    assert.equal((await context.call("GET", "/v1/orders/" + created.body.order)).body.status, "canceled");
    assert.match((await context.call("GET", "/return?order=nope", { player: null })).body, /не найден<\/span>/);
  } finally {
    await context.stop();
  }
});

test("a non-consumable stays owned and cannot be bought twice", async () => {
  const context = await start();

  try {
    const created = await buy(context, "no_ads");
    context.api.settle("pay-1", "succeeded");
    context.clock.value += 2000;
    assert.equal((await context.call("GET", "/v1/orders/" + created.body.order)).body.status, "paid");
    assert.equal((await context.call("POST", "/v1/orders/" + created.body.order + "/consume")).body.error, "not_consumable");
    assert.equal((await buy(context, "no_ads")).body.error, "already_owned");
    assert.equal((await buy(context, "no_ads", "neon-dash", OTHER_PLAYER)).status, 201);
    assert.deepEqual((await context.call("GET", "/v1/purchases?game=neon-dash")).body.purchases, [{ order: created.body.order, product: "no_ads", consumable: false }]);
  } finally {
    await context.stop();
  }
});

test("a game with its own shop pays through it, and without any shop nothing is created", async () => {
  const context = await start({ noShop: true });

  try {
    assert.equal((await buy(context)).body.error, "shop_not_configured");
    assert.equal((await buy(context, "gem", "own-shop")).status, 201);
    assert.equal(context.api.requests[0].headers.authorization, "Basic " + Buffer.from("777:own_secret").toString("base64"));
  } finally {
    await context.stop();
  }
});

test("bad requests and a refusing YooKassa give clear errors", async () => {
  const context = await start();

  try {
    assert.equal((await buy(context, "nope")).body.error, "unknown_product");
    assert.equal((await buy(context, "coins_100", "nope")).body.error, "unknown_game");
    assert.equal((await context.call("POST", "/v1/orders", { player: "short", body: { game: "neon-dash", product: "coins_100" } })).body.error, "bad_player");
    assert.equal((await context.call("GET", "/v1/nothing")).status, 404);

    context.api.failNext = true;
    const refused = await buy(context);
    assert.equal(refused.status, 502);
    assert.equal(refused.body.error, "payment_not_created");
    assert.deepEqual((await context.call("GET", "/v1/purchases?game=neon-dash")).body.purchases, []);
  } finally {
    await context.stop();
  }
});

test("orders are limited per player per hour", async () => {
  const context = await start();

  try {
    for (let index = 0; index < 30; index++) {
      assert.equal((await buy(context)).status, 201);
    }

    assert.equal((await buy(context)).body.error, "too_many_orders");
    assert.equal((await buy(context, "coins_100", "neon-dash", OTHER_PLAYER)).status, 201);
    context.clock.value += 61 * 60 * 1000;
    assert.equal((await buy(context)).status, 201);
  } finally {
    await context.stop();
  }
});

const RECEIPT = { vatCode: 1, taxSystemCode: null, paymentSubject: "service", paymentMode: "full_payment" };

test("with receipts on the player enters an email first and the receipt goes with the payment", async () => {
  const context = await start({ receipt: RECEIPT });

  try {
    const created = await buy(context);
    assert.equal(created.status, 201);
    assert.equal(created.body.confirmationUrl, "https://pay.example/checkout?order=" + created.body.order);
    assert.equal(context.api.requests.length, 0, "no payment before the email is known");
    assert.equal((await context.call("GET", "/v1/orders/" + created.body.order)).body.status, "pending");

    const page = await context.call("GET", "/checkout?order=" + created.body.order, { player: null });
    assert.equal(page.status, 200);
    assert.match(page.body, /100 монет/);
    assert.match(page.body, /99 ₽/);
    assert.match(page.body, /name="email"/);

    const wrong = await context.submit(created.body.order, "not an email");
    assert.equal(wrong.status, 400);
    assert.match(wrong.body, /проверьте адрес/);
    assert.equal(context.api.requests.length, 0);

    const sent = await context.submit(created.body.order, " player@example.com ");
    assert.equal(sent.status, 303);
    assert.match(sent.location, /^https:\/\/yoomoney\.example\/checkout/);
    assert.deepEqual(context.api.requests[0].body.receipt, {
      customer: { email: "player@example.com" },
      items: [{ description: "100 монет", quantity: 1, amount: { value: "99.00", currency: "RUB" }, vat_code: 1, payment_mode: "full_payment", payment_subject: "service" }]
    });
    assert.equal(context.api.requests[0].body.confirmation.return_url, "https://pay.example/return?order=" + created.body.order);

    const again = await context.submit(created.body.order, "other@example.com");
    assert.equal(again.status, 303);
    assert.equal(again.location, sent.location);
    assert.equal(context.api.requests.length, 1, "a second submit does not create a second payment");

    const reopened = await fetch(context.base + "/checkout?order=" + created.body.order, { redirect: "manual" });
    assert.equal(reopened.status, 303);
    assert.equal(reopened.headers.get("location"), sent.location);

    context.api.settle("pay-1", "succeeded");
    context.clock.value += 2000;
    assert.equal((await context.call("GET", "/v1/orders/" + created.body.order)).body.status, "paid");
    assert.match((await context.call("GET", "/checkout?order=" + created.body.order, { player: null })).body, /оплата <span class="accent">прошла/);
    assert.equal((await context.submit(created.body.order, "player@example.com")).status, 409);
  } finally {
    await context.stop();
  }
});

test("the tax system goes into the receipt only when it is set", async () => {
  const context = await start({ receipt: { ...RECEIPT, vatCode: 7, taxSystemCode: 2, paymentSubject: "commodity" } });

  try {
    const created = await buy(context, "no_ads");
    await context.submit(created.body.order, "player@example.com");
    const receipt = context.api.requests[0].body.receipt;

    assert.equal(receipt.tax_system_code, 2);
    assert.equal(receipt.items[0].vat_code, 7);
    assert.equal(receipt.items[0].payment_subject, "commodity");
    assert.deepEqual(receipt.items[0].amount, { value: "249.50", currency: "RUB" });
  } finally {
    await context.stop();
  }
});

test("the checkout page of an unknown order and a refused payment say so", async () => {
  const context = await start({ receipt: RECEIPT });

  try {
    assert.equal((await context.call("GET", "/checkout?order=nope", { player: null })).status, 404);
    assert.equal((await context.submit("nope", "player@example.com")).status, 404);

    const created = await buy(context);
    context.api.failNext = true;
    const refused = await context.submit(created.body.order, "player@example.com");
    assert.equal(refused.status, 502);
    assert.match(refused.body, /не открылась<\/span>/);
    assert.equal((await context.call("GET", "/v1/orders/" + created.body.order)).body.status, "canceled");
  } finally {
    await context.stop();
  }
});

test("without receipts no email is asked and no receipt is sent", async () => {
  const context = await start();

  try {
    const created = await buy(context);
    assert.match(created.body.confirmationUrl, /^https:\/\/yoomoney\.example\/checkout/);
    assert.equal("receipt" in context.api.requests[0].body, false);
  } finally {
    await context.stop();
  }
});

test("a product title cannot break the checkout page", async () => {
  const { checkoutPage } = await import("../src/pages.js");
  const html = checkoutPage({ order: "o", title: "<script>alert(1)</script>", label: "1 ₽", email: '"><b>' });

  assert.equal(html.includes("<script>alert(1)</script>"), false);
  assert.equal(html.includes('"><b>'), false);
});
