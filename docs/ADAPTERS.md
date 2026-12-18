# 生成适配器接入说明（canvasreel-studio）

画布业务代码（`server/src/actions.ts`）不直接调用任何模型厂商。
四类生成能力定义在 `server/src/adapters.ts` 的接口里，默认实现走
OpenAI 兼容 HTTP 接口（文本/图片/音频）与通用异步任务契约（视频）。
换厂商 = 换实现，业务代码不动。

## 接口一览

```ts
interface TextAdapter  { configured: boolean; complete(prompt, opts?): Promise<string> }
interface ImageAdapter { configured: boolean; generate(prompt, opts?): Promise<{bytes, contentType}> }
interface VideoAdapter { configured: boolean; generate(req: MediaJobRequest): Promise<{bytes, contentType}> }
interface AudioAdapter { configured: boolean; generate(req: MediaJobRequest): Promise<{bytes, contentType}> }
```

`MediaJobRequest` 含：`brief`（按连线角色组织好的完整生成要求，含参考图语义描述）、
`prompt`（节点自身提示词，音频即朗读文案）、`aspect`、`durationSeconds`、`style`、`variation`。
未配置时 `configured=false`，界面会明确报错提示去 .env 配置，不会假装生成。

## 文本（扩写 / 润色 / 脚本拆镜 / 参考图解析）

- 契约：`POST {TEXT_API_BASE_URL}/chat/completions`，Bearer 鉴权，OpenAI 消息格式。
- 参考图解析会带 `image_url`（data URL）内容块，需要**支持视觉输入**的模型；
  不支持视觉时解析会失败并降级为按标题与提示词理解（节点仍可生成）。
- 结构化输出：服务端在提示词后追加「只输出 JSON + 键名清单」，再用 Zod 校验；
  模型直接回正文时，单字符串键的场景会自动包装。建议选 JSON 服从性好的模型。
- 兼容示例：OpenAI、DeepSeek（`https://api.deepseek.com/v1`）、本地 Ollama / LM Studio
  的 OpenAI 兼容端点（Key 任意填，模型名填本地模型）。

## 图片

- 契约：`POST {IMAGE_API_BASE_URL}/images/generations`，`{model, prompt, size, n:1, response_format:"b64_json"}`。
- 尺寸按节点画幅映射：横 1536x1024 / 竖 1024x1536 / 方 1024x1024；
  厂商尺寸规格不同时改 `openAiCompatibleImage` 里的映射。
- 返回 `b64_json` 或 `url` 均可（URL 会被下载存入本地媒体目录）。

## 音频（配音 TTS）

- 契约：`POST {AUDIO_API_BASE_URL}/audio/speech`，`{model, voice, input, response_format:"mp3"}`，
  返回音频字节。`input` 为音频节点的提示词文案，`voice` 由 `AUDIO_VOICE` 指定。
- 需要克隆音色/情感控制的厂商，照接口重写 `generate`，把 `req.style`（音色/语气要求）映射过去。

## 视频（通用异步任务契约）

默认实现假设厂商提供「创建任务 + 轮询」形态：

```
POST {VIDEO_API_URL}
Authorization: Bearer {VIDEO_API_KEY}
{ "model": "...", "prompt": "...", "aspect_ratio": "16:9", "duration": 5 }

-> 直接完成：{ "video_url": "https://.../x.mp4" }
-> 或异步：  { "id": "task_123" }（也认 task_id）

GET {VIDEO_API_URL}/{id}
-> { "status": "succeeded", "video_url": "https://.../x.mp4" }
-> { "status": "failed", "error": "..." }
```

- 状态词认 `succeeded/completed/done`（成功以拿到 URL 为准）与
  `failed/error/cancelled`；视频地址认 `video_url/url/output_url/download_url`
  （含嵌套在 `output` / `data` 里）。轮询间隔 5 秒，超时 `VIDEO_TIMEOUT_SECONDS`（默认 600）。
- 真实厂商（Runway、Kling、Sora、火山引擎、MiniMax 等）字段各不相同：
  复制 `genericAsyncVideo` 改请求体与字段提取即可，接口不变。
  若厂商是同步返回或 webhook 回调，在 `generate` 内部等到拿到文件字节再返回。

## 参考图与一致性（重要限制）

首帧/尾帧/角色/风格连线目前走**语义注入**：参考图先由文本（视觉）适配器解析成
精确描述（主体外观、服装、构图、光线色调），再拼进 `brief` 交给图片/视频适配器。
这不是像素级首帧锁定，长集人物长相可能漂移。

若你接入的视频模型支持参考图入参（首帧图、角色参考图等），可以在自己的
`VideoAdapter.generate` 里把参考图一并传给厂商 API 升级为像素级——
参考图的 blobKey 在节点与连线数据里（`edges.role` + 上游节点 `blobKey`），
媒体文件在 `DATA_DIR/blobs/`。这是当前最值得贡献的方向之一。

## 费用与配额

所有调用走你自己的 API Key。整链运行前界面会列预计调用次数与时长，
但不估算金额（各厂商计价不同）。批量生成（count>1）会按版数多次调用，
注意配额与限流；失败版本会单独标错，已完成版本保留。
