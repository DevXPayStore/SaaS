import { logger } from "./lib/logger";

const mode = process.env.STORE_MODE;
if (
  mode &&
  !["platform", "commerce", "identity", "catalog", "single"].includes(mode)
)
  throw new Error("Unknown STORE_MODE");
const app =
  mode === "platform"
    ? await (await import("./platform.js")).createPlatform()
    : mode === "catalog" || mode === "identity" || mode === "commerce"
      ? await (
          await import("./tenantCatalog.js")
        ).createTenantCatalog(
          undefined,
          mode !== "catalog",
          mode === "commerce",
        )
      : (await import("./app.js")).default;

// Uncaught exception & rejection handlers to prevent sudden silent exits
process.on("uncaughtException", (err) => {
  console.error("💥 [Process] Uncaught Exception:", err);
});

process.on("unhandledRejection", (reason, promise) => {
  console.error(
    "💥 [Process] Unhandled Rejection at:",
    promise,
    "reason:",
    reason,
  );
});

if (process.env.BEHIND_PROXY === "1") app.set("trust proxy", 1);
if (mode === "commerce" && process.env.TLS_APPROVAL === "1") {
  const { tlsApproval } = await import("./tlsApproval.js");
  tlsApproval().listen(3001, process.env.BIND_ADDRESS ?? "0.0.0.0");
}
const port = Number(process.env.PORT ?? 3000);

app.listen(port, process.env.BIND_ADDRESS ?? "0.0.0.0", () => {
  logger.info({ port }, `Server listening on http://0.0.0.0:${port}`);
});
