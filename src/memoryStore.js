export class MemoryStore {
  constructor() {
    this.orders = new Map();
  }

  async prepare() {}

  async createOrder(order) {
    this.orders.set(order.id, { ...order, status: "created", paymentId: null, test: false, createdAt: new Date(), paidAt: null, deliveredAt: null, checkedAt: null });
  }

  async attachPayment(id, paymentId, test) {
    return this.change(id, ["created"], { status: "pending", paymentId, test });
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
