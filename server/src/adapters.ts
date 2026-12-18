// 生成适配器：文本 / 图片 / 视频 / 音频四类生成能力的接口与示例实现。
//
// 设计原则：
// - 画布业务代码不直接调用任何模型厂商，只调用这里的接口；
// - 默认实现走 OpenAI 兼容 HTTP 接口（文本/图片/音频）与通用异步任务契约（视频），
//   在 .env 里填你自己的 Base URL / Key / 模型名即可；
// - 接入其他厂商（Runway、Kling、Sora、火山、MiniMax 等）时，照着接口写一个
//   新实现替换 adaptersFromEnv 的返回值即可，业务代码不用改。详见 docs/ADAPTERS.md。
//
// 重要限制（参考图语义注入）：当前生成通道没有像素级参考图入参。首帧/尾帧/角色/
// 风格参考图会先由文本（视觉）适配器解析成精确文字描述，再注入生成要求，因此
// 不保证像素级首帧锁定或角色长相完全一致；需要强一致性时请换用支持参考图入参
// 的视频模型，并在视频适配器里把参考图一并传给厂商 API。

import type { MediaJobRequest, ReferenceImage } from "./define";

export interface TextAdapter {
  readonly configured: boolean;
  complete(prompt: string, opts?: { system?: string; images?: ReferenceImage[] }): Promise<string>;
}

export interface ImageAdapter {
  readonly configured: boolean;
  generate(
    prompt: string,
    opts?: { orientation?: "landscape" | "portrait" | "square" },
  ): Promise<{ bytes: Uint8Array; contentType: string }>;
}

export interface VideoAdapter {
  readonly configured: boolean;
  generate(req: MediaJobRequest): Promise<{ bytes: Uint8Array; contentType: string }>;
}

export interface AudioAdapter {
  readonly configured: boolean;
  generate(req: MediaJobRequest): Promise<{ bytes: Uint8Array; contentType: string }>;
}

export interface Adapters {
  text: TextAdapter;
  image: ImageAdapter;
  video: VideoAdapter;
  audio: AudioAdapter;
}

function notConfigured(kind: string, vars: string): Error {
  return new Error(`未配置${kind}生成适配器：请在 .env 设置 ${vars}（见 .env.example 与 docs/ADAPTERS.md）`);
}

async function fetchOrThrow(url: string, init: RequestInit, kind: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    throw new Error(`${kind}生成请求失败：${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`${kind}生成接口返回 ${res.status}${body ? `：${body}` : ""}`);
  }
  return res;
}

function base64ToBytes(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/** 文本：OpenAI 兼容 /chat/completions（支持视觉输入时可解析参考图）。 */
export function openAiCompatibleText(env: Record<string, string | undefined>): TextAdapter {
  const base = (env.TEXT_API_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const key = env.TEXT_API_KEY || "";
  const model = env.TEXT_MODEL || "";
  return {
    configured: !!(key && model),
    async complete(prompt, opts) {
      if (!key || !model) throw notConfigured("文本", "TEXT_API_KEY 与 TEXT_MODEL");
      const content: unknown[] = [{ type: "text", text: prompt }];
      for (const img of opts?.images ?? []) {
        content.push({
          type: "image_url",
          image_url: { url: `data:${img.mimeType};base64,${img.dataBase64}` },
        });
      }
      const messages: unknown[] = [];
      if (opts?.system) messages.push({ role: "system", content: opts.system });
      messages.push({ role: "user", content: opts?.images?.length ? content : prompt });
      const res = await fetchOrThrow(`${base}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, messages, temperature: 0.7 }),
      }, "文本");
      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      const text = data.choices?.[0]?.message?.content?.trim();
      if (!text) throw new Error("文本生成接口未返回内容");
      return text;
    },
  };
}

/** 图片：OpenAI 兼容 /images/generations（b64_json 或 URL 均可）。 */
export function openAiCompatibleImage(env: Record<string, string | undefined>): ImageAdapter {
  const base = (env.IMAGE_API_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const key = env.IMAGE_API_KEY || "";
  const model = env.IMAGE_MODEL || "";
  return {
    configured: !!(key && model),
    async generate(prompt, opts) {
      if (!key || !model) throw notConfigured("图片", "IMAGE_API_KEY 与 IMAGE_MODEL");
      const size = opts?.orientation === "portrait"
        ? "1024x1536"
        : opts?.orientation === "square"
          ? "1024x1024"
          : "1536x1024";
      const res = await fetchOrThrow(`${base}/images/generations`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, prompt, size, n: 1, response_format: "b64_json" }),
      }, "图片");
      const data = (await res.json()) as {
        data?: { b64_json?: string; url?: string }[];
      };
      const first = data.data?.[0];
      if (first?.b64_json) return { bytes: base64ToBytes(first.b64_json), contentType: "image/png" };
      if (first?.url) {
        const img = await fetchOrThrow(first.url, {}, "图片下载");
        return {
          bytes: new Uint8Array(await img.arrayBuffer()),
          contentType: img.headers.get("content-type") || "image/png",
        };
      }
      throw new Error("图片生成接口未返回图片");
    },
  };
}

/** 音频：OpenAI 兼容 /audio/speech（TTS）。节点提示词即朗读文案。 */
export function openAiCompatibleAudio(env: Record<string, string | undefined>): AudioAdapter {
  const base = (env.AUDIO_API_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const key = env.AUDIO_API_KEY || "";
  const model = env.AUDIO_MODEL || "";
  const voice = env.AUDIO_VOICE || "alloy";
  return {
    configured: !!(key && model),
    async generate(req) {
      if (!key || !model) throw notConfigured("音频", "AUDIO_API_KEY 与 AUDIO_MODEL");
      const text = (req.prompt || req.brief).trim();
      if (!text) throw new Error("音频节点没有要朗读的文案");
      const res = await fetchOrThrow(`${base}/audio/speech`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, voice, input: text, response_format: "mp3" }),
      }, "音频");
      return {
        bytes: new Uint8Array(await res.arrayBuffer()),
        contentType: res.headers.get("content-type") || "audio/mpeg",
      };
    },
  };
}

function pickVideoUrl(data: Record<string, unknown>): string | null {
  for (const k of ["video_url", "url", "output_url", "download_url"]) {
    if (typeof data[k] === "string" && data[k]) return data[k] as string;
  }
  const output = data.output as Record<string, unknown> | undefined;
  if (output) return pickVideoUrl(output);
  const dataField = data.data as Record<string, unknown> | undefined;
  if (dataField && dataField !== data) return pickVideoUrl(dataField);
  return null;
}

/**
 * 视频：通用异步任务契约（示例实现）。
 * POST {VIDEO_API_URL}  body: { model, prompt, aspect_ratio, duration }
 *   -> 直接返回 { video_url }，或返回 { id } / { task_id } 进入轮询
 * GET  {VIDEO_API_URL}/{id}
 *   -> { status: "succeeded"|"completed"|"done", video_url } 或 { status: "failed", error }
 * 各厂商真实 API 字段不同，按 docs/ADAPTERS.md 改这一处即可。
 */
export function genericAsyncVideo(env: Record<string, string | undefined>): VideoAdapter {
  const url = (env.VIDEO_API_URL || "").replace(/\/$/, "");
  const key = env.VIDEO_API_KEY || "";
  const model = env.VIDEO_MODEL || "";
  const timeoutSeconds = Number(env.VIDEO_TIMEOUT_SECONDS || 600) || 600;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (key) headers.authorization = `Bearer ${key}`;
  return {
    configured: !!url,
    async generate(req) {
      if (!url) throw notConfigured("视频", "VIDEO_API_URL（及按厂商需要 VIDEO_API_KEY / VIDEO_MODEL）");
      const prompt = [req.brief, req.variation].filter(Boolean).join("\n");
      const created = await fetchOrThrow(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: model || undefined,
          prompt,
          aspect_ratio: req.aspect,
          duration: req.durationSeconds,
        }),
      }, "视频");
      let data = (await created.json()) as Record<string, unknown>;
      let videoUrl = pickVideoUrl(data);
      const taskId = (data.id ?? data.task_id) as string | undefined;
      const deadline = Date.now() + timeoutSeconds * 1000;
      while (!videoUrl && taskId) {
        if (Date.now() > deadline) throw new Error(`视频生成超时（${timeoutSeconds} 秒），请稍后重试或调大 VIDEO_TIMEOUT_SECONDS`);
        await new Promise((r) => setTimeout(r, 5000));
        const polled = await fetchOrThrow(`${url}/${encodeURIComponent(taskId)}`, { headers }, "视频");
        data = (await polled.json()) as Record<string, unknown>;
        const status = String(data.status ?? "").toLowerCase();
        if (["failed", "error", "cancelled", "canceled"].includes(status)) {
          throw new Error(`视频生成失败：${String(data.error ?? status)}`);
        }
        videoUrl = pickVideoUrl(data);
      }
      if (!videoUrl) throw new Error("视频生成接口未返回视频地址（请按 docs/ADAPTERS.md 核对厂商返回字段）");
      const file = await fetchOrThrow(videoUrl, {}, "视频下载");
      return {
        bytes: new Uint8Array(await file.arrayBuffer()),
        contentType: file.headers.get("content-type") || "video/mp4",
      };
    },
  };
}

export function adaptersFromEnv(env: Record<string, string | undefined>): Adapters {
  return {
    text: openAiCompatibleText(env),
    image: openAiCompatibleImage(env),
    video: genericAsyncVideo(env),
    audio: openAiCompatibleAudio(env),
  };
}
