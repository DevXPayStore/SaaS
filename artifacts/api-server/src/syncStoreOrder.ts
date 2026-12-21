import { db, pool } from "@workspace/db";
import { sql } from "drizzle-orm";
import { syncStoreOrder } from "./lib/storeSync.js";

try {
  if (!process.env.DATABASE_URL) throw new Error();
  const check = await db.execute(sql`
    SELECT count(*)=7 AND bool_and(c.relrowsecurity AND c.relforcerowsecurity
      AND NOT pg_has_role(c.relowner,'MEMBER') AND NOT r.rolsuper AND NOT r.rolbypassrls)
      AND NOT has_table_privilege('admins','SELECT')
      AND NOT has_table_privilege('orders','INSERT')
      AND NOT has_table_privilege('store_sessions','SELECT') AS safe
    FROM pg_class c CROSS JOIN pg_roles r WHERE r.rolname=current_user
      AND c.oid IN ('users'::regclass,'orders'::regclass,'products'::regclass,'providers'::regclass,
        'vip_memberships'::regclass,'wallet_entries'::regclass,'notifications'::regclass)`);
  if (!check.rows[0]?.safe) throw new Error();
  console.log(
    await syncStoreOrder(db, {
      storeId: process.env.STORE_ID ?? "",
      providerId: Number(process.env.PROVIDER_ID),
      orderId: Number(process.env.ORDER_ID),
      origin: process.env.PROVIDER_ORIGIN ?? "",
    }),
  );
} catch {
  console.error(
    "Provider sync failed. Check job configuration, role and provider availability.",
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
