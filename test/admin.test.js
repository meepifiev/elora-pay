import test from "node:test";
import assert from "node:assert/strict";
import { Admin } from "../src/admin.js";
import { AdminAuth } from "../src/adminAuth.js";
import { GameCatalog, parsePrice } from "../src/catalog.js";
import { MemoryStore } from "../src/memoryStore.js";
import { PayService } from "../src/service.js";
import { ShopVault } from "../src/shopVault.js";
import { createHmac } from "node:crypto";
import { createPayServer } from "../src/server.js";
import { YooKassa } from "../src/yookassa.js";
import { FakeYooKassaApi, gamesOf, PLAYER } from "./helpers.js";

const SSO_SECRET = "shared-secret-of-the-test";

function ssoToken(expires, nonce = "0123456789abcdef0123456789abcdef", secret = SSO_SECRET) {
  return `${expires}.${nonce}.${createHmac("sha256", secret).update(`${expires}.${nonce}`).digest("hex")}`;
}

async function start() {
  const api = new FakeYooKassaApi();
  await api.start();
  const clock = { value: Date.now() };
  const store = new MemoryStore();
  const yookassa = new YooKassa(api.url);
  const catalog = new GameCatalog(store, gamesOf(), { vault: new ShopVault("keys-secret-of-the-test"), accepts: (shop) => yookassa.accepts(shop) });
  await catalog.load();
  const auth = new AdminAuth(store, () => clock.value, SSO_SECRET);
  const service = new PayService({ games: catalog, store, yookassa, now: () => clock.value });
  const server = createPayServer({ service, publicUrl: "", admin: new Admin({ auth, catalog, store, publicUrl: "", cabinetAdminUrl: "https://cabinet.example/admin" }) });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = "";

  const get = async (path) => {
    const response = await fetch(base + path, { headers: cookie ? { cookie } : {}, redirect: "manual" });
    return { status: response.status, location: response.headers.get("location"), body: await response.text() };
  };

  const post = async (path, fields = {}, headers = {}) => {
    const response = await fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", ...(cookie ? { cookie } : {}), ...headers },
      body: new URLSearchParams(fields).toString(),
      redirect: "manual"
    });
    const set = response.headers.get("set-cookie");

    if (set) {
      cookie = set.split(";")[0];
    }

    return { status: response.status, location: response.headers.get("location"), body: await response.text(), cookie: set };
  };

  const signIn = async () => {
    const token = await auth.createSetupToken();
    await post("/admin/setup", { token, password: "correct horse" });
  };

  const stop = async () => {
    await new Promise((resolve) => server.close(resolve));
    await api.stop();
  };

  return { api, auth, base, catalog, clock, get, post, signIn, stop, store, dropCookie: () => (cookie = "") };
}

test("the root and the admin pages send a stranger to the sign-in page", async () => {
  const context = await start();

  try {
    assert.equal((await context.get("/")).location, "/admin");
    assert.equal((await context.get("/admin")).location, "/admin/login");
    assert.equal((await context.get("/admin/orders")).location, "/admin/login");
    assert.equal((await context.post("/admin/games", { id: "x", title: "X" })).location, "/admin/login");
    assert.equal(context.catalog.list().length, 0);

    const login = await context.get("/admin/login");
    assert.equal(login.status, 200);
    assert.match(login.body, /Вход через пункт Elora Pay в админке кабинета/);
    assert.match(login.body, /href="https:\/\/cabinet\.example\/admin"/);
    assert.equal(login.body.includes('name="password"'), false, "no password field until a password exists");
  } finally {
    await context.stop();
  }
});

test("the password is set once through a setup link and then opens the admin", async () => {
  const context = await start();

  try {
    assert.equal((await context.get("/admin/setup?token=wrong")).status, 410);
    const token = await context.auth.createSetupToken();
    assert.match((await context.get("/admin/setup?token=" + token)).body, /Задайте <span class="accent">пароль/);
    assert.equal((await context.post("/admin/setup", { token, password: "short" })).status, 400);

    const set = await context.post("/admin/setup", { token, password: "correct horse" });
    assert.equal(set.location, "/admin");
    assert.match(set.cookie, /HttpOnly; SameSite=Strict/);
    assert.equal((await context.get("/admin")).status, 200);
    assert.equal((await context.get("/admin/setup?token=" + token)).status, 410, "the link works once");

    assert.equal((await context.post("/admin/logout")).location, "/admin/login");
    assert.equal((await context.get("/admin")).location, "/admin/login");
    assert.equal((await context.post("/admin/login", { password: "wrong" })).status, 401);
    assert.equal((await context.post("/admin/login", { password: "correct horse" })).location, "/admin");
    assert.equal((await context.get("/admin")).status, 200);
  } finally {
    await context.stop();
  }
});

test("a setup link expires and wrong passwords are limited", async () => {
  const context = await start();

  try {
    const token = await context.auth.createSetupToken();
    context.clock.value += 61 * 60 * 1000;
    assert.equal((await context.post("/admin/setup", { token, password: "correct horse" })).status, 410);

    await context.signIn();
    context.dropCookie();

    for (let attempt = 0; attempt < 5; attempt++) {
      assert.equal((await context.post("/admin/login", { password: "guess " + attempt })).status, 401);
    }

    assert.equal((await context.post("/admin/login", { password: "correct horse" })).status, 429);
    context.clock.value += 11 * 60 * 1000;
    assert.equal((await context.post("/admin/login", { password: "correct horse" })).location, "/admin");
  } finally {
    await context.stop();
  }
});

test("a session ends after its time and a forged cookie is refused", async () => {
  const context = await start();

  try {
    await context.signIn();
    assert.equal((await context.get("/admin")).status, 200);
    const forged = await fetch(context.base + "/admin", { headers: { cookie: "elora_pay_admin=99999999999999.deadbeef" }, redirect: "manual" });
    assert.equal(forged.headers.get("location"), "/admin/login");

    context.clock.value += 31 * 24 * 60 * 60 * 1000;
    assert.equal((await context.get("/admin")).location, "/admin/login");
  } finally {
    await context.stop();
  }
});

test("a request from another site is refused", async () => {
  const context = await start();

  try {
    await context.signIn();
    const refused = await context.post("/admin/games", { id: "evil", title: "Evil" }, { origin: "https://evil.example" });
    assert.equal(refused.status, 403);
    assert.equal(context.catalog.list().length, 0);
    assert.equal((await context.post("/admin/games", { id: "fine", title: "Fine" }, { origin: context.base })).status, 303);
    assert.equal((await context.post("/admin/games", { id: "browser", title: "Browser" }, { origin: "null", "sec-fetch-site": "same-origin" })).status, 303);
    assert.equal((await context.post("/admin/games", { id: "other", title: "Other" }, { origin: context.base, "sec-fetch-site": "cross-site" })).status, 403);
    assert.equal((await context.post("/admin/games", { id: "blank", title: "Blank" }, { origin: "null" })).status, 403);
  } finally {
    await context.stop();
  }
});

test("games and products made in the admin are sold through the api at once", async () => {
  const context = await start();

  try {
    await context.signIn();
    assert.match((await context.get("/admin")).body, /Игр пока нет/);

    const created = await context.post("/admin/games", { id: "sky-run", title: "Sky Run" });
    assert.equal(created.location, "/admin/games/sky-run");
    assert.match((await context.post("/admin/games", { id: "sky-run", title: "Again" })).body, /уже есть/);
    assert.match((await context.post("/admin/games", { id: "neon-dash", title: "From the file" })).body, /уже есть/);
    assert.match((await context.post("/admin/games", { id: "bad id", title: "Bad" })).body, /Game ID: от 1 до 64/);

    const path = "/admin/games/sky-run";
    assert.equal((await context.post(path + "/products", { mode: "new", id: "coins_100", title: "100 монет", price: "99", type: "consumable" })).location, path);
    assert.equal((await context.post(path + "/products", { mode: "new", id: "no_ads", title: "Без рекламы", price: "249,50", type: "forever" })).location, path);
    assert.match((await context.post(path + "/products", { mode: "new", id: "coins_100", title: "Дубль", price: "1", type: "consumable" })).body, /уже есть/);
    assert.match((await context.post(path + "/products", { mode: "new", id: "free", title: "Даром", price: "0", type: "consumable" })).body, /Цена: число больше нуля/);

    const page = await context.get(path);
    assert.match(page.body, /value="100 монет"/);
    assert.match(page.body, /value="249.50"/);
    assert.match(page.body, /value="99"/);

    const catalog = await (await fetch(context.base + "/v1/catalog?game=sky-run")).json();
    assert.deepEqual(catalog.products, [
      { id: "coins_100", title: "100 монет", price: "99.00", currency: "RUB", label: "99 ₽", consumable: true },
      { id: "no_ads", title: "Без рекламы", price: "249.50", currency: "RUB", label: "249,50 ₽", consumable: false }
    ]);

    await context.post(path + "/products", { id: "coins_100", title: "100 монет", price: "149", type: "consumable" });
    const buy = () => fetch(context.base + "/v1/orders", { method: "POST", headers: { "x-elora-player": PLAYER, "content-type": "application/json" }, body: JSON.stringify({ game: "sky-run", product: "coins_100" }) });
    assert.equal((await buy()).status, 503, "a game without a shop takes no payments");
    await context.post(path + "/shop", { shopId: "1", secretKey: "s" });
    assert.equal((await buy()).status, 201);
    assert.deepEqual(context.api.requests.at(-1).body.amount, { value: "149.00", currency: "RUB" });

    const orders = await context.get("/admin/orders");
    assert.match(orders.body, /Sky Run/);
    assert.match(orders.body, /149 ₽/);
    assert.match(orders.body, /Ждёт оплаты/);

    await context.post(path, { title: "Sky Run 2" });
    assert.match((await context.get("/admin")).body, /Sky Run 2/);
    await context.post(path + "/products/no_ads/delete");
    assert.equal((await (await fetch(context.base + "/v1/catalog?game=sky-run")).json()).products.length, 1);
    assert.equal((await context.post(path + "/delete")).location, "/admin");
    assert.equal((await fetch(context.base + "/v1/catalog?game=sky-run")).status, 404);
    assert.equal((await context.get(path)).status, 404);
    assert.equal((await fetch(context.base + "/v1/catalog?game=neon-dash")).status, 200, "games from the file keep working");
  } finally {
    await context.stop();
  }
});

test("names typed in the admin cannot break its pages", async () => {
  const context = await start();

  try {
    await context.signIn();
    await context.post("/admin/games", { id: "x", title: "<script>alert(1)</script>" });
    await context.post("/admin/games/x/products", { mode: "new", id: "p", title: '"><img src=x>', price: "5", type: "consumable" });

    for (const path of ["/admin", "/admin/games/x"]) {
      const body = (await context.get(path)).body;
      assert.equal(body.includes("<script>alert(1)</script>"), false);
      assert.equal(body.includes('"><img src=x>'), false);
    }
  } finally {
    await context.stop();
  }
});

test("prices are read with a comma or a dot and never below a kopeck", () => {
  assert.equal(parsePrice("99"), 9900);
  assert.equal(parsePrice(" 1 499,5 "), 149950);
  assert.equal(parsePrice("0.01"), 1);
  assert.equal(parsePrice("0"), null);
  assert.equal(parsePrice("1.999"), null);
  assert.equal(parsePrice("-5"), null);
  assert.equal(parsePrice("abc"), null);
  assert.equal(parsePrice("10000000"), null);
});

test("a signed link from the cabinet signs the admin in once and only while it is fresh", async () => {
  const context = await start();

  try {
    const fresh = ssoToken(context.clock.value + 60_000);
    const opened = await context.get("/admin/sso?token=" + fresh);
    assert.equal(opened.status, 303);
    assert.equal(opened.location, "/admin");

    const response = await fetch(context.base + "/admin/sso?token=" + ssoToken(context.clock.value + 60_000, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"), { redirect: "manual" });
    const cookie = response.headers.get("set-cookie").split(";")[0];
    const inside = await fetch(context.base + "/admin", { headers: { cookie }, redirect: "manual" });
    assert.equal(inside.status, 200);
    assert.match(await inside.text(), /Игр пока нет/);

    assert.equal((await context.get("/admin/sso?token=" + fresh)).status, 403, "the same link does not work twice");
    assert.equal((await context.get("/admin/sso?token=" + ssoToken(context.clock.value - 1, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"))).status, 403, "expired");
    assert.equal((await context.get("/admin/sso?token=" + ssoToken(context.clock.value + 24 * 60 * 60 * 1000, "cccccccccccccccccccccccccccccccc"))).status, 403, "too far ahead");
    assert.equal((await context.get("/admin/sso?token=" + ssoToken(context.clock.value + 60_000, "dddddddddddddddddddddddddddddddd", "another secret"))).status, 403, "signed with another secret");
    assert.equal((await context.get("/admin/sso?token=garbage")).status, 403);
    assert.equal((await context.get("/admin/sso")).status, 403);
  } finally {
    await context.stop();
  }
});

test("without a shared secret no link signs anyone in", () => {
  const auth = new AdminAuth(new MemoryStore(), () => 1000, "");
  assert.equal(auth.acceptSso(`2000.0123456789abcdef.${createHmac("sha256", "").update("2000.0123456789abcdef").digest("hex")}`), false);
});

const basic = (shopId, secretKey) => "Basic " + Buffer.from(`${shopId}:${secretKey}`).toString("base64");

async function order(context, game) {
  const response = await fetch(context.base + "/v1/orders", { method: "POST", headers: { "x-elora-player": PLAYER, "content-type": "application/json" }, body: JSON.stringify({ game, product: "coins" }) });
  return { status: response.status, body: await response.json() };
}

async function game(context, id) {
  await context.post("/admin/games", { id, title: id });
  await context.post(`/admin/games/${id}/products`, { mode: "new", id: "coins", title: "Coins", price: "10", type: "consumable" });
  return `/admin/games/${id}`;
}

test("a game gets its own shop in the admin and pays through it", async () => {
  const context = await start();

  try {
    await context.signIn();
    const path = await game(context, "sky-run");
    assert.match((await context.get(path)).body, /Без магазина игра не принимает платежи\./);
    assert.match((await context.get("/admin")).body, /<td class="mono">нет<\/td>/);
    assert.equal((await order(context, "sky-run")).body.error, "shop_not_configured");

    assert.match((await context.post(path + "/shop", { shopId: "55x", secretKey: "live_key" })).body, /Shop ID: только цифры/);
    assert.match((await context.post(path + "/shop", { shopId: "555", secretKey: "" })).body, /Укажите секретный ключ/);
    context.api.rejectedShops.add("999");
    assert.match((await context.post(path + "/shop", { shopId: "999", secretKey: "wrong" })).body, /ЮKassa не приняла/);
    assert.equal(context.catalog.list()[0].shop, null);

    assert.equal((await context.post(path + "/shop", { shopId: "555", secretKey: "live_key" })).location, path);
    const page = (await context.get(path)).body;
    assert.match(page, /name="secretKey" type="password"[^>]* value="•{24}"/);
    assert.match(page, /value="555"/);
    assert.doesNotMatch(page, /live_key/);
    assert.match((await context.get("/admin")).body, /<td class="mono">555<\/td>/);

    const stored = (await context.store.listGames())[0];
    assert.equal(stored.shopId, "555");
    assert.doesNotMatch(stored.shopSecret, /live_key/);

    assert.equal((await order(context, "sky-run")).status, 201);
    assert.equal(context.api.requests.at(-1).headers.authorization, basic("555", "live_key"));

    assert.equal((await context.post(path + "/shop", { shopId: "555", secretKey: "•".repeat(24) })).location, path);
    assert.equal(context.catalog.list()[0].shop.secretKey, "live_key");
    assert.match((await context.post(path + "/shop", { shopId: "556", secretKey: "•".repeat(24) })).body, /Укажите секретный ключ/);

    const other = await game(context, "moon-run");
    assert.match((await context.post(other + "/shop", { shopId: "555", secretKey: "live_key" })).body, /Магазин 555 уже привязан к игре «sky-run»/);

    assert.equal((await context.post(path + "/shop/delete")).location, path);
    assert.equal((await order(context, "sky-run")).body.error, "shop_not_configured");
  } finally {
    await context.stop();
  }
});

test("a shop key that cannot be read stops the game's payments", async () => {
  const store = new MemoryStore();
  const first = new GameCatalog(store, null, { vault: new ShopVault("first-secret") });
  await first.load();
  await first.saveGame({ id: "sky-run", title: "Sky Run", isNew: true });
  await first.saveProduct("sky-run", { id: "coins", title: "Coins", price: "10", consumable: true, isNew: true });
  await first.saveShop("sky-run", { shopId: "555", secretKey: "live_key" });
  assert.equal(first.find("sky-run").shop.secretKey, "live_key");

  const second = new GameCatalog(store, null, { vault: new ShopVault("another-secret") });
  await second.load();
  assert.equal(second.find("sky-run").shop, null);
  assert.equal(second.find("sky-run").shopBroken, true);

  const service = new PayService({ games: second, store, yookassa: null });
  await assert.rejects(service.createOrder({ gameId: "sky-run", playerId: PLAYER, productId: "coins" }), { code: "shop_not_configured" });

  const keyless = new GameCatalog(store, null, { vault: new ShopVault("") });
  await keyless.load();
  await assert.rejects(keyless.saveShop("sky-run", { shopId: "555", secretKey: "live_key" }), /SHOP_KEYS_SECRET/);
});
