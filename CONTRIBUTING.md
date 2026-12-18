# 参与贡献（canvasreel-studio）

感谢你愿意改进这个项目。先说清几条边界，能省很多返工：

## 开发环境（Bun 1.4.5）

```bash
bun install --frozen-lockfile
cp .env.example .env
bun run test
bun run build:demo
bun run start        # http://localhost:3000
bun run typecheck    # 提交前必须通过（strict + noUncheckedIndexedAccess）
```

改前端后重新 `bun run build` 再刷新；服务端改动重启进程即可（Bun 直接跑 TS）。

## 结构约定

- 业务逻辑只进 `server/src/actions.ts`，且只能依赖 `define.ts` 的 `Ctx` 接口；
  不要在动作里直接读 `process.env`、文件系统或厂商 API —— 那是适配器层的事。
- 新生成厂商接入写在 `server/src/adapters.ts`（或新文件），照现有接口实现，
  并在 `docs/ADAPTERS.md` 补一段接入说明与字段对照。
- 数据表变更：改 `server/src/schema.ts` 并新增一份 `drizzle/NNNN_*.sql` 迁移
  （多语句用 `--> statement-breakpoint` 分隔），不要改已发布的迁移。
- 前端是单文件应用（`client/src/App.tsx`）；新面板沿用现有 panel 模式与深色主题变量，
  图标用 lucide-react，不要引入图片素材或品牌资产。
- 输入校验放动作的 Zod schema；错误信息写给用户看的话，不要抛内部堆栈。

## 提交

- 一个 PR 做一件事；说明改了什么、怎么验证（ typecheck / 手动路径 / 截图）。
- 不要提交 `.env`、`data/`、生成媒体或任何真实密钥；示例一律用占位符。
- 示例与截图只用虚构内容，不提交真实生成媒体或真实项目数据。
- 涉及生成行为的改动，请注明用哪个适配器/模型实测过；没实测就如实写未实测。
- 贡献即表示你同意以本仓库许可证（MIT，见 [LICENSE](LICENSE)）发布你的贡献。
