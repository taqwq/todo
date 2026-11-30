import { Hono } from "hono";
import { api } from "./api.ts";
import type { AppEnv } from "./auth.ts";
import { mcp } from "./mcp.ts";

// API は /api の下だけ。画面（静的なファイル）は Workers Static Assets が配る（wrangler.jsonc の assets）。
const app = new Hono<AppEnv>();

/**
 * 別のサイトから起こされた要求は受け付けない（tochikanri と同じ）。
 * ブラウザは Sec-Fetch-Site を付ける。アプリの中の操作は same-origin、アドレス欄から開くと none。ショートカットは付けない。
 * 書き込みは Origin も確かめる。
 */
app.use("/api/*", async (c, next) => {
  const site = c.req.header("sec-fetch-site");
  if (site !== undefined && site !== "same-origin" && site !== "none") return c.json({ error: "cross_site" }, 403);
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    const origin = c.req.header("origin");
    if (origin !== undefined && origin !== new URL(c.req.url).origin) return c.json({ error: "cross_site" }, 403);
  }
  await next();
  c.res.headers.set("X-Frame-Options", "DENY");
  c.res.headers.set("Cache-Control", "no-store");
});

app.get("/api/health", (c) => c.json({ status: "ok" }));
app.route("/api", api);
app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));

// AI から使う口（src/worker/mcp.ts）
app.use("/mcp", async (c, next) => {
  await next();
  c.res.headers.set("Cache-Control", "no-store");
});
app.route("/mcp", mcp);

app.onError((err, c) => {
  console.error(JSON.stringify({ at: "api", path: new URL(c.req.url).pathname, error: err instanceof Error ? err.message : String(err) }));
  return c.json({ error: "internal" }, 500);
});

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
