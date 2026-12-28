import { createServer } from "node:http";
import { parseGames } from "../src/config.js";

export const PLAYER = "player-0123456789abcdef";
export const OTHER_PLAYER = "player-fedcba9876543210";

export const GAMES = JSON.stringify({
  games: {
    "neon-dash": {
      title: "Neon Dash",
      products: [
        { id: "coins_100", title: "100 монет", price: 99 },
        { id: "no_ads", title: "Без рекламы", price: 249.5, consumable: false }
      ]
    },
    "own-shop": { title: "Own Shop", shop: { shopId: "777", secretKey: "own_secret" }, products: [{ id: "gem", title: "Gem", price: 10 }] }
  }
});

export function gamesOf(text = GAMES) {
  const games = parseGames(text);
  return { find: (id) => games.get(id) ?? null };
}

export class FakeYooKassaApi {
  constructor() {
    this.payments = new Map();
    this.requests = [];
    this.failNext = false;
    this.rejectedShops = new Set();
    this.server = createServer((request, response) => this.handle(request, response));
  }

  async start() {
    await new Promise((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${this.server.address().port}/v3`;
  }

  async stop() {
    await new Promise((resolve) => this.server.close(resolve));
  }

  settle(paymentId, status) {
    const payment = this.payments.get(paymentId);
    payment.status = status;
    payment.paid = status === "succeeded";
  }

  handle(request, response) {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
      this.requests.push({ method: request.method, url: request.url, headers: request.headers, body });
      const send = (status, value) => {
        response.writeHead(status, { "Content-Type": "application/json" });
        response.end(JSON.stringify(value));
      };

      if (this.failNext) {
        this.failNext = false;
        send(401, { type: "error", code: "invalid_credentials" });
        return;
      }

      const shop = Buffer.from(String(request.headers.authorization ?? "").replace(/^Basic /, ""), "base64").toString("utf8").split(":")[0];

      if (request.method === "GET" && request.url === "/v3/me") {
        send(this.rejectedShops.has(shop) ? 401 : 200, this.rejectedShops.has(shop) ? { type: "error", code: "invalid_credentials" } : { account_id: shop });
        return;
      }

      if (request.method === "POST" && request.url === "/v3/payments") {
        const key = request.headers["idempotence-key"];
        const existing = [...this.payments.values()].find((payment) => payment.key === key);
        const payment = existing ?? {
          key,
          shop,
          id: "pay-" + (this.payments.size + 1),
          status: "pending",
          paid: false,
          test: true,
          amount: body.amount,
          metadata: body.metadata,
          confirmation: { type: "redirect", confirmation_url: "https://yoomoney.example/checkout?orderId=" + (this.payments.size + 1) }
        };
        this.payments.set(payment.id, payment);
        send(200, payment);
        return;
      }

      const found = /^\/v3\/payments\/(.+)$/.exec(request.url);

      if (request.method === "GET" && found && this.payments.has(found[1]) && this.payments.get(found[1]).shop === shop) {
        send(200, this.payments.get(found[1]));
        return;
      }

      send(404, { type: "error", code: "not_found" });
    });
  }
}
