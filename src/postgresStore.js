const SCHEMA = `
create table if not exists pay_orders (
  id text primary key,
  game_id text not null,
  player_id text not null,
  product_id text not null,
  title text not null,
  amount_minor integer not null,
  currency text not null,
  consumable boolean not null,
  status text not null,
  payment_id text,
  confirmation_url text,
  test boolean not null default false,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  delivered_at timestamptz,
  checked_at timestamptz
);
create index if not exists pay_orders_player on pay_orders (game_id, player_id, status);
create index if not exists pay_orders_payment on pay_orders (payment_id);
create table if not exists pay_games (
  id text primary key,
  title text not null,
  created_at timestamptz not null default now()
);
alter table pay_games add column if not exists shop_id text;
alter table pay_games add column if not exists shop_secret text;
create table if not exists pay_products (
  game_id text not null,
  id text not null,
  title text not null,
  amount_minor integer not null,
  consumable boolean not null,
  created_at timestamptz not null default now(),
  primary key (game_id, id)
);
create table if not exists pay_settings (
  key text primary key,
  value text not null
);
`;

const COLUMNS = "id, game_id, player_id, product_id, title, amount_minor, currency, consumable, status, payment_id, confirmation_url, test, created_at, paid_at, delivered_at, checked_at";

export class PostgresStore {
  constructor(pool) {
    this.pool = pool;
  }

  async prepare() {
    await this.pool.query(SCHEMA);
  }

  async listGames() {
    const games = await this.pool.query("select id, title, shop_id, shop_secret from pay_games order by created_at, id");
    const products = await this.pool.query("select game_id, id, title, amount_minor, consumable from pay_products order by created_at, id");
    return games.rows.map((game) => ({
      id: game.id,
      title: game.title,
      shopId: game.shop_id ?? "",
      shopSecret: game.shop_secret ?? "",
      products: products.rows
        .filter((product) => product.game_id === game.id)
        .map((product) => ({ id: product.id, title: product.title, amountMinor: product.amount_minor, consumable: product.consumable }))
    }));
  }

  async saveGame({ id, title }) {
    const updated = await this.pool.query("update pay_games set title = $2 where id = $1", [id, title]);

    if (updated.rowCount === 0) {
      await this.pool.query("insert into pay_games (id, title) values ($1, $2)", [id, title]);
    }
  }

  async saveShop(id, shopId, shopSecret) {
    await this.pool.query("update pay_games set shop_id = $2, shop_secret = $3 where id = $1", [id, shopId, shopSecret]);
  }

  async deleteGame(id) {
    await this.pool.query("delete from pay_products where game_id = $1", [id]);
    await this.pool.query("delete from pay_games where id = $1", [id]);
  }

  async saveProduct(gameId, product) {
    const updated = await this.pool.query("update pay_products set title = $3, amount_minor = $4, consumable = $5 where game_id = $1 and id = $2", [gameId, product.id, product.title, product.amountMinor, product.consumable]);

    if (updated.rowCount === 0) {
      await this.pool.query("insert into pay_products (game_id, id, title, amount_minor, consumable) values ($1, $2, $3, $4, $5)", [gameId, product.id, product.title, product.amountMinor, product.consumable]);
    }
  }

  async deleteProduct(gameId, productId) {
    await this.pool.query("delete from pay_products where game_id = $1 and id = $2", [gameId, productId]);
  }

  async getSetting(key) {
    const result = await this.pool.query("select value from pay_settings where key = $1", [key]);
    return result.rows.length ? result.rows[0].value : null;
  }

  async setSetting(key, value) {
    await this.pool.query("delete from pay_settings where key = $1", [key]);

    if (value !== null) {
      await this.pool.query("insert into pay_settings (key, value) values ($1, $2)", [key, value]);
    }
  }

  async listRecent(limit) {
    const result = await this.pool.query(`select ${COLUMNS} from pay_orders order by created_at desc limit $1`, [limit]);
    return result.rows.map(toOrder);
  }

  async createOrder(order) {
    await this.pool.query(
      "insert into pay_orders (id, game_id, player_id, product_id, title, amount_minor, currency, consumable, status) values ($1, $2, $3, $4, $5, $6, $7, $8, 'created')",
      [order.id, order.gameId, order.playerId, order.productId, order.title, order.amountMinor, order.currency, order.consumable]
    );
  }

  async attachPayment(id, paymentId, test, confirmationUrl) {
    return this.one(`update pay_orders set status = 'pending', payment_id = $2, test = $3, confirmation_url = $4 where id = $1 and status = 'created' returning ${COLUMNS}`, [id, paymentId, test, confirmationUrl]);
  }

  async getOrder(id) {
    return this.one(`select ${COLUMNS} from pay_orders where id = $1`, [id]);
  }

  async getOrderByPayment(paymentId) {
    return this.one(`select ${COLUMNS} from pay_orders where payment_id = $1`, [paymentId]);
  }

  async markChecked(id) {
    await this.pool.query("update pay_orders set checked_at = now() where id = $1", [id]);
  }

  async markPaid(id) {
    return this.one(`update pay_orders set status = 'paid', paid_at = now() where id = $1 and status = 'pending' returning ${COLUMNS}`, [id]);
  }

  async markCanceled(id) {
    return this.one(`update pay_orders set status = 'canceled' where id = $1 and status in ('created', 'pending') returning ${COLUMNS}`, [id]);
  }

  async markDelivered(id) {
    return this.one(`update pay_orders set status = 'delivered', delivered_at = now() where id = $1 and status = 'paid' returning ${COLUMNS}`, [id]);
  }

  async listPaid(gameId, playerId) {
    const result = await this.pool.query(`select ${COLUMNS} from pay_orders where game_id = $1 and player_id = $2 and status = 'paid' order by created_at`, [gameId, playerId]);
    return result.rows.map(toOrder);
  }

  async countSince(gameId, playerId, since) {
    const result = await this.pool.query("select count(*) as total from pay_orders where game_id = $1 and player_id = $2 and created_at >= $3", [gameId, playerId, since]);
    return Number(result.rows[0].total);
  }

  async one(sql, parameters) {
    const result = await this.pool.query(sql, parameters);
    return result.rows.length ? toOrder(result.rows[0]) : null;
  }
}

function toOrder(row) {
  return {
    id: row.id,
    gameId: row.game_id,
    playerId: row.player_id,
    productId: row.product_id,
    title: row.title,
    amountMinor: row.amount_minor,
    currency: row.currency,
    consumable: row.consumable,
    status: row.status,
    paymentId: row.payment_id,
    confirmationUrl: row.confirmation_url,
    test: row.test,
    createdAt: row.created_at,
    paidAt: row.paid_at,
    deliveredAt: row.delivered_at,
    checkedAt: row.checked_at
  };
}
