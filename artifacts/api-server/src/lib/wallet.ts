import { db, usersTable, ordersTable, depositsTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { updateUserVipLevel } from "./vipHelper.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Capture even direct balance edits and legacy currency conversions. Install and
// snapshot under one lock so no change can fall between the two operations.
export async function installWalletLedger() {
  await db.transaction(installWalletInTransaction);
}

export async function installWalletInTransaction(tx: Tx) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(73154021)`);
    await tx.execute(sql`
      CREATE TABLE IF NOT EXISTS wallet_entries (
        id serial PRIMARY KEY, user_id integer NOT NULL, currency text NOT NULL,
        amount numeric(25,12) NOT NULL, balance_after numeric(25,12) NOT NULL,
        kind text NOT NULL, source_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT wallet_event UNIQUE(kind, source_id, currency)
      );
      CREATE INDEX IF NOT EXISTS wallet_user_history ON wallet_entries(user_id,currency,id);
      CREATE OR REPLACE FUNCTION record_wallet_change() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        event_kind text := coalesce(nullif(current_setting('wallet.kind',true),''),'adjustment');
        source text := coalesce(nullif(current_setting('wallet.source',true),''),gen_random_uuid()::text);
        usd numeric := 0;
        syp numeric := 0;
      BEGIN
        IF TG_OP = 'INSERT' THEN
          event_kind := 'opening';
          source := NEW.id::text;
        ELSE
          usd := OLD.balance_usd;
          syp := OLD.balance_syp;
        END IF;
        INSERT INTO wallet_entries(user_id,currency,amount,balance_after,kind,source_id)
          SELECT NEW.id,c,after_value-before_value,after_value,event_kind,source
          FROM (VALUES ('USD',usd,NEW.balance_usd),('SYP',syp,NEW.balance_syp)) v(c,before_value,after_value)
          WHERE after_value <> before_value OR TG_OP = 'INSERT';
        RETURN NEW;
      END $$;
      LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE;
      CREATE OR REPLACE TRIGGER wallet_balance_change AFTER INSERT OR UPDATE OF balance_usd,balance_syp
        ON users FOR EACH ROW EXECUTE FUNCTION record_wallet_change();
      INSERT INTO wallet_entries(user_id,currency,amount,balance_after,kind,source_id)
        SELECT id,c,b,b,'opening',id::text FROM users
        CROSS JOIN LATERAL (VALUES ('USD',balance_usd),('SYP',balance_syp)) v(c,b)
        ON CONFLICT (kind,source_id,currency) DO NOTHING;
    `);
}

async function tagWalletChange(tx: Tx, kind: "purchase" | "refund" | "deposit", source: string) {
  await tx.execute(sql`SELECT set_config('wallet.kind',${kind},true), set_config('wallet.source',${source},true)`);
}

export async function creditDeposit(tx: Tx, dep: typeof depositsTable.$inferSelect) {
  if (!Number.isFinite(Number(dep.amountUsd)) || Number(dep.amountUsd) <= 0) throw new Error("INVALID_AMOUNT");
  await tagWalletChange(tx, "deposit", String(dep.id));
  const [user] = await tx.update(usersTable)
    .set({ balanceUsd: sql`${usersTable.balanceUsd} + ${dep.amountUsd}` })
    .where(eq(usersTable.id, dep.userId)).returning({ id: usersTable.id });
  if (!user) throw new Error("USER_NOT_FOUND");
}

export async function decideDeposit(tx: Tx, id: number, status: string) {
  const [dep] = await tx.select().from(depositsTable).where(eq(depositsTable.id,id)).for("update");
  if (!dep) return { error: "not_found" as const };
  if (dep.method === "sham_cash_auto") return { error: "auto_managed" as const };
  if (dep.status === "approved") return { error: "already_approved" as const };
  if (dep.status === "rejected") return { error: "already_rejected" as const };
  if (!["pending","pending_review","wait"].includes(dep.status) || !["approved","rejected"].includes(status))
    return { error: "invalid_transition" as const };
  const [updated] = await tx.update(depositsTable).set({ status, approvedAt: status === "approved" ? new Date() : undefined })
    .where(eq(depositsTable.id,id)).returning();
  if (status === "approved") await creditDeposit(tx,dep);
  return { dep, updated };
}

export async function settleOrder(id: number, status: string, providerOrderId?: string | null, meta?: Record<string, unknown>) {
  const result = await db.transaction(tx => settleInTransaction(tx,id,status,providerOrderId,meta));

  if (result?.changed && result.refundedBalance !== undefined) {
    await updateUserVipLevel(result.updated.userId).catch(err => console.warn("VIP update failed",err));
  }
  return result;
}

export async function settleInTransaction(tx: Tx, id: number, status: string, providerOrderId?: string | null, meta?: Record<string, unknown>) {
  const rejected = ["reject","rejected","cancelled","canceled","failed","error"].includes(status);
  if (!rejected && !["wait","pending","processing","accept","approved","completed"].includes(status))
    throw Object.assign(new Error("Invalid order status"), { statusCode: 400 });
    const [order] = await tx.select().from(ordersTable).where(eq(ordersTable.id,id)).for("update");
    if (!order) return null;
    const current = order.meta as { refund?: { refundedAt?: string; refunded?: boolean } } | null;
    if (!["wait","pending","processing"].includes(order.status) || current?.refund?.refundedAt || current?.refund?.refunded)
      return { updated: order, changed: false };
    const next = { ...current, ...meta };
    let refundedBalance: string | undefined;
    if (rejected) {
      await tagWalletChange(tx,"refund",order.orderNumber);
      const [user] = await tx.update(usersTable).set({
        balanceUsd: sql`${usersTable.balanceUsd} + ${order.totalUsd}`,
        totalSpent: sql`greatest(0,${usersTable.totalSpent} - ${order.totalUsd})`,
      }).where(eq(usersTable.id,order.userId)).returning({ balance: usersTable.balanceUsd });
      if (!user) throw new Error("USER_NOT_FOUND");
      refundedBalance = user.balance;
      Object.assign(next, { refund: { refunded: true, refundedAt: new Date().toISOString(), amountUsd: order.totalUsd } });
    }
    const [updated] = await tx.update(ordersTable).set({ status, providerOrderId, meta: next })
      .where(eq(ordersTable.id,id)).returning();
    return { updated, changed: true, refundedBalance };
}

export async function purchaseOrder(order: typeof ordersTable.$inferInsert) {
  return db.transaction(tx => purchaseInTransaction(tx, order));
}

export async function purchaseInTransaction(tx: Tx, order: typeof ordersTable.$inferInsert) {
    await tagWalletChange(tx, "purchase", order.orderNumber);
    const [updatedUser] = await tx.update(usersTable).set({
      balanceUsd: sql`${usersTable.balanceUsd} - ${order.totalUsd}`,
      totalSpent: sql`${usersTable.totalSpent} + ${order.totalUsd}`,
    }).where(sql`${usersTable.id} = ${order.userId} AND ${usersTable.balanceUsd} >= ${order.totalUsd}
      AND ${order.totalUsd}::numeric > 0`).returning();
    if (!updatedUser) return null;
    const [created] = await tx.insert(ordersTable).values(order).returning();
    return { updatedUser, order: created };
}
