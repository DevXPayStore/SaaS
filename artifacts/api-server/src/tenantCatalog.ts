import express from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { catalogRouter } from "./routes/catalog.js";

export async function createTenantCatalog(database: typeof db = db) {
  const check = await database.execute(sql`
    SELECT NOT r.rolsuper AND NOT r.rolbypassrls
      AND bool_and(c.relrowsecurity AND c.relforcerowsecurity AND NOT pg_has_role(c.relowner, 'MEMBER'))
      AND count(*) = 8
      AND NOT has_table_privilege('users', 'SELECT')
      AND NOT has_table_privilege('admins', 'SELECT')
      AND NOT has_table_privilege('store_domains', 'INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('stores', 'INSERT,UPDATE,DELETE') AS safe
    FROM pg_roles r CROSS JOIN pg_class c
    WHERE r.rolname=current_user AND c.oid IN (
      'categories'::regclass, 'products'::regclass, 'product_groups'::regclass,
      'news'::regclass, 'banners'::regclass, 'settings'::regclass,
      'product_page_config'::regclass, 'social_links'::regclass)
    GROUP BY r.rolsuper, r.rolbypassrls
  `);
  if (check.rows[0]?.safe !== true) throw new Error("Unsafe tenant database role or missing RLS");
  const app = express();
  app.disable("x-powered-by");
  app.use("/api", catalogRouter(async (req, res, handler) => {
    const host = req.hostname?.toLowerCase();
    if (!host || host.length > 253 || !/^[a-z0-9.-]+$/.test(host)) {
      res.sendStatus(404);
      return;
    }
    res.vary("Host");
    await database.transaction(async tx => {
      const { rows } = await tx.execute(sql`
        SELECT s.id FROM store_domains d JOIN stores s ON d.store_id=s.id
        WHERE d.host=${host} AND d.verified_at <= now() AND s.status='active'
      `);
      if (!rows[0]) {
        res.sendStatus(404);
        return;
      }
      await tx.execute(sql`SELECT set_config('app.store_id',${rows[0].id},true)`);
      await handler(req, res, tx);
    }, { accessMode: "read only" });
  }));
  return app;
}
