// 独立版入口：Bun HTTP 服务。
// - 静态托管 client/dist（画布前端）
// - POST /api/actions { action, args } 调用业务动作（请求/响应均经 Zod 校验）
// - GET /media/<key> 媒体文件（支持 Range，视频可拖动进度）
// - 数据：DATA_DIR/app.db（SQLite）+ DATA_DIR/blobs/（媒体文件）
// - 鉴权：APP_TOKEN 留空为本地免登录；设置后需 ?token= 首次写入 Cookie 或 Bearer 头。
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Actions } from "./actions";
import { adaptersFromEnv } from "./adapters";
import { createCtx, type GenerationResult } from "./ctx";
import type { ActionDef, Ctx } from "./define";
import { z } from "zod";
import * as schema from "./schema";

const root = join(import.meta.dir, "..", "..");
const dataDir = process.env.DATA_DIR || join(root, "data");
const port = Number(process.env.PORT || 3000);
const appToken = process.env.APP_TOKEN || "";

mkdirSync(join(dataDir, "blobs"), { recursive: true });
const sqlite = new Database(join(dataDir, "app.db"));
sqlite.exec("PRAGMA journal_mode = WAL;");
sqlite.exec(
  "CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)",
);
const applied = new Set(
  (sqlite.query("SELECT name FROM _migrations").all() as { name: string }[]).map((r) => r.name),
);
const migrationDir = join(root, "drizzle");
for (const file of readdirSync(migrationDir).filter((f) => f.endsWith(".sql")).sort()) {
  if (applied.has(file)) continue;
  const sql = readFileSync(join(migrationDir, file), "utf8");
  sqlite.exec("BEGIN");
  try {
    for (const stmt of sql.split("--> statement-breakpoint")) {
      if (stmt.trim()) sqlite.exec(stmt);
    }
    sqlite.query("INSERT INTO _migrations (name, applied_at) VALUES (?, ?)").run(file, Date.now());
    sqlite.exec("COMMIT");
  } catch (e) {
    sqlite.exec("ROLLBACK");
    throw e;
  }
}

const db = drizzle(sqlite, { schema });
let ctx: Ctx;
ctx = createCtx({
  db,
  dataDir,
  adapters: adaptersFromEnv(process.env),
  onGenerationResult: (r: GenerationResult) =>
    Actions.saveGenerationResult.handler(ctx, r),
});

function authorized(req: Request): boolean {
  if (!appToken) return true;
  const auth = req.headers.get("authorization") || "";
  if (auth === `Bearer ${appToken}`) return true;
  const cookie = req.headers.get("cookie") || "";
  return cookie.split(";").some((c) => c.trim() === `app_token=${appToken}`);
}

const distDir = join(root, "client", "dist");

const server = Bun.serve({
  hostname: process.env.HOST || "127.0.0.1",
  port,
  maxRequestBodySize: 128 * 1024 * 1024,
  async fetch(req) {
    const url = new URL(req.url);

    if (appToken && url.searchParams.get("token") === appToken) {
      return new Response(null, {
        status: 302,
        headers: {
          location: "/",
          "set-cookie": `app_token=${appToken}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`,
        },
      });
    }
    if (!authorized(req)) {
      return Response.json({ error: "未授权：请用 ?token=你的令牌 打开一次，或检查 APP_TOKEN" }, { status: 401 });
    }

    if (url.pathname === "/api/actions" && req.method === "POST") {
      let body: { action?: string; args?: unknown };
      try {
        body = (await req.json()) as { action?: string; args?: unknown };
      } catch {
        return Response.json({ error: "请求不是合法 JSON" }, { status: 400 });
      }
      const def = (body.action ? Actions[body.action as keyof typeof Actions] : undefined) as
        | ActionDef<z.ZodTypeAny, z.ZodTypeAny>
        | undefined;
      if (!def || !Object.hasOwn(Actions, body.action!) || body.action === "saveGenerationResult") return Response.json({ error: `未知动作：${body.action ?? ""}` }, { status: 404 });
      try {
        const args = def.request.parse(body.args ?? {});
        const result = await def.handler(ctx, args);
        return Response.json(def.response.parse(result));
      } catch (e) {
        const message = e instanceof z.ZodError
          ? `参数校验失败：${e.issues[0]?.path.join(".") ?? ""} ${e.issues[0]?.message ?? ""}`.trim()
          : e instanceof Error ? e.message : "动作执行失败";
        return Response.json({ error: message }, { status: 400 });
      }
    }

    if (url.pathname.startsWith("/media/")) {
      const key = url.pathname.slice("/media/".length).split("/").map(decodeURIComponent).join("/");
      if (key.includes("..") || key.includes("\\")) return new Response("Bad Request", { status: 400 });
      const path = join(dataDir, "blobs", key);
      const file = Bun.file(path);
      if (!(await file.exists())) return new Response("Not Found", { status: 404 });
      let contentType = file.type || "application/octet-stream";
      try {
        const meta = JSON.parse(readFileSync(`${path}.meta.json`, "utf8")) as { contentType?: string };
        if (meta.contentType) contentType = meta.contentType;
      } catch { /* 无 sidecar 时用文件推断类型 */ }
      const range = req.headers.get("range");
      const match = range?.match(/bytes=(\d*)-(\d*)/);
      if (match) {
        const size = file.size;
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
        return new Response(file.slice(start, end + 1), {
          status: 206,
          headers: {
            "content-type": contentType,
            "content-range": `bytes ${start}-${end}/${size}`,
            "accept-ranges": "bytes",
          },
        });
      }
      return new Response(file, {
        headers: { "content-type": contentType, "accept-ranges": "bytes" },
      });
    }

    // 静态文件 + SPA 回退
    const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const staticPath = join(distDir, rel);
    if (!rel.includes("..") && existsSync(staticPath)) {
      return new Response(Bun.file(staticPath));
    }
    const indexPath = join(distDir, "index.html");
    if (existsSync(indexPath)) return new Response(Bun.file(indexPath));
    return new Response("前端尚未构建：先运行 bun run build:client", { status: 503 });
  },
});

console.log(`无限画布视频生成（独立版）已启动：http://localhost:${server.port}`);
console.log(`数据目录：${dataDir}${appToken ? "（已启用 APP_TOKEN 鉴权）" : "（免登录本地模式，公网部署请设置 APP_TOKEN）"}`);
