import type { Request } from "express";
import type { db } from "@workspace/db";
import { sql } from "drizzle-orm";

export type StoreTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function resolveStore(req: Request, tx: StoreTx) {
  const host = req.hostname?.toLowerCase();
  if (!host || host.length > 253 || !/^[a-z0-9.-]+$/.test(host)) return null;
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT s.id FROM store_domains d JOIN stores s ON d.store_id=s.id
    WHERE d.host=${host} AND d.verified_at <= now() AND s.status='active' AND (s.is_primary OR s.access_until IS NULL OR s.access_until>now())
  `);
  const id = rows[0]?.id;
  if (!id) return null;
  await tx.execute(sql`SELECT set_config('app.store_id',${id},true)`);
  return { id, host };
}
