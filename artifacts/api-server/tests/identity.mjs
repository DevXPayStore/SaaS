import assert from "node:assert/strict";
import { request } from "node:http";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";

export function client(port, root = false, localAddress = undefined) {
  const call = (slug, path, body, headers = {}) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          localAddress,
          port,
          path: (root ? "/" : "/api/") + path,
          method: body ? "POST" : "GET",
          headers: {
            host: slug + ".example",
            "content-type": "application/json",
            ...headers,
          },
        },
        (res) => {
          let text = "";
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              cookie: res.headers["set-cookie"]?.[0]?.split(";")[0],
              body: res.headers["content-type"]?.includes("application/json")
                ? JSON.parse(text)
                : null,
            }),
          );
        },
      );
      req.on("error", reject);
      req.end(body && JSON.stringify(body));
    });
  return call;
}

export async function checkIdentities(port, exec, ids) {
  const call = client(port);
  const password = randomUUID();
  const signup = {
    username: "buyer",
    email: "buyer@example.invalid",
    password,
  };
  for (const slug of ["alpha", "beta"]) {
    assert.equal((await call(slug, "auth/register", signup)).status, 201);
  }
  assert.equal((await call("alpha", "auth/register", signup)).status, 409);
  assert.equal(
    (
      await call("alpha", "auth/register", {
        ...signup,
        email: "other@example.invalid",
      })
    ).status,
    409,
  );
  assert.equal((await call("unknown", "auth/login", signup)).status, 404);
  const login = await call("alpha", "auth/login", {
    login: signup.email,
    password,
  });
  assert.equal(login.status, 200);
  const auth = { authorization: "Bearer " + login.body.token };
  assert.equal(
    (await call("alpha", "me", null, auth)).body.id,
    login.body.user.id,
  );
  assert.equal((await call("beta", "me", null, auth)).status, 401);
  assert.equal((await call("alpha", "admin/me", null, auth)).status, 401);
  assert.equal((await call("alpha", "auth/logout", {}, auth)).status, 200);
  assert.equal((await call("alpha", "me", null, auth)).status, 401);
  const again = await call("alpha", "auth/login", signup);
  await exec("UPDATE users SET banned=true WHERE id=$1", [login.body.user.id]);
  assert.equal(
    (await call("alpha", "me", null, { cookie: again.cookie })).status,
    401,
  );
  await exec("UPDATE users SET banned=false WHERE id=$1", [login.body.user.id]);
  assert.equal(
    (await call("alpha", "me", null, { cookie: again.cookie })).status,
    401,
  );

  const hash = await bcrypt.hash(password, 10);
  const admin = { username: "manager", password };
  await exec(
    "INSERT INTO platform_admins(username,password_hash,active) VALUES ('manager',$1,true)",
    [hash],
  );
  assert.equal((await call("alpha", "admin/login", admin)).status, 401);
  for (const [slug, role] of [
    ["alpha", "owner"],
    ["beta", "staff"],
  ]) {
    const {
      rows: [row],
    } = await exec(
      `INSERT INTO admins(store_id,username,password,full_name,role)
      VALUES ($1,'manager',$2,'Test','super_admin') RETURNING id`,
      [ids[slug], hash],
    );
    assert.equal((await call(slug, "admin/login", admin)).status, 401);
    await exec(
      "INSERT INTO store_memberships(store_id,admin_id,role,active) VALUES ($1,$2,$3,true)",
      [ids[slug], row.id, role],
    );
  }
  const owner = await call("alpha", "admin/login", admin);
  assert.equal(owner.body.role, "owner");
  assert.equal(
    (await call("alpha", "admin/team", null, { cookie: owner.cookie })).body
      .length,
    1,
  );
  assert.equal(
    (await call("beta", "admin/me", null, { cookie: owner.cookie })).status,
    401,
  );
  assert.equal(
    (
      await call("alpha", "me", null, {
        authorization: "Bearer " + owner.cookie.split("=")[1],
      })
    ).status,
    401,
  );
  const staff = await call("beta", "admin/login", admin);
  assert.equal(staff.body.role, "staff");
  const asStaff = { cookie: staff.cookie };
  assert.equal((await call("beta", "admin/team", null, asStaff)).status, 403);
  assert.equal(
    (await call("beta", "admin/customers", null, asStaff)).status,
    403,
  );
  await exec("UPDATE store_memberships SET permissions=$1 WHERE store_id=$2", [
    { المستخدمون: true },
    ids.beta,
  ]);
  const customers = await call("beta", "admin/customers", null, asStaff);
  assert.equal(customers.status, 200);
  assert.equal(
    customers.body.some((u) => String(u.id) === login.body.user.id),
    false,
  );
  await exec(
    "UPDATE store_memberships SET permissions='{}' WHERE store_id=$1",
    [ids.beta],
  );
  assert.equal(
    (await call("beta", "admin/customers", null, asStaff)).status,
    403,
  );
  await exec("UPDATE store_memberships SET active=false WHERE store_id=$1", [
    ids.beta,
  ]);
  assert.equal((await call("beta", "admin/me", null, asStaff)).status, 401);
  await exec("UPDATE store_memberships SET active=true WHERE store_id=$1", [
    ids.beta,
  ]);
  assert.equal((await call("beta", "admin/me", null, asStaff)).status, 401);
  assert.equal(
    (await call("alpha", "admin/logout", {}, { cookie: owner.cookie })).status,
    200,
  );
  assert.equal(
    (await call("alpha", "admin/me", null, { cookie: owner.cookie })).status,
    401,
  );
  return { password, signup, admin };
}
