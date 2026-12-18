# CanvasReel Studio · 无限画布视频工作台

[English](README.en.md) · **[打开在线画布](https://fuzzylogic112.github.io/canvasreel-studio/)** · [播放 15 秒成片](https://fuzzylogic112.github.io/canvasreel-studio/film/paper-boat.mp4) · [下载案例素材](docs/CASE.md) · [更新记录](CHANGELOG.md)

在一张画布上连接脚本、关键帧、视频与配乐。比较同一镜头的不同版本，把选中的版本放进时间线，直接在浏览器中剪辑和合成。

[![可编辑的灯塔与纸船案例](docs/images/demo.png)](https://fuzzylogic112.github.io/canvasreel-studio/)

## 先剪一部 15 秒短片

[![灯塔与纸船 · 无声预览，点击播放有声 MP4](docs/images/film.gif)](https://fuzzylogic112.github.io/canvasreel-studio/film/paper-boat.mp4)

1. 打开画布，选中「镜头 02 · 夜航」，比较月夜与夕照两个版本。
2. 点击「时间线」修改剪辑，或保留三段各 5 秒的原始镜头。
3. 点击「合成」，混入《潮汐》配乐，开始合成并保持页面在前台。完成后下载成片。

**在线版**使用浏览器临时数据库，编辑、切换版本、上传和合成均可操作。生成按钮回放原创程序动画样本，无需 API Key。刷新后重置，离开前请下载成果。建议使用桌面 Chrome 或 Edge。

**自托管版**使用本地 SQLite 和文件目录。可以使用自己的媒体，无需密钥即可剪辑。生成需配置[模型适配器](docs/ADAPTERS.md)，按供应商计费。参考图默认转换为文字描述，不保证像素级锁定。

## 编辑细节

![节点与 takes 选片：镜头节点的版本历史、Active 与对比版本并排比较、输入来源与连线角色](docs/images/takes-compare.jpg)

*节点 / takes 选片：每次生成保留一版，Active 是下游实际使用的版本，可对比、收藏、分叉或以参数再生成。*

![时间线合成：视频、字幕、音轨多轨时间线，逐镜入出点、变速、音量、转场与字幕编辑](docs/images/timeline-compose.jpg)

*时间线与合成：多轨活链接，逐镜裁剪 / 变速 / 字幕 / 转场，改动后标「未合成」，一键在浏览器合成成片。*

## 功能

- **画布**：无限缩放平移、框选/Shift 多选、编组、便签/画框、对齐吸附、自动排布、小地图、
  命令面板（⌘K）、右键菜单、撤销/重做、命名检查点、颜色标记与过滤、旁路（bypass）节点。
- **节点与连线**：文本/图片/视频/音频四类节点，类型化彩色端口，只连兼容类型，拖线到空白处弹兼容节点；
  连线带角色且可改、防成环；上游换版或改词后下游自动标「已过期」。
- **生成**：整链拓扑运行（输入指纹缓存、运行预检、取消/失败就地恢复）、单节点 1–4 版批量生成、
  takes 历史对比/收藏/切换/分叉、参数快照与种子锁定、提示词润色、脚本拆分镜、四套工作流模板。
- **资产**：跨项目资产库与主体/角色资产包（多参考图 + 保留/可变说明），提示词内 @ 引用自动连线。
- **时间线与成片**：视频/字幕/音轨多轨、逐镜入出点/分割/变速/音量/字幕/转场、SRT 导出、
  浏览器实时合成 MP4/WebM（15/30/60 秒或自定义、横竖画幅与平台预设、封面帧）、成片存回画布。
- **项目**：项目画廊（封面/搜索/复制/归档/回收站）、工作流 JSON 与整包工程导入导出、自有子图模板。
- **存储**：本地 SQLite + 文件目录，数据全在你自己的机器上；可选访问令牌鉴权。

## 快速开始

需要 [Bun](https://bun.sh) 1.4.5（或用 Docker，见下）。

```bash
bun install --frozen-lockfile
cp .env.example .env   # 填入你自己的模型 API（可先留空，只用画布与合成）
bun run build          # 构建前端到 client/dist
bun run start          # 启动服务，打开 http://localhost:3000
```

Docker 一键启动：

```bash
cp .env.example .env   # 同上
docker compose up -d --build
# 打开 http://localhost:3000，数据在 ./data
```

首次打开是空白画布，可从模板载入「首尾帧镜头 / 角色一致性 / 脚本拆分镜 / 产品展示」，
或双击画布建节点开始。

## 配置生成适配器

在 `.env` 里按类型配置（详见 [docs/ADAPTERS.md](docs/ADAPTERS.md)）：

| 类型 | 接口形态 | 关键变量 |
| --- | --- | --- |
| 文本（扩写/润色/拆镜/参考图解析） | OpenAI 兼容 `/chat/completions` | `TEXT_API_BASE_URL` `TEXT_API_KEY` `TEXT_MODEL` |
| 图片 | OpenAI 兼容 `/images/generations` | `IMAGE_API_BASE_URL` `IMAGE_API_KEY` `IMAGE_MODEL` |
| 视频 | 通用异步任务：POST 创建、GET 轮询 | `VIDEO_API_URL` `VIDEO_API_KEY` `VIDEO_MODEL` |
| 音频（配音 TTS） | OpenAI 兼容 `/audio/speech` | `AUDIO_API_BASE_URL` `AUDIO_API_KEY` `AUDIO_MODEL` `AUDIO_VOICE` |

接入其他厂商时，照 `server/src/adapters.ts` 的接口写一个实现替换即可，业务代码不用改。

## 架构

```
client/src/App.tsx      画布前端（React + Tailwind，单文件应用）
client/src/compose.ts   成片合成引擎（Canvas + WebAudio + MediaRecorder，浏览器实时录制）
client/src/api.ts       前端 API 客户端（类型直连服务端动作定义）
server/src/actions.ts   业务动作（项目/节点/连线/takes/资产/检查点/生成派发…）
server/src/define.ts    动作定义与运行时上下文（Ctx）接口 —— 平台边界
server/src/ctx.ts       本地 Ctx 实现：SQLite + 文件存储 + 适配器 + 后台任务
server/src/adapters.ts  文本/图片/视频/音频生成适配器接口与示例实现
server/src/index.ts     Bun HTTP 服务：静态托管、/api/actions、/media、鉴权、迁移
server/src/schema.ts    Drizzle 数据表定义
drizzle/*.sql           数据库迁移（启动时自动按序应用）
data/                   运行时数据（app.db + blobs/ 媒体文件，已 gitignore）
```

前端与后端共用同一份动作类型定义：改 `actions.ts` 的签名，前端立刻报类型错误。
所有输入经 Zod 校验；媒体文件以 blobKey 引用存文件目录，数据库只存引用。

## 已知限制（请先读）

- **参考图是语义注入，不是像素级锁定**：当前生成通道没有像素级参考图入参。首帧/尾帧/角色/风格
  参考图会先由视觉模型解析成精确文字描述，再注入生成要求。主体与构图能大体保持，但不保证
  像素级首帧一致或长集里人物长相零漂移；靠多 takes 选片与固定设定压住。换用支持参考图入参的
  视频模型时，可在视频适配器里把参考图传给厂商 API 升级为像素级。
- **合成是浏览器实时录制**：30 秒成片约需 30 秒，合成期间保持页面在前台；推荐 Chrome / Edge
  （可导出 MP4，不支持时自动 WebM）。超大文件（>60MB）不存回画布，请直接下载。
- **单用户设计**：无多人协作、无账号体系；`APP_TOKEN` 只是单令牌门禁。公网部署务必设置令牌，
  并自行加 HTTPS 反向代理。
- **生成成本自负**：所有生成调用走你自己的 API Key，费用与配额由你与厂商结算；界面只显示
  预计调用次数与时长，不估算金额。
- **视频适配器是通用契约示例**：各厂商 API 字段不同，接入时需按 docs/ADAPTERS.md 对照调整。

## 代码许可与生成内容权利

- 本仓库**代码**以 MIT 许可证发布（见 [LICENSE](LICENSE)，Copyright (c) 2026 FuzzyLogic112）。
- 你用本工具**生成的内容**（图片/视频/音频/文本）权利归你与你所用模型厂商之间的协议决定，
  不受本代码许可证约束；商用前请确认所用模型的输出授权与当地法规（肖像、商标、音乐等）。
- 第三方依赖的许可证见 [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md)；
  产品结构参考说明见 [NOTICE](NOTICE)。

## 路线图

- 视频适配器示例扩充（主流厂商各一份可抄的接入实现）
- 参考图像素级入参（随支持参考图的视频模型接口普及）
- 服务端合成导出（ffmpeg）作为浏览器合成的可选替代
- 英文界面与更多适配器示例

## 参与贡献

见 [CONTRIBUTING.md](CONTRIBUTING.md)；安全问题见 [SECURITY.md](SECURITY.md)。
