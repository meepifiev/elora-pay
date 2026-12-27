const ID = /^[A-Za-z0-9_.-]{1,64}$/;
const HIGHEST_PRICE_MINOR = 100_000_000;

export class CatalogError extends Error {}

export class GameCatalog {
  constructor(store, file) {
    this.store = store;
    this.file = file;
    this.games = new Map();
  }

  async load() {
    const games = new Map();

    for (const game of await this.store.listGames()) {
      const products = new Map();

      for (const product of game.products) {
        products.set(product.id, { id: product.id, title: product.title, amountMinor: product.amountMinor, currency: "RUB", consumable: product.consumable });
      }

      games.set(game.id, { id: game.id, title: game.title, shop: null, products });
    }

    this.games = games;
  }

  find(gameId) {
    return this.games.get(gameId) ?? (this.file ? this.file.find(gameId) : null);
  }

  list() {
    return [...this.games.values()];
  }

  async saveGame({ id, title, isNew = false }) {
    const gameId = String(id ?? "").trim();
    const name = String(title ?? "").trim().slice(0, 100);

    if (!ID.test(gameId)) {
      throw new CatalogError("Game ID: от 1 до 64 латинских букв, цифр, точек, дефисов или подчёркиваний");
    }

    if (!name) {
      throw new CatalogError("укажите название игры");
    }

    if (isNew && this.find(gameId)) {
      throw new CatalogError("игра с таким Game ID уже есть");
    }

    await this.store.saveGame({ id: gameId, title: name });
    await this.load();
    return gameId;
  }

  async deleteGame(id) {
    await this.store.deleteGame(String(id ?? ""));
    await this.load();
  }

  async saveProduct(gameId, { id, title, price, consumable, isNew = false }) {
    if (!this.games.has(gameId)) {
      throw new CatalogError("игра не найдена");
    }

    if (isNew && this.games.get(gameId).products.has(String(id ?? "").trim())) {
      throw new CatalogError("товар с таким ID в этой игре уже есть");
    }

    const productId = String(id ?? "").trim();
    const name = String(title ?? "").trim().slice(0, 100);
    const amountMinor = parsePrice(price);

    if (!ID.test(productId)) {
      throw new CatalogError("ID товара: от 1 до 64 латинских букв, цифр, точек, дефисов или подчёркиваний");
    }

    if (!name) {
      throw new CatalogError("укажите название товара");
    }

    if (amountMinor === null) {
      throw new CatalogError("цена: число больше нуля, например 99 или 149,50");
    }

    await this.store.saveProduct(gameId, { id: productId, title: name, amountMinor, consumable: Boolean(consumable) });
    await this.load();
  }

  async deleteProduct(gameId, productId) {
    await this.store.deleteProduct(gameId, String(productId ?? ""));
    await this.load();
  }
}

export function parsePrice(text) {
  const value = String(text ?? "").trim().replace(/\s/g, "").replace(",", ".");

  if (!/^\d+(\.\d{1,2})?$/.test(value)) {
    return null;
  }

  const amountMinor = Math.round(Number(value) * 100);
  return amountMinor > 0 && amountMinor <= HIGHEST_PRICE_MINOR ? amountMinor : null;
}
