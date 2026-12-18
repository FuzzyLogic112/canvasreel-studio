# 第三方依赖与许可证

下表为 canvasreel-studio 直接依赖（版本与 `package.json` 一致，许可证取自各包发布元数据）。
全部为宽松许可证，与 MIT 分发兼容；Apache-2.0 依赖分发时须保留其许可证与 NOTICE 声明。

## 运行时依赖

| 包 | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- |
| react | 19.2.5 | MIT | 前端 UI |
| react-dom | 19.2.5 | MIT | 前端渲染 |
| @tanstack/react-query | 5.100.10 | MIT | 前端数据请求与缓存 |
| lucide-react | 0.469.0 | ISC | 界面图标 |
| drizzle-orm | 0.45.2 | Apache-2.0 | SQLite ORM（须保留许可证声明） |
| zod | 4.4.3 | MIT | 输入/输出校验 |

## 开发依赖（不随运行时分发，仍列明）

| 包 | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- |
| typescript | 5.6.3 | Apache-2.0 | 类型检查（须保留许可证声明） |
| tailwindcss | 4.1.13 | MIT | 样式 |
| tailwindcss-safe-area | 1.3.0 | MIT | 移动端安全区工具类 |
| bun-plugin-tailwind | 0.1.2 | MIT | Bun 构建时处理 Tailwind |
| @types/react | 19.2.14 | MIT | 类型定义 |
| @types/react-dom | 19.2.3 | MIT | 类型定义 |
| @types/bun | 1.4.2 | MIT | 类型定义 |

传递依赖由包管理器按 `bun.lock` 解析，许可证以各自包内 LICENSE 为准；
发布前建议再跑一次许可证扫描（如 `bunx license-checker`）确认无新增不兼容项。

本项目未包含任何商业产品的界面素材、字体、图标包或商标资产；
界面图标全部来自 lucide-react（ISC）。

## 静态演示构建

- sql.js 1.13.0（MIT），演示站随附 sql-license.txt。
- @types/sql.js 1.4.9（MIT），仅构建时使用。
