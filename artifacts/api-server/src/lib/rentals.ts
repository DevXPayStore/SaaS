import { sql } from "drizzle-orm";
import type { StoreTx } from "./storeContext.js";

export async function billingOverview(tx: StoreTx) {
  return {
    monthly: (
      await tx.execute(sql`
      with calendar as (
        select date_trunc('month', now() at time zone 'UTC') - n * interval '1 month' as start
        from generate_series(0,5) as n
      )
      select to_char(c.start,'YYYY-MM') as month,coalesce(sum(r.amount),0.00) as total
      from calendar c left join rental_receipts r
      on r.received_at >= (c.start at time zone 'UTC')
      and r.received_at < ((c.start + interval '1 month') at time zone 'UTC')
      group by c.start order by c.start
    `)
    ).rows,
    plans: (await tx.execute(sql`select * from rental_plans order by code`))
      .rows,
    revenue: (
      await tx.execute(
        sql`select coalesce(sum(amount),0.00) as total from rental_receipts`,
      )
    ).rows[0].total,
    receipts: (
      await tx.execute(
        sql`select reference,slug,r.plan_code,amount,received_at from rental_receipts r join stores s on s.id=r.store_id order by received_at desc limit 30`,
      )
    ).rows,
    stores: (
      await tx.execute(sql`select limits,usage,slug,name,status,is_primary,plan_code,paid_until,access_until,
case when is_primary then 'exempt' when access_until is null then 'legacy'
when paid_until is null then 'pending' when access_until<=now() then 'expired'
when paid_until<=now() then 'grace' else 'paid' end as billing
from stores join rental_usage u on u.store_id=stores.id order by is_primary desc,slug`)
    ).rows,
  };
}

export async function bill(
  tx: StoreTx,
  actor: unknown,
  body: Record<string, unknown>,
) {
  const {
    action,
    code,
    title,
    price,
    days,
    grace,
    features,
    slug,
    reference,
    revision,
  } = body;
  if (
    revision !== undefined &&
    typeof revision !== "string" &&
    typeof revision !== "number"
  )
    return 400;
  if (typeof code !== "string" || !/^[a-z0-9-]{2,32}$/.test(code)) return 400;
  if (action === "plan") {
    const limits = body.limits === undefined ? {} : body.limits;
    if (
      limits === null ||
      typeof limits !== "object" ||
      Array.isArray(limits) ||
      Object.entries(limits).some(([k, v]) =>
        ["buy", "deposit"].includes(k)
          ? typeof v !== "boolean"
          : !["products", "providers", "staff", "domains"].includes(k) ||
            !Number.isSafeInteger(v) ||
            v < 0 ||
            v > 1000000,
      )
    )
      return 400;
    if (
      typeof title !== "string" ||
      !title.trim() ||
      title.length > 60 ||
      typeof features !== "string" ||
      features.length > 600 ||
      typeof price !== "string" ||
      !/^\d{1,10}(\.\d{1,2})?$/.test(price) ||
      Number(price) <= 0 ||
      typeof days !== "number" ||
      !Number.isInteger(days) ||
      days < 1 ||
      days > 3660 ||
      typeof grace !== "number" ||
      !Number.isInteger(grace) ||
      grace < 0 ||
      grace > 90
    )
      return 400;
    const saved =
      await tx.execute(sql`insert into rental_plans(code,title,price,days,grace,features,limits)
values(${code},${title.trim()},${price},${days},${grace},${features},${JSON.stringify(limits)}::jsonb)
on conflict(code) do update set title=excluded.title,price=excluded.price,days=excluded.days,
grace=excluded.grace,features=excluded.features,limits=excluded.limits,revision=rental_plans.revision+1
where rental_plans.revision::text=${String(revision)}`);
    return saved.rowCount ? null : 409;
  }
  if (
    typeof slug !== "string" ||
    typeof reference !== "string" ||
    !/^[A-Za-z0-9._-]{4,100}$/.test(reference)
  )
    return 400;
  const store = (
    await tx.execute(
      sql`select id from stores where slug=${slug} and not is_primary for update`,
    )
  ).rows[0];
  if (!store) return 409;
  // Serialize renewals per store. The unique receipt gates both the extension and audit.
  const applied = await tx.execute(sql`with receipt as (
insert into rental_receipts(reference,store_id,actor,plan_code,terms,amount,starts_at,ends_at)
select ${reference.toLowerCase()},s.id,${actor},p.code,to_jsonb(p),p.price,
greatest(now(),s.paid_until),greatest(now(),s.paid_until)+p.days*interval '24 hours'
from stores s join rental_plans p on p.code=${code}
where s.id=${store.id} and p.revision::text=${String(revision)}
and (s.paid_until is null or s.paid_until<=now() or s.plan_code=p.code)
on conflict do nothing returning *)
update stores s set plan_code=r.plan_code,paid_until=r.ends_at,
access_until=r.ends_at+(r.terms->>'grace')::int*interval '24 hours'
from receipt r where s.id=r.store_id`);
  return applied.rowCount ? store.id : 409;
}
