// 前端构建：Bun 打包 React + Tailwind CSS，产物在 client/dist，由服务端静态托管。
import tailwind from "bun-plugin-tailwind";
import { rm } from "node:fs/promises";
import { join } from "node:path";

const outdir = join(import.meta.dir, "dist");
await rm(outdir, { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: [join(import.meta.dir, "index.html")],
  outdir,
  minify: true,
  target: "browser",
  plugins: [tailwind],
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
console.log(`前端构建完成：${result.outputs.length} 个文件 -> client/dist`);
