// 本地运行时上下文：SQLite（经 Drizzle）+ 文件目录媒体存储 + 生成适配器 + 后台任务。
// 业务动作只依赖 define.ts 的 Ctx 接口；这里是它在独立版中的实现。
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type { Adapters } from "./adapters";
import type { Ctx, Db, MediaJobRequest } from "./define";
import type * as schema from "./schema";

export interface GenerationResult {
  nodeId: number;
  jobId: number;
  status: "done" | "error";
  fileBase64?: string;
  mimeType?: string;
  error?: string;
}

function safeKeyPath(dataDir: string, key: string): string {
  if (key.includes("..") || key.startsWith("/") || key.includes("\\")) {
    throw new Error("非法媒体路径");
  }
  return join(dataDir, "blobs", key);
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/** 从模型回复里提取 JSON（容忍代码围栏与前后解释文字）。 */
function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = (fenced?.[1] ?? text).trim();
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.search(/[[{]/);
    const end = Math.max(candidate.lastIndexOf("}"), candidate.lastIndexOf("]"));
    if (start >= 0 && end > start) return JSON.parse(candidate.slice(start, end + 1));
    throw new Error("模型未返回可解析的 JSON");
  }
}

export function createCtx(opts: {
  db: BunSQLiteDatabase<typeof schema>;
  dataDir: string;
  adapters: Adapters;
  onGenerationResult: (r: GenerationResult) => Promise<unknown>;
}): Ctx {
  const { dataDir, adapters } = opts;
  // batch 垫片：顺序 await 每条语句。bun-sqlite 本身同步执行，
  // 顺序执行与批处理结果一致，仅失去跨语句原子性（单用户本地库可接受）。
  const rawDb = opts.db;
  const db = new Proxy(rawDb, {
    get(target, prop) {
      if (prop === "batch") {
        return async (statements: readonly unknown[]) => {
          const out: unknown[] = [];
          for (const stmt of statements) out.push(await stmt);
          return out;
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as Db;

  const blobs: Ctx["blobs"] = {
    async put(key, bytes, putOpts) {
      const path = safeKeyPath(dataDir, key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
      await writeFile(`${path}.meta.json`, JSON.stringify({ contentType: putOpts.contentType }));
    },
    async getUrl(key) {
      return `/media/${key.split("/").map(encodeURIComponent).join("/")}`;
    },
    async delete(key) {
      const path = safeKeyPath(dataDir, key);
      await rm(path, { force: true }).catch(() => undefined);
      await rm(`${path}.meta.json`, { force: true }).catch(() => undefined);
    },
  };

  return {
    slug: "standalone",
    db: () => db,
    blobs,
    inference: {
      async complete(prompt, completeOpts) {
        const shape = (completeOpts.schema as { shape?: Record<string, unknown> }).shape;
        const keys = shape ? Object.keys(shape) : [];
        const instruction = keys.length
          ? `\n\n只输出一个 JSON 对象，不要解释、不要代码围栏。JSON 必须包含这些键：${keys.join("、")}。`
          : "\n\n只输出 JSON，不要解释、不要代码围栏。";
        const text = await adapters.text.complete(prompt + instruction, {
          system: completeOpts.system,
          images: completeOpts.images,
        });
        let value: unknown;
        try {
          value = extractJson(text);
        } catch {
          // 模型直接给了正文：单字符串键的 schema 直接包装
          if (keys.length === 1) value = { [keys[0]!]: text.trim() };
          else throw new Error("文本模型未按要求返回 JSON，请换一个支持 JSON 输出的模型或重试");
        }
        if (Array.isArray(value) && keys.length === 1) value = { [keys[0]!]: value };
        return completeOpts.schema.parse(value);
      },
    },
    tool: {
      async generate_media(prompt, mediaOpts) {
        const media = await adapters.image.generate(prompt, mediaOpts);
        const key = `generated/${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        await blobs.put(key, media.bytes, { contentType: media.contentType });
        return {
          blobKey: key,
          contentType: media.contentType,
          url: await blobs.getUrl(key),
          bytes: media.bytes.byteLength,
        };
      },
    },
    jobs: {
      async enqueueMedia(req: MediaJobRequest) {
        const adapter = req.kind === "video" ? adapters.video : adapters.audio;
        if (!adapter.configured) {
          return {
            ok: false as const,
            error: req.kind === "video"
              ? "未配置视频生成适配器：请在 .env 设置 VIDEO_API_URL（见 docs/ADAPTERS.md）"
              : "未配置音频生成适配器：请在 .env 设置 AUDIO_API_KEY 与 AUDIO_MODEL（见 docs/ADAPTERS.md）",
          };
        }
        // 后台执行，完成后经 saveGenerationResult 回写节点（与托管版同一契约）。
        void (async () => {
          try {
            const media = await adapter.generate(req);
            await opts.onGenerationResult({
              nodeId: req.nodeId,
              jobId: req.jobId,
              status: "done",
              fileBase64: bytesToBase64(media.bytes),
              mimeType: media.contentType,
            });
          } catch (e) {
            await opts.onGenerationResult({
              nodeId: req.nodeId,
              jobId: req.jobId,
              status: "error",
              error: (e instanceof Error ? e.message : "生成失败").slice(0, 500),
            }).catch(() => undefined);
          }
        })();
        return { ok: true as const };
      },
    },
    invalidateQueries() {
      // 独立版无服务端推送：前端在有生成中节点时轮询刷新。
    },
  };
}
