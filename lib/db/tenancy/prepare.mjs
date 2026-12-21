import pg from "pg";
import { migrate } from "./apply.mjs";

if (!process.env.TENANT_MIGRATION_URL) throw new Error("Set TENANT_MIGRATION_URL for an offline copy");
const client = new pg.Client({ connectionString: process.env.TENANT_MIGRATION_URL });
await client.connect();
try {
  await client.query("SET search_path TO public");
  await migrate(client);
  console.log("Tenant schema ready. Domains must be verified before serving requests.");
} finally {
  await client.end();
}
