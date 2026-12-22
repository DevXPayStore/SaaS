import { Resolver } from "node:dns/promises";
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import type { StoreTx } from "./storeContext.js";

export function validHost(host: string) {
  return (
    host.length <= 253 &&
    /\.[a-z]{2,63}$/.test(host) &&
    host
      .split(".")
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  );
}
export const lookupTxt = (name: string) =>
  new Resolver({ timeout: 2500, tries: 2 }).resolveTxt(name + ".");
const under = (name: string, zone: string) =>
  name === zone || name.endsWith("." + zone);
export class DomainConflict extends Error {}

export async function assignSubdomain(
  tx: StoreTx,
  id: unknown,
  slug: string,
  zone: string,
  panel: string,
) {
  const host = slug + "." + zone;
  if (!validHost(host) || under(host, panel) || under(panel, host))
    throw new DomainConflict();
  const result =
    await tx.execute(sql`insert into store_domains(host,store_id,verified_at,managed,is_primary)
values(${host},${id},now(),true,not exists(select from store_domains where store_id=${id} and is_primary))
on conflict do nothing`);
  if (!result.rowCount) throw new DomainConflict();
}

export async function manageDomain(
  tx: StoreTx,
  body: Record<string, unknown>,
  panel: string,
  zone: string,
  lookup: typeof lookupTxt,
) {
  const { slug, action } = body;
  if (typeof slug !== "string") return 400;
  const host =
    typeof body.host === "string" ? body.host.trim().toLowerCase() : "";
  if (
    action !== "subdomain" &&
    (!validHost(host) || under(host, panel) || under(panel, host))
  )
    return 400;
  const store = (
    await tx.execute<{ id: string }>(
      sql`select id from stores where slug=${slug} for update`,
    )
  ).rows[0];
  if (!store) return 409;
  const id = store.id;
  if (action === "subdomain") {
    if (!zone) return 400;
    await assignSubdomain(tx, id, slug, zone, panel);
    return id;
  }
  if (action === "domain") {
    if (host.length > 244 || (zone && (under(host, zone) || under(zone, host))))
      return 400;
    const challenge = "shadowxsaas=" + randomBytes(24).toString("hex");
    const result = await tx.execute(
      sql`insert into store_domains(host,store_id,challenge) values(${host},${id},${challenge}) on conflict do nothing`,
    );
    return result.rowCount ? id : 409;
  }
  const domain = (
    await tx.execute(
      sql`select challenge,verified_at<=now() as verified,is_primary from store_domains where store_id=${id} and host=${host} for update`,
    )
  ).rows[0];
  if (!domain) return 409;
  if (action === "unlink") {
    if (domain.is_primary) return 409;
    await tx.execute(
      sql`delete from store_domains where host=${host} and store_id=${id}`,
    );
  } else if (action === "primary") {
    if (!domain.verified) return 409;
    await tx.execute(
      sql`update store_domains set is_primary=false where store_id=${id} and is_primary`,
    );
    await tx.execute(
      sql`update store_domains set is_primary=true where host=${host} and store_id=${id}`,
    );
  } else if (action === "verify") {
    if (domain.verified || !domain.challenge) return 409;
    const records: string[][] = await lookup("_shadowx." + host).catch(
      () => [],
    );
    if (!records.some((parts) => parts.join("") === domain.challenge))
      return 422;
    await tx.execute(sql`update store_domains set verified_at=now(),challenge=null,
is_primary=not exists(select from store_domains where store_id=${id} and is_primary)
where host=${host} and store_id=${id}`);
  } else return 400;
  return id;
}
