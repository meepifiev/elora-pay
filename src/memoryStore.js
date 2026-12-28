export class MemoryStore {
  constructor() {
    this.orders = new Map();
    this.games = new Map();
    this.settings = new Map();
  }

  async listGames() {
    return [...this.games.values()].map((game) => ({ id: game.id, title: game.title, shopId: game.shopId ?? "", shopSecret: game.shopSecret ?? "", products: [...game.products.values()].map((product) => ({ ...product })) }));
  }

  async saveGame({ id, title }) {
    const game = this.games.get(id);

    if (game) {
      game.title = title;
    } else {
      this.games.set(id, { id, title, products: new Map() });
    }
  }

  async saveShop(id, shopId, shopSecret) {
    const game = this.games.get(id);

    if (game) {
      game.shopId = shopId;
      game.shopSecret = shopSecret;
    }
  }

  async deleteGame(id) {
    this.games.delete(id);
  }

  async saveProduct(gameId, product) {
    const game = this.games.get(gameId);

    if (game) {
      game.products.set(product.id, { ...product });
    }
  }

  async deleteProduct(gameId, productId) {
    const game = this.games.get(gameId);

    if (game) {
      game.products.delete(productId);
    }
  }

  async getSetting(key) {
    return this.settings.get(key) ?? null;
  }

  async setSetting(key, value) {
    if (value === null) {
      this.settings.delete(key);
    } else {
      this.settings.set(key, value);
    }
  }

  async listRecent(limit) {
    return [...this.orders.values()]
      .sort((left, right) => right.createdAt - left.createdAt)
      .slice(0, limit)
      .map((order) => ({ ...order }));
  }

  async prepare() {}

  async createOrder(order) {
    this.orders.set(order.id, { ...order, status: "created", paymentId: null, confirmationUrl: null, test: false, createdAt: new Date(), paidAt: null, deliveredAt: null, checkedAt: null });
  }

  async attachPayment(id, paymentId, test, confirmationUrl) {
    return this.change(id, ["created"], { status: "pending", paymentId, test, confirmationUrl });
  }

  async getOrder(id) {
    const order = this.orders.get(id);
    return order ? { ...order } : null;
  }

  async getOrderByPayment(paymentId) {
    for (const order of this.orders.values()) {
      if (order.paymentId === paymentId) {
        return { ...order };
      }
    }

    return null;
  }

  async markChecked(id) {
    const order = this.orders.get(id);

    if (order) {
      order.checkedAt = new Date();
    }
  }

  async markPaid(id) {
    return this.change(id, ["pending"], { status: "paid", paidAt: new Date() });
  }

  async markCanceled(id) {
    return this.change(id, ["created", "pending"], { status: "canceled" });
  }

  async markDelivered(id) {
    return this.change(id, ["paid"], { status: "delivered", deliveredAt: new Date() });
  }

  async listPaid(gameId, playerId) {
    return [...this.orders.values()]
      .filter((order) => order.gameId === gameId && order.playerId === playerId && order.status === "paid")
      .sort((left, right) => left.createdAt - right.createdAt)
      .map((order) => ({ ...order }));
  }

  async countSince(gameId, playerId, since) {
    return [...this.orders.values()].filter((order) => order.gameId === gameId && order.playerId === playerId && order.createdAt >= since).length;
  }

  change(id, from, fields) {
    const order = this.orders.get(id);

    if (!order || !from.includes(order.status)) {
      return null;
    }

    Object.assign(order, fields);
    return { ...order };
  }
}
