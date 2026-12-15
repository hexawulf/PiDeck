import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "@shared/schema";
import { getPgPool } from "./pg-pool";

// Lazy: nothing connects (or even checks DATABASE_URL) until the first query.
// Agent mode must never construct a pool or open a database connection.
let instance: ReturnType<typeof drizzle<typeof schema>> | null = null;

export function getDb() {
  if (!instance) {
    if (!process.env.DATABASE_URL) {
      throw new Error("DATABASE_URL is not set. Please check your .env file.");
    }
    instance = drizzle({ client: getPgPool(), schema });
  }
  return instance;
}
