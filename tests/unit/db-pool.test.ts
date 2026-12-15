import { afterAll, describe, expect, it } from "vitest";
import { getPgPool } from "../../server/pg-pool";

process.env.DATABASE_URL = "postgres://pideck:CHANGE_ME@127.0.0.1:5432/pideck_test";
process.env.PIDECK_DB_POOL_MAX = "3";
const pool = getPgPool();
afterAll(async () => {
  await pool.end();
});

describe("the one shared PostgreSQL pool", () => {
  it("returns the same pool to Drizzle, storage and sessions, with one configurable maximum", () => {
    const first = getPgPool();
    expect(first).toBe(pool);
    expect(getPgPool()).toBe(first);
    expect(first.options.max).toBe(3);
    expect(first.options.connectionString).toBe(process.env.DATABASE_URL);
  });
});
