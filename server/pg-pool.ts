import pg from "pg";
import { dbPoolMax } from "./config";

const { Pool } = pg;
let instance: pg.Pool | null = null;

/**
 * The hub's only PostgreSQL pool. Construction is lazy so importing code on the
 * DB-free agent path cannot create a pool or open a database connection.
 * Drizzle, storage and connect-pg-simple all receive this same instance.
 */
export function getPgPool(): pg.Pool {
  if (!instance) {
    instance = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: dbPoolMax(),
    });
    instance.on("error", (err) => {
      console.error("[PgPool] Unexpected error on idle PostgreSQL client", err);
    });
  }
  return instance;
}
