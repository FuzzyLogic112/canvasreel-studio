# CanvasReel Studio

[中文](README.md) · [Try the canvas](https://fuzzylogic112.github.io/canvasreel-studio/) · [Watch the 15-second film](https://fuzzylogic112.github.io/canvasreel-studio/film/paper-boat.mp4)

Build a storyboard on an infinite canvas. Connect prompts, keyframes, video and sound, compare takes, then edit clips and render a movie in the browser.

[![The Lighthouse and the Paper Boat](docs/images/film.gif)](https://fuzzylogic112.github.io/canvasreel-studio/film/paper-boat.mp4)

## Try a real edit

1. Open the [sample project](https://fuzzylogic112.github.io/canvasreel-studio/). The interface is in Chinese. Select the middle video node **夜航** to inspect its takes.
2. Open **时间线** (timeline). Trim a shot or change the transition. Switch the active take to see the timeline update.
3. Choose **合成** (render), keep the music enabled and click **开始合成**. Keep the tab visible. Use **下载成片** to save your movie.

The static demo runs the same React editor and graph actions with an in-memory SQLite database. Edits, imports, takes and browser rendering are interactive. Generation replays original sample assets. It does not call an AI provider. Refreshing clears the project. Export before leaving. Use a recent desktop Chrome or Edge for recording. The browser selects MP4 or WebM.

## Self-host

Use Bun 1.4.5, the version pinned in CI.

```sh
bun install --frozen-lockfile
cp .env.example .env
bun run build
bun run start
```

Open [localhost:3000](http://localhost:3000). Alternatively, after creating the environment file run `docker compose up -d --build`. This is a single-user app. Keep it on loopback unless you configure access control and HTTPS. Do not publish your environment file or media directory.

Local editing and composition work without a key. For generation, configure server-side [model adapters](docs/ADAPTERS.md). Provider fees apply. The example video adapter needs a provider-specific mapping. Reference frames are described semantically, so exact frame matching is not guaranteed.

## Development

Run `bun run typecheck`, `bun run test` and `bun run build:demo`. Serve `client/demo-dist` over HTTP. The demo includes sql.js and SQLite migrations. The self-hosted build uses Bun SQLite and local files.

[Case study and source assets](docs/CASE.md) · [MIT code license](LICENSE) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)
