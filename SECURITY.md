# 安全说明

## 部署须知

- 本应用是**单用户**设计：默认免登录，只适合本机或可信内网。
- 部署到公网前务必在 `.env` 设置 `APP_TOKEN`（长随机串），并在前面加 HTTPS
  反向代理；令牌经 Cookie 或 `Authorization: Bearer` 校验。
- 所有模型 API Key 只放在服务端 `.env`，不会下发到浏览器；不要把 `.env`
  提交到仓库或打进镜像（`.gitignore` 与 Docker 构建已排除 `data/` 与 `.env`，
  但请勿用 `COPY .env` 之类方式绕过）。
- 上传与生成媒体保存在 `DATA_DIR/blobs/`，经 `/media/<key>` 提供；
  设置 `APP_TOKEN` 后媒体同样需要授权。

## 报告漏洞

请通过 [GitHub 私密漏洞报告](https://github.com/FuzzyLogic112/canvasreel-studio/security/advisories/new) 提交复现步骤和影响范围。请勿在公开 issue 中粘贴令牌、密钥或私有素材。
