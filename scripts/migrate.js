import { readFile } from "node:fs/promises";
import { pool, tx } from "../src/db.js";
try {
  await tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(72918401)");
    await c.query(await readFile(new URL("../sql/001.sql", import.meta.url), "utf8"));
  });
  process.stdout.write("Schema applied\n");
} finally {
  await pool.end();
}
