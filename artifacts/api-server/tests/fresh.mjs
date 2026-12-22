// Local isolated acceptance database only. These requests write synthetic data.
import { client } from "./identity.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
if (
  process.env.MAIN_HOST !== "main.example" ||
  process.env.PLATFORM_HOST !== "panel.example"
)
  throw Error("Local test hostnames required");
const tag = randomUUID().slice(0, 8);
const api = client(3211),
  panel = client(3212);
const origin = "https://main.example",
  panelOrigin = "https://panel.example";
const check = (r, status = 200) => {
  assert.equal(r.status, status, r.body?.error);
  return r;
};
const manager = check(
  await panel(
    "panel",
    "login",
    { username: "owner", password: process.env.PLATFORM_PASSWORD },
    { origin: panelOrigin },
  ),
  204,
);
const manage = (action, d = {}) =>
  panel(
    "panel",
    "manage",
    { action, ...d },
    { origin: panelOrigin, cookie: manager.cookie },
  );
const merchant = check(
  await api(
    "main",
    "admin/login",
    { username: "merchant", password: process.env.MERCHANT_PASSWORD },
    { origin },
  ),
);
const admin = (path, data) =>
  api("main", "admin/" + path, data, { origin, cookie: merchant.cookie });
check(await admin("branding", { name: "Demo", accent: "#deb775" }));
check(await admin("categories", { name: tag }));
const category = check(await admin("categories")).body.find(
  (c) => c.name === tag,
);
check(
  await admin("products", { name: tag, price: "4.50", category: category.id }),
);
const product = check(await api("main", "products")).body.find(
  (p) => p.name === tag,
);
assert.equal(product.priceUsd, 4.5);
check(
  await admin("payment-methods", {
    name: "Demo transfer",
    code: tag,
    instructions: "test only",
  }),
);
const member = check(
  await api(
    "main",
    "auth/register",
    { username: tag, email: tag + "@example.org", password: randomUUID() },
    { origin },
  ),
  201,
);
const customer = (path, data, headers) =>
  api("main", path, data, { cookie: member.cookie, origin, ...headers });
check(await customer("me"));
const dep = check(
  await customer("deposits", {
    currency: "USD",
    transactionId: tag,
    method: tag,
    amountUsd: "20",
  }),
  201,
);
check(
  await admin("deposits/" + dep.body.id + "/status", { status: "approved" }),
);
const key = { "Idempotency-Key": randomUUID() };
const buy = () =>
  customer(
    "orders",
    { productId: Number(product.id), quantity: 1, expectedPrice: 4.5 },
    key,
  );
const order = check(await buy(), 201);
check(await buy());
assert.equal(Number(check(await customer("wallet")).body.balance_usd), 15.5);
check(await admin("orders/" + order.body.id + "/status", { status: "reject" }));
assert.equal(Number(check(await customer("wallet")).body.balance_usd), 20);
check(
  await manage("plan", {
    code: tag,
    title: "Trial",
    features: "",
    price: "1.00",
    days: 1,
    grace: 0,
    limits: { staff: 1 },
  }),
  204,
);
for (const slug of ["a" + tag, "b" + tag]) {
  check(
    await manage("create", {
      slug,
      name: slug,
      username: "shop",
      password: randomUUID(),
    }),
    204,
  );
  check(
    await manage("renew", { slug, code: tag, revision: 1, reference: slug }),
    204,
  );
  check(await api(slug + ".shops", "me", null, { cookie: member.cookie }), 401);
  assert.equal(check(await api(slug + ".shops", "products")).body.length, 0);
}
check(await customer("auth/logout", {}));
check(await customer("me"), 401);
check(await manage("logout"), 204);
console.log(
  "PASS fresh checkout, replay, refund, merchant, platform and two isolated rentals",
);
