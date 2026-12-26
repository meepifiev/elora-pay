import { createServer } from "node:http";
import { PayError } from "./service.js";
import { returnPage } from "./pages.js";

const MAXIMUM_BODY = 64 * 1024;
const PLAYER_HEADER = "x-elora-player";

export function createPayServer({ service, publicUrl }) {
  return createServer((request, response) => {
    handle(request, response, service, publicUrl).catch((error) => {
      if (error instanceof PayError) {
        sendJson(response, error.status, { error: error.code });
        return;
      }

      console.error(`[http] ${request.method} ${request.url}: ${error.stack ?? error.message}`);
      sendJson(response, 500, { error: "server_error" });
    });
  });
}

async function handle(request, response, service, publicUrl) {
  const url = new URL(request.url, "http://localhost");
  const path = url.pathname.replace(/\/+$/, "") || "/";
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
      returnUrl: (id) => `${base}/return?order=${id}`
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
  } else if (request.method === "GET" && path === "/return") {
    const status = await service.publicView(url.searchParams.get("order"));
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    response.end(returnPage(status ?? "unknown"));
  } else {
    sendJson(response, 404, { error: "not_found" });
  }
}

function originOf(request) {
  const host = request.headers["x-forwarded-host"] ?? request.headers.host ?? "localhost";
  const protocol = request.headers["x-forwarded-proto"] ?? "http";
  return `${protocol}://${host}`;
}

function sendJson(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}

function readJson(request) {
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
    request.on("end", () => {
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        resolve(parsed && typeof parsed === "object" ? parsed : {});
      } catch {
        reject(new PayError(400, "bad_json"));
      }
    });
    request.on("error", reject);
  });
}
