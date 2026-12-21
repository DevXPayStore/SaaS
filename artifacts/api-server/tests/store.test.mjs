import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";

// Run only against a disposable PostgreSQL database with the store schema.
test("profile bans and per-user order totals", async (t) => {
  assert.ok(process.env.TEST_DATABASE_URL, "Set TEST_DATABASE_URL to a test database");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = randomUUID();
  process.env.ALLOW_UNVERIFIED_TELEGRAM_ID = "true";
  const { pool } = await import("@workspace/db");
  t.after(() => pool.end());
  const { generateUserToken } = await import("../src/lib/currentUser.ts");
  const app = express();
  app.use((await import("../src/routes/meta.ts")).default);
  app.use((await import("../src/routes/profile.ts")).default);
  app.use((await import("../src/routes/orders.ts")).default);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const get = (path, headers) => fetch("http://127.0.0.1:" + server.address().port + path, { headers });
  const key = randomUUID();
  const insert = async (sql, args) => (await pool.query(sql + " RETURNING id", args)).rows[0].id;
  try {
    for (const path of ["/public/auth-pages-config", "/public/contact-config"]) {
      const response = await get(path);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.success, true);
      assert.ok(body.config.styles || body.config.common?.styles);
    }
    const id = await insert("INSERT INTO users(username,telegram_id,display_id,banned) VALUES ($1,$1,$1,true)", [key]);
    const bearer = { authorization: "Bearer " + generateUserToken({ id, username: key, role: "user" }) };
    assert.equal((await get("/me", bearer)).status, 403);
    assert.equal((await get("/me", { "x-telegram-id": key })).status, 403);
    await pool.query("UPDATE users SET banned=false WHERE id=$1", [id]);
    assert.equal((await (await get("/me", bearer)).json()).displayId, key);
    const other = await insert("INSERT INTO users(username) VALUES ($1)", [key]);
    const category = await insert("INSERT INTO categories(name,image) VALUES ($1,'')", [key]);
    const product = await insert("INSERT INTO products(name,image,category_id,price_usd,price_syp) VALUES ($1,'',$2,1,1)", [key, category]);
    for (const [user, status] of [[id,"reject"],[id,"failed"],[id,"accept"],[other,"reject"]]) {
      await pool.query("INSERT INTO orders(order_number,user_id,product_id,quantity,total_usd,total_syp,status) VALUES ($1,$2,$3,1,1,1,$4)", [randomUUID(),user,product,status]);
    }
    const summary = await (await get("/orders/summary", bearer)).json();
    assert.equal(summary.rejectCount, 2);
    assert.equal(summary.totalCount, 3);
    assert.equal(summary.acceptCount, 1);
  } finally {
    server.close();
    await pool.query("DELETE FROM orders WHERE product_id IN (SELECT id FROM products WHERE name=$1)", [key]);
    await pool.query("DELETE FROM products WHERE name=$1", [key]);
    await pool.query("DELETE FROM categories WHERE name=$1", [key]);
    const { rows: [tables] } = await pool.query("SELECT to_regclass('wallet_entries') AS ledger");
    if (tables.ledger) {
      await pool.query("DELETE FROM wallet_entries WHERE kind='opening' AND user_id IN (SELECT id FROM users WHERE username=$1)", [key]);
    }
    await pool.query("DELETE FROM users WHERE username=$1", [key]);
  }
});

test("settings support JSONB and legacy text, ignoring malformed input", async () => {
  const { readObjectSetting } = await import("../src/lib/settings.ts");
  const setting = { common: { styles: { color: "#fff" } } };
  for (const value of [setting, JSON.stringify(setting)]) {
    assert.deepEqual(readObjectSetting(value), setting);
  }
  for (const invalid of [null, [], "[]", "{", "null", 42]) {
    assert.equal(readObjectSetting(invalid), undefined);
  }
});

test("skip Telegram delivery for web-only customers", async () => {
  const { notifyUserDepositPending } = await import("../src/lib/telegram.ts");
  assert.equal(await notifyUserDepositPending({
    telegramId: null, operationNumber: "100", amount: 1, currency: "USD",
  }), null);
});
