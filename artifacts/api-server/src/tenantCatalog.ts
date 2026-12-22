import { fileURLToPath } from "node:url";
import { storefront } from "./lib/shop.js";
import { resolveStore } from "./lib/storeContext.js";
import express from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { catalogRouter } from "./routes/catalog.js";

export async function createTenantCatalog(
  database: typeof db = db,
  identity = false,
  commerce = false,
) {
  if (commerce && !identity)
    throw new Error("Commerce requires store identity");
  const check = await database.execute(sql`
    SELECT NOT r.rolsuper AND NOT r.rolbypassrls
      AND bool_and(c.relrowsecurity AND c.relforcerowsecurity AND NOT pg_has_role(c.relowner, 'MEMBER'))
      AND (NOT ${commerce} OR (
          has_table_privilege('store_capabilities','SELECT') AND
          has_column_privilege('settings','value','UPDATE') AND
          has_column_privilege('products','available','UPDATE') AND
          has_column_privilege('payment_methods','code','INSERT') AND
        to_regclass('tenant_manual_reference') IS NOT NULL AND EXISTS (
          SELECT 1 FROM pg_trigger WHERE tgrelid='users'::regclass AND tgname='wallet_balance_change'
          AND tgenabled IN ('O','A')
        )))
      AND count(*) = ${commerce ? 19 : identity ? 12 : 8}
      AND NOT has_table_privilege('platform_admins', 'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_any_column_privilege('rental_receipts','SELECT,INSERT,UPDATE')
      AND NOT has_table_privilege('rental_receipts','DELETE,TRUNCATE')
      AND NOT has_any_column_privilege('rental_counts','SELECT,INSERT,UPDATE')
      AND NOT has_table_privilege('rental_counts','DELETE,TRUNCATE')
      AND NOT has_any_column_privilege('stores','UPDATE')
      AND NOT has_table_privilege('store_memberships', 'INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('admins', 'INSERT,UPDATE,DELETE')
      AND NOT has_any_column_privilege('admins','INSERT,UPDATE')
      AND NOT has_any_column_privilege('store_memberships','INSERT,UPDATE')
      AND NOT has_table_privilege('users', 'UPDATE,DELETE')
      AND NOT has_column_privilege('users','balance_usd','INSERT')
      AND has_column_privilege('users','balance_usd','UPDATE') = ${commerce}
      AND NOT has_column_privilege('providers','api_key','SELECT')
      AND NOT has_column_privilege('api_keys','key_value','SELECT')
      AND has_table_privilege('orders','INSERT') = ${commerce}
      AND has_table_privilege('deposits','INSERT') = ${commerce}
      AND NOT has_column_privilege('users','role','INSERT,UPDATE')
      AND NOT has_table_privilege('wallet_entries','UPDATE,DELETE')
      AND has_table_privilege('store_memberships','SELECT') = ${identity}
      AND has_table_privilege('store_sessions','SELECT') = ${identity}
      AND has_table_privilege('store_sessions','INSERT') = ${identity}
      AND has_table_privilege('store_sessions','DELETE') = ${identity}
      AND has_column_privilege('users','username','INSERT') = ${identity}
      AND has_table_privilege('wallet_entries','INSERT') = ${identity}
      AND has_table_privilege('users', 'SELECT') = ${identity}
      AND has_table_privilege('admins', 'SELECT') = ${identity}
      AND NOT has_table_privilege('store_domains', 'INSERT,UPDATE,DELETE')
      AND NOT has_any_column_privilege('store_domains','INSERT,UPDATE')
      AND NOT has_table_privilege('stores', 'INSERT,UPDATE,DELETE') AS safe
    FROM pg_roles r CROSS JOIN pg_class c
    WHERE r.rolname=current_user AND c.oid IN (
      'categories'::regclass, 'products'::regclass, 'product_groups'::regclass,
      'news'::regclass, 'banners'::regclass, 'settings'::regclass,
      'product_page_config'::regclass, 'social_links'::regclass
      ${identity ? sql`, 'users'::regclass, 'admins'::regclass, 'store_memberships'::regclass, 'store_sessions'::regclass` : sql.empty()}
      ${commerce ? sql`, 'wallet_entries'::regclass,'orders'::regclass,'deposits'::regclass,'payment_methods'::regclass,'vip_memberships'::regclass,'providers'::regclass,'notifications'::regclass` : sql.empty()})
    GROUP BY r.rolsuper, r.rolbypassrls
  `);
  if (check.rows[0]?.safe !== true)
    throw new Error("Unsafe tenant database role or missing RLS");
  const app = express();
  app.disable("x-powered-by");
  if (commerce) {
    const assets = fileURLToPath(new URL("../tenant/", import.meta.url));
    app.use((_req, res, next) => {
      res.set({
        "Content-Security-Policy":
          "default-src 'self'; img-src 'self' https:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store",
      });
      next();
    });
    app.use(
      "/assets",
      express.static(assets, {
        index: false,
        redirect: false,
        fallthrough: true,
        setHeaders: (res) => res.setHeader("Cache-Control", "no-store"),
      }),
    );
    app.get(["/", "/admin/", "/api/shop"], async (req, res) => {
      const result = await database.transaction(
        async (tx) => {
          const store = await resolveStore(req, tx);
          return store ? storefront(tx, store.id) : null;
        },
        { accessMode: "read only" },
      );
      if (!result) return res.sendStatus(404);
      if (req.path === "/api/shop") return res.json(result);
      return res.sendFile("index.html", { root: assets });
    });
  }
  app.use(
    "/api",
    catalogRouter(async (req, res, handler) => {
      res.vary("Host");
      await database.transaction(
        async (tx) => {
          if (!(await resolveStore(req, tx))) {
            res.sendStatus(404);
            return;
          }
          await handler(req, res, tx);
        },
        { accessMode: "read only" },
      );
    }),
  );
  if (identity) {
    const { storeIdentity } = await import("./storeIdentity.js");
    app.use("/api", storeIdentity(database, commerce));
  }
  const failure: express.ErrorRequestHandler = (err, _req, res, next) => {
    if (res.headersSent) return next(err);
    const code = (err.cause ?? err).code;
    if (code === "P7401")
      return res.status(409).json({ error: "تم بلوغ حد الباقة لهذا المورد" });
    if (code === "23505" || code === "23503") return res.sendStatus(409);
    return res.sendStatus(err.status === 400 ? 400 : 500);
  };
  app.use(failure);
  return app;
}
