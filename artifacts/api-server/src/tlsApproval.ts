import express from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { validHost } from "./lib/domains.js";

// Reachable only from Caddy on the internal container network.
export function tlsApproval() {
  const app = express();
  app.disable("x-powered-by");
  app.get("/allow", async (req, res) => {
    const host = req.query.domain;
    if (typeof host !== "string" || !validHost(host))
      return res.sendStatus(403);
    if (host === process.env.PLATFORM_HOST) return res.sendStatus(204);
    const match = await db.execute(
      sql`select 1 from store_domains where host=${host} and verified_at<=now()`,
    );
    return res.sendStatus(match.rowCount ? 204 : 403);
  });
  return app;
}
