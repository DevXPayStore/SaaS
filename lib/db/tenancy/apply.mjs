import { readFile } from "node:fs/promises";

export async function migrate(client) {
  const sql = await readFile(new URL("migrate.sql", import.meta.url), "utf8");
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query(sql);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
