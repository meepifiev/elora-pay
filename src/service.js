import { randomUUID } from "node:crypto";
import { buildReceipt, formatAmount } from "./yookassa.js";

const PLAYER_ID = /^[A-Za-z0-9_-]{16,64}$/;
const ORDER_ID = /^[A-Za-z0-9-]{16,64}$/;
const ORDERS_PER_HOUR = 30;
const HOUR = 60 * 60 * 1000;
const CHECK_INTERVAL = 1500;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export class PayError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export class PayService {
  constructor({ games, store, yookassa, defaultShop, now = () => Date.now() }) {
    this.games = games;
    this.store = store;
    this.yookassa = yookassa;
    this.defaultShop = defaultShop;
    this.now = now;
  }

  catalog(gameId) {
    const game = this.game(gameId);
    return [...game.products.values()].map((product) => ({
      id: product.id,
      title: product.title,
      price: formatAmount(product.amountMinor),
      currency: product.currency,
      label: priceLabel(product.amountMinor),
      consumable: product.consumable
    }));
  }

  async createOrder({ gameId, playerId, productId, returnUrl, checkoutUrl }) {
    const game = this.game(gameId);
    const player = this.player(playerId);
    const product = game.products.get(String(productId ?? ""));

    if (!product) {
      throw new PayError(404, "unknown_product");
    }

    const shop = this.shop(game);

    if ((await this.store.countSince(game.id, player, new Date(this.now() - HOUR))) >= ORDERS_PER_HOUR) {
      throw new PayError(429, "too_many_orders");
    }

    if (!product.consumable && (await this.store.listPaid(game.id, player)).some((order) => order.productId === product.id)) {
      throw new PayError(409, "already_owned");
    }

    const id = randomUUID();
    await this.store.createOrder({ id, gameId: game.id, playerId: player, productId: product.id, title: product.title, amountMinor: product.amountMinor, currency: product.currency, consumable: product.consumable });

    if (shop.receipt) {
      return { order: id, status: "pending", confirmationUrl: checkoutUrl(id) };
    }

    const order = await this.store.getOrder(id);
    return { order: id, status: "pending", confirmationUrl: await this.pay(order, game, shop, returnUrl(id), null) };
  }

  async checkoutView(orderId) {
    const order = await this.known(orderId);

    if (!order) {
      return null;
    }

    return { order: order.id, status: order.status, title: order.title, label: priceLabel(order.amountMinor), confirmationUrl: order.confirmationUrl };
  }

  async checkout({ orderId, email, returnUrl }) {
    const order = await this.known(orderId);

    if (!order) {
      throw new PayError(404, "unknown_order");
    }

    if (order.status === "pending" && order.confirmationUrl) {
      return order.confirmationUrl;
    }

    if (order.status !== "created") {
      throw new PayError(409, "order_closed");
    }

    const address = String(email ?? "").trim();

    if (address.length > 254 || !EMAIL.test(address)) {
      throw new PayError(400, "bad_email");
    }

    const game = this.game(order.gameId);
    return this.pay(order, game, this.shop(game), returnUrl(order.id), address);
  }

  async pay(order, game, shop, returnUrl, email) {
    let payment;

    try {
      payment = await this.yookassa.createPayment(shop, {
        orderId: order.id,
        amountMinor: order.amountMinor,
        currency: order.currency,
        description: `${game.title}: ${order.title}`,
        returnUrl,
        metadata: { order: order.id, game: game.id, product: order.productId },
        receipt: shop.receipt && email ? buildReceipt(shop.receipt, { email, title: order.title, amountMinor: order.amountMinor, currency: order.currency }) : null
      });
    } catch (error) {
      await this.store.markCanceled(order.id);
      console.error(`[orders] ${order.id}: payment was not created: ${error.message}`);
      throw new PayError(502, "payment_not_created");
    }

    const confirmationUrl = payment.confirmation && payment.confirmation.confirmation_url;

    if (!payment.id || !confirmationUrl) {
      await this.store.markCanceled(order.id);
      throw new PayError(502, "payment_not_created");
    }

    const attached = await this.store.attachPayment(order.id, payment.id, payment.test === true, confirmationUrl);
    return attached ? confirmationUrl : ((await this.store.getOrder(order.id)).confirmationUrl ?? confirmationUrl);
  }

  async known(orderId) {
    return ORDER_ID.test(String(orderId ?? "")) ? this.store.getOrder(orderId) : null;
  }

  async orderStatus(orderId, playerId) {
    const order = await this.owned(orderId, playerId);
    const fresh = await this.refresh(order, false);
    return { order: fresh.id, product: fresh.productId, status: publicStatus(fresh.status) };
  }

  async purchases(gameId, playerId) {
    const game = this.game(gameId);
    const paid = await this.store.listPaid(game.id, this.player(playerId));
    return paid.map((order) => ({ order: order.id, product: order.productId, consumable: order.consumable }));
  }

  async consume(orderId, playerId) {
    const order = await this.owned(orderId, playerId);

    if (order.status === "delivered") {
      return { order: order.id, status: "delivered" };
    }

    if (!order.consumable) {
      throw new PayError(409, "not_consumable");
    }

    const delivered = await this.store.markDelivered(order.id);

    if (!delivered) {
      throw new PayError(409, "not_paid");
    }

    return { order: delivered.id, status: "delivered" };
  }

  async notify(notification) {
    const paymentId = notification && notification.object && notification.object.id;

    if (typeof paymentId !== "string" || !paymentId) {
      throw new PayError(400, "bad_notification");
    }

    const order = await this.store.getOrderByPayment(paymentId);

    if (order) {
      await this.refresh(order, true);
    }
  }

  async publicView(orderId) {
    if (!ORDER_ID.test(String(orderId ?? ""))) {
      return null;
    }

    const order = await this.store.getOrder(orderId);
    return order ? publicStatus((await this.refresh(order, false)).status) : null;
  }

  async refresh(order, force) {
    if (order.status !== "pending" || !order.paymentId) {
      return order;
    }

    if (!force && order.checkedAt && this.now() - new Date(order.checkedAt).getTime() < CHECK_INTERVAL) {
      return order;
    }

    const game = this.games.find(order.gameId);
    const shop = (game && game.shop) || this.defaultShop;

    if (!shop) {
      return order;
    }

    let payment;

    try {
      payment = await this.yookassa.getPayment(shop, order.paymentId);
    } catch (error) {
      console.error(`[orders] ${order.id}: status was not read: ${error.message}`);
      return order;
    }

    await this.store.markChecked(order.id);

    if (payment.status === "succeeded" && payment.paid === true && sameMoney(payment, order)) {
      return (await this.store.markPaid(order.id)) ?? (await this.store.getOrder(order.id));
    }

    if (payment.status === "canceled") {
      return (await this.store.markCanceled(order.id)) ?? (await this.store.getOrder(order.id));
    }

    return order;
  }

  async owned(orderId, playerId) {
    const player = this.player(playerId);

    if (!ORDER_ID.test(String(orderId ?? ""))) {
      throw new PayError(404, "unknown_order");
    }

    const order = await this.store.getOrder(orderId);

    if (!order || order.playerId !== player) {
      throw new PayError(404, "unknown_order");
    }

    return order;
  }

  game(gameId) {
    const game = this.games.find(String(gameId ?? ""));

    if (!game) {
      throw new PayError(404, "unknown_game");
    }

    return game;
  }

  player(playerId) {
    if (!PLAYER_ID.test(String(playerId ?? ""))) {
      throw new PayError(400, "bad_player");
    }

    return playerId;
  }

  shop(game) {
    const shop = game.shop || this.defaultShop;

    if (!shop) {
      throw new PayError(503, "shop_not_configured");
    }

    return shop;
  }
}

function sameMoney(payment, order) {
  return Boolean(payment.amount) && payment.amount.currency === order.currency && Math.round(Number(payment.amount.value) * 100) === order.amountMinor;
}

function publicStatus(status) {
  return status === "created" ? "pending" : status;
}

export function priceLabel(amountMinor) {
  const whole = amountMinor % 100 === 0;
  return (whole ? String(amountMinor / 100) : formatAmount(amountMinor).replace(".", ",")) + " ₽";
}
