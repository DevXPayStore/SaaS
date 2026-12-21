import {
  commerce,
  commerceRoutes,
  type CommerceAction,
} from "./storeCommerce.js";
import express, { type Request } from "express";
import cookieParser from "cookie-parser";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import { type db, adminsTable, usersTable } from "@workspace/db";
import { eq, or, sql } from "drizzle-orm";
import { ADMIN_SECTIONS } from "./lib/adminSections.js";
import { resolveStore, type StoreTx } from "./lib/storeContext.js";
import { rateLimit } from "./lib/rateLimit.js";

type Kind = "customer" | "admin";
type Context = { id: string; host: string };
type Reply = {
  status: number;
  body?: unknown;
  token?: string;
  clear?: boolean;
};
const denied = {
  status: 401,
  body: { error: "بيانات الدخول أو الجلسة غير صالحة" },
};
const invalid = { status: 400, body: { error: "تحقق من بيانات الحساب" } };
const issuer = "ShadowXSaaS/store";
const lifetime = { customer: 86400, admin: 3600 };
const cookie = { customer: "store_customer", admin: "store_admin" };

async function employee(tx: StoreTx, key: string | number) {
  const where =
    typeof key === "number"
      ? eq(adminsTable.id, key)
      : eq(adminsTable.username, key);
  const [admin] = await tx.select().from(adminsTable).where(where);
  // No second-factor challenge is implemented in this mode yet.
  if (!admin?.active || admin.twoFactorSecret) return null;
  const { rows } = await tx.execute<{
    role: "owner" | "staff";
    permissions: Record<string, unknown>;
  }>(sql`
    SELECT role, permissions FROM store_memberships WHERE admin_id=${admin.id} AND active
  `);
  const membership = rows[0];
  if (!membership) return null;
  const permissions = ADMIN_SECTIONS.filter(
    (section) =>
      membership.role === "owner" || membership.permissions[section] === true,
  );
  return {
    hash: admin.password,
    profile: {
      id: admin.id,
      username: admin.username,
      fullName: admin.fullName,
      role: membership.role,
      permissions,
      permissionsMap: Object.fromEntries(
        ADMIN_SECTIONS.map((s) => [s, permissions.includes(s)]),
      ),
    },
  };
}

async function customer(tx: StoreTx, key: string | number) {
  const u = usersTable;
  const where =
    typeof key === "number"
      ? eq(u.id, key)
      : key.includes("@")
        ? eq(u.email, key.toLowerCase())
        : or(eq(u.username, key), eq(u.displayId, key));
  const rows = await tx.select().from(u).where(where).limit(2);
  const user = rows[0];
  if (rows.length !== 1 || user.banned || !user.passwordHash) return null;
  return {
    hash: user.passwordHash,
    profile: {
      id: String(user.id),
      username: user.username,
      email: user.email,
      role: "user",
      avatarUrl: user.avatarUrl,
      displayId: user.displayId || String(user.id),
      balanceUsd: Number(user.balanceUsd),
      balanceSyp: Number(user.balanceSyp),
      vipLevel: user.vipLevel,
    },
  };
}

export function storeIdentity(database: typeof db, enableCommerce = false) {
  const secret = process.env.STORE_JWT_SECRET ?? "";
  if (
    !secret ||
    Buffer.byteLength(secret) < 32 ||
    secret === process.env.JWT_SECRET ||
    secret === process.env.SESSION_SECRET
  )
    throw new Error("Set an independent STORE_JWT_SECRET of at least 32 bytes");
  const router = express.Router();
  router.use(express.json({ limit: "16kb" }), cookieParser());
  const limit = rateLimit({
    keyPrefix: "tenant-auth",
    max: 15,
    windowMs: 900000,
  });
  const dummy = bcrypt.hashSync(randomUUID(), 10);

  function verify(req: Request, kind: Kind, store: Context) {
    const bearer = req.get("authorization");
    const token = bearer
      ? bearer.match(/^Bearer (\S+)$/i)?.[1]
      : req.cookies[cookie[kind]];
    if (typeof token !== "string") return null;
    try {
      const claims = jwt.verify(token, secret, {
        algorithms: ["HS256"],
        issuer,
        audience: kind,
      });
      if (
        typeof claims === "string" ||
        claims.store !== store.id ||
        claims.host !== store.host ||
        !claims.jti ||
        !Number.isSafeInteger(Number(claims.sub))
      )
        return null;
      return { id: Number(claims.sub), sid: claims.jti };
    } catch {
      return null;
    }
  }

  type Action =
    | CommerceAction
    | "login"
    | "logout"
    | "me"
    | "customers"
    | "team"
    | "register";
  function route(kind: Kind, action: Action): express.RequestHandler {
    return async (req, res) => {
      res.set("Cache-Control", "no-store");
      res.vary("Host");
      const protocol =
        process.env.NODE_ENV === "production" ? "https" : req.protocol;
      const origin = req.get("origin");
      if (
        req.method === "POST" &&
        ((action !== "logout" && !req.is("application/json")) ||
          (origin && origin !== protocol + "://" + req.get("host")))
      ) {
        res.sendStatus(403);
        return;
      }
      const result = await database.transaction(async (tx): Promise<Reply> => {
        const store = await resolveStore(req, tx);
        if (!store) return { status: 404 };
        const lookup = kind === "admin" ? employee : customer;
        if (action === "login" || action === "register") {
          const { login, username, email, password } = req.body ?? {};
          const identifier =
            kind === "admin" ? username : login || email || username;
          if (
            typeof identifier !== "string" ||
            !identifier.trim() ||
            identifier.length > 254 ||
            typeof password !== "string" ||
            !password ||
            Buffer.byteLength(password) > 72
          )
            return invalid;
          const pass = kind === "admin" ? password : password.trim();
          if (action === "register") {
            if (
              typeof username !== "string" ||
              !/^[^@\s]{3,64}$/u.test(username) ||
              typeof email !== "string" ||
              email.length > 254 ||
              !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ||
              pass.length < 8
            )
              return invalid;
            const hash = await bcrypt.hash(pass, 10);
            // Existing stores may contain repeated legacy usernames. Serialize new
            // claims for the same name without requiring a destructive cleanup.
            await tx.execute(
              sql`SELECT pg_advisory_xact_lock(hashtextextended(${store.id + ":" + username},0))`,
            );
            const [taken] = await tx
              .select({ id: usersTable.id })
              .from(usersTable)
              .where(
                or(
                  eq(usersTable.username, username),
                  eq(usersTable.displayId, username),
                ),
              )
              .limit(1);
            if (taken)
              return {
                status: 409,
                body: { error: "اسم المستخدم مستخدم بالفعل" },
              };
            const created = await tx.execute(sql`
              INSERT INTO users(username,email,password_hash,display_id)
              VALUES (${username},${email.toLowerCase()},${hash},${randomUUID()})
              ON CONFLICT DO NOTHING RETURNING id
            `);
            if (!created.rows.length)
              return { status: 409, body: { error: "الحساب موجود مسبقاً" } };
          }
          const account = await lookup(
            tx,
            action === "register" ? email.toLowerCase() : identifier.trim(),
          );
          const matches = await bcrypt.compare(pass, account?.hash || dummy);
          if (!account || !matches) return denied;
          if (kind === "admin") {
            // Serialize session creation with platform password and membership changes.
            await tx.execute(
              sql`select pg_advisory_xact_lock_shared(73154024,${Number(account.profile.id)})`,
            );
            const current = await employee(tx, Number(account.profile.id));
            if (
              !current ||
              current.hash !== account.hash ||
              current.profile.username !== account.profile.username
            )
              return denied;
          }
          const sid = randomUUID();
          await tx.execute(
            sql`DELETE FROM store_sessions WHERE expires_at <= now()`,
          );
          const id = Number(account.profile.id);
          await tx.execute(sql`INSERT INTO store_sessions(id,user_id,admin_id,expires_at)
            VALUES (${sid},${kind === "customer" ? id : null},${kind === "admin" ? id : null},now()+${lifetime[kind]} * interval '1 second')`);
          const token = jwt.sign(
            { store: store.id, host: store.host },
            secret,
            {
              issuer,
              audience: kind,
              subject: String(id),
              jwtid: sid,
              expiresIn: lifetime[kind],
              algorithm: "HS256",
            },
          );
          return {
            status: action === "register" ? 201 : 200,
            token,
            body:
              kind === "admin"
                ? account.profile
                : { success: true, user: account.profile, token },
          };
        }
        const auth = verify(req, kind, store);
        if (!auth) return denied;
        const subject = kind === "admin" ? sql`admin_id` : sql`user_id`;
        const session = sql`id=${auth.sid} AND ${subject}=${auth.id} AND expires_at>now()`;
        if (action === "logout") {
          await tx.execute(sql`DELETE FROM store_sessions WHERE ${session}`);
          return { status: 200, clear: true, body: { success: true } };
        }
        if (
          !(
            await tx.execute(sql`SELECT 1 FROM store_sessions WHERE ${session}`)
          ).rows.length
        )
          return denied;
        const account = await lookup(tx, auth.id);
        if (!account) return denied;
        if (action !== "me" && action !== "team" && action !== "customers") {
          return commerce(
            tx,
            req,
            action,
            store.id,
            auth.id,
            "permissions" in account.profile
              ? account.profile.permissions
              : undefined,
          );
        }
        if (action === "me") return { status: 200, body: account.profile };
        if (!("permissions" in account.profile)) return { status: 403 };
        if (action === "team") {
          if (account.profile.role !== "owner") return { status: 403 };
          const team =
            await tx.execute(sql`SELECT a.id,a.username,m.role,m.active AND a.active AS active
            FROM store_memberships m JOIN admins a ON a.id=m.admin_id ORDER BY a.id`);
          return { status: 200, body: team.rows };
        }
        if (!account.profile.permissions.includes("المستخدمون"))
          return { status: 403 };
        return {
          status: 200,
          body: (
            await tx.execute(
              sql`SELECT id,username FROM users ORDER BY id LIMIT 100`,
            )
          ).rows,
        };
      });
      const options = {
        httpOnly: true,
        sameSite: "strict" as const,
        secure: process.env.NODE_ENV === "production",
        path: "/api",
      };
      if (result.token)
        res.cookie(cookie[kind], result.token, {
          ...options,
          maxAge: lifetime[kind] * 1000,
        });
      if (result.clear) res.clearCookie(cookie[kind], options);
      res.status(result.status).json(result.body ?? { error: "غير متاح" });
    };
  }
  router.post("/auth/register", limit, route("customer", "register"));
  router.post("/auth/login", limit, route("customer", "login"));
  router.post("/auth/logout", route("customer", "logout"));
  router.get(["/me", "/users/me", "/profile"], route("customer", "me"));
  router.post("/admin/login", limit, route("admin", "login"));
  router.post("/admin/logout", route("admin", "logout"));
  router.get("/admin/me", route("admin", "me"));
  router.get("/admin/team", route("admin", "team"));
  router.get("/admin/customers", route("admin", "customers"));
  if (enableCommerce) {
    for (const [method, path, action, section] of commerceRoutes) {
      router[method](path, route(section ? "admin" : "customer", action));
    }
  }
  return router;
}
