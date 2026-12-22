import { readFile } from "node:fs/promises";
import bcrypt from "bcryptjs";
import { db, pool } from "@workspace/db";
import { sql } from "drizzle-orm";
import { installWalletInTransaction } from "./lib/wallet.js";
import { validHost } from "./lib/domains.js";

const env = process.env;
function required(key: string) {
  const value = env[key];
  if (!value) throw Error("Missing " + key);
  return value;
}
async function initialize() {
  required("DATABASE_URL");
  const host = required("MAIN_HOST"),
    panel = required("PLATFORM_HOST"),
    zone = required("STORE_BASE_DOMAIN");
  if (
    ![host, panel, zone].every(validHost) ||
    new Set([host, panel, zone]).size !== 3 ||
    panel.endsWith("." + zone) ||
    host.endsWith("." + zone)
  )
    throw Error("Invalid hosts");
  if (required("CONFIRMED_MAIN_HOST") !== host)
    throw Error("Verify ownership of MAIN_HOST before initial setup");
  const commerce = required("COMMERCE_DB_PASSWORD"),
    platform = required("PLATFORM_DB_PASSWORD");
  if (
    ![commerce, platform].every((v) => /^[a-f0-9]{64}$/.test(v)) ||
    commerce === platform
  )
    throw Error("Use unique 32-byte hex database passwords");
  const adminPass = required("PLATFORM_PASSWORD"),
    merchantPass = required("MERCHANT_PASSWORD");
  if (
    adminPass === merchantPass ||
    ![adminPass, merchantPass].every(
      (v) => v.length >= 16 && Buffer.byteLength(v) <= 72,
    )
  )
    throw Error("Use distinct strong passwords");
  const ownerHash = await bcrypt.hash(adminPass, 12),
    merchantHash = await bcrypt.hash(merchantPass, 12);
  const files = await Promise.all(
    [
      "deploy/base.sql",
      "lib/db/tenancy/migrate.sql",
      "lib/db/tenancy/commerce-grants.sql",
      "lib/db/tenancy/platform-grants.sql",
    ].map((p) => readFile(p, "utf8")),
  );
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(73154027)`);
    await tx.execute(sql`set local search_path to public`);
    if (
      (
        await tx.execute(
          sql`select 1 from pg_class where relnamespace='public'::regnamespace limit 1`,
        )
      ).rowCount
    )
      throw Error("Refusing non-empty database");
    await tx.execute(sql.raw(files[0]!));
    await installWalletInTransaction(tx);
    await tx.execute(sql.raw(files[1]!));
    await tx.execute(sql`revoke create on schema public from public`);
    await tx.execute(
      sql.raw(
        "create role shadow_commerce login password '" +
          commerce +
          "'; create role platform_web login password '" +
          platform +
          "'",
      ),
    );
    await tx.execute(sql.raw(files[2]!));
    await tx.execute(sql.raw(files[3]!));
    await tx.execute(sql`grant usage on schema public to platform_web`);
    await tx.execute(
      sql`select set_config('app.store_id',id::text,true) from stores where is_primary`,
    );
    await tx.execute(
      sql`insert into store_domains(host,store_id,verified_at,is_primary,managed) select ${host},id,now(),true,true from stores where is_primary`,
    );
    await tx.execute(
      sql`with account as (insert into admins(username,password,full_name,role,active) values('merchant',${merchantHash},'مالك المتجر','admin',true) returning id) insert into store_memberships(admin_id,role,active) select id,'owner',true from account`,
    );
    await tx.execute(
      sql`with account as (insert into platform_admins(username,password_hash,active) values('owner',${ownerHash},true) returning id) insert into platform_audit(actor,action) select id,'bootstrap' from account`,
    );
  });
  console.log("New installation ready");
}
try {
  await initialize();
} catch (error) {
  const cause = (error as { cause?: { code?: string } }).cause;
  console.error(
    "Installation stopped",
    cause
      ? cause.code
      : error instanceof Error
        ? error.message.split("\n")[0]
        : "unknown",
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
