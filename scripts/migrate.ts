import { migrate } from "../lib/db/migrate.ts";
import { createPool, fromPool } from "../lib/db/postgres.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const pool = createPool(url, 1);
try {
  const applied = await migrate(fromPool(pool));
  console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Already up to date");
} finally {
  await pool.end();
}
