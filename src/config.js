import { readFileSync, statSync } from "node:fs";

const PRODUCT_ID = /^[A-Za-z0-9_.-]{1,64}$/;
const GAME_ID = /^[A-Za-z0-9_.-]{1,64}$/;

export function readEnvironment(env = process.env) {
  return {
    port: Number(env.PORT ?? 3002),
    host: env.HOST ?? "127.0.0.1",
    databaseUrl: env.DATABASE_URL ?? "",
    gamesFile: env.GAMES_FILE ?? "games.json",
    publicUrl: (env.PUBLIC_URL ?? "").replace(/\/+$/, ""),
    apiUrl: (env.YOOKASSA_API_URL ?? "https://api.yookassa.ru/v3").replace(/\/+$/, ""),
    defaultShop: env.YOOKASSA_SHOP_ID && env.YOOKASSA_SECRET_KEY ? { shopId: env.YOOKASSA_SHOP_ID, secretKey: env.YOOKASSA_SECRET_KEY } : null
  };
}

export function parseGames(text) {
  const raw = JSON.parse(text);
  const games = new Map();

  for (const [id, game] of Object.entries(raw.games ?? {})) {
    if (!GAME_ID.test(id)) {
      throw new Error(`game id "${id}" must be 1 to 64 latin letters, digits, dots, dashes or underscores`);
    }

    const products = new Map();

    for (const product of game.products ?? []) {
      if (!PRODUCT_ID.test(String(product.id ?? ""))) {
        throw new Error(`game "${id}": product id "${product.id}" must be 1 to 64 latin letters, digits, dots, dashes or underscores`);
      }

      const minor = Math.round(Number(product.price) * 100);

      if (!Number.isFinite(minor) || minor <= 0) {
        throw new Error(`game "${id}": product "${product.id}" needs a price above zero`);
      }

      products.set(product.id, {
        id: product.id,
        title: String(product.title ?? product.id).slice(0, 100),
        amountMinor: minor,
        currency: "RUB",
        consumable: product.consumable !== false
      });
    }

    const shop = game.shop && game.shop.shopId && game.shop.secretKey ? { shopId: String(game.shop.shopId), secretKey: String(game.shop.secretKey) } : null;
    games.set(id, { id, title: String(game.title ?? id).slice(0, 100), shop, products });
  }

  return games;
}

export class GamesFile {
  constructor(path) {
    this.path = path;
    this.modified = -1;
    this.games = new Map();
  }

  find(gameId) {
    this.reload();
    return this.games.get(gameId) ?? null;
  }

  reload() {
    let modified;

    try {
      modified = statSync(this.path).mtimeMs;
    } catch {
      return;
    }

    if (modified === this.modified) {
      return;
    }

    try {
      this.games = parseGames(readFileSync(this.path, "utf8"));
      this.modified = modified;
      console.log(`[games] loaded ${this.games.size} games from ${this.path}`);
    } catch (error) {
      this.modified = modified;
      console.error(`[games] ${this.path} is not applied, the previous list stays: ${error.message}`);
    }
  }
}
