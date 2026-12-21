import bcrypt from "bcryptjs";
import { sql } from "drizzle-orm";
import type { StoreTx } from "./storeContext.js";
import { ADMIN_SECTIONS } from "./adminSections.js";

export async function merchantAction(
  tx: StoreTx,
  actor: unknown,
  body: Record<string, unknown>,
) {
  const { action, slug, username, fullName, password, permissions } = body;
  let id = body.adminId;
  if (typeof slug !== "string") return 400;
  const store = (
    await tx.execute(sql`select id,is_primary from stores where slug=${slug}`)
  ).rows[0];
  if (!store) return 404;
  await tx.execute(sql`select set_config('app.store_id',${store.id},true)`);
  if (action === "team") {
    const members =
      await tx.execute(sql`select a.id,a.username,a.full_name,a.active as enabled,m.active,m.role,m.permissions,
(select count(*)::int from store_sessions where admin_id=a.id and expires_at>now()) as sessions
from admins a join store_memberships m on a.id=m.admin_id order by m.role,a.username`);
    return { slug, sections: ADMIN_SECTIONS, members: members.rows };
  }
  if (action === "staff" || action === "profile") {
    if (
      typeof username !== "string" ||
      !/^[A-Za-z0-9_]{3,32}$/.test(username) ||
      typeof fullName !== "string" ||
      !fullName.trim() ||
      fullName.length > 80
    )
      return 400;
  }
  let hash;
  if (action === "staff" || action === "resetPassword") {
    if (
      typeof password !== "string" ||
      password.length < 12 ||
      Buffer.byteLength(password) > 72
    )
      return 400;
    hash = await bcrypt.hash(password, 12);
  }
  if (action === "staff") {
    if (store.is_primary) return 403;
    id = (
      await tx.execute(sql`insert into admins(username,full_name,password,role,active)
values(${username},${String(fullName).trim()},${hash},'admin',true) on conflict do nothing returning id`)
    ).rows[0]?.id;
    if (!id) return 409;
    await tx.execute(
      sql`insert into store_memberships(admin_id,role,active) values(${id},'staff',true)`,
    );
  } else {
    if (
      typeof id !== "number" ||
      !Number.isInteger(id) ||
      id < 1 ||
      id > 2147483647
    )
      return 400;
    await tx.execute(sql`select pg_advisory_xact_lock(73154024,${id})`);
    const member = (
      await tx.execute(
        sql`select role from store_memberships where admin_id=${id} for update`,
      )
    ).rows[0];
    if (!member) return 404;
    if (store.is_primary && member.role === "owner" && action !== "revoke")
      return 403;
    switch (action) {
      case "profile":
        if (
          (
            await tx.execute(
              sql`select id from admins where username=${username} and id<>${id}`,
            )
          ).rowCount
        )
          return 409;
        await tx.execute(
          sql`update admins set username=${username},full_name=${String(fullName).trim()} where id=${id}`,
        );
        break;
      case "resetPassword":
        await tx.execute(
          sql`update admins set password=${hash} where id=${id}`,
        );
        break;
      case "disable":
      case "enable":
        await tx.execute(
          sql`update store_memberships set active=${action === "enable"} where admin_id=${id}`,
        );
        break;
      case "permissions":
        if (member.role !== "staff") return 403;
        if (
          !Array.isArray(permissions) ||
          !permissions.every((p) => ADMIN_SECTIONS.includes(p))
        )
          return 400;
        await tx.execute(
          sql`update store_memberships set permissions=${JSON.stringify(Object.fromEntries(permissions.map((p) => [p, true])))}::jsonb where admin_id=${id}`,
        );
        break;
      case "revoke":
        break;
      default:
        return 400;
    }
    await tx.execute(sql`delete from store_sessions where admin_id=${id}`);
  }
  await tx.execute(
    sql`insert into platform_audit(actor,action,store_id,target_admin_id) values(${actor},${action},${store.id},${id})`,
  );
  return 204;
}
