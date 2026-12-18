# 开源准备审计报告

本报告记录把托管版抽离为独立开源版时的清理与核查结果。
结论先行：包内**无用户项目数据、无真实生成媒体、无真实密钥、无个人标识**；
README 三张界面截图（`docs/images/`）为虚构示例项目「灯塔与纸船」的真实界面，
画面素材为程序化插画；GitHub About 简介与 topics 已预备在 `docs/GITHUB-ABOUT.md`；
依赖许可证全部与 MIT 分发兼容；仓库名已定为 `canvasreel-studio`，
许可证已选定 MIT，版权持有人 FuzzyLogic112；尚未发布到任何公共仓库
（先不发布），发布时机由项目所有者决定（见文末状态）。

## 1. 清理范围

| 类别 | 处理 |
| --- | --- |
| 用户项目/节点/生成媒体 | 不进包。包内只有源码、文档与三张虚构示例界面截图，首次启动是空数据库 + 空媒体目录 |
| 托管平台运行时依赖 | 抽成 `Ctx` 接口（`server/src/define.ts`）：存储→本地 SQLite+文件目录，生成→四类适配器，后台任务→本地异步任务，鉴权→可选 `APP_TOKEN` |
| 密钥 | `.env.example` 只有空占位符；构建脚本强制校验 KEY/TOKEN 变量为空 |
| 个人标识/内部链接 | 扫描姓名、邮箱、平台 slug、平台 SDK 引用，命中即中止打包；GitHub 账号名仅允许作为已授权版权署名 FuzzyLogic112 出现在 LICENSE/NOTICE/README/SECURITY/审计报告/package.json 白名单中 |
| 商业产品素材 | 未复制任何界面素材/图标/文案/商标；只借鉴公开的交互结构模式，见 NOTICE；应用内「参考」清单为事实性引用 + 公开文档链接 |

## 2. 密钥与敏感信息扫描

构建脚本（`tools/build-oss.ts`，随托管版源码维护）对包内全部文本文件做正则扫描：
OpenAI 风格密钥、AWS Access Key、GitHub Token、私钥块、Bearer 实值、
个人邮箱/姓名、平台 slug 与 SDK 引用（账号名仅限上述版权署名白名单）。任一命中即中止打包。
二进制文件仅允许 `docs/images/` 下的 JPEG 截图（校验文件头），其余二进制一律中止；
截图拍摄自独立版 + 虚构示例项目，逐张目视确认不含真实项目数据。
本次结果：**通过（0 命中）**。发布前建议再用 gitleaks/trufflehog 复扫一遍。

## 3. 依赖许可证

直接依赖 13 个：MIT ×10、ISC ×1（lucide-react）、Apache-2.0 ×2
（drizzle-orm 运行时、typescript 开发期）。全部为宽松许可证，
与 MIT 分发兼容；Apache-2.0 依赖须保留许可证与 NOTICE 声明（已在
NOTICE 与 THIRD-PARTY-LICENSES.md 注明）。无 GPL/AGPL 等强 copyleft 依赖，
无「仅限非商用」依赖。明细见 THIRD-PARTY-LICENSES.md。

## 4. 许可证（已选定 MIT）

所有者已选定 MIT，LICENSE/NOTICE 版权持有人为 FuzzyLogic112。下表保留选型对比备查。

| 许可证 | 效果 | 适合 |
| --- | --- | --- |
| **MIT（已选定）** | 任何人可商用/闭源再分发，只需保留版权声明；传播最快 | 想被广泛使用、做作品集与生态 |
| Apache-2.0 | 同 MIT 的宽松度，另含专利授权与商标条款，声明要求稍多 | 担心专利纠纷、面向企业用户 |
| AGPL-3.0 | 强 copyleft：改后（含网络服务）必须开源；能防闭源商用，但企业采用率低 | 想保留商业化独占、只开放社区版 |

代码许可与生成内容权利分开：代码按 MIT 许可证；用户生成内容的权利由
用户与所用模型厂商的协议决定（README 已写明）。

## 5. 独立运行验收

- 干净目录 `bun install && bun run build && bun run start` 可启动（Bun ≥1.3）。
- Docker `docker compose up -d --build` 为标准多阶段构建，但当前环境无 Docker，
  镜像**未实测**；真实厂商 API 亦**未实测**（适配器以模拟厂商接口冒烟）。
  发布前请各跑一次。
- 无适配器配置时：建项目/节点/连线/上传/时间线/合成可用；
  生成明确报错「未配置 X 适配器」，不伪造结果。
- 数据落 `DATA_DIR/app.db` + `DATA_DIR/blobs/`，重启不丢；迁移自动应用。

（具体验收记录见托管版 DATA-PLAN 与交付说明。）

## 6. 已定事项与发布前待办

已定（所有者确认的推荐组合）：

1. **仓库名**：`canvasreel-studio`（当前未建仓、未发布；建仓时以 GitHub 可用性提示为准）。
2. **许可证**：MIT，版权持有人 FuzzyLogic112，已写入 LICENSE/NOTICE/README/package.json。
3. **示例媒体**：首发不放真实生成媒体，只放界面截图与虚构示例；三张截图
   （画布全景 / takes 选片 / 时间线合成）已放入 `docs/images/` 并嵌入 README，
   拍摄自虚构示例项目「灯塔与纸船」，不含真实项目数据。
4. **GitHub About**：一句话简介（中/英）与 14 个 topics 已预备在
   `docs/GITHUB-ABOUT.md`，建仓时直接粘贴；Website 栏先留空。

仍待发布前决定：

5. **发布时间**：当前只打包不发布，发布时机未定。
6. **是否公开托管版链接**：README 未包含任何托管实例地址；如要互链再补。
7. **联系方式**：SECURITY.md 已写维护者 FuzzyLogic112 与发布后启用 GitHub
   私密漏洞报告；正式渠道待发布时启用确认。
