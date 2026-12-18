// 前端 API 客户端：把 api.<动作>(参数) 转成 POST /api/actions。
// 类型直接来自 server/src/actions.ts，改动作签名时前端会同步报错。
import type { z } from "zod";
import type { Actions } from "../../server/src/actions";

type ActionsMap = typeof Actions;

export type Api = {
  [K in keyof ActionsMap]: (
    args: z.input<ActionsMap[K]["request"]>,
  ) => Promise<Awaited<ReturnType<ActionsMap[K]["handler"]>>>;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ApiResponse<T, K extends keyof T> = T[K] extends (...a: any[]) => any
  ? Awaited<ReturnType<T[K]>>
  : never;

async function call(action: string, args: unknown): Promise<unknown> {
  if (window.canvasDemo) return window.canvasDemo(action, args);
  const res = await fetch("/api/actions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, args: args ?? {} }),
  });
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new Error(data?.error || `请求失败（${res.status}）`);
  return data;
}

export const api = new Proxy(
  {},
  {
    get: (_target, prop: string) => (args: unknown) => call(prop, args),
  },
) as Api;

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export async function fileToBase64(
  file: File,
): Promise<{ dataBase64: string; mimeType: string }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { dataBase64: bytesToBase64(bytes), mimeType: file.type || "application/octet-stream" };
}
