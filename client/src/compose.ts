// 成片合成引擎：把时间线上的镜头按顺序逐帧画到画布上，混入音轨与镜头原声，
// 用 MediaRecorder 实时录制成一个完整的视频文件（MP4 优先，不支持时 WebM）。
// 目标时长不足时镜头慢放补足、超出时裁剪尾部；转场为交叉淡化，结尾画面与声音淡出。

export type ComposeAspect = "16:9" | "9:16" | "1:1" | "3:4" | "4:5";
export type ComposeTransition = "cut" | "fade" | "black" | "slide" | "zoom";

export interface ComposeShotInput {
  url: string;
  title: string;
  trimStart?: number;
  trimEnd?: number;
  speed?: number;
  volume?: number;
  subtitle?: string;
  transition?: ComposeTransition;
  transitionSeconds?: number;
}

export interface SegmentPlan {
  title: string;
  /** 镜头源文件实际时长（秒） */
  sourceSeconds: number;
  /** 在成片中占的时长（秒） */
  segmentSeconds: number;
  /** 播放速率：1 原速，<1 慢放补足 */
  playbackRate: number;
  transitionSeconds: number;
  effectiveSeconds: number;
  mode: "原速" | "裁剪" | "慢放补足" | "定格补足";
}

export interface ComposeProgress {
  phase: "准备镜头" | "合成中" | "收尾";
  elapsed: number;
  total: number;
  shotIndex: number;
  shotTitle: string;
}

export interface ComposeResult {
  blob: Blob;
  mimeType: string;
  extension: "mp4" | "webm";
  durationSeconds: number;
  width: number;
  height: number;
  plan: SegmentPlan[];
}

const SIZE: Record<ComposeAspect, { w: number; h: number }> = {
  "16:9": { w: 1280, h: 720 },
  "9:16": { w: 720, h: 1280 },
  "1:1": { w: 960, h: 960 },
  "3:4": { w: 900, h: 1200 },
  "4:5": { w: 960, h: 1200 },
};

export const PLATFORM_PRESETS = [
  { id: "douyin", label: "抖音 / 快手竖屏", aspect: "9:16" as ComposeAspect, width: 1080, height: 1920, seconds: 30 },
  { id: "bilibili", label: "B站 / YouTube 横屏", aspect: "16:9" as ComposeAspect, width: 1920, height: 1080, seconds: 60 },
  { id: "xiaohongshu", label: "小红书 3:4", aspect: "3:4" as ComposeAspect, width: 1080, height: 1440, seconds: 30 },
  { id: "wechat", label: "视频号 4:5", aspect: "4:5" as ComposeAspect, width: 1080, height: 1350, seconds: 30 },
  { id: "square", label: "方形信息流", aspect: "1:1" as ComposeAspect, width: 1080, height: 1080, seconds: 15 },
];

const MIME_CANDIDATES = [
  'video/mp4;codecs="avc1.640028,mp4a.40.2"',
  "video/mp4",
  'video/webm;codecs="vp9,opus"',
  'video/webm;codecs="vp8,opus"',
  "video/webm",
];

export function pickComposeMimeType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  for (const m of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch { /* 继续试下一个 */ }
  }
  return null;
}

export function composeSupported(): boolean {
  return pickComposeMimeType() !== null
    && typeof HTMLCanvasElement !== "undefined"
    && typeof HTMLCanvasElement.prototype.captureStream === "function";
}

/**
 * 按目标时长给每个镜头分配成片时长。
 * targetSeconds 为 null 时按镜头原长拼接（转场重叠部分从前一镜尾部扣除，总时长略短于原长之和）。
 */
export function planSegments(
  shots: { title: string; sourceSeconds: number; effectiveSeconds?: number; transitionSeconds?: number }[],
  targetSeconds: number | null,
  fadeSeconds: number,
): { plan: SegmentPlan[]; total: number } {
  const n = shots.length;
  if (n === 0) return { plan: [], total: 0 };
  const fade = Math.max(0, fadeSeconds);
  const effective = shots.map((s) => Math.max(0.2, s.effectiveSeconds ?? s.sourceSeconds));
  const transitions = shots.map((s, i) => i === 0 ? 0 : Math.max(0, Math.min(2, s.transitionSeconds ?? fade)));
  let segments: number[];
  if (targetSeconds === null) {
    segments = shots.map((s, i) =>
      i < n - 1 ? Math.max(0.8, (effective[i] ?? s.sourceSeconds) - (transitions[i + 1] ?? 0))
        : Math.max(0.8, effective[i] ?? s.sourceSeconds));
  } else {
    const target = Math.max(1, targetSeconds);
    const sum = effective.reduce((a, v) => a + Math.max(0.1, v), 0);
    segments = effective.map((v) => (target * Math.max(0.1, v)) / sum);
    // 单镜最短 0.8 秒，不够的从长镜头里匀
    for (let iter = 0; iter < 8; iter++) {
      const short = segments.map((v, i) => (v < 0.8 ? i : -1)).filter((i) => i >= 0);
      if (short.length === 0 || short.length === n) break;
      let deficit = 0;
      for (const i of short) { deficit += 0.8 - (segments[i] ?? 0); segments[i] = 0.8; }
      const longTotal = segments.reduce((a, v, i) => (short.includes(i) ? a : a + v), 0);
      if (longTotal <= 0) break;
      segments = segments.map((v, i) =>
        short.includes(i) ? v : Math.max(0.8, v - (deficit * v) / longTotal));
    }
    const scaled = segments.reduce((a, v) => a + v, 0);
    if (scaled > 0 && Math.abs(scaled - target) > 0.01) {
      segments = segments.map((v) => (v * target) / scaled);
    }
  }
  const plan: SegmentPlan[] = shots.map((s, i) => {
    const seg = segments[i] ?? s.sourceSeconds;
    const eff = effective[i] ?? s.sourceSeconds;
    const consumed = seg + (i < n - 1 ? (transitions[i + 1] ?? 0) : 0);
    let rate = 1;
    let mode: SegmentPlan["mode"] = "原速";
    if (eff >= consumed + 0.05) {
      mode = "裁剪";
    } else if (eff < consumed - 0.05) {
      rate = eff / consumed;
      if (rate >= 0.9) mode = "原速"; // 转场重叠带来的微调速不算慢放
      else if (rate >= 0.3) mode = "慢放补足";
      else { rate = 0.3; mode = "定格补足"; }
    }
    return {
      title: s.title,
      sourceSeconds: s.sourceSeconds,
      segmentSeconds: seg,
      playbackRate: rate,
      transitionSeconds: transitions[i] ?? 0,
      effectiveSeconds: eff,
      mode,
    };
  });
  return { plan, total: segments.reduce((a, v) => a + v, 0) };
}

/** 探测媒体时长；WebM 录制文件常报 Infinity，用 seek 到极远处逼出真实时长。 */
export function probeDuration(url: string, kind: "video" | "audio"): Promise<number> {
  return new Promise((resolve, reject) => {
    const el = document.createElement(kind) as HTMLMediaElement;
    el.preload = "metadata";
    el.muted = true;
    if (kind === "video") (el as HTMLVideoElement).playsInline = true;
    const timer = window.setTimeout(() => { cleanup(); reject(new Error("读取媒体时长超时")); }, 10000);
    const cleanup = () => {
      window.clearTimeout(timer);
      el.removeAttribute("src");
      el.load();
    };
    el.onloadedmetadata = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        const d = el.duration;
        cleanup();
        resolve(d);
      } else {
        el.ondurationchange = () => {
          if (Number.isFinite(el.duration) && el.duration > 0) {
            const d = el.duration;
            cleanup();
            resolve(d);
          }
        };
        try { el.currentTime = 1e7; } catch { /* 等 durationchange */ }
      }
    };
    el.onerror = () => { cleanup(); reject(new Error("媒体文件读取失败")); };
    el.src = url;
  });
}

function waitCanPlay(el: HTMLMediaElement, timeoutMs: number): Promise<void> {
  if (el.readyState >= 3) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("镜头加载超时")), timeoutMs);
    el.oncanplay = () => { window.clearTimeout(timer); resolve(); };
    el.onerror = () => { window.clearTimeout(timer); reject(new Error("镜头加载失败")); };
  });
}

function drawCover(
  ctx2d: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  snapshot: HTMLCanvasElement | null,
  w: number, h: number, alpha: number,
  offsetX = 0, extraScale = 1,
) {
  const src: CanvasImageSource | null =
    video.readyState >= 2 && video.videoWidth > 0 ? video : snapshot;
  if (!src) return;
  const vw = video.videoWidth || (snapshot ? snapshot.width : w);
  const vh = video.videoHeight || (snapshot ? snapshot.height : h);
  const scale = Math.max(w / vw, h / vh) * extraScale;
  const dw = vw * scale;
  const dh = vh * scale;
  ctx2d.save();
  ctx2d.globalAlpha = Math.min(1, Math.max(0, alpha));
  ctx2d.drawImage(src, (w - dw) / 2 + offsetX, (h - dh) / 2, dw, dh);
  ctx2d.restore();
}

export async function composeFilm(
  shots: ComposeShotInput[],
  opts: {
    targetSeconds: number | null;
    aspect: ComposeAspect;
    fadeSeconds: number;
    includeClipAudio: boolean;
    soundtrackUrl: string | null;
    soundtrackVolume?: number;
    soundtrackOffset?: number;
    width?: number;
    height?: number;
    videoBitsPerSecond?: number;
    burnSubtitles?: boolean;
    canvas?: HTMLCanvasElement;
    onProgress?: (p: ComposeProgress) => void;
    cancelRef: { current: boolean };
  },
): Promise<ComposeResult> {
  if (shots.length === 0) throw new Error("没有可合成的镜头，先生成至少一个视频镜头");
  const mimeType = pickComposeMimeType();
  if (!mimeType) {
    throw new Error("当前浏览器不支持合成导出，请用 Chrome / Edge 打开这个空间再合成");
  }
  const fade = Math.max(0, Math.min(2, opts.fadeSeconds));
  const baseSize = SIZE[opts.aspect];
  const w = opts.width ?? baseSize.w;
  const h = opts.height ?? baseSize.h;
  const canvas = opts.canvas ?? document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx2d = canvas.getContext("2d");
  if (!ctx2d) throw new Error("浏览器不支持画布合成");
  ctx2d.fillStyle = "#000";
  ctx2d.fillRect(0, 0, w, h);

  opts.onProgress?.({ phase: "准备镜头", elapsed: 0, total: opts.targetSeconds ?? 0, shotIndex: 0, shotTitle: shots[0]?.title ?? "" });
  const durations: number[] = [];
  for (const s of shots) {
    if (opts.cancelRef.current) throw new Error("已取消合成");
    durations.push(await probeDuration(s.url, "video"));
  }
  const effectiveDurations = shots.map((s, i) => {
    const source = durations[i] ?? 5;
    const start = Math.max(0, Math.min(source - 0.1, s.trimStart ?? 0));
    const end = Math.max(start + 0.2, Math.min(source, s.trimEnd ?? source));
    return (end - start) / Math.max(0.25, Math.min(3, s.speed ?? 1));
  });
  const { plan, total } = planSegments(
    shots.map((s, i) => ({
      title: s.title, sourceSeconds: durations[i] ?? 5,
      effectiveSeconds: effectiveDurations[i],
      transitionSeconds: s.transition === "cut" ? 0 : (s.transitionSeconds ?? fade),
    })),
    opts.targetSeconds,
    fade,
  );
  const starts: number[] = [];
  plan.reduce((acc, p, i) => { starts[i] = acc; return acc + p.segmentSeconds; }, 0);

  // 准备每个镜头的播放元素
  const videos: HTMLVideoElement[] = shots.map((s, i) => {
    const v = document.createElement("video");
    v.src = s.url;
    v.preload = "auto";
    v.playsInline = true;
    v.muted = !opts.includeClipAudio;
    v.playbackRate = (plan[i]?.playbackRate ?? 1) * Math.max(0.25, Math.min(3, s.speed ?? 1));
    return v;
  });
  const snapshots: (HTMLCanvasElement | null)[] = shots.map(() => null);
  const started: boolean[] = shots.map(() => false);

  let audioCtx: AudioContext | null = null;
  let soundtrackEl: HTMLAudioElement | null = null;
  const cleanup = () => {
    for (const v of videos) { v.pause(); v.removeAttribute("src"); v.load(); }
    if (soundtrackEl) { soundtrackEl.pause(); soundtrackEl.removeAttribute("src"); soundtrackEl.load(); }
    if (audioCtx) void audioCtx.close().catch(() => undefined);
  };

  try {
    await Promise.all(videos.map((v) => waitCanPlay(v, 20000)));
    await Promise.all(videos.map(async (v, i) => {
      const startAt = Math.max(0, shots[i]?.trimStart ?? 0);
      if (startAt > 0.01) {
        v.currentTime = Math.min(startAt, Math.max(0, (durations[i] ?? startAt + 1) - 0.05));
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, 2500);
          v.onseeked = () => { window.clearTimeout(timer); resolve(); };
        });
      }
    }));
    if (opts.cancelRef.current) throw new Error("已取消合成");

    // 音频图：镜头原声 + 音轨 → 主增益（淡入/淡出）→ 录制轨
    const AC: typeof AudioContext | undefined =
      window.AudioContext
      ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) throw new Error("当前浏览器不支持音频混音合成");
    audioCtx = new AC();
    await audioCtx.resume();
    const dest = audioCtx.createMediaStreamDestination();
    const master = audioCtx.createGain();
    master.connect(dest);
    const fadeOut = Math.min(1.2, total / 4);
    const t0 = audioCtx.currentTime + 0.08;
    master.gain.setValueAtTime(0.0001, t0);
    master.gain.linearRampToValueAtTime(1, t0 + 0.4);
    master.gain.setValueAtTime(1, Math.max(t0 + 0.4, t0 + total - fadeOut));
    master.gain.linearRampToValueAtTime(0.0001, t0 + total);

    // 静音源保证录制文件始终带音轨
    const silent = audioCtx.createOscillator();
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;
    silent.connect(silentGain);
    silentGain.connect(master);
    silent.start(t0);
    silent.stop(t0 + total + 0.2);

    const hasSoundtrack = !!opts.soundtrackUrl;
    if (opts.includeClipAudio) {
      const base = hasSoundtrack ? 0.35 : 1;
      videos.forEach((v, i) => {
        try {
          const srcNode = audioCtx!.createMediaElementSource(v);
          const g = audioCtx!.createGain();
          const start = t0 + (starts[i] ?? 0);
          const clipFade = i < videos.length - 1 ? (plan[i + 1]?.transitionSeconds ?? fade) : 0;
          const end = start + (plan[i]?.segmentSeconds ?? 0) + clipFade;
          const level = base * Math.max(0, Math.min(1.5, shots[i]?.volume ?? 1));
          g.gain.setValueAtTime(0.0001, start);
          g.gain.linearRampToValueAtTime(level, start + Math.max(0.15, plan[i]?.transitionSeconds ?? fade));
          g.gain.setValueAtTime(level, Math.max(start + 0.15, end - Math.max(0.15, clipFade)));
          g.gain.linearRampToValueAtTime(0.0001, end);
          srcNode.connect(g);
          g.connect(master);
        } catch { v.muted = true; }
      });
    }
    if (opts.soundtrackUrl) {
      soundtrackEl = document.createElement("audio");
      soundtrackEl.src = opts.soundtrackUrl;
      soundtrackEl.preload = "auto";
      soundtrackEl.loop = true; // 音轨比成片短时自动循环，长了在结尾淡出截断
      try {
        const srcNode = audioCtx.createMediaElementSource(soundtrackEl);
        const g = audioCtx.createGain();
        g.gain.value = (opts.includeClipAudio ? 0.9 : 1) * Math.max(0, Math.min(1.5, opts.soundtrackVolume ?? 1));
        srcNode.connect(g);
        g.connect(master);
      } catch { /* 音轨混入失败时继续合成画面 */ }
    }

    const stream = new MediaStream([
      ...canvas.captureStream(30).getVideoTracks(),
      ...dest.stream.getAudioTracks(),
    ]);
    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: opts.videoBitsPerSecond ?? (w * h > 1400000 ? 12_000_000 : 6_000_000),
      audioBitsPerSecond: 192_000,
    });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    const stopped = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });

    const startWall = performance.now() + 80;
    recorder.start(250);
    if (soundtrackEl) {
      if ((opts.soundtrackOffset ?? 0) > 0) {
        try { soundtrackEl.currentTime = opts.soundtrackOffset ?? 0; } catch { /* ignore */ }
      }
      window.setTimeout(() => { void soundtrackEl?.play().catch(() => undefined); }, 80);
    }

    let lastProgress = 0;
    await new Promise<void>((resolve, reject) => {
      const frame = () => {
        if (opts.cancelRef.current) {
          try { recorder.stop(); } catch { /* 已停止 */ }
          reject(new Error("已取消合成"));
          return;
        }
        const elapsed = (performance.now() - startWall) / 1000;
        if (elapsed >= total) { resolve(); return; }
        const t = Math.max(0, elapsed);

        // 到点的镜头开始播放
        videos.forEach((v, i) => {
          if (!started[i] && t >= (starts[i] ?? 0)) {
            started[i] = true;
            void v.play().catch(() => {
              v.muted = true;
              void v.play().catch(() => undefined);
            });
          }
          // 定格补足：镜头播完后留最后一帧
          if (started[i] && v.ended && !snapshots[i] && v.videoWidth > 0) {
            const snap = document.createElement("canvas");
            snap.width = v.videoWidth;
            snap.height = v.videoHeight;
            snap.getContext("2d")?.drawImage(v, 0, 0);
            snapshots[i] = snap;
          }
        });

        let current = 0;
        for (let i = 0; i < starts.length; i++) if (t >= (starts[i] ?? 0)) current = i;
        ctx2d.fillStyle = "#000";
        ctx2d.fillRect(0, 0, w, h);
        const curVideo = videos[current];
        if (curVideo) {
          const intoShot = t - (starts[current] ?? 0);
          const transition = shots[current]?.transition ?? "fade";
          const transitionSeconds = plan[current]?.transitionSeconds ?? 0;
          if (current > 0 && transition !== "cut" && transitionSeconds > 0 && intoShot < transitionSeconds) {
            const progress = Math.min(1, Math.max(0, intoShot / transitionSeconds));
            const prevVideo = videos[current - 1];
            if (transition === "slide") {
              if (prevVideo) drawCover(ctx2d, prevVideo, snapshots[current - 1] ?? null, w, h, 1, -progress * w);
              drawCover(ctx2d, curVideo, snapshots[current] ?? null, w, h, 1, (1 - progress) * w);
            } else if (transition === "black") {
              if (progress < 0.5) {
                if (prevVideo) drawCover(ctx2d, prevVideo, snapshots[current - 1] ?? null, w, h, 1 - progress * 2);
              } else {
                drawCover(ctx2d, curVideo, snapshots[current] ?? null, w, h, (progress - 0.5) * 2);
              }
            } else if (transition === "zoom") {
              if (prevVideo) drawCover(ctx2d, prevVideo, snapshots[current - 1] ?? null, w, h, 1 - progress, 0, 1 + progress * 0.08);
              drawCover(ctx2d, curVideo, snapshots[current] ?? null, w, h, progress, 0, 1.12 - progress * 0.12);
            } else {
              if (prevVideo) drawCover(ctx2d, prevVideo, snapshots[current - 1] ?? null, w, h, 1);
              drawCover(ctx2d, curVideo, snapshots[current] ?? null, w, h, progress);
            }
          } else {
            drawCover(ctx2d, curVideo, snapshots[current] ?? null, w, h, 1);
          }
          const subtitle = opts.burnSubtitles === false ? "" : (shots[current]?.subtitle ?? "").trim();
          if (subtitle) {
            const fontSize = Math.max(24, Math.round(h * 0.038));
            ctx2d.font = `600 ${fontSize}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
            ctx2d.textAlign = "center";
            ctx2d.textBaseline = "bottom";
            const maxChars = Math.max(10, Math.floor(w / (fontSize * 0.95)));
            const lines: string[] = [];
            for (let i = 0; i < subtitle.length; i += maxChars) lines.push(subtitle.slice(i, i + maxChars));
            const lineHeight = fontSize * 1.35;
            const blockH = lines.length * lineHeight + fontSize * 0.55;
            const blockY = h - Math.max(28, h * 0.055) - blockH;
            ctx2d.fillStyle = "rgba(0,0,0,0.58)";
            const widest = Math.max(...lines.map((line) => ctx2d.measureText(line).width));
            const padX = fontSize * 0.7;
            ctx2d.beginPath();
            ctx2d.roundRect((w - widest) / 2 - padX, blockY, widest + padX * 2, blockH, 12);
            ctx2d.fill();
            ctx2d.fillStyle = "#fff8ea";
            lines.forEach((line, i) => {
              ctx2d.fillText(line, w / 2, blockY + fontSize * 0.35 + (i + 1) * lineHeight - fontSize * 0.22);
            });
          }
        }
        // 开场淡入 / 结尾淡出到黑
        const fadeInAlpha = t < 0.4 ? 1 - t / 0.4 : 0;
        const fadeOutAlpha = t > total - fadeOut ? (t - (total - fadeOut)) / fadeOut : 0;
        const blackAlpha = Math.max(fadeInAlpha, Math.min(1, fadeOutAlpha));
        if (blackAlpha > 0) {
          ctx2d.fillStyle = `rgba(0,0,0,${blackAlpha.toFixed(3)})`;
          ctx2d.fillRect(0, 0, w, h);
        }

        if (performance.now() - lastProgress > 120) {
          lastProgress = performance.now();
          opts.onProgress?.({
            phase: "合成中", elapsed: t, total,
            shotIndex: current, shotTitle: shots[current]?.title ?? "",
          });
        }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });

    opts.onProgress?.({ phase: "收尾", elapsed: total, total, shotIndex: shots.length - 1, shotTitle: shots[shots.length - 1]?.title ?? "" });
    recorder.stop();
    await stopped;
    const blob = new Blob(chunks, { type: mimeType.split(";")[0] });
    if (blob.size === 0) throw new Error("合成失败：没有录到画面，请保持页面在前台重试");
    return {
      blob,
      mimeType: mimeType.split(";")[0] ?? "video/webm",
      extension: mimeType.includes("mp4") ? "mp4" : "webm",
      durationSeconds: total,
      width: w,
      height: h,
      plan,
    };
  } finally {
    cleanup();
  }
}


export async function captureVideoFrame(
  url: string, atSeconds: number, width = 1080, height = 608,
): Promise<Blob> {
  const video = document.createElement("video");
  video.src = url;
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  await waitCanPlay(video, 20000);
  const target = Math.max(0, Math.min(atSeconds, Math.max(0, (video.duration || atSeconds + 1) - 0.05)));
  if (target > 0.01) {
    video.currentTime = target;
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 3000);
      video.onseeked = () => { window.clearTimeout(timer); resolve(); };
    });
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx2d = canvas.getContext("2d");
  if (!ctx2d) throw new Error("浏览器不支持封面截帧");
  ctx2d.fillStyle = "#000";
  ctx2d.fillRect(0, 0, width, height);
  drawCover(ctx2d, video, null, width, height, 1);
  video.removeAttribute("src");
  video.load();
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("封面生成失败")), "image/jpeg", 0.92);
  });
}

export async function audioPeaks(url: string, buckets = 96): Promise<number[]> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("音轨读取失败");
  const buffer = await response.arrayBuffer();
  const AC: typeof AudioContext | undefined =
    window.AudioContext
    ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) throw new Error("浏览器不支持波形解析");
  const ctx = new AC();
  try {
    const decoded = await ctx.decodeAudioData(buffer.slice(0));
    const channel = decoded.getChannelData(0);
    const size = Math.max(1, Math.floor(channel.length / buckets));
    const peaks: number[] = [];
    for (let i = 0; i < buckets; i++) {
      let peak = 0;
      const start = i * size;
      for (let j = start; j < Math.min(channel.length, start + size); j += Math.max(1, Math.floor(size / 80))) {
        peak = Math.max(peak, Math.abs(channel[j] ?? 0));
      }
      peaks.push(Math.max(0.04, Math.min(1, peak)));
    }
    return peaks;
  } finally {
    void ctx.close().catch(() => undefined);
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
