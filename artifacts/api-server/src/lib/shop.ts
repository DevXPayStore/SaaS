import { sql } from "drizzle-orm";
import type { StoreTx } from "./storeContext.js";

export const shopRoutes = [
  ["get", "/admin/stock", "stock", "المنتجات"],
  ["post", "/admin/categories", "category", "الأقسام"],
  ["post", "/admin/products", "product", "المنتجات"],
  ["post", "/admin/products/:id", "updateProduct", "المنتجات"],
  ["post", "/admin/categories/:id", "updateCategory", "الأقسام"],
  ["get", "/admin/categories", "categoryList", "الأقسام"],
  ["post", "/admin/branding", "branding", "الإعدادات"],
  ["post", "/admin/providers", "provider", "المزودون"],
  ["post", "/admin/providers/:id", "providerState", "المزودون"],
  ["post", "/admin/payment-methods", "method", "طرق الدفع"],
  ["get", "/admin/payment-methods", "methodList", "طرق الدفع"],
  ["post", "/admin/payment-methods/:id", "methodState", "طرق الدفع"],
] as const;

export async function storefront(tx: StoreTx, id: string) {
  const [store] = (
    await tx.execute(sql`select name from stores where id=${id}`)
  ).rows;
  const [branding] = (
    await tx.execute(sql`select value from settings where key='shop_brand'`)
  ).rows;
  const [features] = (
    await tx.execute(sql`select buy,deposit from store_capabilities`)
  ).rows;
  return { name: store.name, branding: branding?.value, features };
}

export async function manageShop(
  tx: StoreTx,
  action: string,
  body: Record<string, unknown>,
  id: number,
) {
  const invalid = {
    status: 400,
    body: { error: "تحقق من الحقول والقيم المدخلة" },
  };
  const ok = (body: unknown) => ({ status: 200, body });
  const { active, price, category, code, accent } = body;
  const text = (x: unknown, n = 80) =>
    typeof x === "string" && x.trim().length <= n ? x.trim() : "";
  const name = text(body.name);
  const image = text(body.image, 500);
  if (image && !/^https:\/\/[^\s]+$/.test(image)) return invalid;
  if (action === "stock")
    return ok(
      (
        await tx.execute(
          sql`select id,name,image,category_id,available,final_unit_price,price_usd,params from products where source='manual' and provider_id is null order by id desc`,
        )
      ).rows,
    );
  if (action === "categoryList")
    return ok(
      (
        await tx.execute(
          sql`select id,name,image,active from categories order by id desc`,
        )
      ).rows,
    );
  if (action === "methodList")
    return ok(
      (
        await tx.execute(
          sql`select id,name,code,active from payment_methods where not requires_verification and code not in ('sham_cash_auto','binance_pay') order by id desc`,
        )
      ).rows,
    );
  if (
    [
      "methodState",
      "providerState",
      "updateProduct",
      "updateCategory",
    ].includes(action)
  ) {
    if (typeof active !== "boolean" || !Number.isSafeInteger(id) || id < 1)
      return invalid;
    const result = await tx.execute(
      action === "methodState"
        ? sql`update payment_methods set active=${active} where id=${id} and not requires_verification and code not in ('sham_cash_auto','binance_pay')`
        : action === "providerState"
          ? sql`update providers set active=${active} where id=${id}`
          : action === "updateCategory"
            ? sql`update categories set active=${active} where id=${id}`
            : sql`update products set available=${active} where id=${id} and source='manual' and provider_id is null`,
    );
    return result.rowCount ? ok({ success: true }) : { status: 404 };
  }
  if (!name) return invalid;
  switch (action) {
    case "branding":
      if (typeof accent !== "string" || !/^#[0-9a-f]{6}$/i.test(accent))
        return invalid;
      await tx.execute(
        sql`insert into settings(key,value) values('shop_brand',${JSON.stringify({ name, image, accent })}::jsonb) on conflict(store_id,key) do update set value=excluded.value`,
      );
      break;
    case "provider":
      await tx.execute(
        sql`insert into providers(name,active) values(${name},false)`,
      );
      break;
    case "category":
      await tx.execute(
        sql`insert into categories(name,image) values(${name},${image})`,
      );
      break;
    case "product": {
      if (
        typeof category !== "number" ||
        !Number.isSafeInteger(category) ||
        typeof price !== "string" ||
        !/^\d{1,8}(\.\d{1,8})?$/.test(price) ||
        Number(price) <= 0
      )
        return invalid;
      const param = text(body.param);
      const added =
        await tx.execute(sql`insert into products(name,image,category_id,price_usd,price_syp,final_unit_price,params)
 select ${name},${image},id,${price},0,${price},${JSON.stringify(param ? [param] : [])}::jsonb from categories where id=${category} and active`);
      if (!added.rowCount) return invalid;
      break;
    }
    case "method": {
      if (
        typeof code !== "string" ||
        !/^[a-z0-9-]{2,30}$/.test(code) ||
        !text(body.instructions, 500)
      )
        return invalid;
      const added = await tx.execute(
        sql`insert into payment_methods(name,code,instructions) values(${name},${code},${text(body.instructions, 500)}) on conflict do nothing`,
      );
      if (!added.rowCount) return { status: 409 };
      break;
    }
    default:
      return invalid;
  }
  return ok({ success: true });
}
