import { client } from "./identity.mjs";
import assert from "node:assert/strict";

export async function checkCommerce(port, exec, ids, { signup, admin }, pool) {
  const call = client(port);
  await exec("UPDATE store_memberships SET permissions=$1 WHERE store_id=$2", [
    { الإيداعات: true, الطلبات: true },
    ids.beta,
  ]);
  const login = await call("alpha", "auth/login", signup);
  assert.equal(login.status, 200);
  const user = { authorization: "Bearer " + login.body.token };
  const owner = { cookie: (await call("alpha", "admin/login", admin)).cookie };
  const staff = { cookie: (await call("beta", "admin/login", admin)).cookie };
  const products = {};
  for (const slug of ["alpha", "beta"]) {
    const id = ids[slug];
    await exec(
      "INSERT INTO payment_methods(store_id,code,name) VALUES ($1,'cash',$2)",
      [id, slug],
    );
    await exec(
      "INSERT INTO vip_memberships(store_id,name,discount_fixed_amount) VALUES ($1,'VIP',$2)",
      [id, slug === "alpha" ? 1 : 2],
    );
    await exec(
      "INSERT INTO providers(store_id,name,api_key) VALUES ($1,$2,$3)",
      [id, slug, slug + "-fixture-key"],
    );
    const [product] = (
      await exec(
        `INSERT INTO products(store_id,category_id,name,image,price_usd,price_syp,provider_unit_price,store_profit_per_unit)
      SELECT store_id,id,'local','',5,0,3,2 FROM categories WHERE store_id=$1 RETURNING id`,
        [id],
      )
    ).rows;
    products[slug] = product.id;
  }
  assert.equal((await call("alpha", "wallet", null, user)).status, 200);
  assert.equal((await call("beta", "wallet", null, user)).status, 401);
  assert.equal(
    (await call("alpha", "payment-methods", null, user)).body[0].name,
    "alpha",
  );
  const providers = await call("alpha", "admin/providers", null, owner);
  assert.deepEqual(
    providers.body.map((p) => p.name),
    ["alpha"],
  );
  assert.equal(JSON.stringify(providers.body).includes("fixture-key"), false);
  await assert.rejects(pool.query("SELECT api_key FROM providers"), {
    code: "42501",
  });
  const root=client(port,true)
  assert.equal((await root("unknown","")).status,404)
  for(const path of ["","admin/","assets/shop.js","assets/shop.css"])assert.equal((await root("alpha",path)).status,200)
  assert.equal((await call("alpha","admin/branding",{name:"Alpha",accent:"#aabbcc"},owner)).status,200)
  assert.equal((await call("alpha","shop")).body.branding.name,"Alpha")
  assert.equal((await call("beta","shop")).body.branding,undefined)
  assert.equal((await call("beta","admin/categories",{name:"Denied"},staff)).status,403)
  assert.equal((await call("alpha","admin/categories",{name:"Games"},owner)).status,200)
  const category=(await call("alpha","admin/categories",null,owner)).body.find(c=>c.name==="Games")
  assert.equal((await call("alpha","admin/products",{name:"My pack",category:category.id,price:"7.45",param:"ID"},owner)).status,200)
  const stock=(await call("alpha","admin/stock",null,owner)).body
  const pack=stock.find(p=>p.name==="My pack")
  assert.ok(pack)
  assert.equal((await call("alpha","admin/products/"+pack.id,{active:false},owner)).status,200)
  assert.equal((await call("alpha","admin/payment-methods",{name:"Bank",code:"wire",instructions:"demo"},owner)).status,200)
  assert.equal((await call("alpha","admin/providers",{name:"Local"},owner)).status,200)
  const payment = {
    currency: "USD",
    method: "cash",
    transactionId: "fixture-1",
    amountUsd: "10.20",
  };
  // Synthetic paid period to check disabled capabilities before the wallet is touched.
  await exec("insert into rental_plans(code,title,price,days,grace,features) values ('limited','test',1,1,0,'')");
  await exec(`insert into rental_receipts(reference,store_id,actor,plan_code,terms,amount,starts_at,ends_at)
    select 'feature-check',$1,id,'limited','{"limits":{"buy":false,"deposit":false}}',1,now(),now()+interval '1 day' from platform_admins limit 1`,[ids.alpha]);
  assert.equal((await call("alpha","deposits",payment,user)).status,403);
  assert.equal((await call("alpha","orders",{productId:products.alpha},{...user,"Idempotency-Key":"blocked-request"})).status,403);
  await exec("delete from rental_receipts where reference='feature-check'");
  await exec("delete from rental_plans where code='limited'");
  const dep = await call("alpha", "deposits", payment, user);
  assert.equal(dep.status, 201);
  assert.equal((await call("alpha", "deposits", payment, user)).status, 409);
  const approve = "admin/deposits/" + dep.body.id + "/status";
  assert.equal(
    (await call("beta", approve, { status: "approved" }, staff)).status,
    404,
  );
  const race = (fn) => Promise.all(Array.from({ length: 5 }, fn));
  const approvals = await race(() =>
    call("alpha", approve, { status: "approved" }, owner),
  );
  assert.deepEqual(
    approvals.map((r) => r.status).sort(),
    [200, 409, 409, 409, 409],
  );
  const headers = { ...user, "Idempotency-Key": "buyer-request-1" };
  const buy = (productId) =>
    call("alpha", "orders", { productId, totalUsd: "0.01" }, headers);
  assert.equal((await buy(products.beta)).status, 404);
  const orders = await race(() => buy(products.alpha));
  assert.deepEqual(
    orders.map((r) => r.status).sort(),
    [200, 200, 200, 200, 201],
  );
  assert.equal(new Set(orders.map((r) => r.body.id)).size, 1);
  assert.equal(Number(orders[0].body.total_usd), 4);
  assert.equal(
    Number((await call("alpha", "wallet", null, user)).body.balance_usd),
    6.2,
  );
  const reject = "admin/orders/" + orders[0].body.id + "/status";
  assert.equal(
    (await call("beta", reject, { status: "reject" }, staff)).status,
    404,
  );
  const refunds = await race(() =>
    call("alpha", reject, { status: "reject" }, owner),
  );
  assert.deepEqual(
    refunds.map((r) => r.status).sort(),
    [200, 409, 409, 409, 409],
  );
  const wallet = (await call("alpha", "wallet", null, user)).body;
  assert.equal(Number(wallet.balance_usd), 10.2);
  assert.equal(wallet.entries.filter((e) => e.kind === "refund").length, 1);
  assert.equal(
    (await call("alpha", "notifications", null, user)).body.length,
    3,
  );
  assert.equal(
    (await call("beta", "admin/orders", null, staff)).body.length,
    0,
  );
  assert.equal(
    (
      await exec(
        "select * from wallet_entries where store_id=$1 and kind<>'opening'",
        [ids.beta],
      )
    ).rowCount,
    0,
  );
  await exec("INSERT INTO vip_memberships(store_id,name,level_order,required_amount,discount_fixed_amount) VALUES ($1,'Gold',2,4,2)",[ids.alpha]);
  const completed=await call("alpha","orders",{productId:products.alpha},{...headers,"Idempotency-Key":"buyer-accepted"});
  assert.equal(completed.status,201);
  const accepted=await call("alpha","admin/orders/"+completed.body.id+"/status",{status:"accept"},owner);
  assert.equal(accepted.status,200);
  assert.equal((await call("alpha","wallet",null,user)).body.vip_level,2);
  const second = await call(
    "alpha",
    "orders",
    { productId: products.alpha },
    { ...headers, "Idempotency-Key": "buyer-request-2" },
  );
  assert.equal(second.status, 201);
  assert.equal(Number(second.body.total_usd),3);
  const origin = "https://provider.example";
  const provider = (
    await exec(
      "UPDATE providers SET provider_type='mersal',api_url=$1 WHERE store_id=$2 RETURNING id",
      [origin, ids.alpha],
    )
  ).rows[0];
  await exec("UPDATE products SET provider_id=$1 WHERE id=$2", [
    provider.id,
    products.alpha,
  ]);
  await exec("UPDATE orders SET provider_order_id='ref1' WHERE id=$1", [
    second.body.id,
  ]);
  assert.equal(
    (
      await call(
        "alpha",
        "admin/orders/" + second.body.id + "/status",
        { status: "reject" },
        owner,
      )
    ).status,
    409,
  );
  return {
    storeId: ids.alpha,
    orderId: second.body.id,
    providerId: provider.id,
    origin,
  };
}
