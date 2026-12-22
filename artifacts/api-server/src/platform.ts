import { merchantAction } from "./lib/merchants.js";
import {
  manageDomain,
  assignSubdomain,
  validHost,
  lookupTxt,
  DomainConflict,
} from "./lib/domains.js";
import { bill, billingOverview } from "./lib/rentals.js";
import express from "express";
import cookieParser from "cookie-parser";
import bcrypt from "bcryptjs";
import { randomBytes, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { rateLimit } from "./lib/rateLimit.js";

const cookie = "__Host-platform";
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const options = {
  secure: true,
  httpOnly: true,
  sameSite: "strict" as const,
  path: "/",
};

export async function createPlatform(
  database = db,
  host = process.env.PLATFORM_HOST,
  zone = process.env.STORE_BASE_DOMAIN ?? "",
  lookup = lookupTxt,
) {
  if (
    !host ||
    !validHost(host) ||
    (zone &&
      (!validHost(zone) ||
        zone.length > 212 ||
        zone === host ||
        zone.endsWith("." + host) ||
        host.endsWith("." + zone)))
  )
    throw Error("Invalid PLATFORM_HOST");
  const check =
    await database.execute(sql`select not rolsuper and not rolbypassrls
and not has_any_column_privilege('users','SELECT,UPDATE')
and not has_any_column_privilege('providers','SELECT')
and not has_column_privilege('admins','password','SELECT')
and not has_column_privilege('admins','two_factor_secret','SELECT')
and not has_column_privilege('store_memberships','role','UPDATE')
and (select count(*)=3 from pg_class where oid in ('admins'::regclass,'store_memberships'::regclass,'store_sessions'::regclass) and relrowsecurity and relforcerowsecurity)
and not has_table_privilege('platform_audit','UPDATE,DELETE,TRUNCATE')
and not has_any_column_privilege('rental_receipts','UPDATE')
and not has_any_column_privilege('rental_counts','INSERT,UPDATE')
and not has_table_privilege('rental_counts','DELETE,TRUNCATE')
and not has_table_privilege('rental_receipts','DELETE,TRUNCATE')
and has_table_privilege('rental_receipts','INSERT')
and not has_table_privilege('platform_admins','INSERT,UPDATE,DELETE')
and has_table_privilege('platform_sessions','INSERT')
and not exists(select from store_domains where host=${host}) as safe
from pg_roles where rolname=current_user`);
  if (!check.rows[0]?.safe) throw Error("Unsafe platform role or host");
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set({
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      "X-Content-Type-Options": "nosniff",
    });
    if (
      req.headers.host !== host ||
      (req.method === "POST" &&
        (req.headers.origin !== "https://" + host ||
          !req.is("application/json")))
    )
      return res.sendStatus(403);
    return next();
  });
  app.use(
    express.static(fileURLToPath(new URL("../platform/", import.meta.url))),
    cookieParser(),
    express.json({ limit: "4kb" }),
  );
  const dummy = await bcrypt.hash(randomBytes(24).toString("hex"), 12);
  app.post(
    "/api/login",
    rateLimit({ windowMs: 60000, max: 10, keyPrefix: "platform" }),
    async (req, res) => {
      const { username, password } = req.body ?? {};
      if (
        typeof username !== "string" ||
        typeof password !== "string" ||
        Buffer.byteLength(password) > 72
      )
        return res.sendStatus(400);
      const [admin] = (
        await database.execute(
          sql`select id,session_version,password_hash from platform_admins where username=${username} and active`,
        )
      ).rows;
      if (
        !(await bcrypt.compare(
          password,
          String(admin?.password_hash ?? dummy),
        )) ||
        !admin
      )
        return res.sendStatus(401);
      const token = randomBytes(32).toString("hex");
      const ok = await database.transaction(async (tx) => {
        await tx.execute(
          sql`delete from platform_sessions where expires_at<=now()`,
        );
        const result =
          await tx.execute(sql`insert into platform_sessions(digest,admin_id,session_version,expires_at)
select ${digest(token)},id,session_version,now()+interval '30 minutes' from platform_admins
where id=${admin.id} and active and password_hash=${admin.password_hash} and session_version=${admin.session_version}`);
        if (!result.rowCount) return false;
        await tx.execute(
          sql`insert into platform_audit(actor,action) values(${admin.id},'login')`,
        );
        return true;
      });
      if (!ok) return res.sendStatus(401);
      return res
        .cookie(cookie, token, { ...options, maxAge: 1800000 })
        .sendStatus(204);
    },
  );
  app.post("/api/manage", async (req, res) => {
    const token = req.cookies[cookie];
    if (typeof token !== "string") return res.sendStatus(401);
    const { action, slug, name, username, password } = req.body ?? {};
    const result = await database.transaction(async (tx) => {
      const [actor] = (
        await tx.execute(sql`select a.id from platform_sessions s join platform_admins a on a.id=s.admin_id
where s.session_version=a.session_version and digest=${digest(token)} and expires_at>now() and active`)
      ).rows;
      if (!actor) return 401;
      let store = null;
      let domainHost = null;
      switch (action) {
        case "team":
        case "staff":
        case "profile":
        case "enable":
        case "disable":
        case "resetPassword":
        case "permissions":
        case "revoke":
          return merchantAction(tx, actor.id, req.body);
        case "overview":
          return {
            ...(await billingOverview(tx)),
            zone,
            domains: (
              await tx.execute(
                sql`select slug,host,challenge,verified_at<=now() as verified,d.is_primary from store_domains d join stores s on s.id=d.store_id order by slug,d.is_primary desc,host`,
              )
            ).rows,
            events: (
              await tx.execute(
                sql`select username,action,slug,target_admin_id,domain_host,happened_at from platform_audit e join platform_admins a on a.id=e.actor left join stores s on s.id=e.store_id order by happened_at desc limit 30`,
              )
            ).rows,
          };
        case "domain":
        case "subdomain":
        case "verify":
        case "primary":
        case "unlink":
          domainHost =
            action === "subdomain"
              ? slug + "." + zone
              : typeof req.body.host === "string"
                ? req.body.host.trim().toLowerCase()
                : null;
          store = await manageDomain(tx, req.body, host, zone, lookup);
          if (typeof store === "number") return store;
          break;
        case "plan":
        case "renew":
          store = await bill(tx, actor.id, req.body);
          if (typeof store === "number") return store;
          break;
        case "logout":
          await tx.execute(
            sql`delete from platform_sessions where digest=${digest(token)}`,
          );
          break;
        case "create": {
          if (
            typeof slug !== "string" ||
            !/^[a-z0-9][a-z0-9-]{1,39}$/.test(slug) ||
            typeof name !== "string" ||
            !name.trim() ||
            name.length > 80 ||
            typeof username !== "string" ||
            !/^[A-Za-z0-9_]{3,32}$/.test(username) ||
            typeof password !== "string" ||
            password.length < 12 ||
            Buffer.byteLength(password) > 72
          )
            return 400;
          const hash = await bcrypt.hash(password, 12);
          store = (
            await tx.execute(
              sql`insert into stores(slug,name,access_until) values(${slug},${name.trim()},now()) on conflict do nothing returning id`,
            )
          ).rows[0]?.id;
          if (!store) return 409;
          if (zone) await assignSubdomain(tx, store, slug, zone, host);
          await tx.execute(
            sql`select set_config('app.store_id',${store},true)`,
          );
          await tx.execute(sql`with account as (insert into admins(username,password,full_name,role,active)
values(${username},${hash},${name.trim()},'admin',true) returning id)
insert into store_memberships(admin_id,role,active) select id,'owner',true from account`);
          break;
        }
        case "activate":
        case "suspend":
          if (typeof slug !== "string") return 400;
          store = (
            await tx.execute(sql`update stores set status=${action === "activate" ? "active" : "suspended"}
where slug=${slug} and not is_primary returning id`)
          ).rows[0]?.id;
          if (!store) return 409;
          if (action === "suspend") {
            await tx.execute(
              sql`select set_config('app.store_id',${store},true)`,
            );
            await tx.execute(
              sql`delete from store_sessions where store_id=${store}`,
            );
          }
          break;
        default:
          return 400;
      }
      await tx.execute(
        sql`insert into platform_audit(actor,action,store_id,domain_host) values(${actor.id},${action},${store},${domainHost})`,
      );
      return 204;
    });
    if (typeof result !== "number") return res.json(result);
    if (result === 204 && action === "logout") res.clearCookie(cookie, options);
    return res.sendStatus(result);
  });
  const error: express.ErrorRequestHandler = (_err, _req, res, _next) => {
    if ((_err?.cause ?? _err).code === "P7401") {
      res
        .status(409)
        .json({ error: "plan_limit", resource: (_err.cause ?? _err).detail });
      return;
    }
    res.sendStatus(_err instanceof DomainConflict ? 409 : 500);
  };
  app.use(error);
  return app;
}
