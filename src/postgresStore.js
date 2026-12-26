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
  test boolean not null default false,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  delivered_at timestamptz,
  checked_at timestamptz
);
create index if not exists pay_orders_player on pay_orders (game_id, player_id, status);
create index if not exists pay_orders_payment on pay_orders (payment_id);
`;

const COLUMNS = "id, game_id, player_id, product_id, title, amount_minor, currency, consumable, status, payment_id, test, created_at, paid_at, delivered_at, checked_at";

export class PostgresStore {
  constructor(pool) {
    this.pool = pool;
  }

  async prepare() {
    await this.pool.query(SCHEMA);
  }

  async createOrder(order) {
    await this.pool.query(
      "insert into pay_orders (id, game_id, player_id, product_id, title, amount_minor, currency, consumable, status) values ($1, $2, $3, $4, $5, $6, $7, $8, 'created')",
      [order.id, order.gameId, order.playerId, order.productId, order.title, order.amountMinor, order.currency, order.consumable]
    );
  }

  async attachPayment(id, paymentId, test) {
    return this.one(`update pay_orders set status = 'pending', payment_id = $2, test = $3 where id = $1 and status = 'created' returning ${COLUMNS}`, [id, paymentId, test]);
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
    test: row.test,
    createdAt: row.created_at,
    paidAt: row.paid_at,
    deliveredAt: row.delivered_at,
    checkedAt: row.checked_at
  };
}
