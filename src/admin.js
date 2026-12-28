import { COOKIE } from "./adminAuth.js";
import { CatalogError } from "./catalog.js";
import { gamePage, gamesPage, loginPage, messagePage, ordersPage, setupPage } from "./adminPages.js";

const ORDERS_SHOWN = 200;

export class Admin {
  constructor({ auth, catalog, store, publicUrl, cabinetAdminUrl = "" }) {
    this.cabinetAdminUrl = cabinetAdminUrl;
    this.auth = auth;
    this.catalog = catalog;
    this.store = store;
    this.publicUrl = publicUrl;
  }

  async handle(request, url, path, readText) {
    const method = request.method;
    const form = method === "POST" ? new URLSearchParams(await readText(request)) : new URLSearchParams();

    if (method === "POST" && !this.isSameOrigin(request)) {
      return page(403, messagePage({ title: "Запрос", accent: "отклонён", lead: "Откройте страницу заново и повторите." }));
    }

    if (path === "/admin/setup") {
      return this.setup(request, method, method === "POST" ? form : url.searchParams);
    }

    if (path === "/admin/login") {
      return this.login(request, method, form);
    }

    if (method === "GET" && path === "/admin/sso") {
      if (!this.auth.acceptSso(url.searchParams.get("token"))) {
        return page(403, messagePage({ title: "Ссылка", accent: "устарела", lead: "Откройте Elora Pay из админки кабинета ещё раз." }));
      }

      const session = await this.auth.openSession();
      return redirect("/admin", this.cookie(request, session.value, session.maxAge));
    }

    if (!(await this.auth.isSession(cookieOf(request)))) {
      return redirect("/admin/login");
    }

    if (method === "POST" && path === "/admin/logout") {
      return redirect("/admin/login", this.cookie(request, "", 0));
    }

    const game = /^\/admin\/games\/([^/]+)(\/.*)?$/.exec(path);

    if (method === "GET" && path === "/admin") {
      return page(200, gamesPage({ games: this.catalog.list(), ...this.shared() }));
    }

    if (method === "GET" && path === "/admin/orders") {
      const titles = new Map(this.catalog.list().map((item) => [item.id, item.title]));
      return page(200, ordersPage({ orders: await this.store.listRecent(ORDERS_SHOWN), titles, cabinetAdminUrl: this.cabinetAdminUrl }));
    }

    if (method === "POST" && path === "/admin/games") {
      try {
        const id = await this.catalog.saveGame({ id: form.get("id"), title: form.get("title"), isNew: true });
        return redirect(`/admin/games/${encodeURIComponent(id)}`);
      } catch (error) {
        return this.failed(error, (message) => gamesPage({ games: this.catalog.list(), error: message, draft: { id: form.get("id"), title: form.get("title") }, ...this.shared() }));
      }
    }

    if (game) {
      return this.game(method, decodeURIComponent(game[1]), game[2] ?? "", form);
    }

    return page(404, messagePage({ title: "Страница", accent: "не найдена", lead: "Такой страницы здесь нет." }));
  }

  async game(method, gameId, rest, form) {
    const found = this.catalog.list().find((item) => item.id === gameId);
    const path = `/admin/games/${encodeURIComponent(gameId)}`;

    if (!found) {
      return page(404, messagePage({ title: "Игра", accent: "не найдена", lead: "Возможно, её удалили." }));
    }

    if (method === "GET" && rest === "") {
      return page(200, gamePage({ game: found, ...this.shared() }));
    }

    if (method !== "POST") {
      return page(404, messagePage({ title: "Страница", accent: "не найдена", lead: "Такой страницы здесь нет." }));
    }

    const remove = /^\/products\/([^/]+)\/delete$/.exec(rest);

    try {
      if (rest === "") {
        await this.catalog.saveGame({ id: gameId, title: form.get("title") });
      } else if (rest === "/shop") {
        await this.catalog.saveShop(gameId, { shopId: form.get("shopId"), secretKey: form.get("secretKey") });
      } else if (rest === "/shop/delete") {
        await this.catalog.deleteShop(gameId);
      } else if (rest === "/delete") {
        await this.catalog.deleteGame(gameId);
        return redirect("/admin");
      } else if (rest === "/products") {
        await this.catalog.saveProduct(gameId, { id: form.get("id"), title: form.get("title"), price: form.get("price"), consumable: form.get("type") !== "forever", isNew: form.get("mode") === "new" });
      } else if (remove) {
        await this.catalog.deleteProduct(gameId, decodeURIComponent(remove[1]));
      } else {
        return page(404, messagePage({ title: "Страница", accent: "не найдена", lead: "Такой страницы здесь нет." }));
      }
    } catch (error) {
      const draft = rest === "/products" ? { id: form.get("id"), title: form.get("title"), price: form.get("price"), type: form.get("type") } : rest === "/shop" ? { shopId: form.get("shopId") } : {};
      return this.failed(error, (message) => gamePage({ game: this.catalog.list().find((item) => item.id === gameId) ?? found, error: message, draft, ...this.shared() }));
    }

    return redirect(path);
  }

  async setup(request, method, values) {
    const token = values.get("token") ?? "";

    if (!(await this.auth.isSetupToken(token))) {
      return page(410, messagePage({ title: "Ссылка", accent: "устарела", lead: "Попросите новую ссылку для установки пароля." }));
    }

    if (method !== "POST") {
      return page(200, setupPage({ token }));
    }

    const error = await this.auth.setPassword(token, values.get("password"));

    if (error) {
      return page(400, setupPage({ token, error }));
    }

    const session = await this.auth.openSession();
    return redirect("/admin", this.cookie(request, session.value, session.maxAge));
  }

  async login(request, method, form) {
    const configured = await this.auth.hasPassword();

    if (method !== "POST") {
      return (await this.auth.isSession(cookieOf(request))) ? redirect("/admin") : page(200, loginPage({ configured, cabinetAdminUrl: this.cabinetAdminUrl }));
    }

    const result = await this.auth.login(form.get("password"), addressOf(request));

    if (result === "ok") {
      const session = await this.auth.openSession();
      return redirect("/admin", this.cookie(request, session.value, session.maxAge));
    }

    return result === "blocked"
      ? page(429, loginPage({ configured, cabinetAdminUrl: this.cabinetAdminUrl, error: "Слишком много попыток. Подождите 10 минут." }))
      : page(401, loginPage({ configured, cabinetAdminUrl: this.cabinetAdminUrl, error: "Неверный пароль." }));
  }

  shared() {
    return { cabinetAdminUrl: this.cabinetAdminUrl, webhookUrl: this.publicUrl ? `${this.publicUrl}/v1/yookassa/webhook` : "" };
  }

  failed(error, render) {
    if (error instanceof CatalogError) {
      return page(400, render(error.message));
    }

    throw error;
  }

  cookie(request, value, maxAge) {
    const secure = this.publicUrl.startsWith("https://") || request.headers["x-forwarded-proto"] === "https";
    return `${COOKIE}=${value}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
  }

  isSameOrigin(request) {
    const site = request.headers["sec-fetch-site"];

    if (site) {
      return site === "same-origin";
    }

    const origin = request.headers.origin;

    if (!origin) {
      return true;
    }

    const host = request.headers["x-forwarded-host"] ?? request.headers.host ?? "";
    return (this.publicUrl !== "" && origin === new URL(this.publicUrl).origin) || origin.replace(/^https?:\/\//, "") === host;
  }
}

function page(status, html) {
  return { status, html };
}

function redirect(location, cookie) {
  return { status: 303, location, cookie };
}

function cookieOf(request) {
  for (const part of String(request.headers.cookie ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");

    if (name === COOKIE) {
      return value.join("=");
    }
  }

  return "";
}

function addressOf(request) {
  return String(request.headers["x-real-ip"] ?? request.socket.remoteAddress ?? "unknown");
}
