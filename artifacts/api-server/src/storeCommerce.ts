import { manageShop, shopRoutes } from "./lib/shop.js";
import { createHash } from "node:crypto";
import type { Request } from "express";
import { eq, sql } from "drizzle-orm";
import { productsTable, notificationsTable } from "@workspace/db";
import type { StoreTx } from "./lib/storeContext.js";
import {
  decideDeposit,
  purchaseInTransaction,
  settleInTransaction,
} from "./lib/wallet.js";
import {
  addUnitPrices,
  calculateVipFixedDiscount,
  decimalToScaled,
  multiplyUnitPriceByQuantity,
  validateRequestedQuantity,
} from "./lib/pricing.js";

export const commerceRoutes = [
  ...shopRoutes,
  ["get", "/wallet", "wallet", null],
  ["get", "/notifications", "notifications", null],
  ["get", "/payment-methods", "methods", null],
  ["get", "/orders", "orders", null],
  ["post", "/orders", "buy", null],
  ["get", "/deposits", "deposits", null],
  ["post", "/deposits", "deposit", null],
  ["get", "/admin/orders", "orderList", "الطلبات"],
  ["post", "/admin/orders/:id/status", "orderStatus", "الطلبات"],
  ["get", "/admin/deposits", "depositList", "الإيداعات"],
  ["post", "/admin/deposits/:id/status", "depositStatus", "الإيداعات"],
  ["get", "/admin/providers", "providers", "المزودون"],
] as const;
export type CommerceAction = (typeof commerceRoutes)[number][2];
const invalid = { status: 400, body: { error: "بيانات العملية غير صالحة" } };
const conflict = {
  status: 409,
  body: { error: "تعذّر تنفيذ العملية أو تمت معالجتها مسبقًا" },
};
const missing = { status: 404 };
const digest = (values: unknown[]) =>
  createHash("sha256").update(JSON.stringify(values)).digest("hex");
const ok = (body: unknown) => ({ status: 200, body });

async function notify(tx: StoreTx, userId: number, content: string) {
  await tx.insert(notificationsTable).values({
    targetType: "user",
    targetUserId: userId,
    content,
    status: "sent",
  });
}

export async function finishOrder(
  tx: StoreTx,
  id: number,
  status: "accept" | "reject",
) {
  const result = await settleInTransaction(tx, id, status);
  if (!result) return missing;
  if (!result.changed) return conflict;
  const { userId, orderNumber } = result.updated;
  if (status === "accept") {
    // Serialize simultaneous completions before calculating the aggregate.
    await tx.execute(sql`SELECT id FROM users WHERE id=${userId} FOR UPDATE`);
    // Pending charges must never qualify a customer for an upgrade.
    await tx.execute(sql`UPDATE users SET vip_level=greatest(vip_level,coalesce((
      SELECT max(level_order) FROM vip_memberships WHERE NOT hidden AND required_amount <=
        (SELECT coalesce(sum(total_usd),0) FROM orders WHERE user_id=${userId} AND status IN ('accept','completed','approved'))
    ),1)) WHERE id=${userId}`);
  }
  await notify(
    tx,
    userId,
    status === "accept"
      ? `تم تنفيذ الطلب ${orderNumber}`
      : `تم رفض الطلب ${orderNumber} وإعادة المبلغ لمحفظتك`,
  );
  return ok({ id, status });
}

export async function commerce(
  tx: StoreTx,
  req: Request,
  action: CommerceAction,
  storeId: string,
  actor: number,
  permissions?: readonly string[],
) {
  const permission = commerceRoutes.find((r) => r[2] === action)?.[3];
  if (
    permission === undefined ||
    (permission
      ? !permissions?.includes(permission)
      : permissions !== undefined)
  )
    return { status: 403 };
  const allowed = async (feature: "buy" | "deposit") =>
    (await tx.execute(sql`select buy,deposit from store_capabilities`))
      .rows[0]?.[feature] === true;
  const unavailable = {
    status: 403,
    body: { error: "هذه الخدمة غير متاحة ضمن باقة المتجر" },
  };
  const body = req.body ?? {};
  const id = Number(req.params.id);
  const list = async (query: ReturnType<typeof sql>) =>
    ok((await tx.execute(query)).rows);
  switch (action) {
    default:
      return manageShop(tx, action, body, id);
    case "wallet": {
      const [wallet] = (
        await tx.execute(
          sql`SELECT balance_usd,balance_syp,vip_level FROM users WHERE id=${actor}`,
        )
      ).rows;
      const entries = (
        await tx.execute(sql`SELECT currency,kind,amount,balance_after,source_id,created_at FROM wallet_entries
        WHERE user_id=${actor} ORDER BY id DESC LIMIT 100`)
      ).rows;
      return ok({ ...wallet, entries });
    }
    case "notifications":
      return list(sql`SELECT id,title,content,is_read,created_at FROM notifications
      WHERE target_user_id=${actor} AND target_type='user' AND status='sent' ORDER BY id DESC LIMIT 100`);
    case "providers":
      return list(
        sql`SELECT id,name,active,provider_type FROM providers ORDER BY id`,
      );
    case "methods":
      return list(sql`SELECT code,name,min_amount,instructions,wallet_address FROM payment_methods
      WHERE active AND NOT requires_verification AND code NOT IN ('sham_cash_auto','binance_pay') ORDER BY "order"`);
    case "orderList":
    case "orders":
      return list(sql`SELECT id,user_id,order_number,product_id,user_identifier,quantity,total_usd,status,created_at
      FROM orders ${action === "orders" ? sql`WHERE user_id=${actor}` : sql.empty()} ORDER BY id DESC LIMIT 100`);
    case "depositList":
    case "deposits":
      return list(sql`SELECT id,user_id,amount_usd,currency,method,transaction_id,status,created_at
      FROM deposits ${action === "deposits" ? sql`WHERE user_id=${actor}` : sql.empty()} ORDER BY id DESC LIMIT 100`);
    case "orderStatus": {
      if (
        !Number.isSafeInteger(id) ||
        !["accept", "reject"].includes(body.status)
      )
        return invalid;
      const [order] = (
        await tx.execute(sql`SELECT o.id,p.provider_id,o.provider_order_id FROM orders o JOIN products p ON p.id=o.product_id
        WHERE o.id=${id} AND EXISTS (
          SELECT FROM wallet_entries w WHERE w.user_id=o.user_id AND w.kind='purchase'
          AND w.source_id=o.order_number AND w.currency='USD' AND w.amount=-o.total_usd
        ) FOR UPDATE OF o`)
      ).rows;
      if (!order) return missing;
      if (order.provider_id || order.provider_order_id) return conflict;
      return finishOrder(tx, id, body.status);
    }
    case "depositStatus": {
      if (
        !Number.isSafeInteger(id) ||
        !["approved", "rejected"].includes(body.status)
      )
        return invalid;
      const [dep] = (
        await tx.execute(
          sql`SELECT id FROM deposits WHERE id=${id} AND approved_via='tenant_manual' FOR UPDATE`,
        )
      ).rows;
      if (!dep) return missing;
      const result = await decideDeposit(tx, id, body.status);
      if ("error" in result) return conflict;
      await notify(
        tx,
        result.dep.userId,
        body.status === "approved" ? "تم اعتماد الإيداع" : "تم رفض الإيداع",
      );
      return ok({ id, status: result.updated.status });
    }
    case "deposit": {
      if (!(await allowed("deposit"))) return unavailable;
      const amount = String(body.amountUsd ?? "");
      const ref =
        typeof body.transactionId === "string" ? body.transactionId.trim() : "";
      if (
        body.currency !== "USD" ||
        typeof body.method !== "string" ||
        !ref ||
        ref.length > 128 ||
        !/^\d{1,11}(\.\d{1,8})?$/.test(amount) ||
        decimalToScaled(amount) <= 0n
      )
        return invalid;
      const [method] = (
        await tx.execute<{
          name: string;
        }>(sql`SELECT name FROM payment_methods WHERE code=${body.method}
        AND active AND NOT requires_verification AND code NOT IN ('sham_cash_auto','binance_pay') AND min_amount<=${amount}`)
      ).rows;
      if (!method) return invalid;
      const [created] = (
        await tx.execute(sql`INSERT INTO deposits(user_id,amount_usd,currency,method,method_label,transaction_id,approved_via)
        VALUES (${actor},${amount},'USD',${body.method},${method.name},${ref},'tenant_manual')
        ON CONFLICT DO NOTHING RETURNING id,status`)
      ).rows;
      return created ? { status: 201, body: created } : conflict;
    }
    case "buy": {
      const key = req.get("Idempotency-Key");
      const qty = Number(body.quantity ?? 1);
      const productId = Number(body.productId);
      const identifier =
        typeof body.userIdentifier === "string"
          ? body.userIdentifier.trim()
          : "";
      if (
        !key ||
        !/^[a-zA-Z0-9_-]{8,100}$/.test(key) ||
        !Number.isSafeInteger(productId) ||
        !Number.isSafeInteger(qty) ||
        qty < 1 ||
        qty > 999999999 ||
        identifier.length > 256
      )
        return invalid;
      const orderNumber = "ID_" + digest([storeId, actor, key]);
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${orderNumber},0))`,
      );
      const [prior] = (
        await tx.execute(sql`SELECT id,status,total_usd,order_number,product_id,quantity,user_identifier
        FROM orders WHERE user_id=${actor} AND order_number=${orderNumber}`)
      ).rows;
      if (prior)
        return prior.product_id === productId &&
          Number(prior.quantity) === qty &&
          (prior.user_identifier ?? "") === identifier
          ? ok(prior)
          : conflict;
      const [product] = await tx
        .select()
        .from(productsTable)
        .where(eq(productsTable.id, productId));
      if (!product || !product.available) return missing;
      if (
        !(
          await tx.execute(
            sql`select id from categories where id=${product.categoryId} and active`,
          )
        ).rowCount
      )
        return missing;
      if (
        body.expectedPrice !== undefined &&
        Number(body.expectedPrice) !==
          Number(
            product.finalUnitPrice ??
              addUnitPrices(
                product.providerUnitPrice ?? product.basePriceUsd ?? 0,
                product.storeProfitPerUnit ?? product.priceUsd,
              ),
          )
      )
        return conflict;
      if (product.providerId || product.source !== "manual") return conflict;
      if (!(await allowed("buy"))) return unavailable;
      if (
        Array.isArray(product.params) &&
        product.params.length > 0 &&
        (!identifier || product.params.length > 1)
      )
        return invalid;
      if (
        product.productType === "package"
          ? qty !== 1
          : !validateRequestedQuantity({
              requestedQuantity: qty,
              quantityType: product.quantityType,
              minQuantity: product.minQuantity ?? Number(product.minQty ?? 1),
              maxQuantity:
                product.maxQuantity ??
                (product.maxQty ? Number(product.maxQty) : null),
              quantityValues: product.quantityValues,
            }).ok
      )
        return invalid;
      const [vip] = (
        await tx.execute(sql`SELECT v.discount_fixed_amount FROM users u LEFT JOIN vip_memberships v
        ON v.level_order=u.vip_level AND NOT v.hidden WHERE u.id=${actor} AND NOT u.banned ORDER BY v.id LIMIT 1 FOR UPDATE OF u`)
      ).rows;
      if (!vip) return { status: 403 };
      const cost = product.providerUnitPrice ?? product.basePriceUsd ?? "0";
      const base =
        product.finalUnitPrice ??
        addUnitPrices(cost, product.storeProfitPerUnit ?? product.priceUsd);
      const { finalUnitPrice } = calculateVipFixedDiscount(
        base,
        cost,
        vip.discount_fixed_amount ?? "0",
      );
      const totalUsd = multiplyUnitPriceByQuantity(finalUnitPrice, qty);
      const totalSyp = multiplyUnitPriceByQuantity(product.priceSyp, qty);
      if (
        decimalToScaled(totalUsd) <= 0n ||
        decimalToScaled(totalUsd) >= 10n ** 20n ||
        decimalToScaled(totalSyp) >= 10n ** 20n ||
        decimalToScaled(finalUnitPrice) < decimalToScaled(cost)
      )
        return invalid;
      const result = await purchaseInTransaction(tx, {
        userId: actor,
        orderNumber,
        productId,
        quantity: String(qty),
        userIdentifier: identifier || null,
        totalUsd,
        totalSyp,
        costUsd: multiplyUnitPriceByQuantity(cost, qty),
        status: "wait",
        meta: { finalUnitPrice },
      });
      if (!result) return conflict;
      await notify(tx, actor, `تم استلام الطلب ${orderNumber}`);
      return {
        status: 201,
        body: {
          id: result.order.id,
          status: "wait",
          order_number: orderNumber,
          total_usd: result.order.totalUsd,
        },
      };
    }
  }
}
