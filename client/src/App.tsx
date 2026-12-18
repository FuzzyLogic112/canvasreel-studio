import { inputFingerprint, parseSettings } from "../../server/src/fingerprint";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
Type, Image as ImageIcon, Clapperboard, AudioLines, Plus, Minus, Maximize,
Play, Sparkles, Trash2, Copy, Upload, X, ChevronUp, ChevronDown, Download,
FolderOpen, ListVideo, Loader2, TriangleAlert, Link2, Undo2, Redo2, CircleHelp, LayoutTemplate, Hand, SquareDashedMousePointer,
Group, AlignStartVertical, AlignStartHorizontal, Star, Wand2, Scissors,
Network, Map as MapIcon, FileUp, FileDown, Ban, Square, Film,
Library, Table2, Eye, Columns2, Archive, RotateCcw, StickyNote, Frame,
Command, Keyboard, Package, Layers, History, Captions, ImagePlus, CircleCheck, Clock3, ListChecks, UserRound, ClipboardPaste,
MousePointerClick, LocateFixed, Bookmark, EyeOff, Palette, ChevronLeft, ChevronRight, GitBranch, Camera, Filter
} from "lucide-react";
import {
composeFilm, composeSupported, planSegments, probeDuration,
formatBytes, PLATFORM_PRESETS, captureVideoFrame, audioPeaks,
type ComposeAspect, type ComposeProgress, type ComposeResult, type ComposeTransition,
} from "./compose";
import { api, bytesToBase64, fileToBase64, type ApiResponse } from "./api";

type ProjectData = ApiResponse<typeof api, "getProject">;
type CanvasNode = ProjectData["nodes"][number];
type CanvasEdge = ProjectData["edges"][number];
type CanvasGroup = ProjectData["groups"][number];
type Take = ProjectData["takes"][number];
type NodeType = CanvasNode["type"];
type EdgeRole = CanvasEdge["role"];
type Snapshot = {
  nodes: Omit<CanvasNode, "mediaUrl" | "projectId" | "updatedAt">[];
  edges: CanvasEdge[];
  groups: CanvasGroup[];
};

const TYPE_META: Record<NodeType, { label: string; color: string; icon: typeof Type }> = {
  text: { label: "文本", color: "#c9b458", icon: Type },
  image: { label: "图片", color: "#4cc2ff", icon: ImageIcon },
  video: { label: "视频", color: "#f5b53f", icon: Clapperboard },
  audio: { label: "音频", color: "#b18cff", icon: AudioLines },
};
const ROLE_META: Record<EdgeRole, { label: string; color: string; hint: string }> = {
  prompt: { label: "提示词", color: "#c9b458", hint: "上游文字拼进生成提示词" },
  first_frame: { label: "首帧", color: "#4cc2ff", hint: "开场构图参考，默认传递文字描述" },
  last_frame: { label: "尾帧", color: "#38bdf8", hint: "结束构图参考，默认传递文字描述" },
  character: { label: "角色参考", color: "#f472b6", hint: "提供外观和服装参考，不保证一致" },
  style: { label: "风格参考", color: "#34d399", hint: "保持画风、色调与光影" },
  soundtrack: { label: "音轨", color: "#b18cff", hint: "作为镜头旁白/配乐" },
  reference: { label: "参考", color: "#94a3b8", hint: "画面元素参考" },
};
const STATUS_LABEL: Record<string, string> = { idle: "未生成", queued: "排队中", running: "生成中", done: "已完成", error: "失败", cancelled: "已取消" };
const CAMERA_OPTIONS = ["", "固定机位", "缓慢推进", "缓慢拉远", "跟拍", "环绕", "横移", "升降", "手持晃动", "第一人称"];
const GROUP_COLORS = ["#f5b53f", "#4cc2ff", "#f472b6", "#34d399", "#b18cff"];
const MARK_COLORS = [
  { value: "", label: "无标记", color: "transparent" },
  { value: "#f5b53f", label: "黄色标记", color: "#f5b53f" },
  { value: "#4cc2ff", label: "蓝色标记", color: "#4cc2ff" },
  { value: "#f472b6", label: "粉色标记", color: "#f472b6" },
  { value: "#34d399", label: "绿色标记", color: "#34d399" },
  { value: "#b18cff", label: "紫色标记", color: "#b18cff" },
];

const TEMPLATES: { id: "first_last" | "character" | "storyboard" | "product"; title: string; desc: string }[] = [
  { id: "first_last", title: "首尾帧镜头", desc: "创意 → 首帧图 + 尾帧图 → 视频 + 旁白音轨，控制镜头起止画面" },
  { id: "character", title: "角色一致性", desc: "角色设定 + 定妆参考图以「角色参考」连入镜头，跨镜头保持同一人物" },
  { id: "storyboard", title: "脚本拆分镜", desc: "写好脚本后一键拆成一排带旁白的镜头节点" },
  { id: "product", title: "产品展示", desc: "卖点 → 产品主图（首帧）→ 展示镜头 + 口播音轨" },
];

const REFERENCE_LINKS: { name: string; note: string; url: string }[] = [
  { name: "FLORA Elements / @ Mentions", note: "可复用主体/风格元素、提示词内引用节点、批量下游运行", url: "https://flora.ai/updates/elements-mentions-more" },
  { name: "Krea Nodes", note: "类型化彩色端口、参数在节点内、拖线选兼容节点、便签与分组", url: "https://www.krea.ai/docs/user-guide/features/nodes" },
  { name: "Magnific Spaces", note: "Spotlight 命令搜索、类型端口、资产/列表批量、组织工具", url: "https://www.magnific.com/ai/docs/spaces-overview" },
  { name: "TapNow Canvas", note: "资产库存角色/场景/风格/声音，节点来源关系可追溯", url: "https://docs.tapnow.ai/en/docs/canvas/explore-the-canvas" },
  { name: "Figma Weave", note: "多模型并行变体、版本对比、工作流封装复用", url: "https://www.figma.com/solutions/ai-image-to-video-generator-weave/" },
  { name: "ComfyUI Canvas Controls", note: "小地图、吸附参考线、框选、分组、旁路与队列", url: "https://docs.comfy.org/interface/canvas-controls" },
  { name: "InvokeAI Workflows", note: "兼容端口、拖线到空白建节点、撤销/重做、工作流导入导出", url: "https://invoke.ai/workflows/" },
];

const ASSET_KIND_LABEL: Record<string, string> = {
  character: "角色", style: "风格", scene: "场景", product: "产品", voice: "声音", reference: "参考",
};
const TRANSITION_LABEL: Record<ComposeTransition, string> = {
  cut: "硬切", fade: "交叉淡化", black: "淡入淡出黑场", slide: "滑动", zoom: "缩放溶解",
};
function activeTakeOf(node: CanvasNode, takes: Take[]): Take | null {
  const own = takes.filter((t) => t.nodeId === node.id);
  const activeId = Number(parseSettings(node.settings).activeTakeId);
  return own.find((t) => t.id === activeId)
    ?? own.find((t) => node.type === "text" ? t.content && t.content === node.content : !!t.blobKey && t.blobKey === node.blobKey)
    ?? own[0] ?? null;
}

function compatibleRoles(from: CanvasNode, to: CanvasNode): EdgeRole[] {
  if (from.id === to.id) return [];
  if (parseSettings(to.settings).kind === "note") return [];
  if (from.type === "audio") return to.type === "video" ? ["soundtrack"] : [];
  if (from.type === "text") return to.type === "text" ? ["prompt"] : ["prompt", "character", "style"];
  if (from.type === "image") {
    if (to.type === "video") return ["first_frame", "last_frame", "character", "style", "reference"];
    if (to.type === "image") return ["reference", "character", "style"];
    return [];
  }
  if (from.type === "video") {
    if (to.type === "video") return ["reference", "style", "character"];
    if (to.type === "image") return ["reference", "style"];
  }
  return [];
}

function compatibleTargetTypes(from: CanvasNode): NodeType[] {
  if (from.type === "text") return ["image", "video", "audio", "text"];
  if (from.type === "image") return ["video", "image"];
  if (from.type === "video") return ["video", "image"];
  return ["video"];
}

function portY(role: EdgeRole): number {
  const order: EdgeRole[] = ["prompt", "first_frame", "last_frame", "character", "style", "soundtrack", "reference"];
  return 30 + Math.max(0, order.indexOf(role)) * 17;
}

function subsetSnapshot(data: ProjectData, ids: number[]): Snapshot {
  const set = new Set(ids);
  const snap = snapshotOf(data);
  return {
    nodes: snap.nodes.filter((n) => set.has(n.id)),
    edges: snap.edges.filter((e) => set.has(e.fromId) && set.has(e.toId)),
    groups: [],
  };
}

function simpleHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `mh-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function formatTimecode(seconds: number): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${String(m).padStart(2, "0")}:${sec.toFixed(1).padStart(4, "0")}`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function estimateGeneration(node: CanvasNode): string {
  if (window.canvasDemo) return "案例回放 · 不扣费";
  if (node.type === "video") return "约 1 次调用 · 预计 2–5 分钟";
  if (node.type === "audio") return "约 1 次调用 · 预计 1–3 分钟";
  if (node.type === "image") return "约 1 次调用 · 预计 20–60 秒";
  return "约 1 次调用 · 预计 10–30 秒";
}

function shotEffectiveSeconds(node: CanvasNode, sourceSeconds?: number): number {
  const st = parseSettings(node.settings);
  const source = sourceSeconds ?? (Number(st.duration) || 5);
  const start = Math.max(0, Math.min(source - 0.1, Number(st.trimStart) || 0));
  const end = Math.max(start + 0.2, Math.min(source, Number(st.trimEnd) || source));
  return (end - start) / Math.max(0.25, Math.min(3, Number(st.speed) || 1));
}

function srtTime(seconds: number): string {
  const ms = Math.round(Math.max(0, seconds) * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const sec = Math.floor((ms % 60000) / 1000);
  const milli = ms % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")},${String(milli).padStart(3, "0")}`;
}

function buildSrt(shots: CanvasNode[], durations?: Record<number, number>): string {
  let cursor = 0;
  const blocks: string[] = [];
  shots.forEach((n, i) => {
    const st = parseSettings(n.settings);
    const dur = shotEffectiveSeconds(n, durations?.[n.id]);
    const text = (st.subtitle || st.dialogue || "").trim();
    if (text) {
      blocks.push(`${blocks.length + 1}
${srtTime(cursor)} --> ${srtTime(cursor + dur)}
${text}`);
    }
    cursor += dur;
    void i;
  });
  return blocks.join("\n\n") + (blocks.length ? "\n" : "");
}

function snapshotOf(data: ProjectData): Snapshot {
  return {
    nodes: data.nodes.map((n) => ({
      id: n.id, type: n.type, title: n.title, content: n.content, prompt: n.prompt,
      x: n.x, y: n.y, w: n.w, status: n.status, error: n.error,
      blobKey: n.blobKey, contentType: n.contentType, settings: n.settings,
      shotOrder: n.shotOrder,
    })),
    edges: data.edges.map((e) => ({ ...e })),
    groups: data.groups.map((g) => ({ ...g })),
  };
}

/** 拓扑排序（上游在前）；有环时剩余节点按原序补尾。 */
function topoSort(ids: number[], edges: CanvasEdge[]): number[] {
  const inSet = new Set(ids);
  const indeg = new Map<number, number>(ids.map((id) => [id, 0]));
  for (const e of edges) {
    if (inSet.has(e.fromId) && inSet.has(e.toId)) indeg.set(e.toId, (indeg.get(e.toId) ?? 0) + 1);
  }
  const queue = ids.filter((id) => (indeg.get(id) ?? 0) === 0);
  const out: number[] = [];
  while (queue.length) {
    const cur = queue.shift()!;
    out.push(cur);
    for (const e of edges) {
      if (e.fromId === cur && inSet.has(e.toId)) {
        const d = (indeg.get(e.toId) ?? 0) - 1;
        indeg.set(e.toId, d);
        if (d === 0) queue.push(e.toId);
      }
    }
  }
  for (const id of ids) if (!out.includes(id)) out.push(id);
  return out;
}

/** 把上游参考图/视频首帧缩成 JPEG base64，喂给服务端做画面解析。 */
async function mediaToReference(url: string, type: NodeType): Promise<{ dataBase64: string; mimeType: "image/jpeg" } | null> {
  try {
    const canvas = document.createElement("canvas");
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return null;
    const fit = (w: number, h: number) => {
      const scale = Math.min(1, 768 / Math.max(w, h));
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
    };
    if (type === "image") {
      const img = new Image();
      img.src = url;
      await img.decode();
      fit(img.naturalWidth, img.naturalHeight);
      ctx2d.drawImage(img, 0, 0, canvas.width, canvas.height);
    } else if (type === "video") {
      const video = document.createElement("video");
      video.src = url;
      video.muted = true;
      video.playsInline = true;
      await new Promise<void>((resolve, reject) => {
        video.onloadeddata = () => resolve();
        video.onerror = () => reject(new Error("video load"));
      });
      video.currentTime = Math.min(0.1, (video.duration || 1) / 2);
      await new Promise<void>((resolve) => { video.onseeked = () => resolve(); });
      fit(video.videoWidth, video.videoHeight);
      ctx2d.drawImage(video, 0, 0, canvas.width, canvas.height);
    } else return null;
    const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
    const base64 = dataUrl.split(",")[1];
    return base64 ? { dataBase64: base64, mimeType: "image/jpeg" } : null;
  } catch { return null; }
}

export function App() {
  const queryClient = useQueryClient();
  const [projectId, setProjectId] = useState<number | undefined>(() => {
    if (window.canvasDemo) return undefined;
    const v = Number(localStorage.getItem("canvas-project-id"));
    return Number.isFinite(v) && v > 0 ? v : undefined;
  });
  const [view, setView] = useState({ x: 40, y: 30, k: 1 });
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [selectedEdgeId, setSelectedEdgeId] = useState<number | null>(null);
  const [panel, setPanel] = useState<"inspector" | "timeline" | "compose" | "queue" | "projects" | "templates" | "help" | "library" | "script" | null>(null);
  const [notice, setNotice] = useState("");
  const [connectFrom, setConnectFrom] = useState<number | null>(null);
  const [mouseWorld, setMouseWorld] = useState<{ x: number; y: number } | null>(null);
  const [posOverride, setPosOverride] = useState<Record<number, { x: number; y: number }>>({});
  const [groupOverride, setGroupOverride] = useState<Record<number, { x: number; y: number; w: number; h: number }>>({});
  const [playerIdx, setPlayerIdx] = useState<number | null>(null);
  const [soundtrackId, setSoundtrackId] = useState<number | null>(null);
  const [mode, setMode] = useState<"hand" | "select">("hand");
  const [showMinimap, setShowMinimap] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [historyTick, setHistoryTick] = useState(0);
  const [chainProgress, setChainProgress] = useState<{ done: number; total: number; title: string; nodeId?: number } | null>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 });
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; worldX: number; worldY: number; nodeId: number | null } | null>(null);
  const [connectMenu, setConnectMenu] = useState<{ fromId: number; x: number; y: number; worldX: number; worldY: number } | null>(null);
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const [preflight, setPreflight] = useState<{ ids: number[]; label: string } | null>(null);
  const [chainFailure, setChainFailure] = useState<{ nodeId: number; title: string; message: string; remainingIds: number[] } | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [onboarding, setOnboarding] = useState(() => !window.canvasDemo && localStorage.getItem("canvas-onboarding-v2") !== "done");
  const [saveState, setSaveState] = useState<"saved" | "saving">("saved");
  const [hideEdges, setHideEdges] = useState(false);
  const [markFilter, setMarkFilter] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<number>>(new Set());
  const [hoverEdgeId, setHoverEdgeId] = useState<number | null>(null);
  const clipboardRef = useRef<Snapshot | null>(null);
  const suppressPortClickUntil = useRef(0);
  const canvasRef = useRef<HTMLDivElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const dataRef = useRef<ProjectData | null>(null);
  const undoStack = useRef<Snapshot[]>([]);
  const redoStack = useRef<Snapshot[]>([]);
  const chainCancel = useRef(false);
  const dragRef = useRef<
    | { kind: "pan"; startX: number; startY: number; vx: number; vy: number }
    | { kind: "node"; ids: number[]; startX: number; startY: number; starts: Map<number, { x: number; y: number }>; moved: boolean }
    | { kind: "group"; id: number; startX: number; startY: number; gx: number; gy: number; gw: number; gh: number; nodeStarts: Map<number, { x: number; y: number }>; moved: boolean }
    | { kind: "groupResize"; id: number; startX: number; startY: number; gw: number; gh: number; moved: boolean }
    | { kind: "marquee"; startWorld: { x: number; y: number } }
    | { kind: "connect"; fromId: number; moved: boolean }
    | null
  >(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ dist: number; k: number } | null>(null);

  const project = useQuery({
    queryKey: ["project", projectId ?? "latest"],
    queryFn: () => api.getProject(projectId ? { projectId } : {}),
    refetchInterval: (q) => (q.state.data?.nodes.some((n) => n.status === "running") ? 4000 : false),
  });
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.listProjects({}) });
  const assetsQuery = useQuery({ queryKey: ["assets"], queryFn: () => api.listAssets({}) });
  const templatesQuery = useQuery({ queryKey: ["workflow-templates"], queryFn: () => api.listWorkflowTemplates({}) });
  const data = project.data;
  const checkpointsQuery = useQuery({
    queryKey: ["checkpoints", data?.project.id],
    queryFn: () => api.listCheckpoints({ projectId: data!.project.id }),
    enabled: !!data,
  });
  const nodes = useMemo(() => data?.nodes ?? [], [data]);
  const edges = useMemo(() => data?.edges ?? [], [data]);
  const groups = useMemo(() => data?.groups ?? [], [data]);
  const takes = useMemo(() => data?.takes ?? [], [data]);
  const selectedId = selectedIds.length === 1 ? selectedIds[0]! : null;
  const selected = nodes.find((n) => n.id === selectedId) ?? null;
  const staleIds = useMemo(() => {
    const out = new Set<number>();
    for (const n of nodes) {
      const st = parseSettings(n.settings);
      if (n.status !== "done" || !st.inputFingerprint || st.kind === "note" || st.composed === "1") continue;
      const upstream = edges.filter((e) => e.toId === n.id)
        .map((e) => ({ role: e.role, node: nodes.find((x) => x.id === e.fromId) }))
        .filter((u): u is { role: EdgeRole; node: CanvasNode } => !!u.node && parseSettings(u.node.settings).bypass !== "1");
      if (inputFingerprint(n, upstream) !== st.inputFingerprint) out.add(n.id);
    }
    return out;
  }, [nodes, edges]);

  useEffect(() => { dataRef.current = data ?? null; }, [data]);

  useEffect(() => {
    if (data && data.project.id !== projectId) {
      setProjectId(data.project.id);
      localStorage.setItem("canvas-project-id", String(data.project.id));
    }
  }, [data, projectId]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setCanvasSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [data?.project.id]);

  const fittedFor = useRef<number | null>(null);
  useEffect(() => {
    if (!data || fittedFor.current === data.project.id) return;
    fittedFor.current = data.project.id;
    undoStack.current = [];
    redoStack.current = [];
    setHistoryTick((t) => t + 1);
    if (data.nodes.length === 0) return;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const ns = data.nodes;
    // Phones open on the middle shot. The fit control still shows the whole graph.
    if (window.canvasDemo && rect.width < 640 && data.project.id === 1) {
      const focus = ns.find(n => n.type === "video" && n.shotOrder === 1);
      if (focus) {
        const k = Math.min(1, (rect.width - 88) / focus.w, (rect.height - 108) / 480);
        setView({ k, x: 64 - focus.x*k, y: Math.max(12, (rect.height - 480*k)/2) - focus.y*k });
        return;
      }
    }
    const minX = Math.min(...ns.map((n) => n.x)), minY = Math.min(...ns.map((n) => n.y));
    const maxX = Math.max(...ns.map((n) => n.x + n.w)), maxY = Math.max(...ns.map((n) => n.y + (window.canvasDemo ? 525 : 300)));
    const k = Math.min(1, Math.max(0.18, Math.min(rect.width / (maxX - minX + 90), rect.height / (maxY - minY + 90))));
    setView({ k, x: (rect.width - (maxX - minX) * k) / 2 - minX * k, y: Math.max(16, (rect.height - (maxY - minY) * k) / 2 - minY * k) });
  }, [data]);

  const invalidate = useCallback(() => {
    setSaveState("saving");
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: ["project"] }),
      queryClient.invalidateQueries({ queryKey: ["projects"] }),
      queryClient.invalidateQueries({ queryKey: ["assets"] }),
      queryClient.invalidateQueries({ queryKey: ["workflow-templates"] }),
      queryClient.invalidateQueries({ queryKey: ["checkpoints"] }),
    ]).finally(() => setSaveState("saved"));
  }, [queryClient]);

  const say = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(""), 4600);
  }, []);
  const fail = useCallback((e: unknown) => say(e instanceof Error ? e.message : "操作失败，请重试"), [say]);

  const pushHistory = useCallback(() => {
    const d = dataRef.current;
    if (!d) return;
    undoStack.current.push(snapshotOf(d));
    if (undoStack.current.length > 50) undoStack.current.shift();
    redoStack.current = [];
    setHistoryTick((t) => t + 1);
  }, []);

  const restore = useCallback(async (snap: Snapshot) => {
    const d = dataRef.current;
    if (!d) return;
    await api.restoreSnapshot({ projectId: d.project.id, snapshot: snap });
    setSelectedIds([]);
    setSelectedEdgeId(null);
    setPosOverride({});
    setGroupOverride({});
    invalidate();
  }, [invalidate]);

  const undo = useCallback(async () => {
    const snap = undoStack.current.pop();
    const d = dataRef.current;
    if (!snap || !d) return;
    redoStack.current.push(snapshotOf(d));
    setHistoryTick((t) => t + 1);
    try { await restore(snap); say("已撤销"); } catch (e) { fail(e); }
  }, [restore, say, fail]);

  const redo = useCallback(async () => {
    const snap = redoStack.current.pop();
    const d = dataRef.current;
    if (!snap || !d) return;
    undoStack.current.push(snapshotOf(d));
    setHistoryTick((t) => t + 1);
    try { await restore(snap); say("已重做"); } catch (e) { fail(e); }
  }, [restore, say, fail]);

  const nodePos = (n: CanvasNode) => posOverride[n.id] ?? { x: n.x, y: n.y };
  const groupBox = (g: CanvasGroup) => groupOverride[g.id] ?? { x: g.x, y: g.y, w: g.w, h: g.h };

  const toWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: (clientX - rect.left - view.x) / view.k, y: (clientY - rect.top - view.y) / view.k };
  };

  const zoomAt = (clientX: number, clientY: number, factor: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    setView((v) => {
      const k = Math.min(2.2, Math.max(0.15, v.k * factor));
      const px = clientX - rect.left, py = clientY - rect.top;
      return { k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k };
    });
  };

  const fitView = useCallback(() => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || nodes.length === 0) { setView({ x: 40, y: 30, k: 1 }); return; }
    const minX = Math.min(...nodes.map((n) => n.x)), minY = Math.min(...nodes.map((n) => n.y));
    const maxX = Math.max(...nodes.map((n) => n.x + n.w)), maxY = Math.max(...nodes.map((n) => n.y + (window.canvasDemo ? 525 : 280)));
    const k = Math.min(1.4, Math.max(0.15, Math.min(rect.width / (maxX - minX + 120), rect.height / (maxY - minY + 120))));
    setView({ k, x: (rect.width - (maxX - minX) * k) / 2 - minX * k, y: (rect.height - (maxY - minY) * k) / 2 - minY * k });
  }, [nodes]);

  const centerOn = useCallback((n: CanvasNode) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    setView((v) => ({
      k: Math.max(v.k, 0.7),
      x: rect.width / 2 - (n.x + n.w / 2) * Math.max(v.k, 0.7),
      y: rect.height / 2 - (n.y + 140) * Math.max(v.k, 0.7),
    }));
  }, []);

  /** 生成一个节点：先收集上游参考图画面，再调服务端。 */
  const generateById = useCallback(async (nodeId: number, count = 1, force = false) => {
    const d = dataRef.current;
    if (!d) throw new Error("画布未加载");
    const refs: { role: EdgeRole; title: string; dataBase64: string; mimeType: "image/jpeg" }[] = [];
    const inEdges = d.edges.filter((e) => e.toId === nodeId && e.role !== "prompt" && e.role !== "soundtrack");
    for (const e of inEdges.slice(0, 4)) {
      const up = d.nodes.find((n) => n.id === e.fromId);
      if (!up?.mediaUrl || (up.type !== "image" && up.type !== "video")) continue;
      if (parseSettings(up.settings).bypass === "1") continue;
      const ref = await mediaToReference(up.mediaUrl, up.type);
      if (ref) refs.push({ role: e.role, title: up.title, ...ref });
    }
    return api.generateNode({ nodeId, count, force, references: refs.length ? refs : undefined });
  }, []);

  const generate = useMutation({
    mutationFn: (a: { nodeId: number; count?: number; force?: boolean }) => generateById(a.nodeId, a.count ?? 1, a.force ?? false),
    onSuccess: (r) => { invalidate(); say(r.message); },
    onError: fail,
  });

  const buildRunPlan = useCallback((ids: number[]) => {
    const d = dataRef.current;
    if (!d) return null;
    const ordered = topoSort(ids, d.edges)
      .map((id) => d.nodes.find((n) => n.id === id))
      .filter((n): n is CanvasNode => !!n
        && parseSettings(n.settings).bypass !== "1"
        && parseSettings(n.settings).kind !== "note"
        && parseSettings(n.settings).composed !== "1");
    const rows = ordered.map((n) => {
      const upstream = d.edges.filter((e) => e.toId === n.id)
        .map((e) => ({ role: e.role, node: d.nodes.find((x) => x.id === e.fromId) }))
        .filter((u): u is { role: EdgeRole; node: CanvasNode } => !!u.node && parseSettings(u.node.settings).bypass !== "1");
      const fp = inputFingerprint(n, upstream);
      const st = parseSettings(n.settings);
      const hasResult = n.type === "text" ? !!n.content.trim() : !!n.mediaUrl;
      const cached = n.status === "done" && hasResult && st.inputFingerprint === fp;
      const stale = n.status === "done" && hasResult && !!st.inputFingerprint && st.inputFingerprint !== fp;
      const hasTextInput = !!n.prompt.trim() || (n.type === "text" && !!n.content.trim())
        || upstream.some((u) => u.node.content.trim() || u.node.prompt.trim());
      const missing: string[] = [];
      if (!hasTextInput && !upstream.some((u) => u.node.mediaUrl)) missing.push("缺提示词/上游输入");
      for (const u of upstream) {
        if (u.role !== "prompt" && u.node.type !== "text" && !u.node.mediaUrl) {
          missing.push(`「${u.node.title}」尚无${ROLE_META[u.role].label}结果`);
        }
      }
      const semanticRefs = upstream.filter((u) => ["first_frame", "last_frame", "character", "style", "reference"].includes(u.role));
      const seconds = n.type === "video" ? 180 : n.type === "audio" ? 90 : 25;
      return { node: n, cached, stale, missing, semanticRefs, seconds, calls: cached ? 0 : 1 + (semanticRefs.length ? 1 : 0) };
    });
    return {
      rows,
      todo: rows.filter((r) => !r.cached),
      cached: rows.filter((r) => r.cached),
      calls: rows.reduce((a, r) => a + r.calls, 0),
      seconds: rows.filter((r) => !r.cached).reduce((a, r) => a + r.seconds, 0),
    };
  }, []);

  const executeChain = useCallback(async (ids: number[], forceIds: number[] = []) => {
    const d = dataRef.current;
    if (!d || chainProgress) return;
    const plan = buildRunPlan(ids);
    if (!plan) return;
    const todo = plan.todo.map((r) => r.node);
    if (todo.length === 0) {
      say(plan.cached.length ? `全部命中输入指纹缓存，跳过 ${plan.cached.length} 个节点` : "没有待运行的节点");
      return;
    }
    chainCancel.current = false;
    setChainFailure(null);
    let done = 0;
    try {
      for (let index = 0; index < todo.length; index++) {
        const n = todo[index]!;
        if (chainCancel.current) { say(`整链已停止，已完成 ${done} 个节点并保留结果`); break; }
        setChainProgress({ done, total: todo.length, title: n.title, nodeId: n.id });
        const r = await generateById(n.id, 1, forceIds.includes(n.id));
        invalidate();
        if (r.status === "error") {
          setChainFailure({
            nodeId: n.id, title: n.title, message: r.message,
            remainingIds: todo.slice(index + 1).map((x) => x.id),
          });
          break;
        }
        if (r.status === "running") {
          const deadline = Date.now() + 10 * 60 * 1000;
          let finished = false;
          let failure = "";
          while (Date.now() < deadline && !chainCancel.current) {
            await new Promise((res) => setTimeout(res, 3500));
            const fresh = await api.getProject({ projectId: d.project.id });
            dataRef.current = fresh;
            const cur = fresh.nodes.find((x) => x.id === n.id);
            const jobs = fresh.jobs.filter((j) => j.nodeId === n.id);
            if (jobs.some((j) => j.status === "cancelled") && cur?.status !== "running") {
              failure = "任务已取消";
              break;
            }
            if (cur && cur.status !== "running") {
              finished = cur.status === "done";
              if (!finished) failure = cur.error ?? "生成失败";
              break;
            }
          }
          invalidate();
          if (!finished && !chainCancel.current) {
            setChainFailure({
              nodeId: n.id, title: n.title,
              message: failure || "等待生成回写超时，可重试或跳过",
              remainingIds: todo.slice(index + 1).map((x) => x.id),
            });
            break;
          }
          if (chainCancel.current) break;
        }
        done++;
      }
      if (!chainCancel.current && done === todo.length) {
        say(`运行完成：生成 ${done} 个，缓存跳过 ${plan.cached.length} 个`);
      }
    } catch (e) { fail(e); } finally {
      setChainProgress(null);
      invalidate();
    }
  }, [chainProgress, buildRunPlan, generateById, invalidate, say, fail]);

  const runChain = useCallback((ids: number[], label = "运行预检") => {
    if (!ids.length) { say("先选择节点，或在画布上添加节点"); return; }
    setPreflight({ ids, label });
  }, [say]);

  const addNodeAt = useCallback(async (
    type: NodeType, x: number, y: number,
    options: { title?: string; content?: string; prompt?: string; settings?: string; openInspector?: boolean } = {},
  ) => {
    const d = dataRef.current;
    if (!d) return null;
    pushHistory();
    try {
      const r = await api.addNode({
        projectId: d.project.id, type, x: Math.round(x), y: Math.round(y),
        title: options.title, content: options.content, prompt: options.prompt, settings: options.settings,
      });
      invalidate();
      setSelectedIds([r.node.id]);
      if (options.openInspector !== false) setPanel("inspector");
      return r.node;
    } catch (e) { fail(e); return null; }
  }, [pushHistory, invalidate, fail]);

  const addNoteAt = useCallback(async (x: number, y: number) => {
    await addNodeAt("text", x, y, {
      title: "便签", content: "写下想法、待办或审片意见…",
      settings: JSON.stringify({ kind: "note", noteColor: "#e8a33d", aspect: "16:9", duration: "5", style: "", camera: "", negative: "", seed: "", bypass: "" }),
    });
  }, [addNodeAt]);

  const addFrameAt = useCallback(async (x: number, y: number) => {
    const d = dataRef.current;
    if (!d) return;
    pushHistory();
    try {
      await api.addGroup({
        projectId: d.project.id, title: `画框 ${d.groups.length + 1}`,
        x: Math.round(x), y: Math.round(y), w: 760, h: 520,
        color: GROUP_COLORS[d.groups.length % GROUP_COLORS.length],
      });
      invalidate();
      say("画框已添加，拖标题栏可整组移动");
    } catch (e) { fail(e); }
  }, [pushHistory, invalidate, say, fail]);

  const addNode = useMutation({
    mutationFn: async (type: NodeType) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      const cx = rect ? (rect.width / 2 - view.x) / view.k : 120;
      const cy = rect ? (rect.height / 2 - view.y) / view.k : 120;
      const offset = (nodes.length % 5) * 36;
      await addNodeAt(type, cx - 160 + offset, cy - 110 + offset);
    },
    onError: fail,
  });

  const updateNode = useMutation({
    mutationFn: (args: Parameters<typeof api.updateNode>[0]) => api.updateNode(args),
    onSuccess: invalidate, onError: fail,
  });

  const deleteSelected = useCallback(async () => {
    if (selectedEdgeId !== null) {
      pushHistory();
      try {
        await api.deleteEdge({ edgeId: selectedEdgeId });
        setSelectedEdgeId(null);
        invalidate();
        say("连线已删除");
      } catch (e) { fail(e); }
      return;
    }
    if (selectedIds.length === 0) return;
    pushHistory();
    try {
      await api.deleteNodes({ nodeIds: selectedIds });
      setSelectedIds([]);
      setPanel(null);
      invalidate();
      say(`已删除 ${selectedIds.length} 个节点（可撤销）`);
    } catch (e) { fail(e); }
  }, [selectedEdgeId, selectedIds, pushHistory, invalidate, say, fail]);

  const duplicateSelected = useCallback(async () => {
    const d = dataRef.current;
    if (!d || selectedIds.length === 0) return;
    pushHistory();
    try {
      const r = await api.pasteSubgraph({
        projectId: d.project.id, snapshot: subsetSnapshot(d, selectedIds), offsetX: 56, offsetY: 56,
      });
      invalidate();
      setSelectedIds(r.nodeIds);
      say(`已复制 ${r.nodeIds.length} 个节点，内部连线保留`);
    } catch (e) { fail(e); }
  }, [selectedIds, pushHistory, invalidate, say, fail]);

  const copySelected = useCallback(() => {
    const d = dataRef.current;
    if (!d || selectedIds.length === 0) return;
    clipboardRef.current = subsetSnapshot(d, selectedIds);
    say(`已复制 ${selectedIds.length} 个节点子图，Ctrl/⌘+V 粘贴`);
  }, [selectedIds, say]);

  const pasteClipboard = useCallback(async (at?: { x: number; y: number }) => {
    const d = dataRef.current;
    const snap = clipboardRef.current;
    if (!d || !snap) { say("剪贴板里还没有子图，先选中节点按 Ctrl/⌘+C"); return; }
    pushHistory();
    try {
      const minX = snap.nodes.length ? Math.min(...snap.nodes.map((n) => n.x)) : 0;
      const minY = snap.nodes.length ? Math.min(...snap.nodes.map((n) => n.y)) : 0;
      const r = await api.pasteSubgraph({
        projectId: d.project.id, snapshot: snap,
        offsetX: at ? at.x - minX : 72, offsetY: at ? at.y - minY : 72,
      });
      invalidate();
      setSelectedIds(r.nodeIds);
      say(`已粘贴 ${r.nodeIds.length} 个节点，内部连线保留`);
    } catch (e) { fail(e); }
  }, [pushHistory, invalidate, say, fail]);

  const addEdge = useMutation({
    mutationFn: (a: { fromId: number; toId: number; role?: EdgeRole }) =>
      api.addEdge({ projectId: data!.project.id, fromId: a.fromId, toId: a.toId, role: a.role }),
    onSuccess: (r) => {
      invalidate();
      say(`已连线（${ROLE_META[r.role].label}）：${ROLE_META[r.role].hint}，可在节点面板里改角色`);
    },
    onError: fail,
  });

  const arrange = useCallback(async () => {
    const d = dataRef.current;
    if (!d || d.nodes.length === 0) return;
    pushHistory();
    const layer = new Map<number, number>();
    for (const id of topoSort(d.nodes.map((n) => n.id), d.edges)) {
      const ups = d.edges.filter((e) => e.toId === id).map((e) => layer.get(e.fromId) ?? 0);
      layer.set(id, ups.length ? Math.max(...ups) + 1 : 0);
    }
    const perLayer = new Map<number, number>();
    const positions = d.nodes.map((n) => {
      const l = layer.get(n.id) ?? 0;
      const idx = perLayer.get(l) ?? 0;
      perLayer.set(l, idx + 1);
      return { nodeId: n.id, x: 60 + l * 440, y: 60 + idx * 380 };
    });
    try {
      await api.moveNodes({ positions });
      invalidate();
      window.setTimeout(fitView, 350);
      say("已按连线层级自动排布");
    } catch (e) { fail(e); }
  }, [pushHistory, invalidate, fitView, say, fail]);

  const groupSelected = useCallback(async () => {
    const d = dataRef.current;
    if (!d || selectedIds.length === 0) return;
    const sel = d.nodes.filter((n) => selectedIds.includes(n.id));
    const minX = Math.min(...sel.map((n) => n.x)) - 36;
    const minY = Math.min(...sel.map((n) => n.y)) - 64;
    const maxX = Math.max(...sel.map((n) => n.x + n.w)) + 36;
    const maxY = Math.max(...sel.map((n) => n.y + 320)) + 36;
    pushHistory();
    try {
      await api.addGroup({
        projectId: d.project.id, title: `分组 ${d.groups.length + 1}`,
        x: minX, y: minY, w: maxX - minX, h: maxY - minY,
        color: GROUP_COLORS[d.groups.length % GROUP_COLORS.length],
      });
      invalidate();
      say("已编组：拖分组标题栏可整组移动，双击标题改名");
    } catch (e) { fail(e); }
  }, [selectedIds, pushHistory, invalidate, say, fail]);

  const alignSelected = useCallback(async (axis: "x" | "y") => {
    const d = dataRef.current;
    if (!d || selectedIds.length < 2) return;
    const sel = d.nodes.filter((n) => selectedIds.includes(n.id));
    const target = axis === "x" ? Math.min(...sel.map((n) => n.x)) : Math.min(...sel.map((n) => n.y));
    pushHistory();
    try {
      await api.moveNodes({
        positions: sel.map((n) => ({
          nodeId: n.id, x: axis === "x" ? target : n.x, y: axis === "y" ? target : n.y,
        })),
      });
      invalidate();
    } catch (e) { fail(e); }
  }, [selectedIds, pushHistory, invalidate, fail]);

  const distributeSelected = useCallback(async (axis: "x" | "y") => {
    const d = dataRef.current;
    if (!d || selectedIds.length < 3) { say("至少选中 3 个节点才能等距分布"); return; }
    const sel = d.nodes.filter((n) => selectedIds.includes(n.id))
      .sort((a, b) => axis === "x" ? a.x - b.x : a.y - b.y);
    const first = sel[0]!, last = sel[sel.length - 1]!;
    const step = ((axis === "x" ? last.x - first.x : last.y - first.y) / (sel.length - 1));
    pushHistory();
    try {
      await api.moveNodes({
        positions: sel.map((n, i) => ({
          nodeId: n.id,
          x: axis === "x" ? first.x + step * i : n.x,
          y: axis === "y" ? first.y + step * i : n.y,
        })),
      });
      invalidate();
      say(axis === "x" ? "已水平等距分布" : "已垂直等距分布");
    } catch (e) { fail(e); }
  }, [selectedIds, pushHistory, invalidate, say, fail]);

  const saveCheckpoint = useCallback(async (title?: string) => {
    const d = dataRef.current;
    if (!d) return;
    try {
      await api.createCheckpoint({
        projectId: d.project.id,
        title: title || `检查点 ${new Date().toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}`,
        snapshot: snapshotOf(d),
      });
      invalidate();
      say("检查点已保存，可在资产库面板恢复");
    } catch (e) { fail(e); }
  }, [invalidate, say, fail]);

  const saveSelectionAsTemplate = useCallback(async () => {
    const d = dataRef.current;
    if (!d) return;
    const ids = selectedIds.length ? selectedIds : d.nodes.map((n) => n.id);
    if (!ids.length) { say("画布是空的，先添加节点"); return; }
    try {
      await api.saveWorkflowTemplate({
        title: `${d.project.title} · ${selectedIds.length ? "子图" : "整图"}模板`,
        description: `${ids.length} 个节点，含内部连线`,
        snapshot: subsetSnapshot(d, ids),
      });
      invalidate();
      say("已保存为自有模板，可在模板面板插入任意项目");
    } catch (e) { fail(e); }
  }, [selectedIds, invalidate, say, fail]);

  const saveSelectionAsAssetPack = useCallback(async () => {
    const d = dataRef.current;
    if (!d || selectedIds.length === 0) { say("先选中要保存为主体资产包的节点"); return; }
    try {
      const first = d.nodes.find((n) => n.id === selectedIds[0]);
      const r = await api.saveSelectionAsAssetPack({
        nodeIds: selectedIds,
        title: first ? `${first.title} 资产包` : "主体资产包",
        kind: "character",
        keep: "保留主体外观、服装与标志性特征",
        variable: "场景、动作、机位可变",
      });
      invalidate();
      say(`已保存资产包（${r.count} 项），可在资产库跨项目插入或 @ 引用`);
    } catch (e) { fail(e); }
  }, [selectedIds, invalidate, say, fail]);

  const forkTakeAt = useCallback(async (takeId: number, x: number, y: number) => {
    pushHistory();
    try {
      const r = await api.forkTake({ takeId, x: Math.round(x), y: Math.round(y) });
      invalidate();
      setSelectedIds([r.node.id]);
      setPanel("inspector");
      say("已把该 take 拆成独立节点分叉，原节点 Active take 不变");
    } catch (e) { fail(e); }
  }, [pushHistory, invalidate, say, fail]);

  const extractFrame = useCallback(async (node: CanvasNode, which: "first" | "last") => {
    const d = dataRef.current;
    if (!d || node.type !== "video" || !node.mediaUrl) { say("先生成视频，再抽帧回流"); return; }
    try {
      const duration = await probeDuration(node.mediaUrl, "video").catch(() => Number(parseSettings(node.settings).duration) || 5);
      const at = which === "first" ? 0.05 : Math.max(0.05, duration - 0.12);
      const blob = await captureVideoFrame(node.mediaUrl, at, 1280, 720);
      pushHistory();
      const saved = await api.saveCoverFrame({
        projectId: d.project.id,
        title: `${node.title} · ${which === "first" ? "首帧" : "尾帧"}`.slice(0, 80),
        dataBase64: bytesToBase64(new Uint8Array(await blob.arrayBuffer())),
        mimeType: "image/jpeg",
      });
      await api.addEdge({ projectId: d.project.id, fromId: node.id, toId: saved.node.id, role: "reference" });
      const shotList = d.nodes
        .filter((n) => n.type === "video" && parseSettings(n.settings).composed !== "1")
        .sort((a, b) => (a.shotOrder ?? 9999) - (b.shotOrder ?? 9999) || a.x - b.x);
      const idx = shotList.findIndex((n) => n.id === node.id);
      const next = which === "last" ? shotList[idx + 1] : undefined;
      if (next) {
        await api.addEdge({ projectId: d.project.id, fromId: saved.node.id, toId: next.id, role: "first_frame" });
        say(`已抽取尾帧并连到下一镜「${next.title}」的首帧输入（语义注入，不保证像素锁定）`);
      } else {
        say(`已抽取${which === "first" ? "首帧" : "尾帧"}为图片节点，可拖线连到下游首/尾帧输入`);
      }
      invalidate();
      setSelectedIds([saved.node.id]);
      setPanel("inspector");
    } catch (e) { fail(e); }
  }, [pushHistory, invalidate, say, fail]);

  const exportWorkflow = async () => {
    if (!data) return;
    let assets: unknown[] = [];
    let checkpoints: unknown[] = [];
    try {
      const pack = await api.exportPackageData({ projectId: data.project.id });
      assets = pack.assets;
      checkpoints = pack.checkpoints;
    } catch { /* 整包附加信息失败时仍导出画布 */ }
    const payload = {
      app: "canvasreel-studio", version: 3,
      title: data.project.title, exportedAt: new Date().toISOString(),
      snapshot: snapshotOf(data),
      assets, checkpoints,
      note: "媒体以 blobKey 引用保存在本应用；跨实例迁移时请同时下载成片与关键媒体。",
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${data.project.title}-工作流.json`;
    a.click();
    URL.revokeObjectURL(url);
    say("整包工程 JSON 已导出（含画布、资产清单与检查点）");
  };

  const importWorkflow = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        title?: string; snapshot?: Snapshot;
        assets?: Parameters<typeof api.importPackage>[0]["assets"];
        checkpoints?: Parameters<typeof api.importPackage>[0]["checkpoints"];
      };
      if (!parsed.snapshot || !Array.isArray(parsed.snapshot.nodes)) {
        throw new Error("这不是本应用导出的工作流 JSON");
      }
      const snapshot = {
        nodes: parsed.snapshot.nodes,
        edges: parsed.snapshot.edges ?? [],
        groups: parsed.snapshot.groups ?? [],
      };
      const r = parsed.assets || parsed.checkpoints
        ? await api.importPackage({
          title: `${parsed.title ?? "导入的工程"}（导入）`.slice(0, 80),
          snapshot, assets: parsed.assets ?? [], checkpoints: parsed.checkpoints ?? [],
        })
        : await api.importWorkflow({
          title: `${parsed.title ?? "导入的工作流"}（导入）`.slice(0, 80),
          snapshot,
        });
      invalidate();
      setProjectId(r.id);
      localStorage.setItem("canvas-project-id", String(r.id));
      fittedFor.current = null;
      setSelectedIds([]);
      setPanel(null);
      say("工作流已导入为新项目");
    } catch (e) { fail(e); }
  };

  const onCanvasPointerDown = (e: RPointerEvent) => {
    if (e.button === 0) { setContextMenu(null); setConnectMenu(null); }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      if (a && b) pinchRef.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), k: view.k };
      dragRef.current = null;
      return;
    }
    const target = e.target as HTMLElement;
    if (target === e.currentTarget || target.dataset.canvasBg) {
      if (mode === "select" || e.shiftKey) {
        const w = toWorld(e.clientX, e.clientY);
        dragRef.current = { kind: "marquee", startWorld: w };
        setMarquee({ x1: w.x, y1: w.y, x2: w.x, y2: w.y });
      } else {
        dragRef.current = { kind: "pan", startX: e.clientX, startY: e.clientY, vx: view.x, vy: view.y };
      }
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
  };

  const onCanvasPointerMove = (e: RPointerEvent) => {
    if (pointersRef.current.has(e.pointerId)) pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    setMouseWorld(toWorld(e.clientX, e.clientY));
    if (pointersRef.current.size === 2 && pinchRef.current) {
      const [a, b] = [...pointersRef.current.values()];
      if (a && b) {
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        const targetK = Math.min(2.2, Math.max(0.15, pinchRef.current.k * (dist / pinchRef.current.dist)));
        zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, targetK / view.k);
      }
      return;
    }
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.kind === "pan") {
      setView((v) => ({ ...v, x: drag.vx + e.clientX - drag.startX, y: drag.vy + e.clientY - drag.startY }));
    } else if (drag.kind === "marquee") {
      const w = toWorld(e.clientX, e.clientY);
      setMarquee({ x1: drag.startWorld.x, y1: drag.startWorld.y, x2: w.x, y2: w.y });
    } else if (drag.kind === "connect") {
      drag.moved = true;
    } else if (drag.kind === "node") {
      let dx = (e.clientX - drag.startX) / view.k, dy = (e.clientY - drag.startY) / view.k;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 2) { drag.moved = true; pushHistory(); }
      if (drag.moved) {
        const primaryId = drag.ids[0];
        const primary = nodes.find((n) => n.id === primaryId);
        const primaryStart = primaryId !== undefined ? drag.starts.get(primaryId) : undefined;
        let guideX: number | undefined;
        let guideY: number | undefined;
        if (primary && primaryStart && !e.altKey) {
          const threshold = 9 / view.k;
          const movingX = [primaryStart.x + dx, primaryStart.x + dx + primary.w / 2, primaryStart.x + dx + primary.w];
          const movingY = [primaryStart.y + dy, primaryStart.y + dy + 130, primaryStart.y + dy + 260];
          let bestX = threshold + 1;
          let bestY = threshold + 1;
          for (const other of nodes) {
            if (drag.ids.includes(other.id)) continue;
            const op = nodePos(other);
            for (const candidate of [op.x, op.x + other.w / 2, op.x + other.w]) {
              for (const moving of movingX) {
                const delta = candidate - moving;
                if (Math.abs(delta) < bestX) { bestX = Math.abs(delta); guideX = candidate; dx += delta; }
              }
            }
            for (const candidate of [op.y, op.y + 130, op.y + 260]) {
              for (const moving of movingY) {
                const delta = candidate - moving;
                if (Math.abs(delta) < bestY) { bestY = Math.abs(delta); guideY = candidate; dy += delta; }
              }
            }
          }
          if (bestX > threshold) guideX = undefined;
          if (bestY > threshold) guideY = undefined;
        }
        setGuides({ x: guideX, y: guideY });
        const finalDx = dx, finalDy = dy;
        setPosOverride((p) => {
          const next = { ...p };
          for (const [id, s] of drag.starts) next[id] = { x: s.x + finalDx, y: s.y + finalDy };
          return next;
        });
      }
    } else if (drag.kind === "group") {
      const dx = (e.clientX - drag.startX) / view.k, dy = (e.clientY - drag.startY) / view.k;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 2) { drag.moved = true; pushHistory(); }
      if (drag.moved) {
        setGroupOverride((p) => ({ ...p, [drag.id]: { x: drag.gx + dx, y: drag.gy + dy, w: drag.gw, h: drag.gh } }));
        setPosOverride((p) => {
          const next = { ...p };
          for (const [id, s] of drag.nodeStarts) next[id] = { x: s.x + dx, y: s.y + dy };
          return next;
        });
      }
    } else if (drag.kind === "groupResize") {
      const dx = (e.clientX - drag.startX) / view.k, dy = (e.clientY - drag.startY) / view.k;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 2) { drag.moved = true; pushHistory(); }
      if (drag.moved) {
        const g = groups.find((x) => x.id === drag.id);
        if (g) {
          setGroupOverride((p) => ({
            ...p,
            [drag.id]: { x: g.x, y: g.y, w: Math.max(200, drag.gw + dx), h: Math.max(140, drag.gh + dy) },
          }));
        }
      }
    }
  };

  const onCanvasPointerUp = (e: RPointerEvent) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    const drag = dragRef.current;
    dragRef.current = null;
    setGuides({});
    if (!drag) return;
    if (drag.kind === "connect") {
      suppressPortClickUntil.current = Date.now() + 250;
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const nodeEl = el?.closest("[data-node]") as HTMLElement | null;
      const targetId = nodeEl ? Number(nodeEl.dataset.node) : null;
      const from = nodes.find((n) => n.id === drag.fromId);
      const to = targetId ? nodes.find((n) => n.id === targetId) : null;
      if (from && to && to.id !== from.id) {
        const roles = compatibleRoles(from, to);
        if (!roles.length) {
          say(`「${TYPE_META[from.type].label}」不能连入「${TYPE_META[to.type].label}」：端口类型不兼容`);
          setConnectFrom(null);
        } else {
          pushHistory();
          addEdge.mutate({ fromId: from.id, toId: to.id, role: roles[0] });
          setConnectFrom(null);
        }
      } else if (drag.moved) {
        const world = toWorld(e.clientX, e.clientY);
        setConnectMenu({ fromId: drag.fromId, x: e.clientX, y: e.clientY, worldX: world.x, worldY: world.y });
      }
      return;
    }
    if (drag.kind === "pan") {
      if (Math.abs(e.clientX - drag.startX) + Math.abs(e.clientY - drag.startY) < 4) {
        setSelectedIds([]);
        setSelectedEdgeId(null);
        if (panel === "inspector") setPanel(null);
        setConnectFrom(null);
      }
    } else if (drag.kind === "marquee") {
      if (marquee) {
        const minX = Math.min(marquee.x1, marquee.x2), maxX = Math.max(marquee.x1, marquee.x2);
        const minY = Math.min(marquee.y1, marquee.y2), maxY = Math.max(marquee.y1, marquee.y2);
        const hit = nodes
          .filter((n) => n.x + n.w > minX && n.x < maxX && n.y + 200 > minY && n.y < maxY)
          .map((n) => n.id);
        setSelectedIds(hit);
        if (hit.length > 1) say(`已框选 ${hit.length} 个节点，可整组拖动、编组或运行所选链`);
        if (hit.length === 1) setPanel("inspector");
      }
      setMarquee(null);
    } else if (drag.kind === "node" && drag.moved) {
      const positions = drag.ids
        .map((id) => {
          const pos = posOverride[id];
          return pos ? { nodeId: id, x: pos.x, y: pos.y } : null;
        })
        .filter((p): p is { nodeId: number; x: number; y: number } => !!p);
      if (positions.length) {
        void api.moveNodes({ positions }).then(invalidate).catch(fail);
      }
    } else if (drag.kind === "group" && drag.moved) {
      const box = groupOverride[drag.id];
      const positions = [...drag.nodeStarts.keys()]
        .map((id) => {
          const pos = posOverride[id];
          return pos ? { nodeId: id, x: pos.x, y: pos.y } : null;
        })
        .filter((p): p is { nodeId: number; x: number; y: number } => !!p);
      void (async () => {
        try {
          if (box) await api.updateGroup({ groupId: drag.id, x: Math.round(box.x), y: Math.round(box.y) });
          if (positions.length) await api.moveNodes({ positions });
          invalidate();
        } catch (err) { fail(err); }
      })();
    } else if (drag.kind === "groupResize" && drag.moved) {
      const box = groupOverride[drag.id];
      if (box) {
        void api.updateGroup({ groupId: drag.id, w: Math.round(box.w), h: Math.round(box.h) })
          .then(invalidate).catch(fail);
      }
    }
  };

  const startNodeDrag = (e: RPointerEvent, n: CanvasNode) => {
    if ((e.target as HTMLElement).closest("button,input,textarea,select,a,video,audio")) return;
    e.stopPropagation();
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    let ids: number[];
    if (e.shiftKey) {
      ids = selectedIds.includes(n.id) ? selectedIds.filter((id) => id !== n.id) : [...selectedIds, n.id];
      setSelectedIds(ids);
      if (!ids.includes(n.id)) return;
    } else if (selectedIds.includes(n.id) && selectedIds.length > 1) {
      ids = selectedIds;
    } else {
      ids = [n.id];
      setSelectedIds(ids);
      setPanel("inspector");
    }
    setSelectedEdgeId(null);
    const starts = new Map<number, { x: number; y: number }>();
    for (const id of ids) {
      const node = nodes.find((x) => x.id === id);
      if (node) starts.set(id, nodePos(node));
    }
    dragRef.current = { kind: "node", ids, startX: e.clientX, startY: e.clientY, starts, moved: false };
    canvasRef.current?.setPointerCapture(e.pointerId);
  };

  const startGroupDrag = (e: RPointerEvent, g: CanvasGroup) => {
    if ((e.target as HTMLElement).closest("button,input")) return;
    e.stopPropagation();
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const box = groupBox(g);
    const nodeStarts = new Map<number, { x: number; y: number }>();
    for (const n of nodes) {
      const pos = nodePos(n);
      const cx = pos.x + n.w / 2, cy = pos.y + 60;
      if (cx > box.x && cx < box.x + box.w && cy > box.y && cy < box.y + box.h) {
        nodeStarts.set(n.id, pos);
      }
    }
    dragRef.current = {
      kind: "group", id: g.id, startX: e.clientX, startY: e.clientY,
      gx: box.x, gy: box.y, gw: box.w, gh: box.h, nodeStarts, moved: false,
    };
    canvasRef.current?.setPointerCapture(e.pointerId);
  };

  const clickPort = (n: CanvasNode, kind: "in" | "out", role?: EdgeRole) => {
    if (Date.now() < suppressPortClickUntil.current) return;
    if (kind === "out") {
      setConnectFrom(n.id);
      say(`已选中「${n.title}」的${TYPE_META[n.type].label}输出，再点目标节点左侧带标签的输入口`);
    } else if (connectFrom !== null && connectFrom !== n.id) {
      const from = nodes.find((x) => x.id === connectFrom);
      if (!from) return;
      const roles = compatibleRoles(from, n);
      const chosen = role && roles.includes(role) ? role : roles[0];
      if (!chosen) {
        say(`端口不兼容：「${TYPE_META[from.type].label}」不能作为「${role ? ROLE_META[role].label : "输入"}」连入${TYPE_META[n.type].label}节点`);
        return;
      }
      pushHistory();
      addEdge.mutate({ fromId: connectFrom, toId: n.id, role: chosen });
      setConnectFrom(null);
    } else {
      say("先从上游节点右侧输出口拖线，或点输出口后再点这里");
    }
  };

  const startPortDrag = (e: RPointerEvent, n: CanvasNode) => {
    e.stopPropagation();
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    setConnectFrom(n.id);
    setMouseWorld(toWorld(e.clientX, e.clientY));
    dragRef.current = { kind: "connect", fromId: n.id, moved: false };
    canvasRef.current?.setPointerCapture(e.pointerId);
  };

  // 键盘快捷键
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("input,textarea,select,[contenteditable]")) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void (e.shiftKey ? redo() : undo());
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        void redo();
      } else if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        void duplicateSelected();
      } else if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      } else if (mod && e.key.toLowerCase() === "c") {
        e.preventDefault();
        copySelected();
      } else if (mod && e.key.toLowerCase() === "v") {
        e.preventDefault();
        void pasteClipboard(mouseWorld ?? undefined);
      } else if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelectedIds(nodes.map((n) => n.id));
      } else if (mod && e.key.toLowerCase() === "g") {
        e.preventDefault();
        void groupSelected();
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveCheckpoint();
      } else if (mod && e.key === "Enter") {
        e.preventDefault();
        runChain(selectedIds.length ? selectedIds : nodes.map((n) => n.id), selectedIds.length ? "运行所选链预检" : "运行整链预检");
      } else if (e.key === " " && !mod) {
        e.preventDefault();
        setMode((m) => m === "hand" ? "select" : "hand");
      } else if (e.key.toLowerCase() === "v" && !mod) {
        setMode("select");
      } else if (e.key.toLowerCase() === "h" && !mod) {
        setMode("hand");
      } else if (e.key.toLowerCase() === "n" && !mod) {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (rect) void addNoteAt((rect.width / 2 - view.x) / view.k - 150, (rect.height / 2 - view.y) / view.k - 90);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        void deleteSelected();
      } else if (e.key.toLowerCase() === "l" && !mod) {
        setHideEdges((v) => !v);
      } else if ((e.key === "[" || e.key === "]") && selectedIds.length === 1) {
        const d = dataRef.current;
        const node = d?.nodes.find((n) => n.id === selectedIds[0]);
        if (d && node) {
          const own = d.takes.filter((t) => t.nodeId === node.id);
          if (own.length > 1) {
            const active = activeTakeOf(node, d.takes);
            const idx = Math.max(0, own.findIndex((t) => t.id === active?.id));
            const next = own[(idx + (e.key === "]" ? 1 : -1) + own.length) % own.length]!;
            pushHistory();
            void api.selectTake({ takeId: next.id }).then(() => { invalidate(); say(`Active take 已切换到 ${next.label}`); }).catch(fail);
          }
        }
      } else if (e.key.toLowerCase() === "f") {
        fitView();
      } else if (e.key === "Escape") {
        setConnectFrom(null);
        setSearchOpen(false);
        setPanel(null);
        setSelectedEdgeId(null);
        setContextMenu(null);
        setConnectMenu(null);
        setPreflight(null);
        setReviewOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, duplicateSelected, deleteSelected, fitView, runChain, selectedIds, nodes, copySelected, pasteClipboard, mouseWorld, groupSelected, saveCheckpoint, addNoteAt, view, pushHistory, invalidate, say, fail]);

  const shots = useMemo(
    () => nodes.filter((n) => n.type === "video" && parseSettings(n.settings).composed !== "1")
      .sort((a, b) => (a.shotOrder ?? 9999) - (b.shotOrder ?? 9999) || a.x - b.x),
    [nodes],
  );
  const composedFilms = useMemo(
    () => nodes.filter((n) => n.type === "video" && parseSettings(n.settings).composed === "1"),
    [nodes],
  );
  const playableShots = shots.filter((n) => n.mediaUrl);
  const audioNodes = useMemo(() => nodes.filter((n) => n.type === "audio"), [nodes]);
  const soundtrack = audioNodes.find((n) => n.id === soundtrackId && n.mediaUrl)
    ?? audioNodes.find((n) => n.mediaUrl && edges.some((e) => e.fromId === n.id && e.role === "soundtrack"))
    ?? null;

  const timelineManifest = useMemo(() => {
    const payload = {
      shots: shots.map((n) => {
        const st = parseSettings(n.settings);
        const take = activeTakeOf(n, takes);
        return {
          id: n.id, title: n.title, activeTakeId: take?.id ?? null, blobKey: n.blobKey,
          trimStart: st.trimStart || "0", trimEnd: st.trimEnd || "", speed: st.speed || "1",
          volume: st.volume || "1", subtitle: st.subtitle || "", transition: st.transition || "fade",
          transitionSeconds: st.transitionSeconds || "0.5",
        };
      }),
      soundtrackId: soundtrack?.id ?? null,
      soundtrackBlobKey: soundtrack?.blobKey ?? null,
    };
    return { payload, hash: simpleHash(JSON.stringify(payload)) };
  }, [shots, takes, soundtrack]);
  const latestFilm = composedFilms[composedFilms.length - 1] ?? null;
  const timelineDirty = playableShots.length > 0 && (
    !latestFilm || parseSettings(latestFilm.settings).manifestHash !== timelineManifest.hash
  );

  const seedTemplate = async () => {
    if (!data) return;
    pushHistory();
    try {
      const pid = data.project.id;
      const t = await api.addNode({ projectId: pid, type: "text", x: 60, y: 120, title: "创意", content: "一只纸飞机穿过清晨的城市，在屋顶之间飞向日出" });
      const i = await api.addNode({ projectId: pid, type: "image", x: 460, y: 90, title: "关键帧（首帧）", prompt: "纸飞机掠过城市屋顶，清晨金色阳光，电影感" });
      const v = await api.addNode({ projectId: pid, type: "video", x: 880, y: 120, title: "镜头 1", prompt: "镜头跟随纸飞机穿过屋顶，缓慢推进，晨光洒落" });
      await api.addEdge({ projectId: pid, fromId: t.node.id, toId: i.node.id });
      await api.addEdge({ projectId: pid, fromId: i.node.id, toId: v.node.id });
      invalidate();
      setView({ x: 20, y: 40, k: 0.72 });
      say("示例流程已建好：图片以「首帧」角色连入视频，点「运行整链」一次跑完");
    } catch (e) { fail(e); }
  };

  const exportShotList = () => {
    if (!data) return;
    const lines = [`# ${data.project.title} · 镜头清单`, ""];
    shots.forEach((n, i) => {
      const s = parseSettings(n.settings);
      const inputs = edges.filter((e) => e.toId === n.id)
        .map((e) => {
          const up = nodes.find((x) => x.id === e.fromId);
          return up ? `${ROLE_META[e.role].label}←${up.title}` : "";
        }).filter(Boolean).join("；");
      lines.push(
        `## 镜头 ${i + 1}：${n.title}`,
        `- 状态：${STATUS_LABEL[n.status]}（版本 ${takes.filter((t) => t.nodeId === n.id).length} 个）`,
        `- 画幅/时长：${s.aspect || "16:9"} / ${s.duration || "5"} 秒${s.camera ? ` · ${s.camera}` : ""}`,
        `- 输入：${inputs || "无"}`,
        `- 提示词：${n.prompt || "（未填）"}`, "",
      );
    });
    if (audioNodes.length) {
      lines.push("## 音轨", ...audioNodes.map((n) => `- ${n.title}：${n.prompt || "（未填）"}`), "");
    }
    const blob = new Blob([lines.join("\n")], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${data.project.title}-镜头清单.md`; a.click();
    URL.revokeObjectURL(url);
  };

  if (project.isPending) {
    return <div className="flex h-[100dvh] items-center justify-center bg-[var(--bg)] text-[var(--dim)]">正在打开画布…</div>;
  }
  if (project.error || !data) {
    return (
      <div className="flex h-[100dvh] flex-col items-center justify-center gap-3 bg-[var(--bg)] px-6 text-center">
        <p className="text-[var(--text)]">画布加载失败</p>
        <button type="button" onClick={() => void project.refetch()} className="rounded-full bg-[var(--accent)] px-5 py-2 font-medium text-[var(--on-accent)]">重试</button>
      </div>
    );
  }

  const runningCount = nodes.filter((n) => n.status === "running").length;
  const queuedCount = nodes.filter((n) => n.status === "queued").length;
  const errorCount = nodes.filter((n) => n.status === "error").length;
  const markedNodes = markFilter
    ? nodes.filter((n) => parseSettings(n.settings).mark === markFilter)
    : [];
  const hiddenNodeIds = new Set<number>();
  for (const g of groups) {
    if (!collapsedGroups.has(g.id)) continue;
    const box = groupBox(g);
    for (const n of nodes) {
      const pos = nodePos(n);
      const cx = pos.x + n.w / 2, cy = pos.y + 60;
      if (cx > box.x && cx < box.x + box.w && cy > box.y && cy < box.y + box.h) hiddenNodeIds.add(n.id);
    }
  }
  const nodesInGroup = (g: CanvasGroup) => {
    const box = groupBox(g);
    return nodes.filter((n) => {
      const pos = nodePos(n);
      const cx = pos.x + n.w / 2, cy = pos.y + 60;
      return cx > box.x && cx < box.x + box.w && cy > box.y && cy < box.y + box.h;
    });
  };
  void historyTick;

  return (
    <div className="flex h-[100dvh] flex-col bg-[var(--bg)] text-[var(--text)]">
      {window.canvasDemo && <div className="flex shrink-0 items-center gap-3 border-b border-[var(--border)] bg-[#29241d] px-3 py-2 text-xs text-[#ffe0a8]">
        <strong className="shrink-0">案例演示</strong>
        <span className="min-w-0 flex-1">生成回放 · 刷新重置<span className="hidden sm:inline"> · 可编辑、上传与合成，离开前请导出</span></span>
        <button type="button" className="shrink-0 underline md:hidden" onClick={()=>setPanel("timeline")}>时间线</button>
        <a className="shrink-0 rounded-full bg-[#ffbf59] px-3 py-1 font-semibold text-[#211504]" href="./film/paper-boat.mp4" target="_blank" rel="noreferrer">▶ 成片 15s</a>
        <a className="hidden sm:inline" href="https://github.com/FuzzyLogic112/canvasreel-studio" target="_blank" rel="noreferrer">GitHub ↗</a>
      </div>}
      <header className="pt-safe z-30 flex min-w-0 items-center gap-0.5 border-b border-[var(--border)] bg-[var(--surface)] px-1 py-2 sm:gap-1 sm:px-2">
        <button type="button" aria-label="项目画廊" onClick={() => setPanel(panel === "projects" ? null : "projects")}
          className="flex min-w-0 max-w-[30vw] shrink items-center gap-2 rounded-lg px-2 py-1 text-left hover:bg-[var(--canvas)] sm:max-w-[26vw]">
          <FolderOpen size={18} className="shrink-0 text-[var(--accent)]" />
          <span className="min-w-0">
            <span className="font-display block truncate text-base font-semibold leading-5">{data.project.title}</span>
            <span className="hidden truncate text-[11px] leading-4 text-[var(--dim)] sm:block" role="status">
              {window.canvasDemo ? "临时编辑 · 未写入服务器" : saveState === "saving" ? "保存中…" : `已自动保存 ${new Date(data.project.updatedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`}
              {staleIds.size ? ` · ${staleIds.size} 个已过期` : ""}
            </span>
          </span>
        </button>
        <div className="ml-auto flex min-w-0 items-center gap-0.5 [&>button]:shrink-0 [&>button]:whitespace-nowrap">
          <button type="button" aria-label="撤销" disabled={undoStack.current.length === 0}
            onClick={() => void undo()} className="rounded-lg p-2 hover:bg-[var(--canvas)] disabled:opacity-30">
            <Undo2 size={17} />
          </button>
          <button type="button" aria-label="重做" disabled={redoStack.current.length === 0}
            onClick={() => void redo()} className="hidden rounded-lg p-2 hover:bg-[var(--canvas)] disabled:opacity-30 sm:block">
            <Redo2 size={17} />
          </button>
          <button type="button" aria-label="命令面板" onClick={() => setSearchOpen(true)}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-sm text-[var(--dim)] hover:bg-[var(--canvas)]">
            <Command size={15} /> <span className="hidden lg:inline">命令 / 搜索</span>
            <span className="font-mono-num hidden text-[11px] xl:inline">⌘K</span>
          </button>
          <button type="button" aria-label="资产库" onClick={() => setPanel(panel === "library" ? null : "library")}
            className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm hover:bg-[var(--canvas)]">
            <Library size={16} /> <span className="hidden md:inline">资产</span>
          </button>
          <button type="button" aria-label="脚本表" onClick={() => setPanel(panel === "script" ? null : "script")}
            className="hidden items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm hover:bg-[var(--canvas)] sm:flex">
            <Table2 size={16} /> <span className="hidden lg:inline">脚本表</span>
          </button>
          <button type="button" aria-label="运行整链"
            disabled={!!chainProgress || nodes.length === 0}
            onClick={() => runChain(selectedIds.length > 1 ? selectedIds : nodes.map((n) => n.id), selectedIds.length > 1 ? "运行所选链预检" : "运行整链预检")}
            className="flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-40">
            {chainProgress ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
            <span className="hidden sm:inline">{selectedIds.length > 1 ? "运行所选" : "运行"}</span>
          </button>
          <button type="button" aria-label="合成成片" onClick={() => setPanel(panel === "compose" ? null : "compose")}
            className="relative flex items-center gap-1 rounded-lg border border-[var(--accent)] px-2.5 py-1.5 text-sm font-semibold text-[var(--accent)] hover:bg-[var(--canvas)]">
            <Film size={16} /> <span className="hidden sm:inline">合成</span>
            {timelineDirty && <span className="absolute -bottom-2 -right-1 z-10 rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">未合成</span>}
          </button>
          <button type="button" aria-label="镜头时间线" onClick={() => setPanel(panel === "timeline" ? null : "timeline")}
            className="hidden items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm hover:bg-[var(--canvas)] md:flex">
            <ListVideo size={16} /> <span className="hidden lg:inline">时间线</span>
          </button>
          <button type="button" aria-label="全局运行状态"
            onClick={() => setPanel(panel === "queue" ? null : "queue")}
            className="hidden items-center gap-1.5 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs text-[var(--dim)] hover:bg-[var(--canvas)] lg:flex">
            <span className={`h-2 w-2 rounded-full ${runningCount ? "pulse-dot bg-[var(--accent)]" : errorCount ? "bg-red-400" : "bg-emerald-400"}`} />
            {runningCount ? `生成中 ${runningCount}` : queuedCount ? `排队 ${queuedCount}` : errorCount ? `失败 ${errorCount}` : staleIds.size ? `过期 ${staleIds.size}` : "就绪"}
          </button>
          <button type="button" aria-label="生成队列" onClick={() => setPanel(panel === "queue" ? null : "queue")}
            className="relative rounded-lg px-2.5 py-1.5 text-sm hover:bg-[var(--canvas)]">
            <span className="hidden sm:inline">队列</span><Clock3 size={16} className="sm:hidden" />
            {runningCount > 0 && <span className="pulse-dot ml-1 inline-block h-2 w-2 rounded-full bg-[var(--accent)]" />}
          </button>
          <button type="button" aria-label="使用说明与快捷键" onClick={() => setPanel(panel === "help" ? null : "help")}
            className="hidden rounded-lg p-2 hover:bg-[var(--canvas)] sm:block"><CircleHelp size={17} /></button>
        </div>
      </header>

      {chainProgress && (
        <div role="status" className="z-30 flex items-center gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm">
          <Loader2 size={16} className="animate-spin text-[var(--accent)]" />
          <span className="min-w-0 flex-1 truncate">
            整链运行 {chainProgress.done + 1}/{chainProgress.total}：正在生成「{chainProgress.title}」
          </span>
          <button type="button" aria-label="停止整链运行"
            onClick={() => { chainCancel.current = true; }}
            className="flex shrink-0 items-center gap-1 rounded-full border border-[var(--border)] px-3 py-1 text-xs">
            <Square size={12} /> 停止
          </button>
        </div>
      )}

      {chainFailure && (
        <div role="alert" className="z-30 flex flex-wrap items-center gap-2 border-b border-red-500/40 bg-[#2b1d1d] px-4 py-2.5 text-sm">
          <TriangleAlert size={17} className="shrink-0 text-red-400" />
          <span className="min-w-0 flex-1">
            「{chainFailure.title}」失败：{chainFailure.message}
            <span className="text-[var(--dim)]"> 已完成节点保留，后面还有 {chainFailure.remainingIds.length} 个待运行。</span>
          </span>
          <button type="button" className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)]"
            onClick={() => { const f = chainFailure; setChainFailure(null); void executeChain([f.nodeId, ...f.remainingIds], [f.nodeId]); }}>
            就地重试
          </button>
          <button type="button" className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs"
            onClick={() => { setSelectedIds([chainFailure.nodeId]); setPanel("inspector"); }}>
            改词重试
          </button>
          <button type="button" className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs"
            onClick={() => { const f = chainFailure; setChainFailure(null); void executeChain(f.remainingIds); }}>
            跳过继续
          </button>
          <button type="button" aria-label="关闭失败提示" className="rounded-lg p-1.5" onClick={() => setChainFailure(null)}><X size={15} /></button>
        </div>
      )}

      {/* 画布 */}
      <div
        ref={canvasRef}
        role="application"
        aria-label="无限画布：拖动画布平移，滚轮或双指缩放，Shift 拖动框选多节点，从节点右侧类型化输出口拖线到目标或空白处，右键或双击空白处打开添加菜单"
        className="relative flex-1 touch-none overflow-hidden"
        style={{
          backgroundColor: "var(--canvas)",
          backgroundImage: "radial-gradient(var(--dot) 1.2px, transparent 1.2px)",
          backgroundSize: `${26 * view.k}px ${26 * view.k}px`,
          backgroundPosition: `${view.x}px ${view.y}px`,
          cursor: connectFrom ? "crosshair" : mode === "select" ? "default" : "grab",
        }}
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onCanvasPointerMove}
        onPointerUp={onCanvasPointerUp}
        onPointerCancel={onCanvasPointerUp}
        onWheel={(e) => zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.1 : 0.9)}
        onContextMenu={(e) => {
          e.preventDefault();
          const nodeEl = (e.target as HTMLElement).closest("[data-node]") as HTMLElement | null;
          const nodeId = nodeEl ? Number(nodeEl.dataset.node) : null;
          if (nodeId && !selectedIds.includes(nodeId)) setSelectedIds([nodeId]);
          const w = toWorld(e.clientX, e.clientY);
          setContextMenu({ x: e.clientX, y: e.clientY, worldX: w.x, worldY: w.y, nodeId });
        }}
        onDoubleClick={(e) => {
          const target = e.target as HTMLElement;
          if (target === e.currentTarget || target.dataset.canvasBg) {
            const w = toWorld(e.clientX, e.clientY);
            setContextMenu({ x: e.clientX, y: e.clientY, worldX: w.x, worldY: w.y, nodeId: null });
          }
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("application/x-canvas-take")) e.preventDefault();
        }}
        onDrop={(e) => {
          const takeId = Number(e.dataTransfer.getData("application/x-canvas-take"));
          if (!takeId) return;
          e.preventDefault();
          const w = toWorld(e.clientX, e.clientY);
          void forkTakeAt(takeId, w.x - 160, w.y - 80);
        }}
      >
        <div data-canvas-bg="1" className="absolute inset-0" />
        <div className="absolute left-0 top-0" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, transformOrigin: "0 0" }}>
          {groups.map((g) => (
            <GroupFrame
              key={g.id} group={g}
              box={collapsedGroups.has(g.id) ? { ...groupBox(g), h: 48 } : groupBox(g)}
              collapsed={collapsedGroups.has(g.id)}
              nodeCount={nodesInGroup(g).length}
              onToggleCollapse={() => setCollapsedGroups((prev) => {
                const next = new Set(prev);
                if (next.has(g.id)) next.delete(g.id); else next.add(g.id);
                return next;
              })}
              onRunGroup={() => runChain(nodesInGroup(g).map((n) => n.id), `运行分组「${g.title}」预检`)}
              onDragStart={startGroupDrag}
              onResizeStart={(e, grp) => {
                e.stopPropagation();
                pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
                const box = groupBox(grp);
                dragRef.current = {
                  kind: "groupResize", id: grp.id, startX: e.clientX, startY: e.clientY,
                  gw: box.w, gh: box.h, moved: false,
                };
                canvasRef.current?.setPointerCapture(e.pointerId);
              }}
              onRename={(title) => {
                pushHistory();
                void api.updateGroup({ groupId: g.id, title }).then(invalidate).catch(fail);
              }}
              onColor={() => {
                pushHistory();
                const idx = GROUP_COLORS.indexOf(g.color);
                const next = GROUP_COLORS[(idx + 1) % GROUP_COLORS.length]!;
                void api.updateGroup({ groupId: g.id, color: next }).then(invalidate).catch(fail);
              }}
              onDelete={() => {
                pushHistory();
                void api.deleteGroup({ groupId: g.id }).then(() => { invalidate(); say("分组已删除，节点保留"); }).catch(fail);
              }}
            />
          ))}

          <svg className="absolute left-0 top-0 overflow-visible" width="1" height="1" aria-hidden="true">
            {!hideEdges && edges.map((e) => {
              const from = nodes.find((n) => n.id === e.fromId);
              const to = nodes.find((n) => n.id === e.toId);
              if (!from || !to || hiddenNodeIds.has(from.id) || hiddenNodeIds.has(to.id)) return null;
              const fp = nodePos(from), tp = nodePos(to);
              const x1 = fp.x + from.w, y1 = fp.y + 42, x2 = tp.x, y2 = tp.y + portY(e.role);
              const bend = Math.max(50, Math.abs(x2 - x1) / 2);
              const d = `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
              const isSel = e.id === selectedEdgeId;
              const touchesSelection = selectedIds.includes(e.fromId) || selectedIds.includes(e.toId);
              const dimmed = selectedIds.length > 0 && !touchesSelection;
              const staleEdge = staleIds.has(e.toId);
              return (
                <g key={e.id}>
                  <path d={d} fill="none" stroke="transparent" strokeWidth={18}
                    style={{ pointerEvents: "stroke", cursor: "pointer" }}
                    onMouseEnter={() => setHoverEdgeId(e.id)}
                    onMouseLeave={() => setHoverEdgeId(null)}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setSelectedEdgeId(e.id);
                      setSelectedIds([]);
                      say(`连线「${from.title} → ${to.title}」· ${ROLE_META[e.role].label}，按 Delete 删除，在目标节点面板里改角色`);
                    }} />
                  <path d={d} fill="none" stroke={staleEdge ? "#f87171" : ROLE_META[e.role].color}
                    strokeWidth={isSel || touchesSelection || hoverEdgeId === e.id ? 3.6 : 2.1} opacity={dimmed ? 0.16 : isSel || touchesSelection || hoverEdgeId === e.id ? 1 : 0.72}
                    strokeDasharray={parseSettings(from.settings).bypass === "1" || staleEdge ? "6 5" : undefined}
                    style={{ pointerEvents: "none" }} />
                </g>
              );
            })}
            {connectFrom !== null && mouseWorld && (() => {
              const from = nodes.find((n) => n.id === connectFrom);
              if (!from) return null;
              const fp = nodePos(from);
              const x1 = fp.x + from.w, y1 = fp.y + 42;
              const bend = Math.max(50, Math.abs(mouseWorld.x - x1) / 2);
              return <path d={`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${mouseWorld.x - bend} ${mouseWorld.y}, ${mouseWorld.x} ${mouseWorld.y}`}
                fill="none" stroke="var(--accent)" strokeWidth={2.2} strokeDasharray="6 5" style={{ pointerEvents: "none" }} />;
            })()}
          </svg>

          {/* 连线角色标签 */}
          {!hideEdges && view.k >= 0.42 && edges.map((e) => {
            const from = nodes.find((n) => n.id === e.fromId);
            const to = nodes.find((n) => n.id === e.toId);
            if (!from || !to || hiddenNodeIds.has(from.id) || hiddenNodeIds.has(to.id)) return null;
            const touchesSelection = selectedIds.includes(e.fromId) || selectedIds.includes(e.toId);
            if (selectedIds.length > 0 && !touchesSelection && e.role === "prompt" && hoverEdgeId !== e.id) return null;
            const fp = nodePos(from), tp = nodePos(to);
            const mx = (fp.x + from.w + tp.x) / 2, my = (fp.y + 42 + tp.y + portY(e.role)) / 2;
            const take = activeTakeOf(from, takes);
            return (
              <span key={`label-${e.id}`}
                className="pointer-events-none absolute z-[5] -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10px] font-medium"
                style={{
                  left: mx, top: my,
                  color: staleIds.has(e.toId) ? "#fecaca" : ROLE_META[e.role].color,
                  borderColor: staleIds.has(e.toId) ? "#f87171" : `${ROLE_META[e.role].color}88`,
                  backgroundColor: "rgba(23,24,26,.92)",
                  opacity: selectedIds.length > 0 && !touchesSelection ? 0.35 : 1,
                }}>
                {hoverEdgeId === e.id ? `${from.title} → ${to.title} · ` : ""}{ROLE_META[e.role].label}{take ? ` · ${take.label}` : ""}{staleIds.has(e.toId) ? " · 已过期" : ""}
              </span>
            );
          })}
          {guides.x !== undefined && (
            <div aria-hidden="true" className="pointer-events-none absolute top-[-10000px] z-[7] h-[20000px] w-px bg-[var(--accent)]" style={{ left: guides.x }} />
          )}
          {guides.y !== undefined && (
            <div aria-hidden="true" className="pointer-events-none absolute left-[-10000px] z-[7] h-px w-[20000px] bg-[var(--accent)]" style={{ top: guides.y }} />
          )}

          {marquee && (
            <div className="pointer-events-none absolute z-[6] rounded border-2 border-dashed border-[var(--accent)] bg-[var(--accent)]/10"
              style={{
                left: Math.min(marquee.x1, marquee.x2), top: Math.min(marquee.y1, marquee.y2),
                width: Math.abs(marquee.x2 - marquee.x1), height: Math.abs(marquee.y2 - marquee.y1),
              }} />
          )}

          {nodes.filter((n) => !hiddenNodeIds.has(n.id)).map((n) => {
            const pos = nodePos(n);
            const viewLeft = -view.x / view.k - 80;
            const viewTop = -view.y / view.k - 80;
            const viewRight = viewLeft + (canvasSize.w || 1200) / view.k + 160;
            const viewBottom = viewTop + (canvasSize.h || 800) / view.k + 160;
            const visible = pos.x + n.w > viewLeft && pos.x < viewRight && pos.y + 360 > viewTop && pos.y < viewBottom;
            const ownTakes = takes.filter((t) => t.nodeId === n.id).slice(0, 8);
            return (
              <NodeCard
                key={n.id} node={n} pos={pos}
                selected={selectedIds.includes(n.id)}
                connectSource={n.id === connectFrom}
                connectingFrom={connectFrom ? nodes.find((x) => x.id === connectFrom) ?? null : null}
                takes={ownTakes}
                activeTake={activeTakeOf(n, takes)}
                stale={staleIds.has(n.id)}
                zoom={view.k}
                visible={visible}
                shotIndex={shots.findIndex((x) => x.id === n.id)}
                onDragStart={startNodeDrag}
                onSelect={() => {
                  if (selectedIds.length <= 1) { setSelectedIds([n.id]); setPanel("inspector"); }
                }}
                onPort={clickPort}
                onPortDragStart={startPortDrag}
                onGenerate={(force) => generate.mutate({ nodeId: n.id, force })}
                onTake={(takeId) => {
                  pushHistory();
                  void api.selectTake({ takeId }).then(() => { invalidate(); say("Active take 已切换，下游会按新版本判断是否过期"); }).catch(fail);
                }}
                onRetry={() => generate.mutate({ nodeId: n.id, force: true })}
                dimmed={!!markFilter && parseSettings(n.settings).mark !== markFilter}
                job={data.jobs.find((j) => j.nodeId === n.id && j.status === "running") ?? null}
                onCancelJob={(jobId) => void api.cancelJob({ jobId }).then((r) => { invalidate(); say(r.message); }).catch(fail)}
                onForkTake={(takeId) => void forkTakeAt(takeId, pos.x + n.w + 70, pos.y + 40)}
                generating={generate.isPending}
              />
            );
          })}
        </div>

        {nodes.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center px-6">
            <div className="w-full max-w-2xl">
              <p className="font-mono-num text-xs text-[var(--accent)]">NODE CANVAS / VIDEO PIPELINE</p>
              <h1 className="font-display mt-2 text-3xl font-semibold">从一句创意，到一条可交付的成片</h1>
              <p className="mt-2 max-w-xl text-sm leading-6 text-[var(--dim)]">
                脚本、角色资产、首尾帧、镜头、音轨和合成都在同一张画布。连线带类型与角色，每次生成保留 takes，换版后下游自动标过期。
              </p>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <button type="button" onClick={() => void seedTemplate()}
                  className="rounded-2xl border border-[var(--accent)] bg-[var(--surface)] p-4 text-left hover:bg-[var(--surface2)]">
                  <Clapperboard size={22} className="text-[var(--accent)]" />
                  <span className="mt-2 block font-semibold">路径 A · 示例链路</span>
                  <span className="mt-1 block text-sm leading-6 text-[var(--dim)]">创意 → 首帧 → 镜头，先跑通一条最小生产链。</span>
                </button>
                <button type="button" onClick={() => setPanel("templates")}
                  className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left hover:bg-[var(--surface2)]">
                  <LayoutTemplate size={22} className="text-[var(--accent)]" />
                  <span className="mt-2 block font-semibold">路径 B · 专业模板</span>
                  <span className="mt-1 block text-sm leading-6 text-[var(--dim)]">首尾帧、角色一致性、脚本拆镜、产品展示，或插入自有模板。</span>
                </button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2 text-sm">
                <button type="button" className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2"
                  onClick={() => void addNodeAt("text", 80, 80, { title: "脚本", content: "在这里写故事梗概或完整脚本，然后在节点面板里拆成分镜。" })}>
                  从脚本开始
                </button>
                <button type="button" className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2" onClick={() => setPanel("library")}>
                  从资产库插入角色
                </button>
                <button type="button" className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2" onClick={() => setSearchOpen(true)}>
                  ⌘K 命令面板
                </button>
              </div>
              <p className="mt-3 text-xs text-[var(--dim)]">双击或右键空白处添加节点；从输出口拖线到空白处可直接建兼容下游。</p>
            </div>
          </div>
        )}

        {nodes.some((n) => parseSettings(n.settings).mark) && (
          <div className="absolute right-3 top-3 z-20 flex max-w-[72vw] flex-wrap items-center gap-1 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-sm" aria-label="颜色标记过滤">
            <Filter size={14} className="ml-1 text-[var(--dim)]" />
            {MARK_COLORS.slice(1).map((m) => {
              const count = nodes.filter((n) => parseSettings(n.settings).mark === m.value).length;
              if (!count) return null;
              return (
                <button key={m.value} type="button" aria-label={`只看${m.label}`} aria-pressed={markFilter === m.value}
                  onClick={() => setMarkFilter(markFilter === m.value ? "" : m.value)}
                  className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs ${markFilter === m.value ? "bg-[var(--canvas)] font-semibold" : ""}`}>
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: m.color }} /> {count}
                </button>
              );
            })}
            {markFilter && (
              <>
                <button type="button" className="rounded-lg bg-[var(--accent)] px-2.5 py-1 text-xs font-semibold text-[var(--on-accent)]"
                  onClick={() => runChain(markedNodes.map((n) => n.id), "运行同色标记组预检")}>
                  整组运行 {markedNodes.length}
                </button>
                <button type="button" className="rounded-lg px-2 py-1 text-xs text-[var(--dim)]" onClick={() => setMarkFilter("")}>清除</button>
              </>
            )}
          </div>
        )}

        {/* 左侧工具条 */}
        <div className="absolute left-3 top-3 z-20 flex flex-col gap-1 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1 shadow-sm">
          <button type="button" aria-label="平移模式" aria-pressed={mode === "hand"} onClick={() => setMode("hand")}
            className={`rounded-xl p-2 ${mode === "hand" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "hover:bg-[var(--canvas)]"}`}>
            <Hand size={17} />
          </button>
          <button type="button" aria-label="框选模式" aria-pressed={mode === "select"} onClick={() => setMode("select")}
            className={`rounded-xl p-2 ${mode === "select" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "hover:bg-[var(--canvas)]"}`}>
            <SquareDashedMousePointer size={17} />
          </button>
          <button type="button" aria-label="按连线层级自动排布" onClick={() => void arrange()}
            className="rounded-xl p-2 hover:bg-[var(--canvas)]"><Network size={17} /></button>
          <button type="button" aria-label="小地图开关" aria-pressed={showMinimap} onClick={() => setShowMinimap(!showMinimap)}
            className={`rounded-xl p-2 ${showMinimap ? "bg-[var(--canvas)]" : "hover:bg-[var(--canvas)]"}`}>
            <MapIcon size={17} />
          </button>
          <button type="button" aria-label={hideEdges ? "显示连线" : "隐藏连线"} aria-pressed={hideEdges}
            title={hideEdges ? "显示连线（L）" : "隐藏连线（L）"} onClick={() => setHideEdges(!hideEdges)}
            className={`rounded-xl p-2 ${hideEdges ? "bg-[var(--accent)] text-[var(--on-accent)]" : "hover:bg-[var(--canvas)]"}`}>
            {hideEdges ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
          <div className="my-1 border-t border-[var(--border)]" />
          {(Object.keys(TYPE_META) as NodeType[]).map((t) => {
            const M = TYPE_META[t];
            return (
              <button key={t} type="button" aria-label={`添加${M.label}节点`} title={`添加${M.label}节点`}
                disabled={addNode.isPending} onClick={() => addNode.mutate(t)}
                className="hidden rounded-xl p-2 hover:bg-[var(--canvas)] xl:block">
                <M.icon size={17} style={{ color: M.color }} />
              </button>
            );
          })}
          <button type="button" aria-label="添加便签" title="添加便签"
            onClick={() => {
              const rect = canvasRef.current?.getBoundingClientRect();
              if (rect) void addNoteAt((rect.width / 2 - view.x) / view.k - 150, (rect.height / 2 - view.y) / view.k - 90);
            }}
            className="rounded-xl p-2 hover:bg-[var(--canvas)]"><StickyNote size={17} /></button>
          <button type="button" aria-label="添加画框" title="添加画框"
            onClick={() => {
              const rect = canvasRef.current?.getBoundingClientRect();
              if (rect) void addFrameAt((rect.width / 2 - view.x) / view.k - 380, (rect.height / 2 - view.y) / view.k - 260);
            }}
            className="rounded-xl p-2 hover:bg-[var(--canvas)]"><Frame size={17} /></button>
          <button type="button" aria-label="导出整包工程 JSON" onClick={() => void exportWorkflow()}
            className="rounded-xl p-2 hover:bg-[var(--canvas)]"><FileDown size={17} /></button>
          <button type="button" aria-label="导入工作流 JSON" onClick={() => importRef.current?.click()}
            className="rounded-xl p-2 hover:bg-[var(--canvas)]"><FileUp size={17} /></button>
          <input ref={importRef} type="file" accept="application/json,.json" className="hidden"
            aria-label="选择工作流 JSON 文件"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void importWorkflow(f); e.target.value = ""; }} />
        </div>

        {/* 小地图 */}
        {showMinimap && nodes.length > 0 && (
          <Minimap
            nodes={nodes} groups={groups} view={view} canvasSize={canvasSize}
            onJump={(wx, wy) => {
              const rect = canvasRef.current?.getBoundingClientRect();
              if (!rect) return;
              setView((v) => ({ ...v, x: rect.width / 2 - wx * v.k, y: rect.height / 2 - wy * v.k }));
            }}
          />
        )}

        {/* 缩放控制 */}
        <div className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] p-1 shadow-lg">
          <button type="button" aria-label="平移模式" aria-pressed={mode === "hand"} onClick={() => setMode("hand")}
            className={`hidden rounded-full p-2 sm:block ${mode === "hand" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "hover:bg-[var(--canvas)]"}`}><Hand size={15} /></button>
          <button type="button" aria-label="框选模式" aria-pressed={mode === "select"} onClick={() => setMode("select")}
            className={`hidden rounded-full p-2 sm:block ${mode === "select" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "hover:bg-[var(--canvas)]"}`}><SquareDashedMousePointer size={15} /></button>
          <button type="button" aria-label="撤销" disabled={undoStack.current.length === 0} onClick={() => void undo()}
            className="hidden rounded-full p-2 hover:bg-[var(--canvas)] disabled:opacity-30 sm:block"><Undo2 size={15} /></button>
          <button type="button" aria-label="重做" disabled={redoStack.current.length === 0} onClick={() => void redo()}
            className="hidden rounded-full p-2 hover:bg-[var(--canvas)] disabled:opacity-30 sm:block"><Redo2 size={15} /></button>
          <button type="button" aria-label="缩小" className="rounded-full p-2 hover:bg-[var(--canvas)]"
            onClick={() => { const r = canvasRef.current?.getBoundingClientRect(); if (r) zoomAt(r.left + r.width / 2, r.top + r.height / 2, 0.85); }}>
            <Minus size={16} />
          </button>
          <span className="font-mono-num w-12 text-center text-xs text-[var(--dim)]">{Math.round(view.k * 100)}%</span>
          <button type="button" aria-label="放大" className="rounded-full p-2 hover:bg-[var(--canvas)]"
            onClick={() => { const r = canvasRef.current?.getBoundingClientRect(); if (r) zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.18); }}>
            <Plus size={16} />
          </button>
          <button type="button" aria-label="适应全部节点" className="rounded-full p-2 hover:bg-[var(--canvas)]" onClick={fitView}>
            <Maximize size={16} />
          </button>
        </div>

        {connectFrom !== null && (
          <div className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--on-accent)]">
            <Link2 size={15} /> 点目标左侧带标签输入口，或拖到空白处建兼容节点
            <button type="button" aria-label="取消连线" onClick={() => setConnectFrom(null)}><X size={15} /></button>
          </div>
        )}

        {/* 多选工具条 */}
        {selectedIds.length > 1 && (
          <div className="absolute bottom-16 left-1/2 z-20 flex max-w-[94vw] -translate-x-1/2 items-center gap-1 overflow-x-auto rounded-full border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-lg">
            <span className="shrink-0 px-2 text-xs font-medium text-[var(--dim)]">已选 {selectedIds.length}</span>
            <button type="button" onClick={() => void runChain(selectedIds)}
              className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)]">
              <Play size={13} /> 运行所选链
            </button>
            <button type="button" aria-label="编组所选节点" onClick={() => void groupSelected()}
              className="flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs hover:bg-[var(--canvas)]">
              <Group size={14} /> 编组
            </button>
            <button type="button" aria-label="左对齐所选节点" onClick={() => void alignSelected("x")}
              className="shrink-0 rounded-full p-2 hover:bg-[var(--canvas)]"><AlignStartVertical size={15} /></button>
            <button type="button" aria-label="顶对齐所选节点" onClick={() => void alignSelected("y")}
              className="shrink-0 rounded-full p-2 hover:bg-[var(--canvas)]"><AlignStartHorizontal size={15} /></button>
            <button type="button" aria-label="水平等距分布" onClick={() => void distributeSelected("x")}
              className="shrink-0 rounded-full px-2.5 py-1.5 text-xs hover:bg-[var(--canvas)]">等距</button>
            <button type="button" aria-label="保存所选为资产包" onClick={() => void saveSelectionAsAssetPack()}
              className="flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-xs hover:bg-[var(--canvas)]">
              <UserRound size={14} /> 资产包
            </button>
            <button type="button" aria-label="保存所选为模板" onClick={() => void saveSelectionAsTemplate()}
              className="hidden shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-xs hover:bg-[var(--canvas)] sm:flex">
              <LayoutTemplate size={14} /> 存模板
            </button>
            <button type="button" aria-label="复制所选节点" onClick={() => void duplicateSelected()}
              className="shrink-0 rounded-full p-2 hover:bg-[var(--canvas)]"><Copy size={15} /></button>
            <button type="button" aria-label="删除所选节点" onClick={() => void deleteSelected()}
              className="shrink-0 rounded-full p-2 text-red-500 hover:bg-[var(--canvas)]"><Trash2 size={15} /></button>
          </div>
        )}
      </div>

      {/* 移动端添加栏 */}
      <nav aria-label="添加节点" className="pb-safe z-30 flex items-center justify-around border-t border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 xl:hidden">
        {(Object.keys(TYPE_META) as NodeType[]).map((t) => {
          const M = TYPE_META[t];
          return (
            <button key={t} type="button" aria-label={`添加${M.label}节点`} disabled={addNode.isPending}
              onClick={() => addNode.mutate(t)}
              className="flex flex-col items-center gap-0.5 rounded-xl px-4 py-1.5 text-xs">
              <M.icon size={20} style={{ color: M.color }} /> {M.label}
            </button>
          );
        })}
      </nav>

      {notice && (
        <div role="status" className="fixed bottom-24 left-1/2 z-50 w-max max-w-[92vw] -translate-x-1/2 rounded-full bg-[var(--text)] px-4 py-2 text-center text-sm text-[var(--bg)] shadow-lg">
          {notice}
        </div>
      )}

      {contextMenu && (
        <ContextMenu
          menu={contextMenu}
          node={contextMenu.nodeId ? nodes.find((n) => n.id === contextMenu.nodeId) ?? null : null}
          selectedCount={selectedIds.length}
          hasClipboard={!!clipboardRef.current}
          onClose={() => setContextMenu(null)}
          onAddNode={(type) => { void addNodeAt(type, contextMenu.worldX, contextMenu.worldY); setContextMenu(null); }}
          onAddNote={() => { void addNoteAt(contextMenu.worldX, contextMenu.worldY); setContextMenu(null); }}
          onAddFrame={() => { void addFrameAt(contextMenu.worldX, contextMenu.worldY); setContextMenu(null); }}
          onPaste={() => { void pasteClipboard({ x: contextMenu.worldX, y: contextMenu.worldY }); setContextMenu(null); }}
          onRun={() => {
            const ids = contextMenu.nodeId ? [contextMenu.nodeId] : selectedIds;
            runChain(ids, contextMenu.nodeId ? "单节点运行预检" : "运行所选链预检");
            setContextMenu(null);
          }}
          onDuplicate={() => { void duplicateSelected(); setContextMenu(null); }}
          onCopy={() => { copySelected(); setContextMenu(null); }}
          onGroup={() => { void groupSelected(); setContextMenu(null); }}
          onSaveAssetPack={() => { void saveSelectionAsAssetPack(); setContextMenu(null); }}
          onSaveTemplate={() => { void saveSelectionAsTemplate(); setContextMenu(null); }}
          onCheckpoint={() => { void saveCheckpoint(); setContextMenu(null); }}
          onDelete={() => { void deleteSelected(); setContextMenu(null); }}
          onFit={() => { fitView(); setContextMenu(null); }}
          onArrange={() => { void arrange(); setContextMenu(null); }}
          onMark={(color) => {
            pushHistory();
            for (const id of selectedIds.length ? selectedIds : contextMenu.nodeId ? [contextMenu.nodeId] : []) {
              const node = nodes.find((n) => n.id === id);
              if (node) updateNode.mutate({ nodeId: id, settings: JSON.stringify({ ...parseSettings(node.settings), mark: color }) });
            }
            say(color ? "颜色标记已设置，可在画布右上过滤并整组运行" : "颜色标记已清除");
            setContextMenu(null);
          }}
          onExtractFrame={(which) => {
            const node = contextMenu.nodeId ? nodes.find((n) => n.id === contextMenu.nodeId) : null;
            setContextMenu(null);
            if (node) void extractFrame(node, which);
          }}
        />
      )}

      {connectMenu && (() => {
        const from = nodes.find((n) => n.id === connectMenu.fromId);
        if (!from) return null;
        return (
          <ConnectMenu
            menu={connectMenu} from={from}
            onClose={() => { setConnectMenu(null); setConnectFrom(null); }}
            onCreate={async (type, role) => {
              const created = await addNodeAt(type, connectMenu.worldX, connectMenu.worldY - 40, { openInspector: true });
              if (created) {
                pushHistory();
                addEdge.mutate({ fromId: from.id, toId: created.id, role });
              }
              setConnectMenu(null);
              setConnectFrom(null);
            }}
          />
        );
      })()}

      {preflight && (() => {
        const plan = buildRunPlan(preflight.ids);
        if (!plan) return null;
        return (
          <PreflightModal
            label={preflight.label} plan={plan}
            onClose={() => setPreflight(null)}
            onConfirm={() => {
              const ids = preflight.ids;
              setPreflight(null);
              void executeChain(ids);
            }}
          />
        );
      })()}

      {onboarding && nodes.length > 0 && (
        <div className="fixed inset-x-3 bottom-24 z-40 mx-auto max-w-xl rounded-2xl border border-[var(--accent)] bg-[var(--surface)] p-4 shadow-2xl md:bottom-6" role="dialog" aria-label="新手引导">
          <div className="flex items-start gap-3">
            <MousePointerClick size={22} className="mt-0.5 shrink-0 text-[var(--accent)]" />
            <div className="min-w-0 flex-1">
              <h2 className="font-semibold">这张画布现在按生产链工作</h2>
              <p className="mt-1 text-sm leading-6 text-[var(--dim)]">
                从输出口拖线到空白处建下游；节点底部历史条切换 Active take；上游换版后下游亮「已过期」；运行前先预检，合成前看「未合成」徽标。
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className="rounded-lg bg-[var(--accent)] px-3 py-2 text-sm font-semibold text-[var(--on-accent)]"
                  onClick={() => { localStorage.setItem("canvas-onboarding-v2", "done"); setOnboarding(false); }}>
                  知道了
                </button>
                <button type="button" className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm"
                  onClick={() => { localStorage.setItem("canvas-onboarding-v2", "done"); setOnboarding(false); setPanel("help"); }}>
                  看快捷键与结构
                </button>
              </div>
            </div>
            <button type="button" aria-label="关闭新手引导" className="rounded-lg p-1.5"
              onClick={() => { localStorage.setItem("canvas-onboarding-v2", "done"); setOnboarding(false); }}>
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {searchOpen && (
        <SearchPalette
          nodes={nodes}
          onClose={() => setSearchOpen(false)}
          onPick={(n) => {
            setSearchOpen(false);
            setSelectedIds([n.id]);
            setPanel("inspector");
            centerOn(n);
          }}
          onCommand={(command) => {
            setSearchOpen(false);
            if (command === "run") runChain(selectedIds.length ? selectedIds : nodes.map((n) => n.id), "命令面板运行预检");
            else if (command === "compose") setPanel("compose");
            else if (command === "timeline") setPanel("timeline");
            else if (command === "library") setPanel("library");
            else if (command === "script") setPanel("script");
            else if (command === "templates") setPanel("templates");
            else if (command === "projects") setPanel("projects");
            else if (command === "queue") setPanel("queue");
            else if (command === "checkpoint") void saveCheckpoint();
            else if (command === "note") {
              const rect = canvasRef.current?.getBoundingClientRect();
              if (rect) void addNoteAt((rect.width / 2 - view.x) / view.k - 150, (rect.height / 2 - view.y) / view.k - 90);
            } else if (command === "frame") {
              const rect = canvasRef.current?.getBoundingClientRect();
              if (rect) void addFrameAt((rect.width / 2 - view.x) / view.k - 380, (rect.height / 2 - view.y) / view.k - 260);
            } else if (command === "arrange") void arrange();
            else if (command === "fit") fitView();
            else if (command === "review") setReviewOpen(true);
            else if (command.startsWith("add:")) addNode.mutate(command.slice(4) as NodeType);
          }}
        />
      )}

      {panel === "inspector" && selected && (
        <Inspector
          key={selected.id} node={selected} nodes={nodes} edges={edges}
          takes={takes.filter((t) => t.nodeId === selected.id)}
          onClose={() => setPanel(null)}
          onUpdate={(patch) => { pushHistory(); updateNode.mutate({ nodeId: selected.id, ...patch }); }}
          stale={staleIds.has(selected.id)}
          assets={assetsQuery.data?.assets ?? []}
          onGenerate={(count, force) => generate.mutate({ nodeId: selected.id, count, force })}
          generating={generate.isPending || selected.status === "running"}
          onDelete={() => void deleteSelected()}
          onDuplicate={() => void duplicateSelected()}
          onDeleteEdge={(id) => {
            pushHistory();
            void api.deleteEdge({ edgeId: id }).then(invalidate).catch(fail);
          }}
          onEdgeRole={(edgeId, role) => {
            pushHistory();
            void api.updateEdgeRole({ edgeId, role })
              .then(() => { invalidate(); say(`连线角色已改为「${ROLE_META[role].label}」`); })
              .catch(fail);
          }}
          onUploaded={() => { invalidate(); say("媒体已上传到节点，旧结果已存入版本历史"); }}
          onError={fail}
          say={say}
          onSelectNode={(id) => setSelectedIds([id])}
          onBeforeChange={pushHistory}
          onChanged={invalidate}
          onSaveAsset={(kind) => {
            void api.saveNodeAsAsset({ nodeId: selected.id, kind })
              .then(() => { invalidate(); say("已保存到跨项目资产库"); }).catch(fail);
          }}
          onInsertAsset={(assetId) => {
            void api.insertAsset({
              assetId, projectId: data.project.id,
              x: selected.x - 400, y: selected.y, targetNodeId: selected.id,
            }).then(() => { invalidate(); say("资产已插入并连到当前节点（语义参考，不保证像素锁定）"); }).catch(fail);
          }}
          onForkTake={(takeId) => void forkTakeAt(takeId, selected.x + selected.w + 70, selected.y + 40)}
          onExtractFrame={(which) => void extractFrame(selected, which)}
        />
      )}

      {panel === "templates" && (
        <aside aria-label="工作流模板" className="fixed inset-x-0 bottom-0 z-40 max-h-[72dvh] overflow-y-auto rounded-t-3xl border-t border-[var(--border)] bg-[var(--surface)] p-4 pb-safe shadow-2xl md:inset-x-auto md:left-1/2 md:bottom-6 md:w-[560px] md:-translate-x-1/2 md:rounded-3xl md:border">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold">工作流模板</h2>
            <button type="button" aria-label="关闭模板" onClick={() => setPanel(null)} className="rounded-full p-2 hover:bg-[var(--canvas)]"><X size={18} /></button>
          </div>
          <p className="mt-1 text-sm text-[var(--dim)]">借鉴 Flora / Krea / LibTV 的常用链路，载入后改掉占位文字即可。</p>
          <ul className="mt-3 space-y-2">
            {TEMPLATES.map((t) => (
              <li key={t.id}>
                <button type="button" aria-label={`载入模板 ${t.title}`}
                  onClick={() => {
                    const rect = canvasRef.current?.getBoundingClientRect();
                    const cx = rect ? (rect.width / 2 - view.x) / view.k : 100;
                    const cy = rect ? (rect.height / 2 - view.y) / view.k : 100;
                    pushHistory();
                    void api.createTemplate({ projectId: data.project.id, template: t.id, x: Math.round(cx - 560), y: Math.round(cy - 220) })
                      .then((r) => { invalidate(); setPanel(null); say(r.message); })
                      .catch(fail);
                  }}
                  className="w-full rounded-2xl bg-[var(--canvas)] px-4 py-3 text-left hover:outline hover:outline-[var(--accent)]">
                  <span className="block font-medium">{t.title}</span>
                  <span className="mt-0.5 block text-sm leading-6 text-[var(--dim)]">{t.desc}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-5 border-t border-[var(--border)] pt-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold">我的模板</h3>
              <button type="button" onClick={() => void saveSelectionAsTemplate()}
                className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs">
                保存{selectedIds.length ? "所选子图" : "整图"}为模板
              </button>
            </div>
            {(templatesQuery.data?.templates ?? []).length === 0 && (
              <p className="mt-2 text-sm text-[var(--dim)]">还没有自有模板。框选一组节点后保存，之后可插入任意项目。</p>
            )}
            <ul className="mt-2 space-y-2">
              {(templatesQuery.data?.templates ?? []).map((t) => (
                <li key={t.id} className="flex items-center gap-2 rounded-2xl bg-[var(--canvas)] px-3.5 py-3">
                  <button type="button" className="min-w-0 flex-1 text-left"
                    onClick={() => {
                      const rect = canvasRef.current?.getBoundingClientRect();
                      const cx = rect ? (rect.width / 2 - view.x) / view.k : 100;
                      const cy = rect ? (rect.height / 2 - view.y) / view.k : 100;
                      pushHistory();
                      void api.applyWorkflowTemplate({ templateId: t.id, projectId: data.project.id, x: Math.round(cx - 400), y: Math.round(cy - 220) })
                        .then((r) => { invalidate(); setSelectedIds(r.nodeIds); setPanel(null); say("自有模板已插入"); })
                        .catch(fail);
                    }}>
                    <span className="block truncate font-medium">{t.title}</span>
                    <span className="block text-xs text-[var(--dim)]">{t.nodeCount} 个节点{t.description ? ` · ${t.description}` : ""}</span>
                  </button>
                  <button type="button" aria-label={`删除模板 ${t.title}`}
                    onClick={() => void api.deleteWorkflowTemplate({ templateId: t.id }).then(invalidate).catch(fail)}
                    className="shrink-0 rounded-lg p-2 text-[var(--dim)] hover:text-red-400"><Trash2 size={15} /></button>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      )}

      {panel === "library" && (
        <LibraryPanel
          assets={assetsQuery.data?.assets ?? []}
          checkpoints={checkpointsQuery.data?.checkpoints ?? []}
          selectedNode={selected}
          onClose={() => setPanel(null)}
          onInsert={(assetId, connect) => {
            const rect = canvasRef.current?.getBoundingClientRect();
            const cx = rect ? (rect.width / 2 - view.x) / view.k : 100;
            const cy = rect ? (rect.height / 2 - view.y) / view.k : 100;
            pushHistory();
            void api.insertAsset({
              assetId, projectId: data.project.id, x: Math.round(cx - 180), y: Math.round(cy - 160),
              targetNodeId: connect && selected ? selected.id : undefined,
            }).then((r) => { invalidate(); setSelectedIds([r.node.id]); say(connect && selected ? "资产已插入并连到所选节点" : "资产已插入画布"); }).catch(fail);
          }}
          onInsertPack={(packId, connect) => {
            const rect = canvasRef.current?.getBoundingClientRect();
            const cx = rect ? (rect.width / 2 - view.x) / view.k : 100;
            const cy = rect ? (rect.height / 2 - view.y) / view.k : 100;
            pushHistory();
            void api.insertAssetPack({
              packId, projectId: data.project.id, x: Math.round(cx - 380), y: Math.round(cy - 260),
              targetNodeId: connect && selected ? selected.id : undefined,
            }).then((r) => { invalidate(); setSelectedIds(r.nodeIds); say("资产包已插入并编组"); }).catch(fail);
          }}
          onDeleteAsset={(assetId) => void api.deleteAsset({ assetId }).then(invalidate).catch(fail)}
          onUpdateAsset={(assetId, patch) => void api.updateAsset({ assetId, ...patch }).then(invalidate).catch(fail)}
          onCreateCheckpoint={() => void saveCheckpoint()}
          onRestoreCheckpoint={(id) => {
            pushHistory();
            void api.restoreCheckpoint({ checkpointId: id }).then(() => { invalidate(); say("检查点已恢复（恢复前状态可撤销）"); }).catch(fail);
          }}
          onDeleteCheckpoint={(id) => void api.deleteCheckpoint({ checkpointId: id }).then(invalidate).catch(fail)}
        />
      )}

      {panel === "script" && (
        <ScriptTablePanel
          shots={shots} takes={takes} staleIds={staleIds}
          onClose={() => setPanel(null)}
          onSelect={(id) => { setSelectedIds([id]); setPanel("inspector"); const n = nodes.find((x) => x.id === id); if (n) centerOn(n); }}
          onUpdate={(nodeId, patch) => { pushHistory(); updateNode.mutate({ nodeId, ...patch }); }}
          onRun={(ids) => runChain(ids, "脚本表所选镜头预检")}
          onReview={() => setReviewOpen(true)}
        />
      )}

      {panel === "help" && (
        <aside aria-label="使用说明" className="fixed inset-x-0 bottom-0 z-40 max-h-[78dvh] overflow-y-auto rounded-t-3xl border-t border-[var(--border)] bg-[var(--surface)] p-4 pb-safe shadow-2xl md:inset-x-auto md:right-4 md:top-16 md:bottom-4 md:w-[400px] md:rounded-3xl md:border">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold">这张画布的结构</h2>
            <button type="button" aria-label="关闭说明" onClick={() => setPanel(null)} className="rounded-full p-2 hover:bg-[var(--canvas)]"><X size={18} /></button>
          </div>
          <div className="mt-2 space-y-3 text-sm leading-6">
            <p><strong>状态可信。</strong>节点底部历史条点选 Active take，连线标签写明下游使用哪一版；上游换版或改提示词后，直接下游亮红色「已过期」。同输入指纹不会重复生成。</p>
            <p><strong>运行预检。</strong>整链、所选链和脚本表勾选生成都会先列出将跑/缓存跳过、预计调用与时长、缺输入和语义参考风险。失败后可就地重试、改词重试或跳过继续，已完成结果保留。</p>
            <p><strong>资产与引用。</strong>角色/风格/场景/产品/声音可存跨项目资产库，多节点可存主体资产包；在节点面板用 @ 引用资产会自动插入并连线。参考图是画面解析后的语义注入，不保证像素级锁定。</p>
            <p><strong>时间线活链接。</strong>镜头顺序、Active take、裁剪、变速、音量、字幕、转场或音轨变化后，合成按钮亮「未合成」。逐镜可裁剪、分割、变速、调音量、编辑字幕并烧录或导出 SRT。</p>
            <p><strong>合成与交付。</strong>支持 1080p 横竖屏和平台预设、封面帧选择、成片 sidecar 清单与整包工程 JSON。合成在浏览器实时进行，请保持前台。</p>
            <div className="rounded-2xl bg-[var(--canvas)] p-3">
              <p className="flex items-center gap-1.5 font-semibold"><Keyboard size={15} /> 快捷键</p>
              <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs leading-5 text-[var(--dim)]">
                <li>⌘/Ctrl+K 命令面板</li><li>⌘/Ctrl+Enter 运行预检</li>
                <li>⌘/Ctrl+C/V 复制粘贴子图</li><li>⌘/Ctrl+D 复制所选</li>
                <li>⌘/Ctrl+A 全选</li><li>⌘/Ctrl+G 编组</li>
                <li>⌘/Ctrl+S 保存检查点</li><li>⌘/Ctrl+Z / Shift+Z 撤销重做</li>
                <li>V 框选 · H 平移 · 空格切换</li><li>N 新建便签 · F 适应画布</li>
                <li>Shift+拖动框选</li><li>Delete 删除所选</li>
              </ul>
            </div>
            <button type="button" className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm"
              onClick={() => { localStorage.removeItem("canvas-onboarding-v2"); setOnboarding(true); setPanel(null); }}>
              重新看新手引导
            </button>
          </div>
          <h3 className="mt-4 text-sm font-semibold">参考了这些产品的结构</h3>
          <ul className="mt-2 space-y-2">
            {REFERENCE_LINKS.map((r) => (
              <li key={r.url} className="rounded-2xl bg-[var(--canvas)] px-3.5 py-2.5">
                <a href={r.url} target="_blank" rel="noreferrer" className="font-medium text-[var(--accent)] underline-offset-2 hover:underline">
                  {r.name}
                </a>
                <p className="text-xs leading-5 text-[var(--dim)]">{r.note}</p>
              </li>
            ))}
          </ul>
        </aside>
      )}

      {panel === "timeline" && (
        <TimelinePanel
          shots={shots} playable={playableShots.length} films={composedFilms}
          audios={audioNodes} soundtrackId={soundtrack?.id ?? null} takes={takes}
          staleIds={staleIds} dirty={timelineDirty} projectTitle={data.project.title}
          onSoundtrack={setSoundtrackId}
          onClose={() => setPanel(null)}
          onPlay={() => setPlayerIdx(0)}
          onReview={() => setReviewOpen(true)}
          onCompose={() => setPanel("compose")}
          onExport={exportShotList}
          onSelect={(id) => {
            setSelectedIds([id]); setPanel("inspector");
            const n = nodes.find((x) => x.id === id); if (n) centerOn(n);
          }}
          onLocate={(id) => {
            setSelectedIds([id]); setPanel(null);
            const n = nodes.find((x) => x.id === id); if (n) centerOn(n);
          }}
          onUpdate={(nodeId, patch) => { pushHistory(); updateNode.mutate({ nodeId, ...patch }); }}
          onSplit={(nodeId, at, duration) => {
            pushHistory();
            void api.splitNode({ nodeId, atSeconds: at, durationSeconds: duration })
              .then((r) => { invalidate(); setSelectedIds([r.node.id]); say("镜头已分割为前后两段"); }).catch(fail);
          }}
          onReorder={(ids) => {
            pushHistory();
            void api.setShotOrder({ projectId: data.project.id, nodeIds: ids })
              .then(invalidate).catch(fail);
          }}
        />
      )}

      {panel === "compose" && (
        <ComposePanel
          projectId={data.project.id} projectTitle={data.project.title}
          shots={shots} soundtrack={soundtrack} takes={takes}
          manifestHash={timelineManifest.hash} manifest={JSON.stringify(timelineManifest.payload)}
          dirty={timelineDirty}
          onClose={() => setPanel(null)}
          onSaved={(node) => {
            invalidate();
            setSelectedIds([node.id]);
            centerOn(node);
          }}
          say={say} onError={fail}
        />
      )}

      {panel === "queue" && (
        <QueuePanel
          jobs={data.jobs} nodes={nodes}
          onClose={() => setPanel(null)}
          onLocate={(n) => { setSelectedIds([n.id]); setPanel("inspector"); centerOn(n); }}
          onCancel={(jobId) => void api.cancelJob({ jobId }).then((r) => { invalidate(); say(r.message); }).catch(fail)}
          onRetry={(nodeId) => generate.mutate({ nodeId, force: true })}
          onClear={() => void api.clearFinishedJobs({ projectId: data.project.id }).then(invalidate).catch(fail)}
        />
      )}

      {panel === "projects" && (
        <ProjectsPanel
          projects={projects.data?.projects ?? []} currentId={data.project.id}
          onClose={() => setPanel(null)}
          onSwitch={(id) => {
            setProjectId(id);
            localStorage.setItem("canvas-project-id", String(id));
            setSelectedIds([]);
            setPanel(null);
            fittedFor.current = null;
            setView({ x: 40, y: 30, k: 1 });
          }}
          onChanged={invalidate} onError={fail} say={say}
        />
      )}

      {reviewOpen && (
        <ReviewMode
          shots={shots} takes={takes} soundtrack={soundtrack}
          onClose={() => setReviewOpen(false)}
          onSelectTake={(takeId) => {
            pushHistory();
            void api.selectTake({ takeId }).then(() => { invalidate(); say("Active take 已切换"); }).catch(fail);
          }}
          onLocate={(id) => {
            setReviewOpen(false); setSelectedIds([id]); setPanel("inspector");
            const n = nodes.find((x) => x.id === id); if (n) centerOn(n);
          }}
        />
      )}

      {playerIdx !== null && playableShots[playerIdx] && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black/95" role="dialog" aria-label="镜头连续预览">
          <div className="pt-safe flex items-center justify-between px-4 py-3 text-white">
            <p className="text-sm">
              镜头 {playerIdx + 1} / {playableShots.length} · {playableShots[playerIdx].title}
              {soundtrack && <span className="ml-2 text-white/60">音轨：{soundtrack.title}</span>}
            </p>
            <button type="button" aria-label="关闭预览" onClick={() => setPlayerIdx(null)} className="rounded-full p-2 hover:bg-white/10"><X size={20} /></button>
          </div>
          {soundtrack?.mediaUrl && (
            <audio key={soundtrack.id} src={soundtrack.mediaUrl} autoPlay aria-label={`音轨 ${soundtrack.title}`} className="hidden" />
          )}
          <div className="flex flex-1 items-center justify-center px-3 pb-6">
            <video
              key={playableShots[playerIdx].id}
              src={playableShots[playerIdx].mediaUrl ?? undefined}
              controls autoPlay playsInline
              aria-label={playableShots[playerIdx].title}
              className="max-h-full w-full max-w-4xl rounded-xl"
              onEnded={() => setPlayerIdx((i) => (i !== null && i + 1 < playableShots.length ? i + 1 : null))}
            />
          </div>
          <div className="pb-safe flex items-center justify-center gap-3 px-4 pb-4">
            <button type="button" disabled={playerIdx === 0} onClick={() => setPlayerIdx(playerIdx - 1)}
              className="rounded-full bg-white/10 px-4 py-2 text-sm text-white disabled:opacity-40">上一镜头</button>
            <button type="button" disabled={playerIdx + 1 >= playableShots.length} onClick={() => setPlayerIdx(playerIdx + 1)}
              className="rounded-full bg-white/10 px-4 py-2 text-sm text-white disabled:opacity-40">下一镜头</button>
          </div>
        </div>
      )}
    </div>
  );
}

type Asset = ApiResponse<typeof api, "listAssets">["assets"][number];
type Checkpoint = ApiResponse<typeof api, "listCheckpoints">["checkpoints"][number];
type Job = ProjectData["jobs"][number];

function MenuShell(props: { x: number; y: number; label: string; children: ReactNode }) {
  const left = Math.min(props.x, window.innerWidth - 252);
  const top = Math.min(props.y, window.innerHeight - 430);
  return (
    <div role="menu" aria-label={props.label}
      className="fixed z-50 w-60 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-2xl"
      style={{ left: Math.max(8, left), top: Math.max(8, top) }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}>
      {props.children}
    </div>
  );
}

function MenuItem(props: {
  label: string; hint?: string; danger?: boolean; disabled?: boolean;
  icon?: typeof Type; color?: string; onClick: () => void;
}) {
  const Icon = props.icon;
  return (
    <button type="button" role="menuitem" disabled={props.disabled} onClick={props.onClick}
      className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm hover:bg-[var(--canvas)] disabled:opacity-35 ${props.danger ? "text-red-400" : ""}`}>
      {Icon && <Icon size={16} style={{ color: props.color }} className="shrink-0" />}
      <span className="min-w-0 flex-1 truncate">{props.label}</span>
      {props.hint && <span className="font-mono-num shrink-0 text-[11px] text-[var(--dim)]">{props.hint}</span>}
    </button>
  );
}

function ContextMenu(props: {
  menu: { x: number; y: number; worldX: number; worldY: number; nodeId: number | null };
  node: CanvasNode | null; selectedCount: number; hasClipboard: boolean;
  onClose: () => void;
  onAddNode: (type: NodeType) => void; onAddNote: () => void; onAddFrame: () => void;
  onPaste: () => void; onRun: () => void; onDuplicate: () => void; onCopy: () => void;
  onGroup: () => void; onSaveAssetPack: () => void; onSaveTemplate: () => void;
  onCheckpoint: () => void; onDelete: () => void; onFit: () => void; onArrange: () => void;
  onMark: (color: string) => void;
  onExtractFrame: (which: "first" | "last") => void;
}) {
  if (!props.node) {
    return (
      <MenuShell x={props.menu.x} y={props.menu.y} label="画布菜单">
        <p className="px-3 pb-1 pt-2 text-xs font-medium text-[var(--dim)]">添加节点</p>
        {(Object.keys(TYPE_META) as NodeType[]).map((t) => {
          const M = TYPE_META[t];
          return <MenuItem key={t} label={`${M.label}节点`} icon={M.icon} color={M.color} onClick={() => props.onAddNode(t)} />;
        })}
        <MenuItem label="便签" icon={StickyNote} color="#e8a33d" hint="N" onClick={props.onAddNote} />
        <MenuItem label="画框" icon={Frame} onClick={props.onAddFrame} />
        <div className="my-1 border-t border-[var(--border)]" />
        <MenuItem label="粘贴子图" icon={ClipboardPaste} hint="⌘V" disabled={!props.hasClipboard} onClick={props.onPaste} />
        <MenuItem label="自动排布" icon={Network} onClick={props.onArrange} />
        <MenuItem label="适应全部节点" icon={Maximize} hint="F" onClick={props.onFit} />
        <MenuItem label="保存检查点" icon={Bookmark} hint="⌘S" onClick={props.onCheckpoint} />
      </MenuShell>
    );
  }
  return (
    <MenuShell x={props.menu.x} y={props.menu.y} label="节点菜单">
      <p className="truncate px-3 pb-1 pt-2 text-xs font-medium text-[var(--dim)]">
        {props.selectedCount > 1 ? `已选 ${props.selectedCount} 个节点` : props.node.title}
      </p>
      <MenuItem label={props.selectedCount > 1 ? "运行所选链" : "运行此节点"} icon={Play} color="var(--accent)" hint="⌘↵" onClick={props.onRun} />
      <MenuItem label="复制子图" icon={Copy} hint="⌘C" onClick={props.onCopy} />
      <MenuItem label="复制一份" icon={Layers} hint="⌘D" onClick={props.onDuplicate} />
      <MenuItem label="编组" icon={Group} hint="⌘G" disabled={props.selectedCount < 1} onClick={props.onGroup} />
      <MenuItem label="保存为资产包" icon={UserRound} onClick={props.onSaveAssetPack} />
      <MenuItem label="保存为模板" icon={LayoutTemplate} onClick={props.onSaveTemplate} />
      {props.node.type === "video" && props.node.mediaUrl && (
        <>
          <MenuItem label="抽尾帧给下一镜" icon={Camera} color="#4cc2ff" onClick={() => props.onExtractFrame("last")} />
          <MenuItem label="抽首帧作参考" icon={Camera} color="#38bdf8" onClick={() => props.onExtractFrame("first")} />
        </>
      )}
      <div className="flex items-center gap-1 px-3 py-2" aria-label="颜色标记">
        <Palette size={15} className="mr-1 text-[var(--dim)]" />
        {MARK_COLORS.map((m) => (
          <button key={m.label} type="button" aria-label={m.label} title={m.label}
            onClick={() => props.onMark(m.value)}
            className="flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border)]"
            style={{ minHeight: 24, backgroundColor: m.value || "var(--canvas)" }}>
            {!m.value && <X size={12} className="text-[var(--dim)]" />}
          </button>
        ))}
      </div>
      <div className="my-1 border-t border-[var(--border)]" />
      <MenuItem label="删除" icon={Trash2} danger hint="Del" onClick={props.onDelete} />
    </MenuShell>
  );
}

function ConnectMenu(props: {
  menu: { fromId: number; x: number; y: number; worldX: number; worldY: number };
  from: CanvasNode;
  onClose: () => void;
  onCreate: (type: NodeType, role: EdgeRole) => void;
}) {
  const [q, setQ] = useState("");
  const options = compatibleTargetTypes(props.from).flatMap((type) => {
    const dummy = { ...props.from, id: -1, type } as CanvasNode;
    return compatibleRoles(props.from, dummy).map((role) => ({ type, role }));
  }).filter((o) => !q.trim()
    || TYPE_META[o.type].label.includes(q) || ROLE_META[o.role].label.includes(q));
  return (
    <MenuShell x={props.menu.x} y={props.menu.y} label="创建兼容下游节点">
      <p className="px-3 pb-1 pt-2 text-xs leading-5 text-[var(--dim)]">
        从「{props.from.title}」的{TYPE_META[props.from.type].label}输出创建兼容节点
      </p>
      <label className="sr-only" htmlFor="connect-search">搜索兼容节点</label>
      <input id="connect-search" autoFocus value={q} onChange={(e) => setQ(e.target.value)}
        placeholder="搜索类型或连线角色…"
        className="mb-1 w-full rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]" />
      <div className="max-h-72 overflow-y-auto">
        {options.length === 0 && <p className="px-3 py-4 text-sm text-[var(--dim)]">没有兼容的下游类型</p>}
        {options.map((o) => {
          const M = TYPE_META[o.type];
          return (
            <MenuItem key={`${o.type}-${o.role}`}
              label={`${M.label}节点 · ${ROLE_META[o.role].label}`}
              hint={ROLE_META[o.role].hint}
              icon={M.icon} color={ROLE_META[o.role].color}
              onClick={() => props.onCreate(o.type, o.role)} />
          );
        })}
      </div>
      <button type="button" onClick={props.onClose} className="mt-1 w-full rounded-xl px-3 py-2 text-sm text-[var(--dim)] hover:bg-[var(--canvas)]">取消连线</button>
    </MenuShell>
  );
}

interface PreflightRow {
  node: CanvasNode; cached: boolean; stale: boolean; missing: string[];
  semanticRefs: { role: EdgeRole; node: CanvasNode }[]; seconds: number; calls: number;
}

function PreflightModal(props: {
  label: string;
  plan: { rows: PreflightRow[]; todo: PreflightRow[]; cached: PreflightRow[]; calls: number; seconds: number };
  onClose: () => void; onConfirm: () => void;
}) {
  const missingCount = props.plan.todo.reduce((a, r) => a + r.missing.length, 0);
  const semanticCount = props.plan.todo.reduce((a, r) => a + r.semanticRefs.length, 0);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-3 sm:items-center" role="dialog" aria-label={props.label}>
      <div className="max-h-[88dvh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 pb-safe shadow-2xl">
        <div className="flex items-start gap-3">
          <ListChecks size={22} className="mt-0.5 shrink-0 text-[var(--accent)]" />
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-lg font-semibold">{props.label}</h2>
            <p className="mt-1 text-sm leading-6 text-[var(--dim)]">
              将生成 {props.plan.todo.length} 个，缓存跳过 {props.plan.cached.length} 个；
              {window.canvasDemo ? "仅回放样例素材，不调用模型或扣费。" : <>预计调用约 {props.plan.calls} 次，串行约 {Math.ceil(props.plan.seconds / 60)} 分钟。</>}
            </p>
          </div>
          <button type="button" aria-label="关闭预检" onClick={props.onClose} className="rounded-lg p-2 hover:bg-[var(--canvas)]"><X size={18} /></button>
        </div>
        {(missingCount > 0 || semanticCount > 0) && (
          <div className="mt-3 space-y-1.5 rounded-2xl bg-[var(--canvas)] p-3 text-sm leading-6">
            {missingCount > 0 && <p className="text-amber-300">有 {missingCount} 项缺输入，相关节点可能生成失败或质量不稳。</p>}
            {semanticCount > 0 && (
              <p className="text-[var(--dim)]">
                {semanticCount} 条参考连线会先解析画面再语义注入生成要求；这是语义参考，不保证像素级首帧/角色锁定。
              </p>
            )}
          </div>
        )}
        <ol className="mt-3 space-y-2">
          {props.plan.rows.map((r, i) => {
            const M = TYPE_META[r.node.type];
            return (
              <li key={r.node.id} className="flex items-start gap-3 rounded-2xl bg-[var(--canvas)] px-3.5 py-3">
                <span className="font-mono-num w-7 shrink-0 pt-0.5 text-sm text-[var(--dim)]">{String(i + 1).padStart(2, "0")}</span>
                <M.icon size={18} style={{ color: M.color }} className="mt-0.5 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{r.node.title}</span>
                  <span className="block text-xs leading-5 text-[var(--dim)]">
                    {M.label} · {STATUS_LABEL[r.node.status]}
                    {r.cached ? " · 输入指纹未变，缓存跳过" : r.stale ? " · 上游已变化，重新生成" : ` · 预计约 ${r.seconds} 秒`}
                    {r.semanticRefs.length ? ` · ${r.semanticRefs.map((u) => ROLE_META[u.role].label).join("/")}` : ""}
                  </span>
                  {r.missing.map((m) => <span key={m} className="block text-xs text-amber-300">{m}</span>)}
                </span>
                <span className={`shrink-0 rounded-md px-2 py-1 text-xs font-medium ${r.cached ? "bg-emerald-500/15 text-emerald-300" : "bg-[var(--accent)] text-[var(--on-accent)]"}`}>
                  {r.cached ? "跳过" : "生成"}
                </span>
              </li>
            );
          })}
        </ol>
        {props.plan.rows.length === 0 && <p className="py-8 text-center text-sm text-[var(--dim)]">没有可运行节点（便签、成片和旁路节点不参与生成）。</p>}
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={props.onClose} className="flex-1 rounded-xl border border-[var(--border)] py-3">取消</button>
          <button type="button" disabled={props.plan.todo.length === 0} onClick={props.onConfirm}
            className="flex flex-[2] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] py-3 font-semibold text-[var(--on-accent)] disabled:opacity-40">
            <Play size={17} /> 确认运行 {props.plan.todo.length} 个节点
          </button>
        </div>
      </div>
    </div>
  );
}

function LibraryPanel(props: {
  assets: Asset[]; checkpoints: Checkpoint[]; selectedNode: CanvasNode | null;
  onClose: () => void;
  onInsert: (assetId: number, connect: boolean) => void;
  onInsertPack: (packId: string, connect: boolean) => void;
  onDeleteAsset: (assetId: number) => void;
  onUpdateAsset: (assetId: number, patch: { title?: string; kind?: "character" | "style" | "scene" | "product" | "voice" | "reference"; tags?: string; keep?: string; variable?: string }) => void;
  onCreateCheckpoint: () => void;
  onRestoreCheckpoint: (id: number) => void;
  onDeleteCheckpoint: (id: number) => void;
}) {
  const [tab, setTab] = useState<"assets" | "checkpoints">("assets");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("all");
  const [previewId, setPreviewId] = useState<number | null>(null);
  const preview = props.assets.find((a) => a.id === previewId) ?? null;
  const packs = useMemo(() => {
    const map = new Map<string, Asset[]>();
    for (const a of props.assets) {
      const packId = parseSettings(a.settings).packId;
      if (packId) map.set(packId, [...(map.get(packId) ?? []), a]);
    }
    return [...map.entries()];
  }, [props.assets]);
  const visible = props.assets.filter((a) =>
    (kind === "all" || a.kind === kind)
    && (!q.trim() || a.title.includes(q) || a.tags.includes(q) || a.prompt.includes(q) || a.content.includes(q)));
  return (
    <aside aria-label="资产库与检查点" className="fixed inset-x-0 bottom-0 z-40 max-h-[86dvh] overflow-y-auto rounded-t-3xl border-t border-[var(--border)] bg-[var(--surface)] p-4 pb-safe shadow-2xl md:inset-x-auto md:left-4 md:top-16 md:bottom-4 md:w-[460px] md:rounded-3xl md:border">
      <div className="flex items-center gap-2">
        <Library size={20} className="text-[var(--accent)]" />
        <h2 className="font-display text-lg font-semibold">资产库</h2>
        <span className="text-xs text-[var(--dim)]">跨项目复用</span>
        <button type="button" aria-label="关闭资产库" onClick={props.onClose} className="ml-auto rounded-lg p-2 hover:bg-[var(--canvas)]"><X size={18} /></button>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-[var(--canvas)] p-1">
        <button type="button" aria-pressed={tab === "assets"} onClick={() => setTab("assets")}
          className={`rounded-lg py-2 text-sm ${tab === "assets" ? "bg-[var(--surface2)] font-semibold" : "text-[var(--dim)]"}`}>资产 / 资产包</button>
        <button type="button" aria-pressed={tab === "checkpoints"} onClick={() => setTab("checkpoints")}
          className={`rounded-lg py-2 text-sm ${tab === "checkpoints" ? "bg-[var(--surface2)] font-semibold" : "text-[var(--dim)]"}`}>检查点</button>
      </div>
      {tab === "assets" ? (
        <>
          <p className="mt-3 text-xs leading-5 text-[var(--dim)]">
            插入前先预览确认。角色/风格参考会解析画面后语义注入，不保证像素级锁定；保留/可变说明会随资产一起保存。
          </p>
          <div className="mt-3 flex gap-2">
            <label className="sr-only" htmlFor="asset-search">搜索资产</label>
            <input id="asset-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索资产、标签、提示词…"
              className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 outline-none focus:border-[var(--accent)]" />
            <label className="sr-only" htmlFor="asset-kind">资产类型</label>
            <select id="asset-kind" value={kind} onChange={(e) => setKind(e.target.value)}
              className="shrink-0 rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-2.5 py-2">
              <option value="all">全部</option>
              {Object.entries(ASSET_KIND_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </div>
          {packs.length > 0 && (
            <div className="mt-4">
              <h3 className="text-sm font-semibold">主体资产包</h3>
              <ul className="mt-2 space-y-2">
                {packs.map(([packId, items]) => {
                  const title = parseSettings(items[0]!.settings).packTitle || "资产包";
                  return (
                    <li key={packId} className="rounded-2xl border border-pink-400/35 bg-[var(--canvas)] p-3">
                      <div className="flex items-center gap-2">
                        <UserRound size={17} className="text-pink-300" />
                        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
                        <span className="text-xs text-[var(--dim)]">{items.length} 项</span>
                      </div>
                      <div className="mt-2 flex gap-1.5 overflow-hidden">
                        {items.slice(0, 4).map((a) => a.mediaUrl && a.type === "image"
                          ? <img key={a.id} src={a.mediaUrl} alt={a.title} className="h-14 w-20 rounded-lg object-cover" />
                          : <span key={a.id} className="flex h-14 w-20 items-center justify-center rounded-lg bg-[var(--surface)] text-xs text-[var(--dim)]">{TYPE_META[a.type].label}</span>)}
                      </div>
                      <div className="mt-2 flex gap-2">
                        <button type="button" onClick={() => props.onInsertPack(packId, false)}
                          className="flex-1 rounded-lg border border-[var(--border)] py-2 text-sm">插入画布</button>
                        <button type="button" disabled={!props.selectedNode} onClick={() => props.onInsertPack(packId, true)}
                          className="flex-1 rounded-lg bg-[var(--accent)] py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-40">
                          插入并连到所选
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {visible.length === 0 && (
            <div className="py-8 text-center text-sm leading-6 text-[var(--dim)]">
              资产库还是空的。选中角色定妆图、风格图或场景图，在节点面板点「保存到资产库」；框选多张参考图可保存为资产包。
            </div>
          )}
          <ul className="mt-3 grid grid-cols-2 gap-2">
            {visible.map((a) => {
              const M = TYPE_META[a.type];
              return (
                <li key={a.id} className={`overflow-hidden rounded-2xl border bg-[var(--canvas)] ${previewId === a.id ? "border-[var(--accent)]" : "border-transparent"}`}>
                  <button type="button" onClick={() => setPreviewId(a.id)} className="block w-full text-left" aria-label={`预览资产 ${a.title}`}>
                    {a.mediaUrl && a.type === "image" && <img src={a.mediaUrl} alt={a.title} className="aspect-video w-full object-cover" />}
                    {a.mediaUrl && a.type === "video" && <video src={a.mediaUrl} preload="metadata" muted playsInline aria-label={a.title} className="aspect-video w-full bg-black object-cover" />}
                    {(!a.mediaUrl || a.type === "text" || a.type === "audio") && (
                      <span className="flex aspect-video w-full flex-col items-center justify-center gap-1 px-3 text-center">
                        <M.icon size={24} style={{ color: M.color }} />
                        <span className="line-clamp-2 text-xs text-[var(--dim)]">{a.content || a.prompt || "无预览"}</span>
                      </span>
                    )}
                    <span className="block px-3 py-2">
                      <span className="block truncate text-sm font-medium">{a.title}</span>
                      <span className="block text-xs text-[var(--dim)]">{ASSET_KIND_LABEL[a.kind] ?? a.kind} · {M.label}{a.tags ? ` · ${a.tags}` : ""}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {preview && (
            <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--canvas)] p-3">
              <div className="flex items-center gap-2">
                <h3 className="min-w-0 flex-1 truncate font-semibold">{preview.title}</h3>
                <span className="rounded-md bg-[var(--surface2)] px-2 py-1 text-xs">{ASSET_KIND_LABEL[preview.kind] ?? preview.kind}</span>
              </div>
              {preview.mediaUrl && preview.type === "image" && <img src={preview.mediaUrl} alt={preview.title} className="mt-2 aspect-video w-full rounded-xl object-cover" />}
              {preview.mediaUrl && preview.type === "video" && <video src={preview.mediaUrl} controls playsInline aria-label={preview.title} className="mt-2 aspect-video w-full rounded-xl bg-black object-contain" />}
              {preview.mediaUrl && preview.type === "audio" && <audio src={preview.mediaUrl} controls aria-label={preview.title} className="mt-2 w-full" />}
              {(preview.content || preview.prompt) && <p className="mt-2 line-clamp-4 whitespace-pre-wrap text-sm leading-6 text-[var(--dim)]">{preview.content || preview.prompt}</p>}
              <label className="mt-3 block text-xs text-[var(--dim)]" htmlFor="asset-keep">保留（不可变）</label>
              <input id="asset-keep" defaultValue={parseSettings(preview.settings).keep || ""} key={`keep-${preview.id}`}
                onBlur={(e) => props.onUpdateAsset(preview.id, { keep: e.target.value })}
                placeholder="如：长相、发型、服装颜色"
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 outline-none" />
              <label className="mt-2 block text-xs text-[var(--dim)]" htmlFor="asset-variable">可变</label>
              <input id="asset-variable" defaultValue={parseSettings(preview.settings).variable || ""} key={`var-${preview.id}`}
                onBlur={(e) => props.onUpdateAsset(preview.id, { variable: e.target.value })}
                placeholder="如：场景、动作、机位、光线"
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 outline-none" />
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={() => props.onInsert(preview.id, false)}
                  className="flex-1 rounded-lg border border-[var(--border)] py-2.5 text-sm">确认插入画布</button>
                <button type="button" disabled={!props.selectedNode} onClick={() => props.onInsert(preview.id, true)}
                  className="flex-1 rounded-lg bg-[var(--accent)] py-2.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-40">
                  插入并连到所选
                </button>
                <button type="button" aria-label={`删除资产 ${preview.title}`}
                  onClick={() => { props.onDeleteAsset(preview.id); setPreviewId(null); }}
                  className="rounded-lg border border-[var(--border)] px-3 text-red-400"><Trash2 size={16} /></button>
              </div>
              {!props.selectedNode && <p className="mt-2 text-xs text-[var(--dim)]">先在画布选中一个目标节点，才能插入并自动连线。</p>}
            </div>
          )}
        </>
      ) : (
        <>
          <button type="button" onClick={props.onCreateCheckpoint}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] py-3 font-semibold text-[var(--on-accent)]">
            <Bookmark size={17} /> 保存当前画布为检查点
          </button>
          {props.checkpoints.length === 0 && <p className="py-8 text-center text-sm text-[var(--dim)]">还没有检查点。大改结构、拆镜或批量生成前先存一个。</p>}
          <ul className="mt-3 space-y-2">
            {props.checkpoints.map((c) => (
              <li key={c.id} className="flex items-center gap-2 rounded-2xl bg-[var(--canvas)] px-3.5 py-3">
                <History size={17} className="shrink-0 text-[var(--accent)]" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{c.title}</span>
                  <span className="block text-xs text-[var(--dim)]">
                    {c.nodeCount} 个节点 · {new Date(c.createdAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                  </span>
                </span>
                <button type="button" onClick={() => props.onRestoreCheckpoint(c.id)}
                  className="shrink-0 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs">恢复</button>
                <button type="button" aria-label={`删除检查点 ${c.title}`} onClick={() => props.onDeleteCheckpoint(c.id)}
                  className="shrink-0 rounded-lg p-2 text-[var(--dim)] hover:text-red-400"><Trash2 size={15} /></button>
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  );
}

function ScriptTablePanel(props: {
  shots: CanvasNode[]; takes: Take[]; staleIds: Set<number>;
  onClose: () => void;
  onSelect: (id: number) => void;
  onUpdate: (nodeId: number, patch: { title?: string; prompt?: string; settings?: string }) => void;
  onRun: (ids: number[]) => void;
  onReview: () => void;
}) {
  const [checked, setChecked] = useState<number[]>([]);
  const toggle = (id: number) => setChecked((v) => v.includes(id) ? v.filter((x) => x !== id) : [...v, id]);
  const patchSettings = (n: CanvasNode, patch: Record<string, string>) => {
    props.onUpdate(n.id, { settings: JSON.stringify({ ...parseSettings(n.settings), ...patch }) });
  };
  return (
    <aside aria-label="脚本表生产视图" className="fixed inset-x-0 bottom-0 z-40 max-h-[88dvh] overflow-y-auto rounded-t-3xl border-t border-[var(--border)] bg-[var(--surface)] p-4 pb-safe shadow-2xl md:left-1/2 md:right-auto md:w-[980px] md:max-w-[96vw] md:-translate-x-1/2 md:rounded-3xl md:border md:bottom-4">
      <div className="flex flex-wrap items-center gap-2">
        <Table2 size={20} className="text-[var(--accent)]" />
        <h2 className="font-display text-lg font-semibold">脚本表</h2>
        <span className="text-xs text-[var(--dim)]">{props.shots.length} 个镜头 · 勾选后批量生成</span>
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={props.onReview} disabled={props.shots.length === 0}
            className="flex items-center gap-1 rounded-lg border border-[var(--border)] px-3 py-2 text-sm disabled:opacity-40">
            <Eye size={15} /> 审片
          </button>
          <button type="button" onClick={() => props.onRun(checked)} disabled={checked.length === 0}
            className="flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-40">
            <Play size={15} /> 生成所选 {checked.length || ""}
          </button>
          <button type="button" aria-label="关闭脚本表" onClick={props.onClose} className="rounded-lg p-2 hover:bg-[var(--canvas)]"><X size={18} /></button>
        </div>
      </div>
      {props.shots.length === 0 && <p className="py-8 text-center text-sm text-[var(--dim)]">还没有视频镜头。先写脚本并拆成分镜，或添加视频节点。</p>}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[820px] border-separate border-spacing-y-2 text-sm">
          <thead>
            <tr className="text-left text-xs text-[var(--dim)]">
              <th className="px-2 py-1 font-medium">选</th><th className="px-2 py-1 font-medium">镜号 / 镜头</th>
              <th className="px-2 py-1 font-medium">时长</th><th className="px-2 py-1 font-medium">景别</th>
              <th className="px-2 py-1 font-medium">运镜</th><th className="px-2 py-1 font-medium">台词 / 字幕</th>
              <th className="px-2 py-1 font-medium">状态 / Active take</th>
            </tr>
          </thead>
          <tbody>
            {props.shots.map((n, i) => {
              const st = parseSettings(n.settings);
              const take = activeTakeOf(n, props.takes);
              return (
                <tr key={n.id} className="bg-[var(--canvas)]">
                  <td className="rounded-l-2xl px-2 py-2 align-top">
                    <input type="checkbox" aria-label={`勾选镜头 ${i + 1} ${n.title}`}
                      checked={checked.includes(n.id)} onChange={() => toggle(n.id)}
                      className="h-4 w-4 accent-[#e8a33d]" />
                  </td>
                  <td className="min-w-44 px-2 py-2 align-top">
                    <button type="button" onClick={() => props.onSelect(n.id)} className="text-left">
                      <span className="font-mono-num text-xs text-[var(--accent)]">SC {String(i + 1).padStart(2, "0")}</span>
                      <span className="block max-w-52 truncate font-medium">{n.title}</span>
                      <span className="line-clamp-2 block max-w-52 text-xs leading-5 text-[var(--dim)]">{n.prompt || "未填画面提示词"}</span>
                    </button>
                  </td>
                  <td className="px-2 py-2 align-top">
                    <label className="sr-only" htmlFor={`script-duration-${n.id}`}>镜头 {i + 1} 时长</label>
                    <select id={`script-duration-${n.id}`} value={st.duration || "5"}
                      onChange={(e) => patchSettings(n, { duration: e.target.value })}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5">
                      <option value="3">3 秒</option><option value="5">5 秒</option><option value="10">10 秒</option>
                    </select>
                  </td>
                  <td className="px-2 py-2 align-top">
                    <label className="sr-only" htmlFor={`script-scale-${n.id}`}>镜头 {i + 1} 景别</label>
                    <select id={`script-scale-${n.id}`} value={st.shotScale || ""}
                      onChange={(e) => patchSettings(n, { shotScale: e.target.value })}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5">
                      <option value="">自动</option>
                      {["远景", "全景", "中景", "近景", "特写", "大特写"].map((v) => <option key={v} value={v}>{v}</option>)}
                    </select>
                  </td>
                  <td className="px-2 py-2 align-top">
                    <label className="sr-only" htmlFor={`script-camera-${n.id}`}>镜头 {i + 1} 运镜</label>
                    <select id={`script-camera-${n.id}`} value={st.camera || ""}
                      onChange={(e) => patchSettings(n, { camera: e.target.value })}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5">
                      {CAMERA_OPTIONS.map((v) => <option key={v} value={v}>{v || "自动"}</option>)}
                    </select>
                  </td>
                  <td className="min-w-48 px-2 py-2 align-top">
                    <label className="sr-only" htmlFor={`script-subtitle-${n.id}`}>镜头 {i + 1} 台词或字幕</label>
                    <input id={`script-subtitle-${n.id}`} defaultValue={st.subtitle || st.dialogue || ""} key={`${n.id}-${st.subtitle || ""}`}
                      onBlur={(e) => patchSettings(n, { subtitle: e.target.value, dialogue: e.target.value })}
                      placeholder="台词 / 字幕"
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 outline-none" />
                  </td>
                  <td className="rounded-r-2xl px-2 py-2 align-top">
                    <span className={`inline-flex rounded-md px-2 py-1 text-xs font-medium ${props.staleIds.has(n.id) ? "bg-red-500/15 text-red-300" : n.status === "done" ? "bg-emerald-500/15 text-emerald-300" : "bg-[var(--surface2)] text-[var(--dim)]"}`}>
                      {props.staleIds.has(n.id) ? "已过期" : STATUS_LABEL[n.status]}
                    </span>
                    <span className="mt-1 block text-xs text-[var(--dim)]">{take ? `Active ${take.label}` : "无 take"}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs leading-5 text-[var(--dim)]">手机上可横向滑动表格；点镜头名跳回画布节点。景别会随节点设置保存，生成提示词里请同步写明景别。</p>
    </aside>
  );
}

function QueuePanel(props: {
  jobs: Job[]; nodes: CanvasNode[];
  onClose: () => void;
  onLocate: (node: CanvasNode) => void;
  onCancel: (jobId: number) => void;
  onRetry: (nodeId: number) => void;
  onClear: () => void;
}) {
  const [filter, setFilter] = useState<"all" | "running" | "error" | "done">("all");
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((v) => v + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const jobs = props.jobs.filter((j) => filter === "all" || j.status === filter
    || (filter === "error" && j.status === "cancelled"));
  return (
    <aside aria-label="生成队列" className="fixed inset-x-0 bottom-0 z-40 max-h-[78dvh] overflow-y-auto rounded-t-3xl border-t border-[var(--border)] bg-[var(--surface)] p-4 pb-safe shadow-2xl md:inset-x-auto md:right-4 md:top-16 md:bottom-auto md:w-[430px] md:rounded-3xl md:border">
      <div className="flex items-center gap-2">
        <Clock3 size={19} className="text-[var(--accent)]" />
        <h2 className="font-display text-lg font-semibold">生成队列</h2>
        <button type="button" onClick={props.onClear} className="ml-auto rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs">清空已结束</button>
        <button type="button" aria-label="关闭队列" onClick={props.onClose} className="rounded-lg p-2 hover:bg-[var(--canvas)]"><X size={18} /></button>
      </div>
      <div className="mt-3 flex gap-1.5">
        {([["all", "全部"], ["running", "运行中"], ["error", "失败/取消"], ["done", "完成"]] as const).map(([v, label]) => (
          <button key={v} type="button" aria-pressed={filter === v} onClick={() => setFilter(v)}
            className={`rounded-lg px-3 py-1.5 text-xs ${filter === v ? "bg-[var(--text)] font-semibold text-[var(--bg)]" : "border border-[var(--border)]"}`}>{label}</button>
        ))}
      </div>
      {jobs.length === 0 && <p className="py-8 text-center text-sm text-[var(--dim)]">这个筛选下没有任务。</p>}
      <ul className="mt-2 divide-y divide-[var(--border)]">
        {jobs.map((j) => {
          const n = props.nodes.find((x) => x.id === j.nodeId);
          const elapsed = Math.max(0, ((j.status === "running" ? Date.now() : new Date(j.updatedAt).getTime()) - new Date(j.createdAt).getTime()) / 1000);
          const snapshot = parseSettings(j.settings);
          return (
            <li key={j.id} className="flex items-start gap-3 py-3">
              {j.status === "running" ? <Loader2 size={18} className="mt-0.5 animate-spin text-[var(--accent)]" />
                : j.status === "done" ? <CircleCheck size={18} className="mt-0.5 text-emerald-400" />
                : <TriangleAlert size={18} className="mt-0.5 text-red-400" />}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{n?.title ?? "已删除的节点"} · {TYPE_META[j.kind as NodeType]?.label ?? j.kind}</p>
                <p className="font-mono-num text-xs text-[var(--dim)]">
                  {STATUS_LABEL[j.status]} · 耗时 {formatTimecode(elapsed)}
                  {snapshot.inputFingerprint ? ` · ${snapshot.inputFingerprint}` : ""}
                  {snapshot.seed ? ` · seed ${snapshot.seed}` : ""}
                </p>
                {snapshot.upstream && <p className="mt-0.5 truncate text-xs text-[var(--dim)]">输入：{snapshot.upstream}</p>}
                {j.error && <p className="mt-1 text-xs leading-5 text-red-400">{j.error}</p>}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {n && <button type="button" className="rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs" onClick={() => props.onLocate(n)}>定位节点</button>}
                  {j.status === "running" && (
                    <button type="button" className="rounded-lg border border-red-400/50 px-2.5 py-1 text-xs text-red-300" onClick={() => props.onCancel(j.id)}>
                      取消任务
                    </button>
                  )}
                  {n && j.status !== "running" && (
                    <button type="button" className="rounded-lg bg-[var(--accent)] px-2.5 py-1 text-xs font-semibold text-[var(--on-accent)]" onClick={() => props.onRetry(n.id)}>
                      以当前参数重试
                    </button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

function ReviewMode(props: {
  shots: CanvasNode[]; takes: Take[]; soundtrack: CanvasNode | null;
  onClose: () => void;
  onSelectTake: (takeId: number) => void;
  onLocate: (nodeId: number) => void;
}) {
  const playable = props.shots.filter((n) => n.mediaUrl);
  const [idx, setIdx] = useState(0);
  const [compare, setCompare] = useState(false);
  const current = playable[Math.min(idx, Math.max(0, playable.length - 1))];
  const ownTakes = current ? props.takes.filter((t) => t.nodeId === current.id && t.mediaUrl) : [];
  const active = current ? activeTakeOf(current, props.takes) : null;
  const [compareId, setCompareId] = useState<number | null>(null);
  const compareTake = ownTakes.find((t) => t.id === compareId) ?? ownTakes.find((t) => t.id !== active?.id) ?? null;
  useEffect(() => { setCompareId(null); }, [current?.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") setIdx((v) => Math.min(playable.length - 1, v + 1));
      if (e.key === "ArrowLeft") setIdx((v) => Math.max(0, v - 1));
      if (e.key.toLowerCase() === "c") setCompare((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playable.length]);
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#101112]" role="dialog" aria-label="审片模式">
      <div className="pt-safe flex flex-wrap items-center gap-2 px-4 py-3 text-[var(--text)]">
        <Eye size={19} className="text-[var(--accent)]" />
        <p className="min-w-0 flex-1 truncate text-sm">
          审片 {playable.length ? `${Math.min(idx + 1, playable.length)} / ${playable.length}` : "0 / 0"}
          {current ? ` · ${current.title}` : ""}
          {active ? ` · Active ${active.label}` : ""}
          {props.soundtrack ? ` · 音轨 ${props.soundtrack.title}` : ""}
        </p>
        <button type="button" aria-pressed={compare} onClick={() => setCompare(!compare)}
          className={`flex items-center gap-1 rounded-lg px-3 py-2 text-sm ${compare ? "bg-[var(--accent)] font-semibold text-[var(--on-accent)]" : "bg-white/10"}`}>
          <Columns2 size={15} /> Compare
        </button>
        {current && (
          <button type="button" onClick={() => props.onLocate(current.id)} className="flex items-center gap-1 rounded-lg bg-white/10 px-3 py-2 text-sm">
            <LocateFixed size={15} /> 源节点
          </button>
        )}
        <button type="button" aria-label="关闭审片" onClick={props.onClose} className="rounded-lg p-2 hover:bg-white/10"><X size={20} /></button>
      </div>
      {props.soundtrack?.mediaUrl && <audio key={props.soundtrack.id} src={props.soundtrack.mediaUrl} autoPlay aria-label={`音轨 ${props.soundtrack.title}`} className="hidden" />}
      {!current ? (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-[var(--dim)]">还没有可审的视频镜头，先生成至少一个镜头。</div>
      ) : (
        <>
          <div className={`grid min-h-0 flex-1 gap-3 px-3 ${compare && compareTake ? "md:grid-cols-2" : ""}`}>
            <figure className="flex min-h-0 flex-col">
              <video key={`active-${current.id}-${active?.id ?? 0}`} src={current.mediaUrl ?? undefined}
                controls autoPlay playsInline aria-label={`${current.title} Active take`}
                className="min-h-0 w-full flex-1 rounded-xl bg-black object-contain" />
              <figcaption className="py-2 text-center text-xs text-[var(--dim)]">Active · {active?.label ?? "当前结果"}</figcaption>
            </figure>
            {compare && compareTake && (
              <figure className="flex min-h-0 flex-col">
                <video key={`compare-${compareTake.id}`} src={compareTake.mediaUrl ?? undefined}
                  controls playsInline aria-label={`${current.title} ${compareTake.label}`}
                  className="min-h-0 w-full flex-1 rounded-xl bg-black object-contain" />
                <figcaption className="flex items-center justify-center gap-2 py-2 text-xs text-[var(--dim)]">
                  对比 · {compareTake.label}
                  <button type="button" onClick={() => props.onSelectTake(compareTake.id)}
                    className="rounded-lg bg-[var(--accent)] px-2.5 py-1 font-semibold text-[var(--on-accent)]">
                    选为 Active
                  </button>
                </figcaption>
              </figure>
            )}
          </div>
          {ownTakes.length > 1 && (
            <div className="flex gap-2 overflow-x-auto px-4 pb-2" aria-label="版本条">
              {ownTakes.map((t) => (
                <button key={t.id} type="button"
                  aria-label={`${compare ? "对比" : "切换到"} ${t.label}${t.id === active?.id ? "（Active）" : ""}`}
                  onClick={() => compare ? setCompareId(t.id) : props.onSelectTake(t.id)}
                  className={`relative shrink-0 overflow-hidden rounded-xl border-2 ${t.id === active?.id ? "border-[var(--accent)]" : compareTake?.id === t.id && compare ? "border-sky-400" : "border-transparent"}`}>
                  <video src={t.mediaUrl ?? undefined} preload="metadata" muted playsInline aria-label={t.label} className="h-16 w-28 bg-black object-cover" />
                  <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
                    {t.label}{t.id === active?.id ? " · Active" : ""}
                  </span>
                </button>
              ))}
            </div>
          )}
          <div className="pb-safe flex items-center justify-center gap-3 px-4 pb-4">
            <button type="button" disabled={idx === 0} onClick={() => setIdx(idx - 1)}
              className="rounded-lg bg-white/10 px-4 py-2 text-sm disabled:opacity-40">上一镜头 ←</button>
            <span className="hidden text-xs text-[var(--dim)] sm:block">C 切换 Compare</span>
            <button type="button" disabled={idx + 1 >= playable.length} onClick={() => setIdx(idx + 1)}
              className="rounded-lg bg-white/10 px-4 py-2 text-sm disabled:opacity-40">下一镜头 →</button>
          </div>
        </>
      )}
    </div>
  );
}

function Minimap(props: {
  nodes: CanvasNode[]; groups: CanvasGroup[];
  view: { x: number; y: number; k: number };
  canvasSize: { w: number; h: number };
  onJump: (wx: number, wy: number) => void;
}) {
  const W = 168, H = 116;
  const vp = {
    x: -props.view.x / props.view.k, y: -props.view.y / props.view.k,
    w: (props.canvasSize.w || 800) / props.view.k, h: (props.canvasSize.h || 600) / props.view.k,
  };
  const minX = Math.min(vp.x, ...props.nodes.map((n) => n.x), ...props.groups.map((g) => g.x)) - 60;
  const minY = Math.min(vp.y, ...props.nodes.map((n) => n.y), ...props.groups.map((g) => g.y)) - 60;
  const maxX = Math.max(vp.x + vp.w, ...props.nodes.map((n) => n.x + n.w), ...props.groups.map((g) => g.x + g.w)) + 60;
  const maxY = Math.max(vp.y + vp.h, ...props.nodes.map((n) => n.y + 280), ...props.groups.map((g) => g.y + g.h)) + 60;
  const scale = Math.min(W / (maxX - minX), H / (maxY - minY));
  const px = (x: number) => (x - minX) * scale;
  const py = (y: number) => (y - minY) * scale;
  return (
    <button
      type="button" aria-label="小地图：点击跳转到画布对应位置"
      className="absolute bottom-3 left-3 z-20 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]/90 shadow-sm"
      style={{ width: W, height: H, minHeight: H }}
      onClick={(e) => {
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const wx = minX + (e.clientX - rect.left) / scale;
        const wy = minY + (e.clientY - rect.top) / scale;
        props.onJump(wx, wy);
      }}
    >
      <svg width={W} height={H} aria-hidden="true">
        {props.groups.map((g) => (
          <rect key={g.id} x={px(g.x)} y={py(g.y)} width={g.w * scale} height={g.h * scale}
            fill="none" stroke={g.color} strokeWidth={1.2} rx={3} opacity={0.8} />
        ))}
        {props.nodes.map((n) => (
          <rect key={n.id} x={px(n.x)} y={py(n.y)} width={Math.max(4, n.w * scale)} height={Math.max(3, 240 * scale)}
            fill={TYPE_META[n.type].color} rx={2} opacity={n.status === "running" ? 1 : 0.75} />
        ))}
        <rect x={px(vp.x)} y={py(vp.y)} width={vp.w * scale} height={vp.h * scale}
          fill="none" stroke="var(--text)" strokeWidth={1.4} rx={3} opacity={0.65} />
      </svg>
    </button>
  );
}

function GroupFrame(props: {
  group: CanvasGroup;
  box: { x: number; y: number; w: number; h: number };
  collapsed: boolean; nodeCount: number;
  onToggleCollapse: () => void; onRunGroup: () => void;
  onDragStart: (e: RPointerEvent, g: CanvasGroup) => void;
  onResizeStart: (e: RPointerEvent, g: CanvasGroup) => void;
  onRename: (title: string) => void;
  onColor: () => void;
  onDelete: () => void;
}) {
  const g = props.group;
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(g.title);
  return (
    <section
      aria-label={`分组 ${g.title}`}
      className="absolute rounded-3xl border-2 border-dashed"
      style={{
        left: props.box.x, top: props.box.y, width: props.box.w, height: props.box.h,
        borderColor: `${g.color}99`, backgroundColor: `${g.color}0d`, zIndex: 0,
      }}
    >
      <header
        className="flex cursor-grab items-center gap-2 px-4 py-2 active:cursor-grabbing"
        onPointerDown={(e) => props.onDragStart(e, g)}
        onDoubleClick={() => { setTitle(g.title); setEditing(true); }}
      >
        <button type="button" aria-label={`切换分组「${g.title}」颜色`}
          onClick={(e) => { e.stopPropagation(); props.onColor(); }}
          onPointerDown={(e) => e.stopPropagation()}
          className="h-4 w-4 shrink-0 rounded-full" style={{ minHeight: 16, backgroundColor: g.color }} />
        {editing ? (
          <input
            aria-label="分组名称" value={title} autoFocus maxLength={80}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => { setEditing(false); if (title.trim() && title !== g.title) props.onRename(title.trim()); }}
            onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
            onPointerDown={(e) => e.stopPropagation()}
            className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm outline-none"
          />
        ) : (
          <h3 className="min-w-0 flex-1 truncate text-sm font-semibold" style={{ color: g.color }}>
            {g.title}<span className="ml-2 text-xs font-normal text-[var(--dim)]">{props.nodeCount} 个节点{props.collapsed ? " · 已折叠" : ""}</span>
          </h3>
        )}
        <button type="button" aria-label={`运行分组「${g.title}」`} title="整组运行"
          onClick={(e) => { e.stopPropagation(); props.onRunGroup(); }}
          onPointerDown={(e) => e.stopPropagation()}
          className="shrink-0 rounded-full p-1.5 text-[var(--dim)] hover:text-[var(--accent)]"><Play size={14} /></button>
        <button type="button" aria-label={props.collapsed ? `展开分组「${g.title}」` : `折叠分组「${g.title}」`}
          aria-pressed={props.collapsed}
          onClick={(e) => { e.stopPropagation(); props.onToggleCollapse(); }}
          onPointerDown={(e) => e.stopPropagation()}
          className="shrink-0 rounded-full p-1.5 text-[var(--dim)] hover:text-[var(--text)]">
          {props.collapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </button>
        <button type="button" aria-label={`删除分组「${g.title}」`}
          onClick={(e) => { e.stopPropagation(); props.onDelete(); }}
          onPointerDown={(e) => e.stopPropagation()}
          className="shrink-0 rounded-full p-1 text-[var(--dim)] hover:text-red-500">
          <X size={15} />
        </button>
      </header>
      {!props.collapsed && <button
        type="button" aria-label={`调整分组「${g.title}」大小`}
        onPointerDown={(e) => props.onResizeStart(e, g)}
        className="absolute bottom-1 right-1 h-6 w-6 cursor-nwse-resize rounded-full"
        style={{ minHeight: 24, background: `linear-gradient(135deg, transparent 55%, ${g.color} 55%)` }}
      />}
    </section>
  );
}

function SearchPalette(props: {
  nodes: CanvasNode[];
  onClose: () => void;
  onPick: (n: CanvasNode) => void;
  onCommand: (command: string) => void;
}) {
  const [q, setQ] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const commands = [
    { id: "run", label: "运行整链 / 所选链", hint: "预检后生成", icon: Play },
    { id: "compose", label: "合成成片", hint: "1080p / 平台预设", icon: Film },
    { id: "timeline", label: "打开时间线", hint: "裁剪 / 字幕 / 转场", icon: ListVideo },
    { id: "script", label: "打开脚本表", hint: "勾选批量生成", icon: Table2 },
    { id: "library", label: "打开资产库", hint: "角色 / 风格 / 检查点", icon: Library },
    { id: "templates", label: "工作流模板", hint: "内置与自有模板", icon: LayoutTemplate },
    { id: "projects", label: "项目画廊", hint: "归档 / 回收站", icon: FolderOpen },
    { id: "queue", label: "生成队列", hint: "取消 / 重试 / 耗时", icon: Clock3 },
    { id: "review", label: "审片模式", hint: "Compare 选片", icon: Eye },
    { id: "checkpoint", label: "保存检查点", hint: "⌘S", icon: Bookmark },
    { id: "note", label: "添加便签", hint: "N", icon: StickyNote },
    { id: "frame", label: "添加画框", hint: "组织画布", icon: Frame },
    { id: "arrange", label: "自动排布", hint: "按连线层级", icon: Network },
    { id: "fit", label: "适应全部节点", hint: "F", icon: Maximize },
    ...(Object.keys(TYPE_META) as NodeType[]).map((t) => ({
      id: `add:${t}`, label: `添加${TYPE_META[t].label}节点`, hint: "新建", icon: TYPE_META[t].icon,
    })),
  ].filter((c) => !q.trim() || c.label.includes(q) || c.hint.includes(q));
  const hits = props.nodes.filter((n) =>
    !q.trim() || n.title.includes(q) || n.prompt.includes(q) || n.content.includes(q));
  const flatCount = commands.length + Math.min(30, hits.length);
  const runActive = () => {
    if (activeIndex < commands.length) props.onCommand(commands[activeIndex]!.id);
    else {
      const hit = hits[activeIndex - commands.length];
      if (hit) props.onPick(hit);
    }
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/55 px-4 pt-[8dvh]" role="dialog" aria-label="命令面板"
      onClick={props.onClose}>
      <div className="mx-auto max-w-xl overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}>
        <label className="sr-only" htmlFor="command-search">搜索命令或节点</label>
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-5">
          <Command size={18} className="shrink-0 text-[var(--accent)]" />
          <input id="command-search" autoFocus value={q}
            onChange={(e) => { setQ(e.target.value); setActiveIndex(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setActiveIndex((v) => Math.min(Math.max(0, flatCount - 1), v + 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setActiveIndex((v) => Math.max(0, v - 1)); }
              if (e.key === "Enter") { e.preventDefault(); runActive(); }
              if (e.key === "Escape") props.onClose();
            }}
            placeholder="输入命令，或搜索节点标题 / 提示词…"
            className="min-w-0 flex-1 bg-transparent py-4 text-base outline-none" />
          <span className="font-mono-num text-xs text-[var(--dim)]">⌘K</span>
        </div>
        <div className="max-h-[68dvh] overflow-y-auto p-2">
          {commands.length > 0 && (
            <>
              <p className="px-3 pb-1 pt-2 text-xs font-medium text-[var(--dim)]">命令</p>
              <ul>
                {commands.map((c, i) => (
                  <li key={c.id}>
                    <button type="button" onClick={() => props.onCommand(c.id)}
                      onMouseEnter={() => setActiveIndex(i)}
                      className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[var(--canvas)] ${activeIndex === i ? "bg-[var(--canvas)] outline outline-1 outline-[var(--accent)]" : ""}`}>
                      <c.icon size={17} className="shrink-0 text-[var(--accent)]" />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{c.label}</span>
                      <span className="shrink-0 text-xs text-[var(--dim)]">{c.hint}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="px-3 pb-1 pt-3 text-xs font-medium text-[var(--dim)]">画布节点</p>
          <ul>
            {hits.length === 0 && <li className="px-3 py-5 text-center text-sm text-[var(--dim)]">没有匹配的节点</li>}
            {hits.slice(0, 30).map((n, i) => {
              const M = TYPE_META[n.type];
              const flatIndex = commands.length + i;
              return (
                <li key={n.id}>
                  <button type="button" onClick={() => props.onPick(n)}
                    onMouseEnter={() => setActiveIndex(flatIndex)}
                    className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[var(--canvas)] ${activeIndex === flatIndex ? "bg-[var(--canvas)] outline outline-1 outline-[var(--accent)]" : ""}`}>
                    <M.icon size={17} style={{ color: M.color }} className="shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{n.title}</span>
                      <span className="block truncate text-xs text-[var(--dim)]">
                        {M.label} · {STATUS_LABEL[n.status]}{(n.prompt || n.content) ? ` · ${n.prompt || n.content}` : ""}
                      </span>
                    </span>
                    <LocateFixed size={15} className="shrink-0 text-[var(--dim)]" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}

function NodeCard(props: {
  node: CanvasNode; pos: { x: number; y: number }; selected: boolean; connectSource: boolean;
  connectingFrom: CanvasNode | null;
  takes: Take[]; activeTake: Take | null; stale: boolean; zoom: number; visible: boolean; shotIndex: number;
  onDragStart: (e: RPointerEvent, n: CanvasNode) => void;
  onSelect: () => void;
  onPort: (n: CanvasNode, kind: "in" | "out", role?: EdgeRole) => void;
  onPortDragStart: (e: RPointerEvent, n: CanvasNode) => void;
  onGenerate: (force: boolean) => void;
  onTake: (takeId: number) => void;
  onRetry: () => void;
  dimmed: boolean;
  job: Job | null;
  onCancelJob: (jobId: number) => void;
  onForkTake: (takeId: number) => void;
  generating: boolean;
}) {
  const { node: n } = props;
  const M = TYPE_META[n.type];
  const settings = parseSettings(n.settings);
  const bypassed = settings.bypass === "1";
  const composed = settings.composed === "1";
  const isNote = settings.kind === "note";
  const compact = props.zoom < 0.42;
  const showMedia = props.visible && !compact;
  const inputRoles: EdgeRole[] = isNote ? []
    : n.type === "video" ? ["prompt", "first_frame", "last_frame", "character", "style", "soundtrack", "reference"]
    : n.type === "image" ? ["prompt", "character", "style", "reference"]
    : n.type === "audio" ? ["prompt"]
    : ["prompt"];
  const compatible = props.connectingFrom && props.connectingFrom.id !== n.id
    ? compatibleRoles(props.connectingFrom, n) : null;
  return (
    <article
      data-node={n.id}
      aria-label={`${isNote ? "便签" : `${M.label}节点`} ${n.title}${bypassed ? "（已旁路）" : ""}${props.stale ? "（已过期）" : ""}`}
      className="group absolute select-none rounded-2xl border shadow-md"
      style={{
        left: props.pos.x, top: props.pos.y, width: n.w,
        backgroundColor: isNote ? "#3a3222" : "var(--surface)",
        borderColor: props.stale ? "#f87171" : props.selected ? "var(--accent)" : "var(--border)",
        borderWidth: props.selected || props.stale ? 2 : 1,
        zIndex: props.selected ? 10 : 1,
        opacity: bypassed ? 0.55 : props.dimmed ? 0.28 : 1,
      }}
      onPointerDown={(e) => props.onDragStart(e, n)}
      onClick={props.onSelect}
    >
      {settings.mark && (
        <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1.5 rounded-t-2xl" style={{ backgroundColor: settings.mark }} />
      )}
      {!isNote && inputRoles.map((role) => {
        const isCompatible = !compatible || compatible.includes(role);
        const showLabel = props.selected || !!props.connectingFrom || props.zoom >= 0.85;
        return (
          <button key={role} type="button"
            aria-label={`连入「${n.title}」的${ROLE_META[role].label}输入口${compatible && !isCompatible ? "（不兼容）" : ""}`}
            title={`${ROLE_META[role].label}：${ROLE_META[role].hint}`}
            onClick={(e) => { e.stopPropagation(); props.onPort(n, "in", role); }}
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute -left-3 z-20 flex h-6 w-6 items-center"
            style={{ top: portY(role) - 12, minHeight: 24, opacity: isCompatible ? 1 : 0.28 }}>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 bg-[var(--bg)]"
              style={{ borderColor: ROLE_META[role].color }}>
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: ROLE_META[role].color }} />
            </span>
            {showLabel && (
              <span className={`pointer-events-none absolute right-7 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10px] font-medium transition-opacity ${props.selected || props.connectingFrom ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
                style={{ color: ROLE_META[role].color, borderColor: `${ROLE_META[role].color}66`, backgroundColor: "rgba(23,24,26,.92)" }}>
                {ROLE_META[role].label}
              </span>
            )}
          </button>
        );
      })}
      {!isNote && (
        <button type="button" aria-label={`从「${n.title}」拖出${M.label}输出连线`}
          title={`${M.label}输出：拖到目标节点或空白处`}
          onClick={(e) => { e.stopPropagation(); props.onPort(n, "out"); }}
          onPointerDown={(e) => props.onPortDragStart(e, n)}
          className="absolute -right-3 z-20 flex h-7 w-7 items-center"
          style={{ top: 30, minHeight: 28 }}>
          {(props.selected || props.connectSource) && (
            <span className="pointer-events-none absolute left-8 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10px] font-medium"
              style={{ color: M.color, borderColor: `${M.color}66`, backgroundColor: "rgba(23,24,26,.92)" }}>
              {M.label}输出
            </span>
          )}
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2"
            style={{ borderColor: M.color, backgroundColor: props.connectSource ? M.color : "var(--bg)" }}>
            <M.icon size={13} style={{ color: props.connectSource ? "#17181a" : M.color }} />
          </span>
        </button>
      )}

      <header className="flex cursor-grab items-center gap-2 px-3.5 pt-3 active:cursor-grabbing">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg" style={{ backgroundColor: `${M.color}26` }}>
          {isNote ? <StickyNote size={16} style={{ color: "#e8a33d" }} /> : <M.icon size={16} style={{ color: M.color }} />}
        </span>
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{n.title}</h3>
        {n.type === "video" && props.shotIndex >= 0 && !composed && (
          <span className="font-mono-num shrink-0 rounded-md bg-black/45 px-1.5 py-0.5 text-[10px] text-[var(--accent)]">
            SC {String(props.shotIndex + 1).padStart(2, "0")} · {settings.duration || "5"}s
          </span>
        )}
        {composed && (
          <span className="flex shrink-0 items-center gap-0.5 rounded-md bg-[var(--accent)] px-2 py-0.5 text-[11px] font-semibold text-[var(--on-accent)]">
            <Film size={11} /> 成片
          </span>
        )}
        {props.stale && (
          <span className="shrink-0 rounded-md bg-red-500 px-2 py-0.5 text-[11px] font-semibold text-white">已过期</span>
        )}
        {bypassed && (
          <span className="flex shrink-0 items-center gap-0.5 rounded-md bg-[var(--canvas)] px-2 py-0.5 text-[11px] text-[var(--dim)]">
            <Ban size={11} /> 旁路
          </span>
        )}
        <span className="flex shrink-0 items-center gap-1 text-xs text-[var(--dim)]">
          {n.status === "running" && <span className="pulse-dot h-2 w-2 rounded-full" style={{ backgroundColor: M.color }} />}
          {isNote ? "便签" : STATUS_LABEL[n.status]}
        </span>
      </header>

      <div className="px-3.5 pb-3 pt-2">
        {compact ? (
          <div className="flex min-h-16 flex-col justify-center rounded-xl bg-[var(--canvas)] px-3 py-2">
            <p className="line-clamp-2 text-sm leading-5">{n.prompt || n.content || TYPE_META[n.type].label}</p>
            <p className="font-mono-num mt-1 text-[11px] text-[var(--dim)]">
              {props.activeTake ? `Active ${props.activeTake.label}` : "无 take"}
              {props.takes.length ? ` · ${props.takes.length} 版` : ""}
            </p>
          </div>
        ) : (
          <>
            {n.type === "text" && (
              <p className="line-clamp-5 min-h-10 whitespace-pre-wrap text-sm leading-6">
                {n.content || <span className="text-[var(--dim)]">{isNote ? "点开写便签" : "点开节点写下创意，生成后会扩写成视频提示词；也可一键拆成分镜。"}</span>}
              </p>
            )}
            {n.type === "image" && (
              n.mediaUrl && showMedia
                ? <img src={n.mediaUrl} alt={n.title} loading="lazy" className="aspect-video w-full rounded-xl object-cover" draggable={false} />
                : <EmptyMedia label={n.mediaUrl ? "低缩放封面模式" : "还没有图片"} sub={n.prompt || "填写提示词后点生成，或上传一张参考图"} icon={M.icon} color={M.color} />
            )}
            {n.type === "video" && (
              n.mediaUrl && showMedia
                ? <video src={n.mediaUrl} controls playsInline preload="metadata" aria-label={n.title} className="aspect-video w-full rounded-xl bg-black object-contain" />
                : <EmptyMedia label={n.mediaUrl ? "视频封面（屏外/低缩放已卸载）" : "还没有视频"} sub={n.prompt || "填写画面描述后点生成；连入的图片会作为首帧"} icon={M.icon} color={M.color} />
            )}
            {n.type === "audio" && (
              n.mediaUrl && showMedia
                ? <audio src={n.mediaUrl} controls aria-label={n.title} className="w-full" />
                : <EmptyMedia label={n.mediaUrl ? "音频已生成" : "还没有音频"} sub={n.prompt || "填写要朗读的文案后点生成配音"} icon={M.icon} color={M.color} />
            )}
          </>
        )}

        {!compact && n.type !== "text" && n.prompt && (
          <p className="mt-2 line-clamp-2 text-xs leading-5 text-[var(--dim)]">{n.prompt}</p>
        )}
        {(n.status === "running" || n.status === "queued") && !compact && (
          <div className="mt-2 rounded-lg bg-[var(--canvas)] px-2.5 py-2" role="status">
            <div className="flex items-center gap-2 text-xs">
              <Loader2 size={13} className="animate-spin text-[var(--accent)]" />
              <span className="min-w-0 flex-1">{n.status === "queued" ? "排队中，等待生成通道" : "生成中，完成后自动回写；已完成版本不会丢失"}</span>
              {props.job && (
                <button type="button" onClick={(e) => { e.stopPropagation(); props.onCancelJob(props.job!.id); }}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="shrink-0 rounded-md border border-red-400/50 px-2 py-1 text-[11px] text-red-300">取消</button>
              )}
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--surface2)]" aria-hidden="true">
              <div className="pulse-dot h-full w-2/3 rounded-full bg-[var(--accent)]" />
            </div>
          </div>
        )}
        {props.stale && !compact && (
          <p className="mt-2 rounded-lg bg-red-500/12 px-2.5 py-1.5 text-xs leading-5 text-red-200">
            上游 Active take 或提示词已变化，当前结果已过期。
          </p>
        )}
        {n.error && !compact && (
          <div className="mt-2 rounded-lg bg-red-500/12 px-2.5 py-2">
            <p className="text-xs leading-5 text-red-200">{n.error}</p>
            <button type="button" onClick={(e) => { e.stopPropagation(); props.onRetry(); }}
              onPointerDown={(e) => e.stopPropagation()}
              className="mt-1.5 rounded-md bg-red-500 px-2.5 py-1 text-xs font-semibold text-white">
              就地重试
            </button>
          </div>
        )}

        {!isNote && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {composed && n.mediaUrl ? (
              <a href={n.mediaUrl}
                download={`${n.title}.${n.contentType?.includes("webm") ? "webm" : "mp4"}`}
                aria-label={`下载${n.title}`}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                className="flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-sm font-semibold text-[var(--on-accent)]">
                <Download size={15} /> 下载成片
              </a>
            ) : (
              <button type="button" aria-label={`生成${n.title}`}
                disabled={props.generating || n.status === "running" || n.status === "queued" || bypassed}
                onClick={(e) => { e.stopPropagation(); props.onGenerate(n.status === "done"); }}
                onPointerDown={(e) => e.stopPropagation()}
                className="flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-semibold text-[#241a02] disabled:opacity-50"
                style={{ backgroundColor: props.stale ? "#f87171" : M.color }}>
                {n.status === "running" ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
                {n.status === "running" ? "生成中" : n.status === "queued" ? "排队中" : props.stale ? "按新输入重生成" : n.status === "done" ? "再生成一版" : "生成"}
              </button>
            )}
            {(n.type === "video" || n.type === "image") && !compact && (
              <span className="font-mono-num text-xs text-[var(--dim)]">
                {settings.aspect || "16:9"}{n.type === "video" ? ` · ${settings.duration || "5"}s` : ""}
                {settings.camera ? ` · ${settings.camera}` : ""}
              </span>
            )}
            {props.activeTake && (
              <span className="font-mono-num ml-auto shrink-0 text-[11px] text-[var(--dim)]">
                Active {props.activeTake.label}
              </span>
            )}
            {!compact && !composed && (
              <span className="w-full text-[11px] leading-4 text-[var(--dim)]">{estimateGeneration(n)}</span>
            )}
          </div>
        )}

        {!compact && props.takes.length > 0 && (
          <div className="mt-3 border-t border-[var(--border)] pt-2" aria-label={`${n.title} 历史版本条`}>
            <div className="mb-1.5 flex items-center gap-1 text-[11px] text-[var(--dim)]">
              <span className="mr-auto">版本 {props.takes.length} · 拖缩略图到空白处分叉</span>
              <button type="button" aria-label="上一个版本" disabled={props.takes.length < 2}
                onClick={(e) => {
                  e.stopPropagation();
                  const idx = Math.max(0, props.takes.findIndex((t) => t.id === props.activeTake?.id));
                  props.onTake(props.takes[(idx - 1 + props.takes.length) % props.takes.length]!.id);
                }}
                onPointerDown={(e) => e.stopPropagation()} className="rounded p-1 disabled:opacity-30"><ChevronLeft size={13} /></button>
              <button type="button" aria-label="下一个版本" disabled={props.takes.length < 2}
                onClick={(e) => {
                  e.stopPropagation();
                  const idx = Math.max(0, props.takes.findIndex((t) => t.id === props.activeTake?.id));
                  props.onTake(props.takes[(idx + 1) % props.takes.length]!.id);
                }}
                onPointerDown={(e) => e.stopPropagation()} className="rounded p-1 disabled:opacity-30"><ChevronRight size={13} /></button>
              {props.activeTake && (
                <button type="button" aria-label="把 Active take 拆成独立节点"
                  onClick={(e) => { e.stopPropagation(); props.onForkTake(props.activeTake!.id); }}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="flex items-center gap-0.5 rounded-md border border-[var(--border)] px-1.5 py-1">
                  <GitBranch size={11} /> 分叉
                </button>
              )}
            </div>
            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              {props.takes.map((t) => {
                const isActive = props.activeTake?.id === t.id;
                return (
                  <button key={t.id} type="button" draggable
                    title="点击切换 Active；拖到画布空白处拆成独立节点分叉"
                    onDragStart={(e) => {
                      e.dataTransfer.setData("application/x-canvas-take", String(t.id));
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                    aria-label={`切换到 ${t.label}${isActive ? "（Active）" : ""}，可拖到空白处分叉`}
                    aria-pressed={isActive}
                    onClick={(e) => { e.stopPropagation(); if (!isActive) props.onTake(t.id); }}
                    onPointerDown={(e) => e.stopPropagation()}
                    className={`relative h-12 w-[76px] shrink-0 overflow-hidden rounded-lg border-2 text-left ${isActive ? "border-[var(--accent)]" : "border-transparent opacity-75 hover:opacity-100"}`}>
                    {t.mediaUrl && n.type === "image" && showMedia
                      ? <img src={t.mediaUrl} alt={t.label} loading="lazy" className="h-full w-full object-cover" />
                      : t.mediaUrl && n.type === "video" && showMedia
                        ? <video src={t.mediaUrl} preload="metadata" muted playsInline aria-label={t.label} className="h-full w-full bg-black object-cover" />
                        : (
                          <span className="flex h-full w-full items-center justify-center bg-[var(--canvas)] px-1 text-center text-[10px] leading-3 text-[var(--dim)]">
                            {n.type === "text" ? t.content.slice(0, 28) : t.label}
                          </span>
                        )}
                    <span className="absolute bottom-0.5 left-0.5 rounded bg-black/75 px-1 py-0.5 text-[9px] font-medium text-white">
                      {t.label}{isActive ? " · Active" : ""}{t.starred ? " ★" : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </article>
  );
}

function EmptyMedia(props: { label: string; sub: string; icon: typeof Type; color: string }) {
  const Icon = props.icon;
  return (
    <div className="flex aspect-video w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--border)] bg-[var(--canvas)] px-4 text-center">
      <Icon size={26} style={{ color: props.color }} />
      <p className="text-sm font-medium">{props.label}</p>
      <p className="line-clamp-2 text-xs leading-5 text-[var(--dim)]">{props.sub}</p>
    </div>
  );
}

function Inspector(props: {
  node: CanvasNode; nodes: CanvasNode[]; edges: CanvasEdge[]; takes: Take[];
  onClose: () => void;
  onUpdate: (patch: { title?: string; content?: string; prompt?: string; settings?: string }) => void;
  generating: boolean;
  onDelete: () => void; onDuplicate: () => void; onDeleteEdge: (id: number) => void;
  onEdgeRole: (edgeId: number, role: EdgeRole) => void;
  onUploaded: () => void; onError: (e: unknown) => void; say: (m: string) => void;
  onSelectNode: (id: number) => void;
  onBeforeChange: () => void; onChanged: () => void;
  stale: boolean;
  assets: Asset[];
  onGenerate: (count: number, force: boolean) => void;
  onSaveAsset: (kind: "character" | "style" | "scene" | "product" | "voice" | "reference") => void;
  onInsertAsset: (assetId: number) => void;
  onForkTake: (takeId: number) => void;
  onExtractFrame: (which: "first" | "last") => void;
}) {
  const n = props.node;
  const M = TYPE_META[n.type];
  const [title, setTitle] = useState(n.title);
  const [content, setContent] = useState(n.content);
  const [prompt, setPrompt] = useState(n.prompt);
  const [settings, setSettings] = useState<Record<string, string>>(() => parseSettings(n.settings));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [polishing, setPolishing] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [splitCount, setSplitCount] = useState(4);
  const [batch, setBatch] = useState(1);
  const [assetKind, setAssetKind] = useState<"character" | "style" | "scene" | "product" | "voice" | "reference">(
    n.type === "audio" ? "voice" : n.type === "image" ? "character" : "reference");
  const [showAssets, setShowAssets] = useState(false);
  const [assetQuery, setAssetQuery] = useState("");
  const [compareTakeId, setCompareTakeId] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const serverContent = n.content;
  const lastServer = useRef(n.content);
  useEffect(() => {
    if (serverContent !== lastServer.current) {
      lastServer.current = serverContent;
      setContent(serverContent);
    }
  }, [serverContent]);

  const saveSettings = (patch: Record<string, string>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    props.onUpdate({ settings: JSON.stringify(next) });
  };

  const upstream = props.edges.filter((e) => e.toId === n.id)
    .map((e) => ({ edge: e, node: props.nodes.find((x) => x.id === e.fromId) }))
    .filter((u) => u.node);
  const downstream = props.edges.filter((e) => e.fromId === n.id)
    .map((e) => ({ edge: e, node: props.nodes.find((x) => x.id === e.toId) }))
    .filter((u) => u.node);
  const bypassed = settings.bypass === "1";
  const composed = settings.composed === "1";
  const isNote = settings.kind === "note";
  const activeTake = activeTakeOf(n, props.takes);
  const compareTake = props.takes.find((t) => t.id === compareTakeId) ?? null;

  const accept = n.type === "image" ? "image/*" : n.type === "video" ? "video/*" : n.type === "audio" ? "audio/*" : "";

  const onFile = async (file: File) => {
    setUploading(true);
    try {
      const { dataBase64, mimeType } = await fileToBase64(file);
      await api.uploadMedia({ nodeId: n.id, dataBase64, mimeType, fileName: file.name });
      props.onUploaded();
    } catch (e) { props.onError(e); } finally { setUploading(false); }
  };

  const polish = async () => {
    setPolishing(true);
    try {
      // 先把当前编辑内容存下，再润色
      if (n.type === "text" && content !== n.content) props.onUpdate({ content });
      if (n.type !== "text" && prompt !== n.prompt) props.onUpdate({ prompt });
      await new Promise((r) => setTimeout(r, 400));
      const r = await api.polishPrompt({ nodeId: n.id });
      if (n.type === "text") { setContent(r.text); props.onUpdate({ content: r.text }); }
      else { setPrompt(r.text); props.onUpdate({ prompt: r.text }); }
      props.say("已润色（可撤销）");
    } catch (e) { props.onError(e); } finally { setPolishing(false); }
  };

  const split = async () => {
    if (content !== n.content) props.onUpdate({ content });
    setSplitting(true);
    try {
      await new Promise((r) => setTimeout(r, 400));
      const r = await api.splitStoryboard({ nodeId: n.id, count: splitCount });
      props.onChanged();
      props.say(r.message);
    } catch (e) { props.onError(e); } finally { setSplitting(false); }
  };

  return (
    <aside aria-label="节点编辑" className="fixed inset-x-0 bottom-0 z-40 max-h-[80dvh] overflow-y-auto rounded-t-3xl border-t border-[var(--border)] bg-[var(--surface)] p-4 pb-safe shadow-2xl md:inset-x-auto md:right-4 md:top-16 md:bottom-4 md:w-[390px] md:rounded-3xl md:border">
      <div className="flex items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg" style={{ backgroundColor: `${M.color}26` }}>
          <M.icon size={17} style={{ color: M.color }} />
        </span>
        <span className="text-sm font-medium" style={{ color: M.color }}>{M.label}节点</span>
        <span className="text-xs text-[var(--dim)]">{STATUS_LABEL[n.status]}</span>
        <button type="button" aria-pressed={bypassed}
          onClick={() => saveSettings({ bypass: bypassed ? "" : "1" })}
          className={`ml-auto flex items-center gap-1 rounded-full px-2.5 py-1 text-xs ${bypassed ? "bg-[var(--text)] text-[var(--bg)]" : "border border-[var(--border)] text-[var(--dim)]"}`}>
          <Ban size={12} /> {bypassed ? "已旁路" : "旁路"}
        </button>
        <button type="button" aria-label="关闭编辑面板" onClick={props.onClose} className="rounded-full p-2 hover:bg-[var(--canvas)]"><X size={18} /></button>
      </div>
      {bypassed && (
        <p className="mt-2 rounded-xl bg-[var(--canvas)] px-3 py-2 text-xs leading-5 text-[var(--dim)]">
          旁路中：整链运行会跳过这个节点，下游生成也不会用它的内容（ComfyUI 的 bypass）。
        </p>
      )}
      {props.stale && (
        <p className="mt-2 rounded-xl bg-red-500/12 px-3 py-2 text-sm leading-6 text-red-200" role="alert">
          已过期：上游 Active take、提示词或参数已变化。重新生成会使用当前输入；旧版本仍保留在历史里。
        </p>
      )}
      {composed && (
        <div className="mt-2 rounded-xl bg-[var(--canvas)] px-3 py-2.5">
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <Film size={15} className="text-[var(--accent)]" /> 这是合成好的成片
            <span className="text-xs font-normal text-[var(--dim)]">
              {settings.aspect || "16:9"} · 约 {settings.duration || "?"} 秒
            </span>
          </p>
          <p className="mt-1 text-xs leading-5 text-[var(--dim)]">
            由时间线镜头合成，不占用镜头时间线；想改内容就调整镜头后重新合成，旧成片会保留。
          </p>
          {n.mediaUrl && (
            <a href={n.mediaUrl}
              download={`${n.title}.${n.contentType?.includes("webm") ? "webm" : "mp4"}`}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-2.5 font-semibold text-[var(--on-accent)]">
              <Download size={16} /> 下载成片
            </a>
          )}
        </div>
      )}

      <label className="mt-3 block text-xs font-medium text-[var(--dim)]" htmlFor="node-title">标题</label>
      <input id="node-title" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)}
        onBlur={() => { if (title.trim() && title !== n.title) props.onUpdate({ title: title.trim() }); }}
        className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]" />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1 text-xs text-[var(--dim)]"><Palette size={13} /> 颜色标记</span>
        {MARK_COLORS.map((m) => (
          <button key={m.label} type="button" aria-label={m.label} aria-pressed={(settings.mark || "") === m.value}
            title={m.label} onClick={() => saveSettings({ mark: m.value })}
            className={`flex h-7 w-7 items-center justify-center rounded-full border ${(settings.mark || "") === m.value ? "border-[var(--accent)]" : "border-[var(--border)]"}`}
            style={{ backgroundColor: m.value || "var(--canvas)" }}>
            {!m.value && <X size={12} className="text-[var(--dim)]" />}
          </button>
        ))}
        <span className="text-xs text-[var(--dim)]">同色可过滤并整组运行</span>
      </div>
      {n.type === "video" && n.mediaUrl && !composed && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => props.onExtractFrame("last")}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-sky-400/50 px-3 py-2 text-sm text-sky-200">
            <Camera size={15} /> 抽尾帧给下一镜
          </button>
          <button type="button" onClick={() => props.onExtractFrame("first")}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-2 text-sm">
            <Camera size={15} /> 抽首帧作参考
          </button>
        </div>
      )}

      {n.type === "text" ? (
        <>
          <label className="mt-4 block text-xs font-medium text-[var(--dim)]" htmlFor="node-content">{isNote ? "便签内容" : "创意 / 脚本内容"}</label>
          <textarea id="node-content" maxLength={8000} value={content} rows={6}
            onChange={(e) => setContent(e.target.value)}
            onBlur={() => { if (content !== n.content) props.onUpdate({ content }); }}
            placeholder="写一句想法，或贴一段脚本。点「生成扩写」会把它变成可用的视频提示词；连到图片/视频节点后，这段文字就是它们的输入。脚本写好后还能一键拆成分镜。"
            className="mt-1 w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 text-base leading-6 outline-none focus:border-[var(--accent)]" />
          {!isNote && <div className="mt-2 flex items-center gap-2">
            <label className="text-xs text-[var(--dim)]" htmlFor="split-count">拆成</label>
            <select id="split-count" value={splitCount} onChange={(e) => setSplitCount(Number(e.target.value))}
              className="rounded-full border border-[var(--border)] bg-[var(--canvas)] px-2.5 py-1.5 text-sm">
              {[2, 3, 4, 5, 6, 8, 10, 12].map((c) => <option key={c} value={c}>{c} 个镜头</option>)}
            </select>
            <button type="button" disabled={splitting} onClick={() => { props.onBeforeChange(); void split(); }}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-full border border-[var(--accent)] py-2 text-sm font-medium text-[var(--accent)] disabled:opacity-50">
              {splitting ? <Loader2 size={15} className="animate-spin" /> : <Scissors size={15} />}
              {splitting ? "拆镜中…" : "拆成分镜"}
            </button>
          </div>}
        </>
      ) : (
        <>
          <label className="mt-4 block text-xs font-medium text-[var(--dim)]" htmlFor="node-prompt">
            {composed ? "合成来源" : n.type === "audio" ? "要朗读的文案" : "生成提示词"}
          </label>
          <textarea id="node-prompt" maxLength={4000} value={prompt} rows={4}
            onChange={(e) => setPrompt(e.target.value)}
            onBlur={() => { if (prompt !== n.prompt) props.onUpdate({ prompt }); }}
            placeholder={n.type === "audio" ? "写下旁白文案，连入的文本节点内容也会一起朗读" : "描述画面：主体、场景、动作、镜头运动、光影。连入的文本拼在前面，首帧/角色参考图的画面会被解析后按角色喂给生成。"}
            className="mt-1 w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 text-base leading-6 outline-none focus:border-[var(--accent)]" />
        </>
      )}

      {!composed && !isNote && (
        <button type="button" disabled={polishing} onClick={() => void polish()}
          className="mt-2 flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3.5 py-1.5 text-sm disabled:opacity-50">
          {polishing ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
          {polishing ? "润色中…" : "AI 润色提示词"}
        </button>
      )}

      {(n.type === "image" || n.type === "video") && !composed && (
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-[var(--dim)]" htmlFor="node-aspect">画幅</label>
            <select id="node-aspect" value={settings.aspect || "16:9"} onChange={(e) => saveSettings({ aspect: e.target.value })}
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-3 py-2">
              <option value="16:9">16:9 横屏</option>
              <option value="9:16">9:16 竖屏</option>
              <option value="1:1">1:1 方形</option>
            </select>
          </div>
          {n.type === "video" ? (
            <div>
              <label className="block text-xs font-medium text-[var(--dim)]" htmlFor="node-duration">时长</label>
              <select id="node-duration" value={settings.duration || "5"} onChange={(e) => saveSettings({ duration: e.target.value })}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-3 py-2">
                <option value="3">约 3 秒</option>
                <option value="5">约 5 秒</option>
                <option value="10">约 10 秒</option>
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-[var(--dim)]" htmlFor="node-seed">种子（可选）</label>
              <input id="node-seed" inputMode="numeric" value={settings.seed || ""}
                onChange={(e) => setSettings((s) => ({ ...s, seed: e.target.value.replace(/[^0-9]/g, "") }))}
                onBlur={() => props.onUpdate({ settings: JSON.stringify(settings) })}
                placeholder="如 42"
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 outline-none focus:border-[var(--accent)]" />
            </div>
          )}
        </div>
      )}

      {n.type === "video" && !composed && (
        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-[var(--dim)]" htmlFor="node-camera">镜头运动</label>
            <select id="node-camera" value={settings.camera || ""} onChange={(e) => saveSettings({ camera: e.target.value })}
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-3 py-2">
              {CAMERA_OPTIONS.map((c) => <option key={c} value={c}>{c || "自动"}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--dim)]" htmlFor="node-seed-v">种子（可选）</label>
            <input id="node-seed-v" inputMode="numeric" value={settings.seed || ""}
              onChange={(e) => setSettings((s) => ({ ...s, seed: e.target.value.replace(/[^0-9]/g, "") }))}
              onBlur={() => props.onUpdate({ settings: JSON.stringify(settings) })}
              placeholder="如 42"
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 outline-none focus:border-[var(--accent)]" />
          </div>
        </div>
      )}

      {!composed && (<>
      <label className="mt-4 block text-xs font-medium text-[var(--dim)]" htmlFor="node-style">
        {n.type === "audio" ? "音色 / 语气" : "风格"}
      </label>
      <input id="node-style" value={settings.style || ""}
        onChange={(e) => setSettings((s) => ({ ...s, style: e.target.value }))}
        onBlur={() => props.onUpdate({ settings: JSON.stringify(settings) })}
        placeholder={n.type === "audio" ? "如：温暖女声，语速稍慢" : "如：电影感、像素风、水墨、写实摄影"}
        className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]" />
      </>)}

      {n.type !== "audio" && !composed && (
        <>
          <label className="mt-3 block text-xs font-medium text-[var(--dim)]" htmlFor="node-negative">避免出现（负向提示）</label>
          <input id="node-negative" value={settings.negative || ""}
            onChange={(e) => setSettings((s) => ({ ...s, negative: e.target.value }))}
            onBlur={() => props.onUpdate({ settings: JSON.stringify(settings) })}
            placeholder="如：文字、水印、多余手指、画面抖动"
            className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]" />
        </>
      )}

      {!composed && !isNote && (
        <label className="mt-3 flex items-center gap-2.5 rounded-xl bg-[var(--canvas)] px-3 py-2.5 text-sm">
          <input type="checkbox" aria-label="锁定种子" checked={settings.seedLocked === "1"}
            onChange={(e) => saveSettings({ seedLocked: e.target.checked ? "1" : "" })}
            className="h-4 w-4 accent-[#e8a33d]" />
          <span className="min-w-0 flex-1">
            锁定种子{settings.seed ? `（当前 ${settings.seed}）` : "（首次生成自动分配并保存）"}
            <span className="block text-xs text-[var(--dim)]">同种子 + 同输入更容易复现；模型侧仍可能有差异。</span>
          </span>
        </label>
      )}

      {n.type === "video" && !composed && (
        <div className="mt-4 rounded-2xl bg-[var(--canvas)] p-3">
          <p className="flex items-center gap-1.5 text-sm font-medium"><ListVideo size={15} className="text-[var(--accent)]" /> 时间线剪辑参数</p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[var(--dim)]" htmlFor="node-trim-start">入点（秒）</label>
              <input id="node-trim-start" type="number" min={0} step={0.1} value={settings.trimStart || "0"}
                onChange={(e) => setSettings((v) => ({ ...v, trimStart: e.target.value }))}
                onBlur={() => props.onUpdate({ settings: JSON.stringify(settings) })}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 outline-none" />
            </div>
            <div>
              <label className="block text-xs text-[var(--dim)]" htmlFor="node-trim-end">出点（秒，空=片尾）</label>
              <input id="node-trim-end" type="number" min={0} step={0.1} value={settings.trimEnd || ""}
                onChange={(e) => setSettings((v) => ({ ...v, trimEnd: e.target.value }))}
                onBlur={() => props.onUpdate({ settings: JSON.stringify(settings) })}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 outline-none" />
            </div>
            <div>
              <label className="block text-xs text-[var(--dim)]" htmlFor="node-speed">变速</label>
              <select id="node-speed" value={settings.speed || "1"} onChange={(e) => saveSettings({ speed: e.target.value })}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                {["0.5", "0.75", "1", "1.25", "1.5", "2"].map((v) => <option key={v} value={v}>{v}×</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[var(--dim)]" htmlFor="node-volume">镜头音量 {Math.round((Number(settings.volume) || 1) * 100)}%</label>
              <input id="node-volume" type="range" min={0} max={1.5} step={0.05} value={settings.volume || "1"}
                onChange={(e) => setSettings((v) => ({ ...v, volume: e.target.value }))}
                onBlur={() => props.onUpdate({ settings: JSON.stringify(settings) })}
                className="mt-2 w-full accent-[#e8a33d]" />
            </div>
            <div>
              <label className="block text-xs text-[var(--dim)]" htmlFor="node-shot-scale">景别</label>
              <select id="node-shot-scale" value={settings.shotScale || ""} onChange={(e) => saveSettings({ shotScale: e.target.value })}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                <option value="">自动</option>
                {["远景", "全景", "中景", "近景", "特写", "大特写"].map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[var(--dim)]" htmlFor="node-transition">入场转场</label>
              <select id="node-transition" value={settings.transition || "fade"} onChange={(e) => saveSettings({ transition: e.target.value })}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                {(Object.keys(TRANSITION_LABEL) as ComposeTransition[]).map((v) => <option key={v} value={v}>{TRANSITION_LABEL[v]}</option>)}
              </select>
            </div>
          </div>
          <label className="mt-3 block text-xs text-[var(--dim)]" htmlFor="node-subtitle">台词 / 字幕（可烧录，也可导出 SRT）</label>
          <input id="node-subtitle" value={settings.subtitle || ""}
            onChange={(e) => setSettings((v) => ({ ...v, subtitle: e.target.value, dialogue: e.target.value }))}
            onBlur={() => props.onUpdate({ settings: JSON.stringify(settings) })}
            placeholder="这一镜要显示的字幕"
            className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 outline-none" />
          <label className="mt-3 block text-xs text-[var(--dim)]" htmlFor="node-transition-seconds">转场时长（秒）</label>
          <input id="node-transition-seconds" type="number" min={0} max={2} step={0.1} value={settings.transitionSeconds || "0.5"}
            onChange={(e) => setSettings((v) => ({ ...v, transitionSeconds: e.target.value }))}
            onBlur={() => props.onUpdate({ settings: JSON.stringify(settings) })}
            className="mt-1 w-32 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 outline-none" />
        </div>
      )}

      {!isNote && (
        <div className="mt-4 rounded-2xl bg-[var(--canvas)] p-3">
          <p className="flex items-center gap-1.5 text-sm font-medium"><Library size={15} className="text-[var(--accent)]" /> 资产与 @ 引用</p>
          <div className="mt-2 flex gap-2">
            <label className="sr-only" htmlFor="asset-save-kind">保存为资产类型</label>
            <select id="asset-save-kind" value={assetKind}
              onChange={(e) => setAssetKind(e.target.value as typeof assetKind)}
              className="shrink-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-sm">
              {Object.entries(ASSET_KIND_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
            <button type="button" onClick={() => props.onSaveAsset(assetKind)}
              className="flex-1 rounded-xl border border-[var(--border)] px-3 py-2 text-sm">保存到资产库</button>
            <button type="button" aria-expanded={showAssets} onClick={() => setShowAssets(!showAssets)}
              className="flex-1 rounded-xl bg-[var(--accent)] px-3 py-2 text-sm font-semibold text-[var(--on-accent)]">@ 引用资产</button>
          </div>
          {showAssets && (
            <div className="mt-3">
              <label className="sr-only" htmlFor="asset-mention-search">搜索要引用的资产</label>
              <input id="asset-mention-search" value={assetQuery} onChange={(e) => setAssetQuery(e.target.value)}
                placeholder="搜索角色、风格、场景…"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 outline-none" />
              <ul className="mt-2 max-h-56 space-y-1.5 overflow-y-auto">
                {props.assets
                  .filter((a) => !assetQuery.trim() || a.title.includes(assetQuery) || a.tags.includes(assetQuery))
                  .map((a) => (
                    <li key={a.id}>
                      <button type="button" onClick={() => {
                        if (n.type === "text") {
                          const next = `${content}${content ? "\n" : ""}@${a.title}`;
                          setContent(next); props.onUpdate({ content: next });
                        } else {
                          const next = `${prompt}${prompt ? " " : ""}@${a.title}`;
                          setPrompt(next); props.onUpdate({ prompt: next });
                        }
                        props.onInsertAsset(a.id);
                        setShowAssets(false);
                      }}
                        className="flex w-full items-center gap-2.5 rounded-xl bg-[var(--surface)] px-3 py-2 text-left hover:outline hover:outline-[var(--accent)]">
                        {a.mediaUrl && a.type === "image"
                          ? <img src={a.mediaUrl} alt={a.title} className="h-9 w-14 shrink-0 rounded-lg object-cover" />
                          : <span className="flex h-9 w-14 shrink-0 items-center justify-center rounded-lg bg-[var(--canvas)] text-xs text-[var(--dim)]">{TYPE_META[a.type].label}</span>}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">@{a.title}</span>
                          <span className="block text-xs text-[var(--dim)]">{ASSET_KIND_LABEL[a.kind] ?? a.kind} · 插入并自动连线</span>
                        </span>
                      </button>
                    </li>
                  ))}
                {props.assets.length === 0 && <li className="py-4 text-center text-sm text-[var(--dim)]">资产库还是空的，先保存一个角色/风格资产。</li>}
              </ul>
              <p className="mt-2 text-xs leading-5 text-[var(--dim)]">参考图会解析画面后语义注入，不保证像素级角色/首帧锁定。</p>
            </div>
          )}
        </div>
      )}

      {n.error && <p className="mt-3 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-500">{n.error}</p>}

      {!composed && !isNote && (<>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="text-xs text-[var(--dim)]">一次生成</span>
        {[1, 2, 3, 4].map((c) => (
          <button key={c} type="button" aria-pressed={batch === c} aria-label={`一次生成 ${c} 个版本`}
            onClick={() => setBatch(c)}
            className={`rounded-full px-3 py-1 text-sm ${batch === c ? "bg-[var(--text)] font-semibold text-[var(--bg)]" : "border border-[var(--border)]"}`}>
            {c} 版
          </button>
        ))}
        <span className="text-xs text-[var(--dim)]">{estimateGeneration(n)}；多版进历史对比</span>
      </div>

      <button type="button" disabled={props.generating || bypassed}
        onClick={() => {
          if (n.type === "text" && content !== n.content) props.onUpdate({ content });
          if (n.type !== "text" && prompt !== n.prompt) props.onUpdate({ prompt });
          window.setTimeout(() => props.onGenerate(batch, batch > 1 || n.status === "done" || props.stale), 350);
        }}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-full py-3 font-semibold text-[#241a02] disabled:opacity-50"
        style={{ backgroundColor: M.color }}>
        {n.status === "running" ? <Loader2 size={18} className="animate-spin" /> : <Sparkles size={18} />}
        {bypassed ? "已旁路，取消旁路后生成"
          : n.status === "running" ? "生成中，完成后自动出现在节点上"
          : n.type === "text" ? `生成扩写${batch > 1 ? `（${batch} 版）` : ""}`
          : n.type === "image" ? `生成图片${batch > 1 ? `（${batch} 版）` : ""}`
          : n.type === "video" ? `生成视频${batch > 1 ? `（${batch} 版）` : ""}`
          : `生成配音${batch > 1 ? `（${batch} 版）` : ""}`}
      </button>
      </>)}

      {n.type !== "text" && !composed && (
        <>
          <input ref={fileRef} type="file" accept={accept} className="hidden" aria-label="选择要上传的文件"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = ""; }} />
          <button type="button" disabled={uploading} onClick={() => fileRef.current?.click()}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-full border border-[var(--border)] py-2.5 text-sm disabled:opacity-50">
            <Upload size={16} /> {uploading ? "上传中…" : `上传自己的${M.label}到这个节点`}
          </button>
        </>
      )}

      {props.takes.length > 0 && (
        <div className="mt-5">
          <p className="text-xs font-medium text-[var(--dim)]">
            版本历史（{props.takes.length}）· Active 是下游实际使用的版本；可对比、收藏、分叉或以参数再生成
          </p>
          {compareTake && activeTake && compareTake.id !== activeTake.id && (
            <div className="mt-2 grid grid-cols-2 gap-2" aria-label="版本对比">
              {[activeTake, compareTake].map((t, i) => (
                <figure key={t.id} className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--canvas)]">
                  {t.mediaUrl && n.type === "image" && <img src={t.mediaUrl} alt={t.label} className="aspect-video w-full object-cover" />}
                  {t.mediaUrl && n.type === "video" && <video src={t.mediaUrl} controls playsInline aria-label={t.label} className="aspect-video w-full bg-black object-contain" />}
                  {t.mediaUrl && n.type === "audio" && <audio src={t.mediaUrl} controls aria-label={t.label} className="w-full px-2 py-4" />}
                  {n.type === "text" && <p className="line-clamp-6 aspect-video p-2 text-xs leading-5">{t.content}</p>}
                  <figcaption className="flex items-center gap-2 px-2.5 py-2 text-xs">
                    <span className="min-w-0 flex-1 truncate">{i === 0 ? "Active" : "对比"} · {t.label}</span>
                    {i === 1 && (
                      <button type="button" className="shrink-0 rounded-md bg-[var(--accent)] px-2 py-1 font-semibold text-[var(--on-accent)]"
                        onClick={() => void api.selectTake({ takeId: t.id }).then(() => { props.onChanged(); props.say(`已切换到 ${t.label}`); }).catch(props.onError)}>
                        选为 Active
                      </button>
                    )}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
          <ul className="mt-2 grid grid-cols-3 gap-2">
            {props.takes.map((t) => {
              const isCurrent = activeTake?.id === t.id;
              const snap = parseSettings(t.settings);
              return (
                <li key={t.id} className={`relative overflow-hidden rounded-xl border ${isCurrent ? "border-[var(--accent)]" : compareTakeId === t.id ? "border-sky-400" : "border-[var(--border)]"}`}>
                  <button type="button" draggable
                    title="点击切换 Active；拖到画布空白处拆成独立节点"
                    onDragStart={(e) => {
                      e.dataTransfer.setData("application/x-canvas-take", String(t.id));
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                    aria-label={`切换到版本 ${t.label}${isCurrent ? "（Active）" : ""}`}
                    onClick={() => {
                      if (isCurrent) return;
                      void api.selectTake({ takeId: t.id })
                        .then(() => { props.onChanged(); props.say(`已切换到 ${t.label}，下游会重新判断是否过期`); })
                        .catch(props.onError);
                    }}
                    className="block w-full text-left">
                    {t.mediaUrl && n.type === "image" && (
                      <img src={t.mediaUrl} alt={t.label} className="aspect-video w-full object-cover" />
                    )}
                    {t.mediaUrl && n.type === "video" && (
                      <video src={t.mediaUrl} preload="metadata" muted playsInline aria-label={t.label} className="aspect-video w-full bg-black object-cover" />
                    )}
                    {n.type === "audio" && (
                      <span className="flex aspect-video w-full items-center justify-center bg-[var(--canvas)]">
                        <AudioLines size={22} style={{ color: M.color }} />
                      </span>
                    )}
                    {n.type === "text" && (
                      <span className="line-clamp-4 block aspect-video w-full bg-[var(--canvas)] p-2 text-[11px] leading-4">
                        {t.content}
                      </span>
                    )}
                    <span className="block truncate px-2 py-1 text-[11px] text-[var(--dim)]">
                      {t.label}{isCurrent ? " · Active" : ""} · {t.source === "upload" ? "上传" : t.source === "fork" ? "分叉" : t.source === "compose" ? "合成" : "生成"}
                    </span>
                  </button>
                  <div className="space-y-1 border-t border-[var(--border)] bg-[var(--canvas)] px-2 py-2">
                    <p className="font-mono-num truncate text-[10px] leading-4 text-[var(--dim)]" title={snap.inputFingerprint || ""}>
                      {snap.inputFingerprint || "无指纹"}{snap.seed ? ` · seed ${snap.seed}` : ""}
                    </p>
                    {(snap.aspect || snap.duration || snap.camera || snap.style) && (
                      <p className="truncate text-[10px] leading-4 text-[var(--dim)]">
                        {[snap.aspect, snap.duration ? `${snap.duration}s` : "", snap.camera, snap.style].filter(Boolean).join(" · ")}
                      </p>
                    )}
                    {snap.upstream && <p className="line-clamp-2 text-[10px] leading-4 text-[var(--dim)]">输入：{snap.upstream}</p>}
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      <button type="button" aria-label={`对比版本 ${t.label}`}
                        onClick={() => setCompareTakeId(compareTakeId === t.id ? null : t.id)}
                        className="rounded-md border border-[var(--border)] px-1.5 py-1 text-[10px]">对比</button>
                      <button type="button" aria-label={`把版本 ${t.label} 拆成独立节点`}
                        onClick={() => props.onForkTake(t.id)}
                        className="flex items-center gap-0.5 rounded-md border border-[var(--border)] px-1.5 py-1 text-[10px]">
                        <GitBranch size={10} /> 分叉
                      </button>
                      <button type="button" aria-label={`以版本 ${t.label} 的参数再生成`}
                        onClick={() => {
                          const nextSettings = { ...settings, ...snap };
                          delete nextSettings.activeTakeId;
                          delete nextSettings.inputFingerprint;
                          delete nextSettings.pendingFingerprint;
                          setSettings(nextSettings);
                          if (t.prompt && n.type !== "text") setPrompt(t.prompt);
                          props.onUpdate({
                            ...(t.prompt && n.type !== "text" ? { prompt: t.prompt } : {}),
                            settings: JSON.stringify(nextSettings),
                          });
                          window.setTimeout(() => props.onGenerate(1, true), 450);
                          props.say(`已套用 ${t.label} 的参数快照并强制再生成`);
                        }}
                        className="rounded-md bg-[var(--accent)] px-1.5 py-1 text-[10px] font-semibold text-[var(--on-accent)]">
                        以此参数再生成
                      </button>
                    </div>
                  </div>
                  <span className="absolute right-1 top-1 flex gap-1">
                    <button type="button" aria-label={`${t.starred ? "取消收藏" : "收藏"}版本 ${t.label}`}
                      onClick={() => void api.starTake({ takeId: t.id, starred: !t.starred })
                        .then(props.onChanged).catch(props.onError)}
                      className="rounded-full bg-black/45 p-1.5 text-white">
                      <Star size={12} fill={t.starred ? "#f5b53f" : "none"} color={t.starred ? "#f5b53f" : "#fff"} />
                    </button>
                    {!isCurrent && (
                      <button type="button" aria-label={`删除版本 ${t.label}`}
                        onClick={() => void api.deleteTake({ takeId: t.id })
                          .then(() => { props.onChanged(); props.say(`已删除 ${t.label}`); })
                          .catch(props.onError)}
                        className="rounded-full bg-black/45 p-1.5 text-white">
                        <Trash2 size={12} />
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {(upstream.length > 0 || downstream.length > 0) && (
        <div className="mt-5 space-y-3">
          {upstream.length > 0 && (
            <div>
              <p className="text-xs font-medium text-[var(--dim)]">输入来自（改角色决定上游怎么喂给生成）</p>
              <ul className="mt-1.5 space-y-1.5">
                {upstream.map(({ edge, node }) => (
                  <li key={edge.id} className="flex items-center gap-2 rounded-xl bg-[var(--canvas)] px-3 py-2 text-sm">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: ROLE_META[edge.role].color }} />
                    <button type="button" className="min-w-0 flex-1 truncate text-left" onClick={() => props.onSelectNode(node!.id)}>{node!.title}</button>
                    <label className="sr-only" htmlFor={`role-${edge.id}`}>{node!.title} 的连线角色</label>
                    <select id={`role-${edge.id}`} value={edge.role}
                      onChange={(e) => props.onEdgeRole(edge.id, e.target.value as EdgeRole)}
                      className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs">
                      {(Object.keys(ROLE_META) as EdgeRole[]).map((r) => (
                        <option key={r} value={r}>{ROLE_META[r].label}</option>
                      ))}
                    </select>
                    <button type="button" aria-label={`断开与${node!.title}的连线`} onClick={() => props.onDeleteEdge(edge.id)} className="shrink-0 text-[var(--dim)]"><X size={15} /></button>
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-xs leading-5 text-[var(--dim)]">
                {upstream.map(({ edge }) => `${ROLE_META[edge.role].label}：${ROLE_META[edge.role].hint}`).filter((v, i, a) => a.indexOf(v) === i).join("；")}
              </p>
            </div>
          )}
          {downstream.length > 0 && (
            <div>
              <p className="text-xs font-medium text-[var(--dim)]">输出到</p>
              <ul className="mt-1.5 space-y-1.5">
                {downstream.map(({ edge, node }) => (
                  <li key={edge.id} className="flex items-center gap-2 rounded-xl bg-[var(--canvas)] px-3 py-2 text-sm">
                    <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium text-white" style={{ backgroundColor: ROLE_META[edge.role].color }}>
                      {ROLE_META[edge.role].label}
                    </span>
                    <button type="button" className="min-w-0 flex-1 truncate text-left" onClick={() => props.onSelectNode(node!.id)}>{node!.title}</button>
                    <button type="button" aria-label={`断开与${node!.title}的连线`} onClick={() => props.onDeleteEdge(edge.id)} className="shrink-0 text-[var(--dim)]"><X size={15} /></button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="mt-5 flex gap-2 border-t border-[var(--border)] pt-4">
        <button type="button" onClick={props.onDuplicate} className="flex flex-1 items-center justify-center gap-1.5 rounded-full border border-[var(--border)] py-2 text-sm">
          <Copy size={15} /> 复制节点
        </button>
        {confirmDelete ? (
          <button type="button" onClick={props.onDelete} className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-red-600 py-2 text-sm font-medium text-white">
            确认删除（可撤销）
          </button>
        ) : (
          <button type="button" onClick={() => setConfirmDelete(true)} className="flex flex-1 items-center justify-center gap-1.5 rounded-full border border-[var(--border)] py-2 text-sm text-red-500">
            <Trash2 size={15} /> 删除节点
          </button>
        )}
      </div>
    </aside>
  );
}

function ComposePanel(props: {
  projectId: number; projectTitle: string;
  shots: CanvasNode[]; soundtrack: CanvasNode | null;
  takes: Take[]; manifestHash: string; manifest: string; dirty: boolean;
  onClose: () => void;
  onSaved: (node: CanvasNode) => void;
  say: (m: string) => void; onError: (e: unknown) => void;
}) {
  const playable = props.shots.filter((n) => n.mediaUrl);
  const pending = props.shots.filter((n) => !n.mediaUrl);
  const supported = useMemo(() => composeSupported(), []);
  const [presetId, setPresetId] = useState("custom");
  const [targetMode, setTargetMode] = useState<"15" | "30" | "60" | "custom" | "original">(window.canvasDemo ? "15" : "30");
  const [customSeconds, setCustomSeconds] = useState("30");
  const [aspect, setAspect] = useState<ComposeAspect>(() => {
    const a = playable[0] ? parseSettings(playable[0].settings).aspect : "";
    return a === "9:16" || a === "1:1" || a === "3:4" || a === "4:5" ? a : "16:9";
  });
  const [resolution, setResolution] = useState<"720" | "1080">(window.canvasDemo ? "720" : "1080");
  const [fade, setFade] = useState(0.5);
  const [globalTransition, setGlobalTransition] = useState<ComposeTransition>(window.canvasDemo ? "cut" : "fade");
  const [burnSubtitles, setBurnSubtitles] = useState(true);
  const [includeSoundtrack, setIncludeSoundtrack] = useState(true);
  const [soundtrackVolume, setSoundtrackVolume] = useState(0.85);
  const [soundtrackOffset, setSoundtrackOffset] = useState(0);
  const [includeClipAudio, setIncludeClipAudio] = useState(!props.soundtrack);
  const [durations, setDurations] = useState<Record<number, number> | null>(null);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [phase, setPhase] = useState<"idle" | "composing" | "done">("idle");
  const [progress, setProgress] = useState<ComposeProgress | null>(null);
  const [result, setResult] = useState<{ url: string; data: ComposeResult } | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [saveNote, setSaveNote] = useState("");
  const [error, setError] = useState("");
  const [coverAt, setCoverAt] = useState(1);
  const [coverUrl, setCoverUrl] = useState("");
  const [coverBlob, setCoverBlob] = useState<Blob | null>(null);
  const [coverBusy, setCoverBusy] = useState(false);
  const cancelRef = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const resultUrlRef = useRef<string | null>(null);
  const coverUrlRef = useRef<string | null>(null);

  const playableKey = playable.map((n) => `${n.id}:${n.blobKey ?? ""}`).join(",");
  useEffect(() => {
    let alive = true;
    void (async () => {
      const out: Record<number, number> = {};
      for (const n of playable) {
        try { out[n.id] = await probeDuration(n.mediaUrl ?? "", "video"); }
        catch { out[n.id] = Number(parseSettings(n.settings).duration) || 5; }
      }
      if (alive) setDurations(out);
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playableKey]);
  useEffect(() => {
    let alive = true;
    if (!props.soundtrack?.mediaUrl) { setPeaks([]); return; }
    void audioPeaks(props.soundtrack.mediaUrl, 96)
      .then((v) => { if (alive) setPeaks(v); })
      .catch(() => { if (alive) setPeaks([]); });
    return () => { alive = false; };
  }, [props.soundtrack?.id, props.soundtrack?.mediaUrl]);
  useEffect(() => () => {
    if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
    if (coverUrlRef.current) URL.revokeObjectURL(coverUrlRef.current);
  }, []);

  const targetSeconds = targetMode === "original" ? null
    : targetMode === "custom" ? Math.min(300, Math.max(3, Number(customSeconds) || 30))
    : Number(targetMode);
  const shotInputs = playable.map((n) => {
    const st = parseSettings(n.settings);
    return {
      url: n.mediaUrl ?? "", title: n.title,
      trimStart: Number(st.trimStart) || 0,
      trimEnd: Number(st.trimEnd) || undefined,
      speed: Number(st.speed) || 1,
      volume: Number(st.volume) || 1,
      subtitle: st.subtitle || st.dialogue || "",
      transition: (st.transition as ComposeTransition) || globalTransition,
      transitionSeconds: Number(st.transitionSeconds) || fade,
    };
  });
  const planned = durations
    ? planSegments(
      playable.map((n, i) => ({
        title: n.title,
        sourceSeconds: durations[n.id] ?? 5,
        effectiveSeconds: shotEffectiveSeconds(n, durations[n.id]),
        transitionSeconds: shotInputs[i]?.transition === "cut" ? 0 : shotInputs[i]?.transitionSeconds,
      })),
      targetSeconds, fade)
    : null;
  const outputSize = (() => {
    const preset = PLATFORM_PRESETS.find((p) => p.id === presetId);
    if (preset) return { width: preset.width, height: preset.height };
    const long = resolution === "1080" ? 1920 : 1280;
    const short = resolution === "1080" ? 1080 : 720;
    if (aspect === "16:9") return { width: long, height: short };
    if (aspect === "9:16") return { width: short, height: long };
    if (aspect === "1:1") return { width: short, height: short };
    if (aspect === "3:4") return { width: short, height: Math.round(short * 4 / 3) };
    return { width: short, height: Math.round(short * 5 / 4) };
  })();

  const applyPreset = (id: string) => {
    setPresetId(id);
    const preset = PLATFORM_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    setAspect(preset.aspect);
    setResolution("1080");
    if (preset.seconds === 15 || preset.seconds === 30 || preset.seconds === 60) {
      setTargetMode(String(preset.seconds) as "15" | "30" | "60");
    } else {
      setTargetMode("custom");
      setCustomSeconds(String(preset.seconds));
    }
  };

  const sidecar = () => ({
    app: "canvasreel-studio",
    kind: "film-sidecar",
    version: 1,
    projectTitle: props.projectTitle,
    exportedAt: new Date().toISOString(),
    manifestHash: props.manifestHash,
    timeline: JSON.parse(props.manifest) as unknown,
    output: {
      preset: presetId, aspect, width: outputSize.width, height: outputSize.height,
      targetSeconds, burnSubtitles, globalTransition, fadeSeconds: fade,
      includeClipAudio, includeSoundtrack,
      soundtrack: props.soundtrack ? { id: props.soundtrack.id, title: props.soundtrack.title, blobKey: props.soundtrack.blobKey } : null,
      soundtrackVolume, soundtrackOffset,
    },
    shots: playable.map((n, i) => {
      const st = parseSettings(n.settings);
      const take = activeTakeOf(n, props.takes);
      return {
        order: i + 1, nodeId: n.id, title: n.title,
        activeTakeId: take?.id ?? null, activeTakeLabel: take?.label ?? null,
        blobKey: n.blobKey, prompt: n.prompt,
        trimStart: st.trimStart || "0", trimEnd: st.trimEnd || "",
        speed: st.speed || "1", volume: st.volume || "1",
        subtitle: st.subtitle || st.dialogue || "",
        transition: st.transition || globalTransition,
        transitionSeconds: st.transitionSeconds || String(fade),
        plannedSeconds: planned?.plan[i]?.segmentSeconds ?? null,
      };
    }),
    note: "媒体以 blobKey 引用保存在本应用；sidecar 记录 Active take 与剪辑参数，便于复现同一成片。",
  });

  const start = async () => {
    if (playable.length === 0 || phase === "composing") return;
    setError("");
    setResult(null);
    setSaveState("idle");
    setSaveNote("");
    setProgress(null);
    cancelRef.current = false;
    setPhase("composing");
    try {
      const data = await composeFilm(shotInputs, {
        targetSeconds, aspect, fadeSeconds: fade,
        includeClipAudio,
        soundtrackUrl: includeSoundtrack && props.soundtrack?.mediaUrl ? props.soundtrack.mediaUrl : null,
        soundtrackVolume, soundtrackOffset,
        width: outputSize.width, height: outputSize.height,
        videoBitsPerSecond: resolution === "1080" ? 12_000_000 : 6_000_000,
        burnSubtitles,
        canvas: canvasRef.current ?? undefined,
        onProgress: setProgress,
        cancelRef,
      });
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
      const url = URL.createObjectURL(data.blob);
      resultUrlRef.current = url;
      setResult({ url, data });
      setPhase("done");
      if (data.blob.size > 55 * 1024 * 1024) {
        setSaveState("failed");
        setSaveNote(`成片文件 ${formatBytes(data.blob.size)} 较大，没有存回画布，请直接下载保存。`);
      } else {
        setSaveState("saving");
        try {
          const saved = await api.saveComposedFilm({
            projectId: props.projectId,
            title: `成片 · ${props.projectTitle}（${Math.round(data.durationSeconds)}秒）`.slice(0, 80),
            dataBase64: bytesToBase64(new Uint8Array(await data.blob.arrayBuffer())),
            mimeType: data.extension === "mp4" ? "video/mp4" : "video/webm",
            durationSeconds: data.durationSeconds,
            aspect,
            shotTitles: playable.map((n) => n.title),
            sourceNodeIds: playable.map((n) => n.id),
            soundtrackNodeId: includeSoundtrack && props.soundtrack ? props.soundtrack.id : null,
            manifestHash: props.manifestHash,
            manifest: JSON.stringify(sidecar()),
          });
          setSaveState("saved");
          props.onSaved(saved.node);
          props.say("成片已合成，并存回画布成为「成片」节点");
        } catch (e) {
          setSaveState("failed");
          setSaveNote("存回画布失败，成片文件还在下面，可以直接下载保存。");
          props.onError(e);
        }
      }
    } catch (e) {
      setPhase("idle");
      setError(e instanceof Error ? e.message : "合成失败，请重试");
    }
  };

  const makeCover = async () => {
    const sourceUrl = result?.url ?? playable[0]?.mediaUrl;
    if (!sourceUrl) return;
    setCoverBusy(true);
    try {
      const blob = await captureVideoFrame(sourceUrl, coverAt, outputSize.width, outputSize.height);
      if (coverUrlRef.current) URL.revokeObjectURL(coverUrlRef.current);
      const url = URL.createObjectURL(blob);
      coverUrlRef.current = url;
      setCoverUrl(url);
      setCoverBlob(blob);
    } catch (e) { props.onError(e); } finally { setCoverBusy(false); }
  };
  const saveCover = async () => {
    if (!coverBlob) return;
    setCoverBusy(true);
    try {
      const saved = await api.saveCoverFrame({
        projectId: props.projectId,
        title: `${props.projectTitle} · 封面`.slice(0, 80),
        dataBase64: bytesToBase64(new Uint8Array(await coverBlob.arrayBuffer())),
        mimeType: "image/jpeg",
      });
      props.onSaved(saved.node);
      props.say("封面帧已存回画布为图片节点");
    } catch (e) { props.onError(e); } finally { setCoverBusy(false); }
  };

  const close = () => {
    if (phase === "composing") cancelRef.current = true;
    props.onClose();
  };
  const chip = (active: boolean) =>
    `rounded-full px-3.5 py-1.5 text-sm ${active ? "bg-[var(--text)] font-semibold text-[var(--bg)]" : "border border-[var(--border)]"}`;

  return (
    <aside aria-label="合成成片" className="fixed inset-x-0 bottom-0 z-40 max-h-[90dvh] overflow-y-auto rounded-t-3xl border-t border-[var(--border)] bg-[var(--surface)] p-4 pb-safe shadow-2xl md:left-1/2 md:right-auto md:w-[820px] md:max-w-[96vw] md:-translate-x-1/2 md:rounded-3xl md:border md:bottom-4">
      <div className="flex flex-wrap items-center gap-2">
        <Film size={20} className="text-[var(--accent)]" />
        <h2 className="font-display text-lg font-semibold">合成成片</h2>
        {props.dirty
          ? <span className="rounded-md bg-red-500 px-2 py-0.5 text-[11px] font-semibold text-white">未合成</span>
          : <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">时间线已合成</span>}
        <span className="font-mono-num text-xs text-[var(--dim)]">{props.manifestHash}</span>
        <button type="button" aria-label="关闭合成面板" onClick={close} className="ml-auto rounded-lg p-2 hover:bg-[var(--canvas)]"><X size={18} /></button>
      </div>

      {playable.length === 0 ? (
        <div className="py-8 text-center">
          <p className="text-sm leading-6 text-[var(--dim)]">
            还没有可合成的镜头。先在画布上生成至少一个视频镜头，完成后回到这里合成，默认 30 秒。
          </p>
          {pending.length > 0 && (
            <p className="mt-2 text-xs text-[var(--dim)]">时间线里有 {pending.length} 个镜头还没生成好：{pending.map((n) => n.title).join("、")}</p>
          )}
        </div>
      ) : (
        <>
          <ol className="mt-3 space-y-2">
            {playable.map((n, i) => {
              const seg = planned?.plan[i];
              const st = parseSettings(n.settings);
              const take = activeTakeOf(n, props.takes);
              return (
                <li key={n.id} className="flex items-center gap-3 rounded-2xl bg-[var(--canvas)] p-2.5">
                  <span className="font-mono-num w-9 shrink-0 text-center text-sm font-semibold text-[var(--accent)]">SC{String(i + 1).padStart(2, "0")}</span>
                  <video src={n.mediaUrl ?? undefined} preload="metadata" muted playsInline aria-label={n.title} className="h-12 w-20 shrink-0 rounded-lg bg-black object-cover" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{n.title}{take ? ` · Active ${take.label}` : ""}</span>
                    <span className="block text-xs leading-5 text-[var(--dim)]">
                      {durations
                        ? `有效 ${shotEffectiveSeconds(n, durations[n.id]).toFixed(1)} 秒${seg ? ` → 成片 ${seg.segmentSeconds.toFixed(1)} 秒（${seg.mode}）` : ""}`
                        : "正在读取镜头时长…"}
                      {st.subtitle || st.dialogue ? ` · 字幕「${st.subtitle || st.dialogue}」` : ""}
                      {st.transition ? ` · ${TRANSITION_LABEL[st.transition as ComposeTransition] ?? st.transition}` : ""}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
          {pending.length > 0 && (
            <p className="mt-2 flex items-start gap-1.5 text-xs leading-5 text-[var(--dim)]">
              <TriangleAlert size={14} className="mt-0.5 shrink-0 text-[var(--accent)]" />
              还有 {pending.length} 个镜头没生成好，这次只合成上面 {playable.length} 个已完成镜头。
            </p>
          )}

          <div className="mt-4">
            <p className="text-xs font-medium text-[var(--dim)]">平台预设</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {PLATFORM_PRESETS.map((preset) => (
                <button key={preset.id} type="button" aria-pressed={presetId === preset.id}
                  onClick={() => applyPreset(preset.id)} className={chip(presetId === preset.id)}>
                  {preset.label} · {preset.width}×{preset.height} · {preset.seconds}s
                </button>
              ))}
              <button type="button" aria-pressed={presetId === "custom"} onClick={() => setPresetId("custom")} className={chip(presetId === "custom")}>自定义</button>
            </div>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-xs font-medium text-[var(--dim)]">成片时长</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {(["15", "30", "60"] as const).map((v) => (
                  <button key={v} type="button" aria-pressed={targetMode === v}
                    onClick={() => { setTargetMode(v); setPresetId("custom"); }} className={chip(targetMode === v)}>{v} 秒</button>
                ))}
                <button type="button" aria-pressed={targetMode === "original"}
                  onClick={() => { setTargetMode("original"); setPresetId("custom"); }} className={chip(targetMode === "original")}>按原长</button>
                <button type="button" aria-pressed={targetMode === "custom"}
                  onClick={() => setTargetMode("custom")} className={chip(targetMode === "custom")}>自定义</button>
                {targetMode === "custom" && (
                  <span className="flex items-center gap-1 text-sm">
                    <label className="sr-only" htmlFor="compose-custom-seconds">自定义成片秒数</label>
                    <input id="compose-custom-seconds" type="number" min={3} max={300} value={customSeconds}
                      onChange={(e) => setCustomSeconds(e.target.value)}
                      className="w-20 rounded-full border border-[var(--border)] bg-[var(--canvas)] px-3 py-1.5 text-center outline-none focus:border-[var(--accent)]" />
                    秒
                  </span>
                )}
              </div>
              {planned && <p className="mt-1.5 text-xs text-[var(--dim)]">预计成片约 {planned.total.toFixed(1)} 秒 · {outputSize.width}×{outputSize.height}</p>}
            </div>
            <div>
              <p className="text-xs font-medium text-[var(--dim)]">画幅、分辨率与默认转场</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {(["16:9", "9:16", "1:1", "3:4", "4:5"] as ComposeAspect[]).map((a) => (
                  <button key={a} type="button" aria-pressed={aspect === a}
                    onClick={() => { setAspect(a); setPresetId("custom"); }} className={chip(aspect === a)}>{a}</button>
                ))}
                {(["720", "1080"] as const).map((r) => (
                  <button key={r} type="button" aria-pressed={resolution === r}
                    onClick={() => { setResolution(r); setPresetId("custom"); }} className={chip(resolution === r)}>{r}p</button>
                ))}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <label className="sr-only" htmlFor="compose-transition">默认转场</label>
                <select id="compose-transition" value={globalTransition}
                  onChange={(e) => setGlobalTransition(e.target.value as ComposeTransition)}
                  className="rounded-full border border-[var(--border)] bg-[var(--canvas)] px-3 py-1.5 text-sm">
                  {(Object.keys(TRANSITION_LABEL) as ComposeTransition[]).map((v) => <option key={v} value={v}>{TRANSITION_LABEL[v]}</option>)}
                </select>
                {[{ v: 0, label: "0 秒" }, { v: 0.5, label: "0.5 秒" }, { v: 1, label: "1 秒" }].map((f) => (
                  <button key={f.label} type="button" aria-pressed={fade === f.v}
                    onClick={() => setFade(f.v)} className={chip(fade === f.v)}>{f.label}</button>
                ))}
              </div>
              <p className="mt-1 text-xs text-[var(--dim)]">逐镜转场在时间线里设置时优先于这里。</p>
            </div>
          </div>

          <div className="mt-4 space-y-3 rounded-2xl bg-[var(--canvas)] p-3">
            <label className="flex items-center gap-2.5 text-sm">
              <input type="checkbox" aria-label="烧录字幕" checked={burnSubtitles}
                onChange={(e) => setBurnSubtitles(e.target.checked)} className="h-4 w-4 accent-[#e8a33d]" />
              <Captions size={16} className="text-[var(--accent)]" /> 烧录字幕到成片（同时可导出 SRT）
            </label>
            <label className={`flex items-center gap-2.5 text-sm ${props.soundtrack ? "" : "opacity-50"}`}>
              <input type="checkbox" aria-label="混入音轨" checked={includeSoundtrack && !!props.soundtrack}
                disabled={!props.soundtrack} onChange={(e) => setIncludeSoundtrack(e.target.checked)}
                className="h-4 w-4 accent-[#b18cff]" />
              混入音轨{props.soundtrack ? `「${props.soundtrack.title}」` : "（还没有已生成音轨）"}
            </label>
            {props.soundtrack && peaks.length > 0 && (
              <svg viewBox={`0 0 ${peaks.length} 40`} preserveAspectRatio="none" className="h-10 w-full" role="img" aria-label={`${props.soundtrack.title} 波形`}>
                {peaks.map((v, i) => (
                  <rect key={i} x={i} y={20 - Math.max(1, v * 18)} width={0.72} height={Math.max(2, v * 36)} fill="#b18cff" opacity={0.85} />
                ))}
              </svg>
            )}
            {props.soundtrack && (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs text-[var(--dim)]">
                  音轨音量 {Math.round(soundtrackVolume * 100)}%
                  <input type="range" aria-label="音轨音量" min={0} max={1.5} step={0.05} value={soundtrackVolume}
                    onChange={(e) => setSoundtrackVolume(Number(e.target.value))}
                    className="mt-1 w-full accent-[#b18cff]" />
                </label>
                <label className="text-xs text-[var(--dim)]">
                  音轨起始偏移（秒）
                  <input type="number" aria-label="音轨起始偏移秒数" min={0} step={0.5} value={soundtrackOffset}
                    onChange={(e) => setSoundtrackOffset(Math.max(0, Number(e.target.value) || 0))}
                    className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] outline-none" />
                </label>
              </div>
            )}
            <label className="flex items-center gap-2.5 text-sm">
              <input type="checkbox" aria-label="保留镜头原声" checked={includeClipAudio}
                onChange={(e) => setIncludeClipAudio(e.target.checked)} className="h-4 w-4 accent-[#f5b53f]" />
              保留镜头原声（逐镜音量在时间线设置；与音轨同时存在时自动压低）
            </label>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3.5 py-2 text-sm"
              onClick={() => downloadBlob(
                new Blob([JSON.stringify(sidecar(), null, 2)], { type: "application/json" }),
                `${props.projectTitle}-成片清单.json`)}>
              <Package size={15} /> 导出 sidecar 清单
            </button>
            <button type="button" className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3.5 py-2 text-sm"
              onClick={() => {
                const srt = buildSrt(playable, durations ?? undefined);
                if (srt) downloadBlob(new Blob([srt], { type: "text/plain;charset=utf-8" }), `${props.projectTitle}-字幕.srt`);
                else props.say("还没有字幕，先在时间线逐镜填写");
              }}>
              <Captions size={15} /> 导出 SRT
            </button>
          </div>

          <p className="mt-3 text-xs leading-5 text-[var(--dim)]">
            合成在浏览器里实时进行，{targetSeconds ? `${targetSeconds} 秒成片大约需要 ${targetSeconds} 秒` : "需要的时间约等于成片时长"}，
            请保持页面在前台。逐镜入出点、变速、音量、字幕与转场会按时间线设置执行。
          </p>
          {!supported && (
            <p className="mt-2 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-400">当前浏览器不支持合成导出，请用 Chrome / Edge 打开这个应用再合成。</p>
          )}
          {error && <p role="alert" className="mt-2 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}

          <div className={`mt-4 ${phase === "composing" ? "" : "hidden"}`}>
            <canvas ref={canvasRef} aria-label="合成实时预览" className="w-full rounded-2xl bg-black"
              style={{ aspectRatio: aspect.replace(":", " / ") }} />
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--canvas)]" role="progressbar"
              aria-label="合成进度"
              aria-valuenow={progress ? Math.round((progress.elapsed / Math.max(0.1, progress.total)) * 100) : 0}
              aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-150"
                style={{ width: `${progress ? Math.min(100, (progress.elapsed / Math.max(0.1, progress.total)) * 100) : 0}%` }} />
            </div>
            <div className="mt-2 flex items-center gap-3 text-sm">
              <Loader2 size={16} className="animate-spin text-[var(--accent)]" />
              <span className="min-w-0 flex-1 truncate">
                {progress ? `${progress.phase} ${progress.elapsed.toFixed(1)} / ${progress.total.toFixed(1)} 秒 · 镜头 ${progress.shotIndex + 1}「${progress.shotTitle}」` : "准备中…"}
              </span>
              <button type="button" onClick={() => { cancelRef.current = true; }}
                className="flex shrink-0 items-center gap-1 rounded-full border border-[var(--border)] px-3 py-1.5 text-xs">
                <Square size={12} /> 取消合成
              </button>
            </div>
          </div>

          {phase === "done" && result && (
            <div className="mt-4">
              <video src={result.url} controls playsInline autoPlay aria-label="合成好的成片预览"
                className="w-full rounded-2xl bg-black" style={{ aspectRatio: aspect.replace(":", " / ") }} />
              <p className="mt-2 text-sm">
                成片完成：约 {result.data.durationSeconds.toFixed(1)} 秒 · {result.data.width}×{result.data.height} · {result.data.extension.toUpperCase()} · {formatBytes(result.data.blob.size)}
              </p>
              <p className="mt-1 text-xs text-[var(--dim)]">
                {saveState === "saving" && "正在存回画布…"}
                {saveState === "saved" && "已存回画布，成为带「成片」标记的节点，并记录 manifest 指纹。"}
                {saveState === "failed" && saveNote}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <a href={result.url}
                  download={`${props.projectTitle}-成片-${Math.round(result.data.durationSeconds)}秒.${result.data.extension}`}
                  className="flex flex-1 items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-4 py-3 font-semibold text-[var(--on-accent)]">
                  <Download size={17} /> 下载成片
                </a>
                <button type="button" onClick={() => downloadBlob(
                  new Blob([JSON.stringify(sidecar(), null, 2)], { type: "application/json" }),
                  `${props.projectTitle}-成片清单.json`)}
                  className="rounded-full border border-[var(--border)] px-4 py-3 text-sm">sidecar</button>
                <button type="button" onClick={() => { setPhase("idle"); setResult(null); }}
                  className="rounded-full border border-[var(--border)] px-4 py-3 text-sm">再次合成</button>
              </div>
            </div>
          )}

          <div className="mt-4 rounded-2xl bg-[var(--canvas)] p-3">
            <p className="flex items-center gap-1.5 text-sm font-medium"><ImagePlus size={16} className="text-[var(--accent)]" /> 封面帧</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <label className="text-xs text-[var(--dim)]" htmlFor="cover-at">取帧时间（秒）</label>
              <input id="cover-at" type="number" min={0} step={0.1} value={coverAt}
                onChange={(e) => setCoverAt(Math.max(0, Number(e.target.value) || 0))}
                className="w-24 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 outline-none" />
              <button type="button" disabled={coverBusy} onClick={() => void makeCover()}
                className="rounded-xl border border-[var(--border)] px-3.5 py-2 text-sm disabled:opacity-40">
                {coverBusy ? "取帧中…" : result ? "从成片取帧" : "从第一镜取帧"}
              </button>
              {coverBlob && (
                <>
                  <button type="button" className="rounded-xl border border-[var(--border)] px-3.5 py-2 text-sm"
                    onClick={() => downloadBlob(coverBlob, `${props.projectTitle}-封面.jpg`)}>下载封面</button>
                  <button type="button" disabled={coverBusy} onClick={() => void saveCover()}
                    className="rounded-xl bg-[var(--accent)] px-3.5 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-40">
                    存回画布
                  </button>
                </>
              )}
            </div>
            {coverUrl && <img src={coverUrl} alt="封面帧预览" className="mt-3 w-full rounded-xl object-cover" style={{ aspectRatio: aspect.replace(":", " / ") }} />}
          </div>

          {phase !== "composing" && phase !== "done" && (
            <button type="button" disabled={!supported || !durations} onClick={() => void start()}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3.5 font-semibold text-[var(--on-accent)] disabled:opacity-40">
              <Film size={18} />
              {!durations ? "正在读取镜头时长…" : targetSeconds ? `开始合成 ${targetSeconds} 秒成片 · ${outputSize.width}×${outputSize.height}` : "开始合成（按镜头原长）"}
            </button>
          )}
        </>
      )}
    </aside>
  );
}

function TimelinePanel(props: {
  shots: CanvasNode[]; playable: number; films: CanvasNode[];
  audios: CanvasNode[]; soundtrackId: number | null;
  takes: Take[]; staleIds: Set<number>; dirty: boolean; projectTitle: string;
  onSoundtrack: (id: number | null) => void;
  onClose: () => void; onPlay: () => void; onReview: () => void;
  onCompose: () => void; onExport: () => void;
  onSelect: (id: number) => void;
  onLocate: (id: number) => void;
  onUpdate: (nodeId: number, patch: { title?: string; prompt?: string; settings?: string }) => void;
  onSplit: (nodeId: number, atSeconds: number, durationSeconds: number) => void;
  onReorder: (ids: number[]) => void;
}) {
  const [expandedId, setExpandedId] = useState<number | null>(props.shots[0]?.id ?? null);
  const [durations, setDurations] = useState<Record<number, number>>({});
  const [peaks, setPeaks] = useState<number[]>([]);
  const soundtrack = props.audios.find((n) => n.id === props.soundtrackId) ?? null;
  const shotKey = props.shots.map((n) => `${n.id}:${n.blobKey ?? ""}`).join(",");
  useEffect(() => {
    let alive = true;
    void (async () => {
      const out: Record<number, number> = {};
      for (const n of props.shots) {
        if (!n.mediaUrl) continue;
        try { out[n.id] = await probeDuration(n.mediaUrl, "video"); }
        catch { out[n.id] = Number(parseSettings(n.settings).duration) || 5; }
      }
      if (alive) setDurations(out);
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shotKey]);
  useEffect(() => {
    let alive = true;
    if (!soundtrack?.mediaUrl) { setPeaks([]); return; }
    void audioPeaks(soundtrack.mediaUrl, 96)
      .then((v) => { if (alive) setPeaks(v); })
      .catch(() => { if (alive) setPeaks([]); });
    return () => { alive = false; };
  }, [soundtrack?.id, soundtrack?.mediaUrl]);

  const move = (idx: number, dir: -1 | 1) => {
    const ids = props.shots.map((s) => s.id);
    const j = idx + dir;
    if (j < 0 || j >= ids.length) return;
    const tmp = ids[idx]!; ids[idx] = ids[j]!; ids[j] = tmp;
    props.onReorder(ids);
  };
  const patchSettings = (n: CanvasNode, patch: Record<string, string>) => {
    props.onUpdate(n.id, { settings: JSON.stringify({ ...parseSettings(n.settings), ...patch }) });
  };
  const totalSeconds = props.shots.reduce((sum, n) => sum + shotEffectiveSeconds(n, durations[n.id]), 0);
  const latestFilm = props.films[props.films.length - 1] ?? null;

  return (
    <aside aria-label="镜头时间线" className="fixed inset-x-0 bottom-0 z-40 max-h-[88dvh] overflow-y-auto rounded-t-3xl border-t border-[var(--border)] bg-[var(--surface)] p-4 pb-safe shadow-2xl md:left-1/2 md:right-auto md:w-[860px] md:max-w-[96vw] md:-translate-x-1/2 md:rounded-3xl md:border md:bottom-4">
      <div className="flex flex-wrap items-center gap-2">
        <ListVideo size={20} className="text-[var(--accent)]" />
        <h2 className="font-display text-lg font-semibold">镜头时间线</h2>
        <span className="text-xs text-[var(--dim)]">
          {props.shots.length} 个镜头 · {props.playable} 个可播放 · 有效时长约 {formatTimecode(totalSeconds)}
        </span>
        {props.dirty
          ? <span className="rounded-md bg-red-500 px-2 py-0.5 text-[11px] font-semibold text-white">未合成</span>
          : latestFilm && <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">已合成最新版</span>}
        <button type="button" aria-label="关闭时间线" onClick={props.onClose} className="ml-auto rounded-lg p-2 hover:bg-[var(--canvas)]"><X size={18} /></button>
      </div>
      <p className="mt-1 text-xs leading-5 text-[var(--dim)]">
        时间线与画布活链接：顺序、Active take、裁剪、变速、音量、字幕、转场或音轨变化后会标「未合成」。
      </p>

      {props.shots.length === 0 && (
        <p className="py-6 text-center text-sm leading-6 text-[var(--dim)]">还没有视频节点。添加视频节点并生成后，它们会按顺序排在这里；脚本节点还能一键拆成分镜。</p>
      )}

      {props.shots.length > 0 && (
        <div className="mt-3 space-y-2" aria-label="多轨时间线">
          <div className="flex items-stretch gap-2">
            <span className="flex w-12 shrink-0 items-center justify-center rounded-lg bg-[var(--canvas)] text-[11px] font-medium text-[var(--dim)]">视频</span>
            <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto pb-1">
              {props.shots.map((n, i) => {
                const take = activeTakeOf(n, props.takes);
                const width = Math.max(92, Math.min(220, shotEffectiveSeconds(n, durations[n.id]) * 22));
                return (
                  <button key={n.id} type="button" onClick={() => { setExpandedId(n.id); props.onLocate(n.id); }}
                    aria-label={`定位镜头 ${i + 1} ${n.title}`}
                    className={`relative shrink-0 overflow-hidden rounded-lg border text-left ${props.staleIds.has(n.id) ? "border-red-400" : "border-[var(--border)]"}`}
                    style={{ width }}>
                    {n.mediaUrl
                      ? <video src={n.mediaUrl} preload="metadata" muted playsInline aria-label={n.title} className="h-14 w-full bg-black object-cover" />
                      : <span className="flex h-14 w-full items-center justify-center bg-[var(--canvas)] text-xs text-[var(--dim)]">{STATUS_LABEL[n.status]}</span>}
                    <span className="absolute bottom-1 left-1 rounded bg-black/75 px-1.5 py-0.5 text-[10px] text-white">
                      SC {String(i + 1).padStart(2, "0")}{take ? ` · ${take.label}` : ""}{props.staleIds.has(n.id) ? " · 过期" : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex items-stretch gap-2">
            <span className="flex w-12 shrink-0 items-center justify-center rounded-lg bg-[var(--canvas)] text-[11px] font-medium text-[var(--dim)]">字幕</span>
            <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto pb-1">
              {props.shots.map((n, i) => {
                const st = parseSettings(n.settings);
                const width = Math.max(92, Math.min(220, shotEffectiveSeconds(n, durations[n.id]) * 22));
                return (
                  <button key={n.id} type="button" onClick={() => setExpandedId(n.id)}
                    aria-label={`编辑镜头 ${i + 1} 字幕`}
                    className="flex h-10 shrink-0 items-center overflow-hidden rounded-lg bg-[var(--canvas)] px-2 text-left text-xs text-[var(--dim)]"
                    style={{ width }}>
                    <span className="line-clamp-2">{st.subtitle || st.dialogue || "（无字幕）"}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex items-stretch gap-2">
            <span className="flex w-12 shrink-0 items-center justify-center rounded-lg bg-[var(--canvas)] text-[11px] font-medium text-[var(--dim)]">音轨</span>
            <div className="flex h-12 min-w-0 flex-1 items-center overflow-hidden rounded-lg bg-[var(--canvas)] px-3">
              {soundtrack ? (
                peaks.length ? (
                  <svg viewBox={`0 0 ${peaks.length} 40`} preserveAspectRatio="none" className="h-9 w-full" role="img" aria-label={`${soundtrack.title} 波形`}>
                    {peaks.map((v, i) => (
                      <rect key={i} x={i} y={20 - Math.max(1, v * 18)} width={0.72} height={Math.max(2, v * 36)} fill="#b18cff" opacity={0.85} />
                    ))}
                  </svg>
                ) : <span className="truncate text-sm text-[var(--dim)]">{soundtrack.title} · 波形读取中或不可用</span>
              ) : <span className="text-sm text-[var(--dim)]">未选择音轨</span>}
            </div>
          </div>
        </div>
      )}

      <ol className="mt-3 space-y-2">
        {props.shots.map((n, i) => {
          const s = parseSettings(n.settings);
          const take = activeTakeOf(n, props.takes);
          const expanded = expandedId === n.id;
          const sourceSeconds = durations[n.id] ?? (Number(s.duration) || 5);
          return (
            <li key={n.id} className={`rounded-2xl bg-[var(--canvas)] p-2.5 ${props.staleIds.has(n.id) ? "outline outline-1 outline-red-400/70" : ""}`}>
              <div className="flex items-center gap-3">
                <span className="font-mono-num w-10 shrink-0 text-center text-sm font-semibold text-[var(--accent)]">
                  SC{String(i + 1).padStart(2, "0")}
                </span>
                {n.mediaUrl
                  ? <video src={n.mediaUrl} preload="metadata" muted playsInline aria-label={n.title} className="h-14 w-24 shrink-0 rounded-lg bg-black object-cover" />
                  : <span className="flex h-14 w-24 shrink-0 items-center justify-center rounded-lg border border-dashed border-[var(--border)] text-xs text-[var(--dim)]">{STATUS_LABEL[n.status]}</span>}
                <button type="button" onClick={() => setExpandedId(expanded ? null : n.id)} className="min-w-0 flex-1 text-left" aria-expanded={expanded}>
                  <span className="block truncate text-sm font-medium">
                    {n.title}
                    {props.staleIds.has(n.id) && <span className="ml-2 rounded bg-red-500 px-1.5 py-0.5 text-[10px] font-semibold text-white">已过期</span>}
                  </span>
                  <span className="line-clamp-1 block text-xs text-[var(--dim)]">
                    {take ? `Active ${take.label}` : "无 take"} · 有效 {shotEffectiveSeconds(n, durations[n.id]).toFixed(1)} 秒
                    {s.trimStart && s.trimStart !== "0" ? ` · 入点 ${s.trimStart}s` : ""}
                    {s.trimEnd ? ` · 出点 ${s.trimEnd}s` : ""}
                    {s.speed && s.speed !== "1" ? ` · ${s.speed}×` : ""}
                    {s.transition ? ` · ${TRANSITION_LABEL[s.transition as ComposeTransition] ?? s.transition}` : ""}
                  </span>
                </button>
                <button type="button" aria-label={`跳回源节点 ${n.title}`} onClick={() => props.onLocate(n.id)}
                  className="shrink-0 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs">
                  <LocateFixed size={13} className="inline" /> 源节点
                </button>
                <div className="flex shrink-0 flex-col">
                  <button type="button" aria-label={`把${n.title}前移`} disabled={i === 0} onClick={() => move(i, -1)} className="rounded p-1 disabled:opacity-30"><ChevronUp size={16} /></button>
                  <button type="button" aria-label={`把${n.title}后移`} disabled={i === props.shots.length - 1} onClick={() => move(i, 1)} className="rounded p-1 disabled:opacity-30"><ChevronDown size={16} /></button>
                </div>
              </div>
              {expanded && (
                <div className="mt-3 border-t border-[var(--border)] pt-3">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div>
                      <label className="block text-xs text-[var(--dim)]" htmlFor={`tl-trim-start-${n.id}`}>入点（秒）</label>
                      <input id={`tl-trim-start-${n.id}`} type="number" min={0} max={sourceSeconds} step={0.1}
                        defaultValue={s.trimStart || "0"} key={`ts-${n.id}-${s.trimStart || ""}`}
                        onBlur={(e) => patchSettings(n, { trimStart: e.target.value || "0" })}
                        className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 outline-none" />
                    </div>
                    <div>
                      <label className="block text-xs text-[var(--dim)]" htmlFor={`tl-trim-end-${n.id}`}>出点（秒）</label>
                      <input id={`tl-trim-end-${n.id}`} type="number" min={0} max={sourceSeconds} step={0.1}
                        defaultValue={s.trimEnd || ""} key={`te-${n.id}-${s.trimEnd || ""}`}
                        placeholder={sourceSeconds.toFixed(1)}
                        onBlur={(e) => patchSettings(n, { trimEnd: e.target.value })}
                        className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 outline-none" />
                    </div>
                    <div>
                      <label className="block text-xs text-[var(--dim)]" htmlFor={`tl-speed-${n.id}`}>变速</label>
                      <select id={`tl-speed-${n.id}`} value={s.speed || "1"}
                        onChange={(e) => patchSettings(n, { speed: e.target.value })}
                        className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                        {["0.5", "0.75", "1", "1.25", "1.5", "2"].map((v) => <option key={v} value={v}>{v}×</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-[var(--dim)]" htmlFor={`tl-volume-${n.id}`}>音量 {Math.round((Number(s.volume) || 1) * 100)}%</label>
                      <input id={`tl-volume-${n.id}`} type="range" min={0} max={1.5} step={0.05}
                        defaultValue={s.volume || "1"} key={`vol-${n.id}-${s.volume || ""}`}
                        onBlur={(e) => patchSettings(n, { volume: e.target.value })}
                        className="mt-2.5 w-full accent-[#e8a33d]" />
                    </div>
                    <div>
                      <label className="block text-xs text-[var(--dim)]" htmlFor={`tl-transition-${n.id}`}>入场转场</label>
                      <select id={`tl-transition-${n.id}`} value={s.transition || "fade"}
                        onChange={(e) => patchSettings(n, { transition: e.target.value })}
                        className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                        {(Object.keys(TRANSITION_LABEL) as ComposeTransition[]).map((v) => <option key={v} value={v}>{TRANSITION_LABEL[v]}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-[var(--dim)]" htmlFor={`tl-transition-sec-${n.id}`}>转场秒数</label>
                      <input id={`tl-transition-sec-${n.id}`} type="number" min={0} max={2} step={0.1}
                        defaultValue={s.transitionSeconds || "0.5"} key={`trs-${n.id}-${s.transitionSeconds || ""}`}
                        onBlur={(e) => patchSettings(n, { transitionSeconds: e.target.value || "0.5" })}
                        className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 outline-none" />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-xs text-[var(--dim)]" htmlFor={`tl-subtitle-${n.id}`}>字幕 / 台词</label>
                      <input id={`tl-subtitle-${n.id}`} defaultValue={s.subtitle || s.dialogue || ""}
                        key={`sub-${n.id}-${s.subtitle || ""}`}
                        onBlur={(e) => patchSettings(n, { subtitle: e.target.value, dialogue: e.target.value })}
                        placeholder="这一镜的字幕"
                        className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 outline-none" />
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={!n.mediaUrl}
                      onClick={() => props.onSplit(n.id, Math.max(0.2, sourceSeconds / 2), sourceSeconds)}
                      className="flex items-center gap-1 rounded-lg border border-[var(--border)] px-3 py-2 text-sm disabled:opacity-40">
                      <Scissors size={14} /> 中点分割
                    </button>
                    <button type="button" onClick={() => props.onSelect(n.id)}
                      className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm">打开节点参数</button>
                    <span className="self-center text-xs text-[var(--dim)]">源片约 {sourceSeconds.toFixed(1)} 秒</span>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {props.audios.length > 0 && (
        <div className="mt-4">
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <AudioLines size={15} style={{ color: TYPE_META.audio.color }} /> 音轨
            <span className="text-xs font-normal text-[var(--dim)]">串联预览与合成共用所选音轨</span>
          </p>
          <ul className="mt-2 space-y-2">
            {props.audios.map((n) => (
              <li key={n.id} className="flex items-center gap-3 rounded-2xl bg-[var(--canvas)] p-2.5">
                <input type="radio" name="soundtrack" id={`soundtrack-${n.id}`}
                  checked={props.soundtrackId === n.id} disabled={!n.mediaUrl}
                  onChange={() => props.onSoundtrack(n.id)}
                  className="h-4 w-4 shrink-0 accent-[#b18cff]" />
                <label htmlFor={`soundtrack-${n.id}`} className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{n.title}</span>
                  <span className="line-clamp-1 block text-xs text-[var(--dim)]">
                    {n.mediaUrl ? (n.prompt || "已生成") : `${STATUS_LABEL[n.status]} · ${n.prompt || "未填文案"}`}
                  </span>
                </label>
                {n.mediaUrl && <audio src={n.mediaUrl} controls aria-label={n.title} className="h-9 w-36 shrink-0 sm:w-48" />}
              </li>
            ))}
          </ul>
          {props.soundtrackId !== null && (
            <button type="button" onClick={() => props.onSoundtrack(null)}
              className="mt-2 text-xs text-[var(--dim)] underline underline-offset-2">不使用音轨</button>
          )}
        </div>
      )}

      {props.films.length > 0 && (
        <div className="mt-4">
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <Film size={15} className="text-[var(--accent)]" /> 已合成的成片
            {props.dirty && <span className="text-xs font-normal text-red-300">当前时间线已变化，最新成片不是当前版本</span>}
          </p>
          <ul className="mt-2 space-y-2">
            {props.films.map((n) => {
              const s = parseSettings(n.settings);
              return (
                <li key={n.id} className="flex items-center gap-3 rounded-2xl bg-[var(--canvas)] p-2.5">
                  {n.mediaUrl && <video src={n.mediaUrl} preload="metadata" muted playsInline aria-label={n.title} className="h-14 w-24 shrink-0 rounded-lg bg-black object-cover" />}
                  <button type="button" onClick={() => props.onSelect(n.id)} className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-sm font-medium">{n.title}</span>
                    <span className="font-mono-num block text-xs text-[var(--dim)]">
                      {s.aspect || "16:9"} · 约 {s.duration || "?"} 秒{s.manifestHash ? ` · ${s.manifestHash}` : ""}
                    </span>
                  </button>
                  {n.mediaUrl && (
                    <a href={n.mediaUrl} download={`${n.title}.${n.contentType?.includes("webm") ? "webm" : "mp4"}`}
                      aria-label={`下载${n.title}`}
                      className="flex shrink-0 items-center gap-1 rounded-full border border-[var(--border)] px-3 py-1.5 text-xs">
                      <Download size={13} /> 下载
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {props.shots.length > 0 && (
        <div className="mt-4 space-y-2">
          <button type="button" disabled={props.playable === 0} onClick={props.onCompose}
            className="relative flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3 font-semibold text-[var(--on-accent)] disabled:opacity-40">
            <Film size={18} /> 合成成片{props.dirty ? "（有未合成变化）" : ""}
          </button>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={props.playable === 0} onClick={props.onPlay}
              className="flex flex-1 items-center justify-center gap-2 rounded-full border border-[var(--border)] px-3 py-2.5 text-sm disabled:opacity-40">
              <Play size={16} /> 串联预览
            </button>
            <button type="button" disabled={props.playable === 0} onClick={props.onReview}
              className="flex flex-1 items-center justify-center gap-2 rounded-full border border-[var(--border)] px-3 py-2.5 text-sm disabled:opacity-40">
              <Eye size={16} /> 审片 / Compare
            </button>
            <button type="button" onClick={() => {
              const srt = buildSrt(props.shots, durations);
              if (!srt) return;
              downloadBlob(new Blob([srt], { type: "text/plain;charset=utf-8" }), `${props.projectTitle}-字幕.srt`);
            }}
              className="flex items-center justify-center gap-2 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm">
              <Captions size={16} /> 导出 SRT
            </button>
            <button type="button" onClick={props.onExport}
              className="flex items-center justify-center gap-2 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm">
              <Download size={16} /> 镜头清单
            </button>
          </div>
          {props.playable < props.shots.length && (
            <p className="text-xs leading-5 text-[var(--dim)]">
              还有 {props.shots.length - props.playable} 个镜头没生成好，合成时只用已完成的 {props.playable} 个。
            </p>
          )}
        </div>
      )}
    </aside>
  );
}

function ProjectsPanel(props: {
  projects: ApiResponse<typeof api, "listProjects">["projects"];
  currentId: number;
  onClose: () => void; onSwitch: (id: number) => void;
  onChanged: () => void; onError: (e: unknown) => void; say: (m: string) => void;
}) {
  const [newTitle, setNewTitle] = useState("");
  const [renameId, setRenameId] = useState<number | null>(null);
  const [renameText, setRenameText] = useState("");
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [tab, setTab] = useState<"active" | "archived" | "trash">("active");
  const [q, setQ] = useState("");
  const counts = {
    active: props.projects.filter((p) => p.state === "active").length,
    archived: props.projects.filter((p) => p.state === "archived").length,
    trash: props.projects.filter((p) => p.state === "trash").length,
  };
  const visible = props.projects.filter((p) =>
    p.state === tab && (!q.trim() || p.title.includes(q)));

  const create = async () => {
    try {
      const r = await api.createProject({ title: newTitle.trim() || "未命名视频项目" });
      props.onChanged();
      props.onSwitch(r.id);
    } catch (e) { props.onError(e); }
  };
  const act = async (fn: () => Promise<unknown>, message: string) => {
    try {
      await fn();
      setConfirmId(null);
      props.onChanged();
      props.say(message);
    } catch (e) { props.onError(e); }
  };

  return (
    <aside aria-label="项目画廊" className="fixed inset-x-0 bottom-0 z-40 max-h-[88dvh] overflow-y-auto rounded-t-3xl border-t border-[var(--border)] bg-[var(--surface)] p-4 pb-safe shadow-2xl md:inset-x-auto md:left-4 md:top-16 md:bottom-4 md:w-[560px] md:rounded-3xl md:border">
      <div className="flex items-center gap-2">
        <FolderOpen size={20} className="text-[var(--accent)]" />
        <h2 className="font-display text-lg font-semibold">项目画廊</h2>
        <button type="button" aria-label="关闭项目画廊" onClick={props.onClose} className="ml-auto rounded-lg p-2 hover:bg-[var(--canvas)]"><X size={18} /></button>
      </div>
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <label className="sr-only" htmlFor="new-project-title">新项目名称</label>
        <input id="new-project-title" maxLength={80} value={newTitle} onChange={(e) => setNewTitle(e.target.value)}
          placeholder="新项目名称，如：产品宣传片"
          className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--canvas)] px-4 py-2 text-base outline-none focus:border-[var(--accent)]" />
        <button type="submit" className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent)] px-4 py-2 font-medium text-[var(--on-accent)]">
          <Plus size={16} /> 新建
        </button>
      </form>
      <div className="mt-3 flex gap-2">
        <div className="grid flex-1 grid-cols-3 gap-1 rounded-xl bg-[var(--canvas)] p-1">
          {([["active", "进行中"], ["archived", "已归档"], ["trash", "回收站"]] as const).map(([v, label]) => (
            <button key={v} type="button" aria-pressed={tab === v} onClick={() => setTab(v)}
              className={`rounded-lg py-2 text-sm ${tab === v ? "bg-[var(--surface2)] font-semibold" : "text-[var(--dim)]"}`}>
              {label} {counts[v]}
            </button>
          ))}
        </div>
      </div>
      <label className="sr-only" htmlFor="project-search">搜索项目</label>
      <input id="project-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索项目…"
        className="mt-2 w-full rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-3.5 py-2.5 outline-none focus:border-[var(--accent)]" />
      {visible.length === 0 && (
        <p className="py-10 text-center text-sm leading-6 text-[var(--dim)]">
          {tab === "active" ? "没有进行中的项目，新建一个开始。" : tab === "archived" ? "还没有归档项目。" : "回收站是空的，误删的项目会先到这里，可恢复。"}
        </p>
      )}
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {visible.map((p) => (
          <li key={p.id} className={`overflow-hidden rounded-2xl border bg-[var(--canvas)] ${p.id === props.currentId ? "border-[var(--accent)]" : "border-transparent"}`}>
            <button type="button" disabled={p.state === "trash"} onClick={() => props.onSwitch(p.id)}
              aria-label={`打开项目 ${p.title}`} className="block w-full text-left disabled:cursor-default">
              {p.coverUrl && p.coverType?.startsWith("image")
                ? <img src={p.coverUrl} alt={`${p.title} 封面`} className="aspect-video w-full object-cover" />
                : p.coverUrl && p.coverType?.startsWith("video")
                  ? <video src={p.coverUrl} preload="metadata" muted playsInline aria-label={`${p.title} 封面`} className="aspect-video w-full bg-black object-cover" />
                  : (
                    <span className="flex aspect-video w-full flex-col items-center justify-center gap-1 bg-[var(--surface2)] text-[var(--dim)]">
                      <Clapperboard size={28} className="text-[var(--accent)]" />
                      <span className="text-xs">暂无封面</span>
                    </span>
                  )}
              <span className="block px-3.5 pt-3">
                <span className="block truncate font-medium">
                  {p.title}{p.id === props.currentId && <span className="ml-2 text-xs text-[var(--accent)]">当前</span>}
                </span>
                <span className="font-mono-num mt-0.5 block text-xs text-[var(--dim)]">
                  {p.nodeCount} 节点 · {p.shotCount} 镜头 · {p.filmCount} 成片
                </span>
                <span className="block text-xs text-[var(--dim)]">
                  {new Date(p.updatedAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} 更新
                </span>
              </span>
            </button>
            <div className="px-3.5 pb-3.5 pt-2">
              {renameId === p.id ? (
                <form className="flex gap-2" onSubmit={(e) => {
                  e.preventDefault();
                  void act(async () => {
                    await api.renameProject({ projectId: p.id, title: renameText.trim() || p.title });
                    setRenameId(null);
                  }, "项目已重命名");
                }}>
                  <label className="sr-only" htmlFor={`rename-${p.id}`}>项目新名称</label>
                  <input id={`rename-${p.id}`} maxLength={80} value={renameText} autoFocus
                    onChange={(e) => setRenameText(e.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 outline-none" />
                  <button type="submit" className="shrink-0 rounded-lg bg-[var(--accent)] px-3 py-2 text-sm font-medium text-[var(--on-accent)]">保存</button>
                </form>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {p.state !== "trash" && (
                    <>
                      <button type="button" aria-label={`重命名${p.title}`}
                        onClick={() => { setRenameId(p.id); setRenameText(p.title); }}
                        className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs">重命名</button>
                      <button type="button" aria-label={`复制项目${p.title}`}
                        onClick={() => void act(async () => {
                          const r = await api.duplicateProject({ projectId: p.id });
                          props.onSwitch(r.id);
                        }, "项目副本已创建并打开")}
                        className="flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs">
                        <Copy size={12} /> 复制
                      </button>
                      <button type="button" aria-label={`${p.state === "archived" ? "取消归档" : "归档"}${p.title}`}
                        onClick={() => void act(
                          () => api.setProjectState({ projectId: p.id, state: p.state === "archived" ? "active" : "archived" }),
                          p.state === "archived" ? "已取消归档" : "项目已归档")}
                        className="flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs">
                        <Archive size={12} /> {p.state === "archived" ? "取消归档" : "归档"}
                      </button>
                      {confirmId === p.id ? (
                        <button type="button" aria-label={`确认移入回收站${p.title}`}
                          onClick={() => void act(async () => {
                            await api.deleteProject({ projectId: p.id });
                            if (p.id === props.currentId) props.onClose();
                          }, "项目已移入回收站，可恢复")}
                          className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white">确认移入回收站</button>
                      ) : (
                        <button type="button" aria-label={`删除${p.title}`} onClick={() => setConfirmId(p.id)}
                          className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs text-red-400">删除</button>
                      )}
                    </>
                  )}
                  {p.state === "trash" && (
                    <>
                      <button type="button" aria-label={`恢复项目${p.title}`}
                        onClick={() => void act(
                          () => api.setProjectState({ projectId: p.id, state: "active" }),
                          "项目已从回收站恢复")}
                        className="flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)]">
                        <RotateCcw size={12} /> 恢复
                      </button>
                      {confirmId === p.id ? (
                        <button type="button" aria-label={`确认永久删除${p.title}`}
                          onClick={() => void act(() => api.purgeProject({ projectId: p.id }), "项目已永久删除")}
                          className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white">确认永久删除</button>
                      ) : (
                        <button type="button" aria-label={`永久删除${p.title}`} onClick={() => setConfirmId(p.id)}
                          className="rounded-lg border border-red-400/50 px-2.5 py-1.5 text-xs text-red-400">永久删除</button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </aside>
  );
}
