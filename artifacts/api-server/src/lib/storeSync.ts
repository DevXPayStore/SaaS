import type { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import type { StoreTx } from "./storeContext.js";
import { finishOrder } from "../storeCommerce.js";
import { MersalAdapter } from "./mersal-adapter.js";

type Job = {
  storeId: string;
  providerId: number;
  orderId: number;
  origin: string;
};
const adapter = new MersalAdapter();

// The scheduler supplies a trusted store/provider/origin binding. Never accept this
// payload from an HTTP client or send credentials to an address from an order.
export async function syncStoreOrder(
  database: typeof db,
  job: Job,
  check = adapter.checkOrders.bind(adapter),
) {
  const endpoint = new URL(job.origin);
  if (endpoint.protocol !== "https:" || endpoint.origin !== job.origin)
    throw new Error("Invalid provider origin");
  async function load(tx: StoreTx, lock: boolean) {
    await tx.execute(
      sql`SELECT set_config('app.store_id',${job.storeId},true)`,
    );
    const { rows } = await tx.execute<{ remote: string; token: string }>(sql`
      SELECT o.provider_order_id AS remote, v.api_key AS token
      FROM orders o JOIN products p ON o.product_id=p.id
      JOIN providers v ON p.provider_id=v.id JOIN stores s ON s.id=o.store_id
      WHERE s.id=${job.storeId} AND s.status='active' AND (s.is_primary OR s.access_until IS NULL OR s.access_until>now()) AND o.id=${job.orderId} AND o.status='wait'
        AND v.id=${job.providerId} AND v.active AND v.api_url=${job.origin}
        AND v.provider_type IN ('mersal','gold','alkasr')
        AND o.provider_order_id IS NOT NULL AND v.api_key IS NOT NULL
        AND EXISTS(SELECT FROM wallet_entries w WHERE w.user_id=o.user_id AND w.kind='purchase'
          AND w.source_id=o.order_number AND w.currency='USD' AND w.amount=-o.total_usd)
      ${lock ? sql`FOR UPDATE OF o` : sql.empty()}`);
    return rows[0];
  }
  const before = await database.transaction((tx) => load(tx, false));
  if (!before?.token || !/^[a-zA-Z0-9_-]+$/.test(before.remote))
    return "skipped";
  const response = await check(before.token, job.origin, [before.remote]);
  const matches = response.orders.filter(
    (r) => String(r.providerOrderId) === before.remote,
  );
  if (matches.length !== 1) return "pending";
  const state = matches[0].status.toLowerCase();
  const status = ["accept", "accepted", "completed", "success"].includes(state)
    ? "accept"
    : ["reject", "rejected", "cancelled", "canceled"].includes(state)
      ? "reject"
      : null;
  if (!status) return "pending";
  return database.transaction(async (tx) => {
    const current = await load(tx, true);
    if (
      !current ||
      current.remote !== before.remote ||
      current.token !== before.token
    )
      return "skipped";
    const result = await finishOrder(tx, job.orderId, status);
    return result.status === 200 ? status : "skipped";
  });
}
