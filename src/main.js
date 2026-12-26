import pg from "pg";
import { GamesFile, readEnvironment } from "./config.js";
import { MemoryStore } from "./memoryStore.js";
import { PostgresStore } from "./postgresStore.js";
import { PayService } from "./service.js";
import { createPayServer } from "./server.js";
import { YooKassa } from "./yookassa.js";

const environment = readEnvironment();
const games = new GamesFile(environment.gamesFile);
games.reload();

let store;

if (environment.databaseUrl) {
  const pool = new pg.Pool({ connectionString: environment.databaseUrl, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 });
  pool.on("error", (error) => console.error("[postgres] idle connection error:", error.message));
  store = new PostgresStore(pool);
} else {
  console.warn("[store] DATABASE_URL is not set: orders live in memory and are lost on restart. Fine for a local try, never for real payments.");
  store = new MemoryStore();
}

await store.prepare();

if (!environment.defaultShop) {
  console.warn("[yookassa] YOOKASSA_SHOP_ID and YOOKASSA_SECRET_KEY are not set: only games with their own shop in the games file can take payments.");
}

const service = new PayService({ games, store, yookassa: new YooKassa(environment.apiUrl), defaultShop: environment.defaultShop });
const server = createPayServer({ service, publicUrl: environment.publicUrl });

server.listen(environment.port, environment.host, () => {
  console.log(`[http] elora-pay listens on ${environment.host}:${environment.port}`);
});
