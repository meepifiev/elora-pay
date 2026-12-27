import { createServer } from "node:http";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PayError } from "./service.js";
import { checkoutPage, returnPage } from "./pages.js";

const MAXIMUM_BODY = 64 * 1024;
const PLAYER_HEADER = "x-elora-player";
const TYPES = { ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".png": "image/png", ".txt": "text/plain; charset=utf-8" };
const ASSETS = readAssets(fileURLToPath(new URL("../public", import.meta.url)), "/assets");
ASSETS.set("/favicon.ico", ASSETS.get("/assets/icon.png"));

function readAssets(folder, prefix, found = new Map()) {
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);

    if (statSync(path).isDirectory()) {
      readAssets(path, `${prefix}/${name}`, found);
    } else if (TYPES[extname(name)]) {
      found.set(`${prefix}/${name}`, { type: TYPES[extname(name)], body: readFileSync(path) });
    }
  }

  return found;
}

export function createPayServer({ service, publicUrl, admin = null }) {
  return createServer((request, response) => {
    handle(request, response, service, publicUrl, admin).catch((error) => {
      if (error instanceof PayError) {
        sendJson(response, error.status, { error: error.code });
        return;
      }

      console.error(`[http] ${request.method} ${request.url}: ${error.stack ?? error.message}`);
      sendJson(response, 500, { error: "server_error" });
    });
  });
}

async function handle(request, response, service, publicUrl, admin) {
  const url = new URL(request.url, "http://localhost");
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (request.method === "GET" && ASSETS.has(path)) {
    const asset = ASSETS.get(path);
    response.writeHead(200, { "Content-Type": asset.type, "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" });
    response.end(asset.body);
    return;
  }

  if (admin && (path === "/" || path === "/admin" || path.startsWith("/admin/"))) {
    if (path === "/") {
      redirect(response, "/admin");
      return;
    }

    const result = await admin.handle(request, url, path, readText);
    const headers = { "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin" };

    if (result.cookie) {
      headers["Set-Cookie"] = result.cookie;
    }

    if (result.location) {
      response.writeHead(result.status, { ...headers, Location: result.location });
      response.end();
    } else {
      response.writeHead(result.status, { ...headers, "Content-Type": "text/html; charset=utf-8" });
      response.end(result.html);
    }

    return;
  }

  const player = request.headers[PLAYER_HEADER];
  const order = /^\/v1\/orders\/([^/]+)$/.exec(path);
  const consume = /^\/v1\/orders\/([^/]+)\/consume$/.exec(path);

  if (request.method === "GET" && path === "/health") {
    sendJson(response, 200, { ok: true });
  } else if (request.method === "GET" && path === "/v1/catalog") {
    sendJson(response, 200, { products: service.catalog(url.searchParams.get("game")) });
  } else if (request.method === "POST" && path === "/v1/orders") {
    const body = await readJson(request);
    const base = publicUrl || originOf(request);
    const created = await service.createOrder({
      gameId: body.game,
      playerId: player,
      productId: body.product,
      returnUrl: (id) => `${base}/return?order=${id}`,
      checkoutUrl: (id) => `${base}/checkout?order=${id}`
    });
    sendJson(response, 201, created);
  } else if (request.method === "GET" && order) {
    sendJson(response, 200, await service.orderStatus(order[1], player));
  } else if (request.method === "POST" && consume) {
    sendJson(response, 200, await service.consume(consume[1], player));
  } else if (request.method === "GET" && path === "/v1/purchases") {
    sendJson(response, 200, { purchases: await service.purchases(url.searchParams.get("game"), player) });
  } else if (request.method === "POST" && path === "/v1/yookassa/webhook") {
    await service.notify(await readJson(request));
    sendJson(response, 200, { ok: true });
  } else if (request.method === "GET" && path === "/checkout") {
    const view = await service.checkoutView(url.searchParams.get("order"));

    if (view && view.status === "created") {
      sendPage(response, 200, checkoutPage(view));
    } else if (view && view.status === "pending" && view.confirmationUrl) {
      redirect(response, view.confirmationUrl);
    } else {
      sendPage(response, view ? 200 : 404, returnPage(view ? view.status : "unknown"));
    }
  } else if (request.method === "POST" && path === "/checkout") {
    const form = new URLSearchParams(await readText(request));
    const base = publicUrl || originOf(request);

    try {
      redirect(response, await service.checkout({ orderId: form.get("order"), email: form.get("email"), returnUrl: (id) => `${base}/return?order=${id}` }));
    } catch (error) {
      if (error instanceof PayError && error.code === "bad_email") {
        const view = await service.checkoutView(form.get("order"));
        sendPage(response, 400, checkoutPage({ ...view, email: String(form.get("email") ?? "").slice(0, 254), error: "проверьте адрес: на него придёт чек." }));
      } else if (error instanceof PayError && error.code === "payment_not_created") {
        sendPage(response, 502, returnPage("failed"));
      } else if (error instanceof PayError) {
        sendPage(response, error.status, returnPage("unknown"));
      } else {
        throw error;
      }
    }
  } else if (request.method === "GET" && path === "/return") {
    const status = await service.publicView(url.searchParams.get("order"));
    sendPage(response, 200, returnPage(status ?? "unknown"));
  } else {
    sendJson(response, 404, { error: "not_found" });
  }
}

function originOf(request) {
  const host = request.headers["x-forwarded-host"] ?? request.headers.host ?? "localhost";
  const protocol = request.headers["x-forwarded-proto"] ?? "http";
  return `${protocol}://${host}`;
}

function sendPage(response, status, html) {
  response.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  response.end(html);
}

function redirect(response, location) {
  response.writeHead(303, { Location: location, "Cache-Control": "no-store" });
  response.end();
}

function sendJson(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  const text = await readText(request);

  try {
    const parsed = JSON.parse(text || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    throw new PayError(400, "bad_json");
  }
}

function readText(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    request.on("data", (chunk) => {
      size += chunk.length;

      if (size > MAXIMUM_BODY) {
        reject(new PayError(413, "body_too_large"));
        request.destroy();
        return;
      }

      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}
