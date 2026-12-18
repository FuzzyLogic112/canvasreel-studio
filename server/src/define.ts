// 动作定义与运行时上下文接口。
//
// 这是独立版的「平台边界」：业务动作（actions.ts）只依赖这里声明的 Ctx 接口，
// 不依赖任何托管平台。存储、生成、后台任务、鉴权都由 server/src/index.ts +
// ctx.ts + adapters.ts 在本地实现，换平台时只需重新实现 Ctx。
import { z } from "zod";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "./schema";

export { z };

export interface ReferenceImage {
  dataBase64: string;
  mimeType: "image/jpeg" | "image/png";
  caption?: string;
}

export interface MediaJobRequest {
  kind: "video" | "audio";
  nodeId: number;
  jobId: number;
  title: string;
  /** 按连线角色组织好的完整生成要求（含参考图语义描述） */
  brief: string;
  /** 节点自身提示词（音频节点即要朗读的文案） */
  prompt: string;
  aspect: string;
  durationSeconds: number;
  style: string;
  variation: string;
}

/** Drizzle bun-sqlite 驱动没有 batch，这里补一个顺序执行的垫片（见 ctx.ts）。 */
export type Db = BunSQLiteDatabase<typeof schema> & {
  batch(statements: readonly unknown[]): Promise<unknown[]>;
};

export interface Ctx {
  slug: string;
  db<T = unknown>(): Db;
  blobs: {
    put(key: string, bytes: Uint8Array, opts: { contentType: string }): Promise<void>;
    getUrl(key: string): Promise<string>;
    delete(key: string): Promise<void>;
  };
  inference: {
    complete<S extends z.ZodTypeAny>(
      prompt: string,
      opts: { schema: S; system?: string; images?: ReferenceImage[] },
    ): Promise<z.infer<S>>;
  };
  tool: {
    generate_media(
      prompt: string,
      opts?: { orientation?: "landscape" | "portrait" | "square" },
    ): Promise<{ blobKey: string; contentType: string; url: string; bytes: number }>;
  };
  jobs: {
    /** 派发一个视频/音频生成任务；适配器未配置时同步返回 ok:false。 */
    enqueueMedia(
      req: MediaJobRequest,
    ): Promise<{ ok: true } | { ok: false; error: string }>;
  };
  invalidateQueries(): void;
}

export interface ActionDef<Req extends z.ZodTypeAny, Res extends z.ZodTypeAny> {
  description: string;
  request: Req;
  response: Res;
  handler: (ctx: Ctx, args: z.infer<Req>) => Promise<z.infer<Res>>;
}

export function defineAction<Req extends z.ZodTypeAny, Res extends z.ZodTypeAny>(
  def: ActionDef<Req, Res>,
): ActionDef<Req, Res> {
  return def;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ActionsModule = Record<string, ActionDef<any, any>>;
