import bcrypt from "bcryptjs";
import { db, pool } from "@workspace/db";
import { sql } from "drizzle-orm";

const { PLATFORM_USERNAME: username, PLATFORM_PASSWORD: password } =
  process.env;
if (
  !process.env.DATABASE_URL ||
  !username ||
  !/^[a-zA-Z0-9_]{3,32}$/.test(username) ||
  !password ||
  password.length < 16 ||
  Buffer.byteLength(password) > 72
)
  throw Error(
    "Require DATABASE_URL, PLATFORM_USERNAME and PLATFORM_PASSWORD (16+ characters, max 72 bytes)",
  );
try {
  const hash = await bcrypt.hash(password, 12);
  await db.transaction(async (tx) => {
    await tx.execute(sql`lock table platform_admins in exclusive mode`);
    if ((await tx.execute(sql`select 1 from platform_admins limit 1`)).rowCount)
      throw Error("Platform already initialized");
    await tx.execute(sql`with owner as (insert into platform_admins(username,password_hash,active) values(${username},${hash},true) returning id)
insert into platform_audit(actor,action) select id,'bootstrap' from owner`);
  });
} finally {
  await pool.end();
}
