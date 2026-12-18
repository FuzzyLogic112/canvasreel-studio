import { defineAction, z, type ActionsModule, type Ctx } from "./define";
import { asc, desc, eq, inArray } from "drizzle-orm";
import * as schema from "./schema";

const nodeType = z.enum(["text", "image", "video", "audio"]);
const nodeStatus = z.enum(["idle", "queued", "running", "done", "error"]);
const edgeRole = z.enum(schema.edgeRoles);
type EdgeRole = z.infer<typeof edgeRole>;

const ROLE_LABEL: Record<EdgeRole, string> = {
  prompt: "提示词", first_frame: "首帧", last_frame: "尾帧",
  character: "角色参考", style: "风格参考", soundtrack: "音轨", reference: "参考",
};
const TYPE_LABEL: Record<string, string> = { text: "文本", image: "图片", video: "视频", audio: "音频" };
const DEFAULT_SETTINGS = JSON.stringify({
  aspect: "16:9", duration: "5", style: "", camera: "", negative: "", seed: "", bypass: "",
});

const nodeOut = z.object({
  id: z.number(), projectId: z.number(), type: nodeType, title: z.string(),
  content: z.string(), prompt: z.string(), x: z.number(), y: z.number(), w: z.number(),
  status: nodeStatus, error: z.string().nullable(),
  mediaUrl: z.string().nullable(), contentType: z.string().nullable(),
  blobKey: z.string().nullable(),
  settings: z.string(), shotOrder: z.number().nullable(), updatedAt: z.string(),
});

type NodeRow = typeof schema.nodes.$inferSelect;

async function nodeToOut(ctx: Ctx, n: NodeRow): Promise<z.infer<typeof nodeOut>> {
  return {
    id: n.id, projectId: n.projectId, type: n.type, title: n.title,
    content: n.content, prompt: n.prompt, x: n.x, y: n.y, w: n.w,
    status: n.status, error: n.error,
    mediaUrl: n.blobKey ? await ctx.blobs.getUrl(n.blobKey).catch(() => null) : null,
    contentType: n.contentType, blobKey: n.blobKey, settings: n.settings,
    shotOrder: n.shotOrder, updatedAt: n.updatedAt.toISOString(),
  };
}

async function touchProject(ctx: Ctx, projectId: number) {
  await ctx.db<typeof schema>().update(schema.projects)
    .set({ updatedAt: new Date() }).where(eq(schema.projects.id, projectId));
}

function parseSettings(s: string): Record<string, string> {
  try {
    const v = JSON.parse(s) as unknown;
    if (v && typeof v === "object") {
      const out: Record<string, string> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (typeof val === "string" || typeof val === "number") out[k] = String(val);
      }
      return out;
    }
  } catch { /* ignore */ }
  return {};
}

/** 记录一个结果版本（take）；同 blob/同文本不重复记。 */
async function recordTake(
  ctx: Ctx, node: NodeRow,
  take: { content?: string; blobKey?: string | null; contentType?: string | null; prompt?: string; source?: string; settings?: string },
) {
  const db = ctx.db<typeof schema>();
  const existing = await db.select().from(schema.takes).where(eq(schema.takes.nodeId, node.id));
  const dup = existing.some((t) =>
    (take.blobKey && t.blobKey === take.blobKey) ||
    (!take.blobKey && take.content && t.content === take.content));
  if (dup) return existing.find((t) =>
    (take.blobKey && t.blobKey === take.blobKey) ||
    (!take.blobKey && take.content && t.content === take.content))?.id;
  const [row] = await db.insert(schema.takes).values({
    nodeId: node.id, projectId: node.projectId,
    content: take.content ?? "", blobKey: take.blobKey ?? null,
    contentType: take.contentType ?? null, prompt: take.prompt ?? node.prompt,
    label: `Take ${existing.length + 1}`, source: take.source ?? "generate",
    settings: take.settings ?? node.settings,
  }).returning();
  return row?.id;
}

/** 覆盖当前结果前，把旧结果存进版本历史。 */
async function archiveCurrent(ctx: Ctx, node: NodeRow) {
  if (node.type === "text") {
    if (node.content.trim()) await recordTake(ctx, node, { content: node.content, source: "archive", settings: node.settings });
  } else if (node.blobKey) {
    await recordTake(ctx, node, {
      blobKey: node.blobKey, contentType: node.contentType, source: "archive", settings: node.settings,
    });
  }
}

/** blob 没被任何节点/版本引用时才真正删除。 */
async function maybeDeleteBlob(ctx: Ctx, key: string | null) {
  if (!key) return;
  const db = ctx.db<typeof schema>();
  const ns = await db.select({ id: schema.nodes.id }).from(schema.nodes).where(eq(schema.nodes.blobKey, key));
  if (ns.length > 0) return;
  const ts = await db.select({ id: schema.takes.id }).from(schema.takes).where(eq(schema.takes.blobKey, key));
  if (ts.length > 0) return;
  const as = await db.select({ id: schema.assets.id }).from(schema.assets).where(eq(schema.assets.blobKey, key));
  if (as.length > 0) return;
  await ctx.blobs.delete(key).catch(() => undefined);
}

const FINGERPRINT_SETTING_KEYS = ["aspect", "duration", "style", "camera", "negative", "seed", "seedLocked", "bypass", "kind"];
export function inputFingerprint(
  node: Pick<NodeRow, "type" | "prompt" | "settings">,
  upstream: { role: EdgeRole; node: NodeRow }[],
): string {
  const pick = (raw: string) => {
    const st = parseSettings(raw);
    return FINGERPRINT_SETTING_KEYS.map((k) => `${k}=${st[k] ?? ""}`).join("|");
  };
  const payload = [
    node.type, node.prompt.trim(), pick(node.settings),
    ...upstream
      .slice()
      .sort((a, b) => `${a.role}:${a.node.id}`.localeCompare(`${b.role}:${b.node.id}`))
      .map(({ role, node: up }) => [
        role, up.type, up.content.trim(), up.prompt.trim(), up.blobKey ?? "",
        parseSettings(up.settings).activeTakeId ?? "", pick(up.settings),
      ].join(":")),
  ].join("\n");
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fp-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function withSettings(raw: string, patch: Record<string, string>): string {
  return JSON.stringify({ ...parseSettings(raw), ...patch });
}

function defaultRole(from: NodeRow, to: NodeRow, existing: { role: EdgeRole }[]): EdgeRole {
  if (from.type === "audio" && to.type === "video") return "soundtrack";
  if (from.type === "image" && to.type === "video") {
    return existing.some((e) => e.role === "first_frame") ? "reference" : "first_frame";
  }
  if ((from.type === "image" || from.type === "video") && to.type === "image") return "reference";
  if (from.type === "video" && to.type === "video") return "reference";
  return "prompt";
}

/** 加边 from->to 是否成环（to 能否沿出边走回 from）。 */
function createsCycle(edges: { fromId: number; toId: number }[], fromId: number, toId: number): boolean {
  const stack = [toId];
  const seen = new Set<number>();
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === fromId) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const e of edges) if (e.fromId === cur) stack.push(e.toId);
  }
  return false;
}

const snapshotNode = z.object({
  id: z.number().int(), type: nodeType, title: z.string().max(80),
  content: z.string().max(8000), prompt: z.string().max(4000),
  x: z.number(), y: z.number(), w: z.number().min(160).max(800),
  status: nodeStatus, error: z.string().max(1000).nullable(),
  blobKey: z.string().max(300).nullable(), contentType: z.string().max(100).nullable(),
  settings: z.string().max(6000), shotOrder: z.number().int().nullable(),
});
const snapshotEdge = z.object({
  id: z.number().int(), fromId: z.number().int(), toId: z.number().int(), role: edgeRole,
});
const snapshotGroup = z.object({
  id: z.number().int(), title: z.string().max(80),
  x: z.number(), y: z.number(), w: z.number().min(120).max(6000), h: z.number().min(100).max(6000),
  color: z.string().max(20),
});
const snapshot = z.object({
  nodes: z.array(snapshotNode).max(400),
  edges: z.array(snapshotEdge).max(800),
  groups: z.array(snapshotGroup).max(100),
});


type SnapshotData = z.infer<typeof snapshot>;

async function applySnapshot(ctx: Ctx, projectId: number, snap: SnapshotData) {
  const db = ctx.db<typeof schema>();
  const keepIds = new Set(snap.nodes.map((n) => n.id));
  const current = await db.select().from(schema.nodes).where(eq(schema.nodes.projectId, projectId));
  const removedIds = current.filter((n) => !keepIds.has(n.id)).map((n) => n.id);
  if (removedIds.length) {
    await db.delete(schema.takes).where(inArray(schema.takes.nodeId, removedIds));
    await db.delete(schema.jobs).where(inArray(schema.jobs.nodeId, removedIds));
  }
  await db.batch([
    db.delete(schema.edges).where(eq(schema.edges.projectId, projectId)),
    db.delete(schema.groups).where(eq(schema.groups.projectId, projectId)),
    db.delete(schema.nodes).where(eq(schema.nodes.projectId, projectId)),
  ]);
  for (const n of snap.nodes) {
    await db.insert(schema.nodes).values({
      id: n.id, projectId, type: n.type, title: n.title,
      content: n.content, prompt: n.prompt, x: n.x, y: n.y, w: n.w,
      status: n.status === "running" || n.status === "queued" ? "idle" : n.status, error: n.error,
      blobKey: n.blobKey, contentType: n.contentType,
      settings: n.settings, shotOrder: n.shotOrder,
    });
  }
  for (const e of snap.edges) {
    if (!keepIds.has(e.fromId) || !keepIds.has(e.toId)) continue;
    await db.insert(schema.edges).values({
      id: e.id, projectId, fromId: e.fromId, toId: e.toId, role: e.role,
    });
  }
  for (const g of snap.groups) {
    await db.insert(schema.groups).values({
      id: g.id, projectId, title: g.title,
      x: g.x, y: g.y, w: g.w, h: g.h, color: g.color,
    });
  }
  await touchProject(ctx, projectId);
}

async function insertSnapshotCopy(
  ctx: Ctx, projectId: number, snap: SnapshotData, offsetX: number, offsetY: number,
): Promise<number[]> {
  const db = ctx.db<typeof schema>();
  const idMap = new Map<number, number>();
  const existing = await db.select().from(schema.nodes).where(eq(schema.nodes.projectId, projectId));
  let nextShot = existing.reduce((m, n) => Math.max(m, (n.shotOrder ?? -1) + 1), 0);
  for (const n of snap.nodes) {
    const [row] = await db.insert(schema.nodes).values({
      projectId, type: n.type, title: n.title, content: n.content,
      prompt: n.prompt, x: n.x + offsetX, y: n.y + offsetY, w: n.w,
      status: n.status === "running" || n.status === "queued" ? "idle" : n.status, error: n.error,
      blobKey: n.blobKey, contentType: n.contentType,
      settings: n.settings,
      shotOrder: n.type === "video" && parseSettings(n.settings).composed !== "1" ? nextShot++ : null,
    }).returning();
    if (row) idMap.set(n.id, row.id);
  }
  for (const e of snap.edges) {
    const fromId = idMap.get(e.fromId), toId = idMap.get(e.toId);
    if (!fromId || !toId) continue;
    await db.insert(schema.edges).values({ projectId, fromId, toId, role: e.role });
  }
  for (const g of snap.groups) {
    await db.insert(schema.groups).values({
      projectId, title: g.title, x: g.x + offsetX, y: g.y + offsetY,
      w: g.w, h: g.h, color: g.color,
    });
  }
  await touchProject(ctx, projectId);
  return [...idMap.values()];
}

export const Actions = {
  listProjects: defineAction({
    description: "列出全部画布项目及封面、镜头/成片数量、归档与回收站状态（最近编辑在前）。",
    request: z.object({}),
    response: z.object({
      projects: z.array(z.object({
        id: z.number(), title: z.string(), updatedAt: z.string(), nodeCount: z.number(),
        shotCount: z.number(), filmCount: z.number(), coverUrl: z.string().nullable(),
        coverType: z.string().nullable(), state: z.enum(["active", "archived", "trash"]),
      })),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.projects).orderBy(desc(schema.projects.updatedAt));
      const allNodes = await db.select().from(schema.nodes).orderBy(desc(schema.nodes.updatedAt));
      return {
        projects: await Promise.all(rows.map(async (p) => {
          const ns = allNodes.filter((n) => n.projectId === p.id);
          const cover = ns.find((n) => parseSettings(n.settings).composed === "1" && n.blobKey)
            ?? ns.find((n) => n.type === "video" && n.blobKey)
            ?? ns.find((n) => n.type === "image" && n.blobKey);
          return {
            id: p.id, title: p.title, updatedAt: p.updatedAt.toISOString(),
            nodeCount: ns.length,
            shotCount: ns.filter((n) => n.type === "video" && parseSettings(n.settings).composed !== "1").length,
            filmCount: ns.filter((n) => parseSettings(n.settings).composed === "1").length,
            coverUrl: cover?.blobKey ? await ctx.blobs.getUrl(cover.blobKey).catch(() => null) : null,
            coverType: cover?.type ?? null,
            state: p.deletedAt ? "trash" as const : p.archivedAt ? "archived" as const : "active" as const,
          };
        })),
      };
    },
  }),

  createProject: defineAction({
    description: "新建一个空白画布项目。",
    request: z.object({ title: z.string().trim().min(1).max(80).default("未命名视频项目") }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const [row] = await ctx.db<typeof schema>().insert(schema.projects)
        .values({ title: args.title }).returning();
      if (!row) throw new Error("创建项目失败");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  renameProject: defineAction({
    description: "重命名画布项目。",
    request: z.object({ projectId: z.number().int(), title: z.string().trim().min(1).max(80) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await ctx.db<typeof schema>().update(schema.projects)
        .set({ title: args.title, updatedAt: new Date() })
        .where(eq(schema.projects.id, args.projectId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteProject: defineAction({
    description: "把画布项目移入回收站（可恢复，不立即删除节点与媒体）。",
    request: z.object({ projectId: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await ctx.db<typeof schema>().update(schema.projects)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.projects.id, args.projectId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setProjectState: defineAction({
    description: "归档、取消归档或从回收站恢复一个画布项目。",
    request: z.object({
      projectId: z.number().int(),
      state: z.enum(["active", "archived"]),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await ctx.db<typeof schema>().update(schema.projects).set({
        archivedAt: args.state === "archived" ? new Date() : null,
        deletedAt: null,
        updatedAt: new Date(),
      }).where(eq(schema.projects.id, args.projectId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  purgeProject: defineAction({
    description: "永久删除回收站中的画布项目及其节点、连线、分组、版本、检查点和生成记录。",
    request: z.object({ projectId: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, args.projectId));
      if (!project?.deletedAt) throw new Error("只能永久删除回收站中的项目");
      const ns = await db.select().from(schema.nodes).where(eq(schema.nodes.projectId, args.projectId));
      const ts = await db.select().from(schema.takes).where(eq(schema.takes.projectId, args.projectId));
      await db.batch([
        db.delete(schema.checkpoints).where(eq(schema.checkpoints.projectId, args.projectId)),
        db.delete(schema.jobs).where(eq(schema.jobs.projectId, args.projectId)),
        db.delete(schema.takes).where(eq(schema.takes.projectId, args.projectId)),
        db.delete(schema.groups).where(eq(schema.groups.projectId, args.projectId)),
        db.delete(schema.edges).where(eq(schema.edges.projectId, args.projectId)),
        db.delete(schema.nodes).where(eq(schema.nodes.projectId, args.projectId)),
        db.delete(schema.projects).where(eq(schema.projects.id, args.projectId)),
      ]);
      const keys = new Set<string>();
      for (const n of ns) if (n.blobKey) keys.add(n.blobKey);
      for (const t of ts) if (t.blobKey) keys.add(t.blobKey);
      for (const k of keys) await maybeDeleteBlob(ctx, k);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  duplicateProject: defineAction({
    description: "复制一个画布项目（含节点、连线、分组和媒体引用，不复制生成队列）。",
    request: z.object({ projectId: z.number().int() }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, args.projectId));
      if (!project) throw new Error("项目不存在");
      const ns = await db.select().from(schema.nodes).where(eq(schema.nodes.projectId, args.projectId));
      const es = await db.select().from(schema.edges).where(eq(schema.edges.projectId, args.projectId));
      const gs = await db.select().from(schema.groups).where(eq(schema.groups.projectId, args.projectId));
      const [copy] = await db.insert(schema.projects)
        .values({ title: `${project.title} 副本`.slice(0, 80) }).returning();
      if (!copy) throw new Error("复制项目失败");
      await insertSnapshotCopy(ctx, copy.id, {
        nodes: ns.map((n) => ({
          id: n.id, type: n.type, title: n.title, content: n.content, prompt: n.prompt,
          x: n.x, y: n.y, w: n.w, status: n.status, error: n.error,
          blobKey: n.blobKey, contentType: n.contentType, settings: n.settings, shotOrder: n.shotOrder,
        })),
        edges: es.map((e) => ({ id: e.id, fromId: e.fromId, toId: e.toId, role: e.role })),
        groups: gs.map((g) => ({ id: g.id, title: g.title, x: g.x, y: g.y, w: g.w, h: g.h, color: g.color })),
      }, 0, 0);
      ctx.invalidateQueries();
      return { id: copy.id };
    },
  }),

  getProject: defineAction({
    description: "读取一个项目的全部节点、带角色的连线、分组、结果版本与最近生成记录；没有项目时自动建一个空白项目。",
    request: z.object({ projectId: z.number().int().optional() }),
    response: z.object({
      project: z.object({ id: z.number(), title: z.string(), updatedAt: z.string(), archived: z.boolean() }),
      nodes: z.array(nodeOut),
      edges: z.array(z.object({
        id: z.number(), fromId: z.number(), toId: z.number(), role: edgeRole,
      })),
      groups: z.array(z.object({
        id: z.number(), title: z.string(), x: z.number(), y: z.number(),
        w: z.number(), h: z.number(), color: z.string(),
      })),
      takes: z.array(z.object({
        id: z.number(), nodeId: z.number(), content: z.string(),
        mediaUrl: z.string().nullable(), contentType: z.string().nullable(),
        blobKey: z.string().nullable(), prompt: z.string(), label: z.string(),
        source: z.string(), settings: z.string(), starred: z.boolean(), createdAt: z.string(),
      })),
      jobs: z.array(z.object({
        id: z.number(), nodeId: z.number(), kind: z.string(),
        status: z.enum(["running", "done", "error", "cancelled"]), error: z.string().nullable(), settings: z.string(),
        createdAt: z.string(), updatedAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      let project: typeof schema.projects.$inferSelect | undefined;
      if (args.projectId) {
        [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, args.projectId));
      }
      if (project?.deletedAt) project = undefined;
      if (!project) {
        const rows = await db.select().from(schema.projects).orderBy(desc(schema.projects.updatedAt));
        project = rows.find((p) => !p.deletedAt && !p.archivedAt) ?? rows.find((p) => !p.deletedAt);
      }
      if (!project) {
        [project] = await db.insert(schema.projects).values({ title: "未命名视频项目" }).returning();
      }
      if (!project) throw new Error("项目加载失败");
      const ns = await db.select().from(schema.nodes)
        .where(eq(schema.nodes.projectId, project.id)).orderBy(asc(schema.nodes.id));
      const es = await db.select().from(schema.edges)
        .where(eq(schema.edges.projectId, project.id)).orderBy(asc(schema.edges.id));
      const gs = await db.select().from(schema.groups)
        .where(eq(schema.groups.projectId, project.id)).orderBy(asc(schema.groups.id));
      const ts = await db.select().from(schema.takes)
        .where(eq(schema.takes.projectId, project.id)).orderBy(desc(schema.takes.id)).limit(300);
      const js = await db.select().from(schema.jobs)
        .where(eq(schema.jobs.projectId, project.id)).orderBy(desc(schema.jobs.id)).limit(80);
      return {
        project: { id: project.id, title: project.title, updatedAt: project.updatedAt.toISOString(), archived: !!project.archivedAt },
        nodes: await Promise.all(ns.map((n) => nodeToOut(ctx, n))),
        edges: es.map((e) => ({ id: e.id, fromId: e.fromId, toId: e.toId, role: e.role })),
        groups: gs.map((g) => ({
          id: g.id, title: g.title, x: g.x, y: g.y, w: g.w, h: g.h, color: g.color,
        })),
        takes: await Promise.all(ts.map(async (t) => ({
          id: t.id, nodeId: t.nodeId, content: t.content,
          mediaUrl: t.blobKey ? await ctx.blobs.getUrl(t.blobKey).catch(() => null) : null,
          contentType: t.contentType, blobKey: t.blobKey, prompt: t.prompt,
          label: t.label, source: t.source, settings: t.settings, starred: t.starred === 1,
          createdAt: t.createdAt.toISOString(),
        }))),
        jobs: js.map((j) => ({
          id: j.id, nodeId: j.nodeId, kind: j.kind, status: j.status,
          error: j.error, settings: j.settings,
          createdAt: j.createdAt.toISOString(), updatedAt: j.updatedAt.toISOString(),
        })),
      };
    },
  }),

  addNode: defineAction({
    description: "在画布指定位置新增一个文本/图片/视频/音频节点。",
    request: z.object({
      projectId: z.number().int(), type: nodeType,
      x: z.number(), y: z.number(),
      title: z.string().trim().max(80).optional(),
      prompt: z.string().max(4000).optional(),
      content: z.string().max(8000).optional(),
      settings: z.string().max(6000).optional(),
    }),
    response: z.object({ node: nodeOut }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = await db.select({ id: schema.nodes.id }).from(schema.nodes)
        .where(eq(schema.nodes.projectId, args.projectId));
      const [row] = await db.insert(schema.nodes).values({
        projectId: args.projectId, type: args.type,
        title: args.title || `${TYPE_LABEL[args.type]}节点 ${existing.length + 1}`,
        x: args.x, y: args.y, w: args.type === "text" ? 300 : 320,
        prompt: args.prompt ?? "", content: args.content ?? "",
        settings: args.settings ?? DEFAULT_SETTINGS,
      }).returning();
      if (!row) throw new Error("添加节点失败");
      await touchProject(ctx, args.projectId);
      ctx.invalidateQueries();
      return { node: await nodeToOut(ctx, row) };
    },
  }),

  updateNode: defineAction({
    description: "更新节点标题、内容、提示词、位置、宽度、生成设置或镜头顺序。",
    request: z.object({
      nodeId: z.number().int(),
      title: z.string().trim().min(1).max(80).optional(),
      content: z.string().max(8000).optional(),
      prompt: z.string().max(4000).optional(),
      x: z.number().optional(), y: z.number().optional(), w: z.number().min(200).max(640).optional(),
      settings: z.string().max(6000).optional(),
      shotOrder: z.number().int().nullable().optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const { nodeId, ...patch } = args;
      const db = ctx.db<typeof schema>();
      const [node] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, nodeId));
      if (!node) throw new Error("节点不存在");
      await db.update(schema.nodes).set({ ...patch, updatedAt: new Date() })
        .where(eq(schema.nodes.id, nodeId));
      await touchProject(ctx, node.projectId);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  moveNodes: defineAction({
    description: "批量移动多个节点（多选拖拽、编组拖拽、对齐、自动排布用）。",
    request: z.object({
      positions: z.array(z.object({
        nodeId: z.number().int(), x: z.number(), y: z.number(),
      })).min(1).max(400),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      let projectId: number | null = null;
      for (const p of args.positions) {
        const [node] = await db.select({ projectId: schema.nodes.projectId })
          .from(schema.nodes).where(eq(schema.nodes.id, p.nodeId));
        if (node) projectId = node.projectId;
        await db.update(schema.nodes)
          .set({ x: Math.round(p.x), y: Math.round(p.y), updatedAt: new Date() })
          .where(eq(schema.nodes.id, p.nodeId));
      }
      if (projectId) await touchProject(ctx, projectId);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteNode: defineAction({
    description: "删除节点、其连线、版本历史与生成记录（媒体文件在无引用时清理）。",
    request: z.object({ nodeId: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [node] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, args.nodeId));
      if (!node) return { ok: true };
      const ts = await db.select().from(schema.takes).where(eq(schema.takes.nodeId, args.nodeId));
      await db.batch([
        db.delete(schema.edges).where(eq(schema.edges.fromId, args.nodeId)),
        db.delete(schema.edges).where(eq(schema.edges.toId, args.nodeId)),
        db.delete(schema.jobs).where(eq(schema.jobs.nodeId, args.nodeId)),
        db.delete(schema.takes).where(eq(schema.takes.nodeId, args.nodeId)),
        db.delete(schema.nodes).where(eq(schema.nodes.id, args.nodeId)),
      ]);
      const keys = new Set<string>();
      if (node.blobKey) keys.add(node.blobKey);
      for (const t of ts) if (t.blobKey) keys.add(t.blobKey);
      for (const k of keys) await maybeDeleteBlob(ctx, k);
      await touchProject(ctx, node.projectId);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteNodes: defineAction({
    description: "批量删除多个节点（多选删除用）。",
    request: z.object({ nodeIds: z.array(z.number().int()).min(1).max(200) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const ns = await db.select().from(schema.nodes).where(inArray(schema.nodes.id, args.nodeIds));
      const ts = await db.select().from(schema.takes).where(inArray(schema.takes.nodeId, args.nodeIds));
      const allEdges = ns.length
        ? await db.select().from(schema.edges).where(eq(schema.edges.projectId, ns[0]!.projectId))
        : [];
      const edgeIds = allEdges
        .filter((e) => args.nodeIds.includes(e.fromId) || args.nodeIds.includes(e.toId))
        .map((e) => e.id);
      if (edgeIds.length) await db.delete(schema.edges).where(inArray(schema.edges.id, edgeIds));
      await db.batch([
        db.delete(schema.jobs).where(inArray(schema.jobs.nodeId, args.nodeIds)),
        db.delete(schema.takes).where(inArray(schema.takes.nodeId, args.nodeIds)),
        db.delete(schema.nodes).where(inArray(schema.nodes.id, args.nodeIds)),
      ]);
      const keys = new Set<string>();
      for (const n of ns) if (n.blobKey) keys.add(n.blobKey);
      for (const t of ts) if (t.blobKey) keys.add(t.blobKey);
      for (const k of keys) await maybeDeleteBlob(ctx, k);
      if (ns[0]) await touchProject(ctx, ns[0].projectId);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  duplicateNode: defineAction({
    description: "复制一个节点（含当前媒体结果，不复制连线与版本），放在原节点右下方。",
    request: z.object({ nodeId: z.number().int() }),
    response: z.object({ node: nodeOut }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [node] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, args.nodeId));
      if (!node) throw new Error("节点不存在");
      const [row] = await db.insert(schema.nodes).values({
        projectId: node.projectId, type: node.type, title: `${node.title} 副本`.slice(0, 80),
        content: node.content, prompt: node.prompt, x: node.x + 40, y: node.y + 40, w: node.w,
        settings: node.settings, blobKey: node.blobKey, contentType: node.contentType,
        status: node.blobKey || node.content ? "done" : "idle",
      }).returning();
      if (!row) throw new Error("复制节点失败");
      await touchProject(ctx, node.projectId);
      ctx.invalidateQueries();
      return { node: await nodeToOut(ctx, row) };
    },
  }),

  addEdge: defineAction({
    description: "把两个节点连起来并指定连线角色（提示词/首帧/尾帧/角色参考/风格参考/音轨/参考）；不指定时按节点类型自动判定，拒绝成环。",
    request: z.object({
      projectId: z.number().int(), fromId: z.number().int(), toId: z.number().int(),
      role: edgeRole.optional(),
    }),
    response: z.object({ id: z.number(), role: edgeRole }),
    async handler(ctx, args) {
      if (args.fromId === args.toId) throw new Error("不能把节点连到自己");
      const db = ctx.db<typeof schema>();
      const [from] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, args.fromId));
      const [to] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, args.toId));
      if (!from || !to) throw new Error("节点不存在");
      const existing = await db.select().from(schema.edges).where(eq(schema.edges.projectId, args.projectId));
      const dup = existing.find((e) => e.fromId === args.fromId && e.toId === args.toId);
      if (dup) {
        if (args.role && args.role !== dup.role) {
          await db.update(schema.edges).set({ role: args.role }).where(eq(schema.edges.id, dup.id));
          ctx.invalidateQueries();
          return { id: dup.id, role: args.role };
        }
        return { id: dup.id, role: dup.role };
      }
      if (createsCycle(existing, args.fromId, args.toId)) {
        throw new Error("这条连线会形成循环，工作流必须是有向无环的");
      }
      const role = args.role ?? defaultRole(from, to, existing.filter((e) => e.toId === args.toId));
      const [row] = await db.insert(schema.edges).values({
        projectId: args.projectId, fromId: args.fromId, toId: args.toId, role,
      }).returning();
      if (!row) throw new Error("连线失败");
      await touchProject(ctx, args.projectId);
      ctx.invalidateQueries();
      return { id: row.id, role };
    },
  }),

  updateEdgeRole: defineAction({
    description: "修改一条连线的角色（首帧/尾帧/角色参考等）。",
    request: z.object({ edgeId: z.number().int(), role: edgeRole }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await ctx.db<typeof schema>().update(schema.edges)
        .set({ role: args.role }).where(eq(schema.edges.id, args.edgeId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteEdge: defineAction({
    description: "删除一条连线。",
    request: z.object({ edgeId: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await ctx.db<typeof schema>().delete(schema.edges).where(eq(schema.edges.id, args.edgeId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addGroup: defineAction({
    description: "在画布上新增一个分组框（框住一组节点便于整理与整组移动）。",
    request: z.object({
      projectId: z.number().int(), title: z.string().trim().min(1).max(80).default("分组"),
      x: z.number(), y: z.number(), w: z.number().min(160).max(6000), h: z.number().min(120).max(6000),
      color: z.string().max(20).optional(),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const [row] = await ctx.db<typeof schema>().insert(schema.groups).values({
        projectId: args.projectId, title: args.title, x: args.x, y: args.y,
        w: args.w, h: args.h, color: args.color ?? "#f5b53f",
      }).returning();
      if (!row) throw new Error("创建分组失败");
      await touchProject(ctx, args.projectId);
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateGroup: defineAction({
    description: "更新分组框的标题、位置、大小或颜色。",
    request: z.object({
      groupId: z.number().int(),
      title: z.string().trim().min(1).max(80).optional(),
      x: z.number().optional(), y: z.number().optional(),
      w: z.number().min(160).max(6000).optional(), h: z.number().min(120).max(6000).optional(),
      color: z.string().max(20).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const { groupId, ...patch } = args;
      await ctx.db<typeof schema>().update(schema.groups)
        .set({ ...patch, updatedAt: new Date() }).where(eq(schema.groups.id, groupId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteGroup: defineAction({
    description: "删除分组框（不删除框内节点）。",
    request: z.object({ groupId: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await ctx.db<typeof schema>().delete(schema.groups).where(eq(schema.groups.id, args.groupId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  selectTake: defineAction({
    description: "把某个历史版本（take）设为节点的当前结果。",
    request: z.object({ takeId: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [take] = await db.select().from(schema.takes).where(eq(schema.takes.id, args.takeId));
      if (!take) throw new Error("版本不存在");
      const [node] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, take.nodeId));
      if (!node) throw new Error("节点不存在");
      await archiveCurrent(ctx, node);
      await db.update(schema.nodes).set({
        content: node.type === "text" ? take.content : node.content,
        blobKey: take.blobKey ?? node.blobKey,
        contentType: take.contentType ?? node.contentType,
        settings: withSettings(node.settings, { activeTakeId: String(take.id) }),
        status: "done", error: null, updatedAt: new Date(),
      }).where(eq(schema.nodes.id, node.id));
      await touchProject(ctx, node.projectId);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  starTake: defineAction({
    description: "收藏/取消收藏一个结果版本。",
    request: z.object({ takeId: z.number().int(), starred: z.boolean() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await ctx.db<typeof schema>().update(schema.takes)
        .set({ starred: args.starred ? 1 : 0 }).where(eq(schema.takes.id, args.takeId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteTake: defineAction({
    description: "删除一个结果版本（当前结果对应的版本不能删，先切换到其他版本）。",
    request: z.object({ takeId: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [take] = await db.select().from(schema.takes).where(eq(schema.takes.id, args.takeId));
      if (!take) return { ok: true };
      const [node] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, take.nodeId));
      if (node && take.blobKey && node.blobKey === take.blobKey) {
        throw new Error("这是节点当前使用的版本，先切换到其他版本再删");
      }
      await db.delete(schema.takes).where(eq(schema.takes.id, args.takeId));
      await maybeDeleteBlob(ctx, take.blobKey);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  restoreSnapshot: defineAction({
    description: "用一份画布快照整体恢复项目（撤销/重做/检查点用），保留节点 id 与媒体引用。",
    request: z.object({ projectId: z.number().int(), snapshot }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await applySnapshot(ctx, args.projectId, args.snapshot);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  importWorkflow: defineAction({
    description: "把导出的工作流 JSON 导入为一个新项目（节点 id 重新分配，媒体引用保留，兼容旧版 JSON）。",
    request: z.object({
      title: z.string().trim().min(1).max(80), snapshot,
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [project] = await db.insert(schema.projects).values({ title: args.title }).returning();
      if (!project) throw new Error("导入失败");
      await insertSnapshotCopy(ctx, project.id, args.snapshot, 0, 0);
      ctx.invalidateQueries();
      return { id: project.id };
    },
  }),

  setShotOrder: defineAction({
    description: "按给定的节点 id 顺序保存镜头串联顺序。",
    request: z.object({ projectId: z.number().int(), nodeIds: z.array(z.number().int()).max(200) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      for (let i = 0; i < args.nodeIds.length; i++) {
        const id = args.nodeIds[i];
        if (id === undefined) continue;
        await db.update(schema.nodes).set({ shotOrder: i, updatedAt: new Date() })
          .where(eq(schema.nodes.id, id));
      }
      await touchProject(ctx, args.projectId);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  uploadMedia: defineAction({
    description: "把用户上传的图片/视频/音频文件存到节点上作为其媒体（旧结果进版本历史）。",
    request: z.object({
      nodeId: z.number().int(),
      dataBase64: z.string().min(1),
      mimeType: z.string().min(1).max(100),
      fileName: z.string().max(200).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [node] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, args.nodeId));
      if (!node) throw new Error("节点不存在");
      const bytes = Uint8Array.from(atob(args.dataBase64), (c) => c.charCodeAt(0));
      if (bytes.byteLength > 60 * 1024 * 1024) throw new Error("文件超过 60MB 上限");
      await archiveCurrent(ctx, node);
      const key = `nodes/${node.id}/upload-${Date.now()}`;
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      await db.update(schema.nodes).set({
        blobKey: key, contentType: args.mimeType, status: "done", error: null, updatedAt: new Date(),
      }).where(eq(schema.nodes.id, node.id));
      const [fresh] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, node.id));
      if (fresh) {
        const takeId = await recordTake(ctx, fresh, {
          blobKey: key, contentType: args.mimeType,
          prompt: args.fileName ?? "上传文件", source: "upload", settings: fresh.settings,
        });
        if (takeId) {
          await db.update(schema.nodes).set({
            settings: withSettings(fresh.settings, { activeTakeId: String(takeId) }),
          }).where(eq(schema.nodes.id, node.id));
        }
      }
      await touchProject(ctx, node.projectId);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  polishPrompt: defineAction({
    description: "把节点当前的提示词/文案润色成更适合 AI 生成的版本并返回（不自动保存）。",
    request: z.object({ nodeId: z.number().int() }),
    response: z.object({ text: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [node] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, args.nodeId));
      if (!node) throw new Error("节点不存在");
      const seed = (node.type === "text" ? node.content : node.prompt).trim();
      if (!seed) throw new Error("先写一句内容，再润色");
      const kind = node.type === "audio" ? "配音文案（保留原意，口语化、断句自然）"
        : node.type === "image" ? "图片生成提示词（主体、构图、光影、质感）"
        : "视频生成提示词（主体、场景、动作、镜头运动、光影氛围）";
      const out = await ctx.inference.complete(
        `把下面内容润色成一段高质量的中文${kind}，150 字以内，不要分点，不要解释，不要改变核心事实与专有名词。\n\n原文：${seed}`,
        { schema: z.object({ text: z.string() }) },
      );
      return { text: out.text };
    },
  }),

  splitStoryboard: defineAction({
    description: "把一个文本节点的脚本拆成多个镜头：为每个镜头建视频节点（有台词时再建音频节点并以音轨角色连入），并按顺序排入时间线。",
    request: z.object({
      nodeId: z.number().int(),
      count: z.number().int().min(2).max(12).default(4),
    }),
    response: z.object({ created: z.number(), message: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [node] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, args.nodeId));
      if (!node) throw new Error("节点不存在");
      const script = (node.content || node.prompt).trim();
      if (!script) throw new Error("先在文本节点里写下脚本或故事梗概，再拆镜");
      const out = await ctx.inference.complete(
        `把下面的脚本拆成 ${args.count} 个连续镜头。每个镜头给出：title（简短镜头名）、visualPrompt（可直接用于 AI 视频生成的中文画面提示词，写清主体、场景、动作、镜头运动、光影，80 字以内）、dialogue（该镜头的旁白或台词，没有就给空字符串）、camera（镜头运动，如缓慢推进/跟拍/固定机位）。镜头之间叙事连贯、主体一致。\n\n脚本：${script}`,
        {
          schema: z.object({
            shots: z.array(z.object({
              title: z.string(), visualPrompt: z.string(),
              dialogue: z.string(), camera: z.string(),
            })).min(1).max(12),
          }),
        },
      );
      const existingShots = await db.select().from(schema.nodes)
        .where(eq(schema.nodes.projectId, node.projectId));
      let order = existingShots.reduce((m, n) => Math.max(m, (n.shotOrder ?? -1) + 1), 0);
      let created = 0;
      for (let i = 0; i < out.shots.length; i++) {
        const shot = out.shots[i]!;
        const x = node.x + 440 + (i % 2) * 760;
        const y = node.y + Math.floor(i / 2) * 380;
        const [video] = await db.insert(schema.nodes).values({
          projectId: node.projectId, type: "video",
          title: `镜头 ${order + 1} · ${shot.title}`.slice(0, 80),
          prompt: shot.visualPrompt, x, y, w: 320,
          settings: JSON.stringify({
            aspect: "16:9", duration: "5", style: "", camera: shot.camera,
            negative: "", seed: "", bypass: "",
          }),
          shotOrder: order,
        }).returning();
        if (!video) continue;
        order++;
        created++;
        await db.insert(schema.edges).values({
          projectId: node.projectId, fromId: node.id, toId: video.id, role: "prompt",
        });
        if (shot.dialogue.trim()) {
          const [audio] = await db.insert(schema.nodes).values({
            projectId: node.projectId, type: "audio",
            title: `旁白 ${order}`.slice(0, 80), prompt: shot.dialogue,
            x: x + 380, y, w: 320, settings: DEFAULT_SETTINGS,
          }).returning();
          if (audio) {
            await db.insert(schema.edges).values({
              projectId: node.projectId, fromId: audio.id, toId: video.id, role: "soundtrack",
            });
          }
        }
      }
      await touchProject(ctx, node.projectId);
      ctx.invalidateQueries();
      return { created, message: `已拆出 ${created} 个镜头，逐个生成或点「运行整链」` };
    },
  }),

  createTemplate: defineAction({
    description: "在画布指定位置载入一套预置工作流模板（首尾帧/角色一致性/分镜/产品展示）。",
    request: z.object({
      projectId: z.number().int(),
      template: z.enum(["first_last", "character", "storyboard", "product"]),
      x: z.number(), y: z.number(),
    }),
    response: z.object({ nodeIds: z.array(z.number()), message: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const mk = async (
        type: z.infer<typeof nodeType>, title: string, dx: number, dy: number,
        extra: { content?: string; prompt?: string } = {},
      ) => {
        const [row] = await db.insert(schema.nodes).values({
          projectId: args.projectId, type, title,
          x: args.x + dx, y: args.y + dy, w: type === "text" ? 300 : 320,
          content: extra.content ?? "", prompt: extra.prompt ?? "",
          settings: DEFAULT_SETTINGS,
        }).returning();
        if (!row) throw new Error("模板创建失败");
        return row;
      };
      const link = async (fromId: number, toId: number, role: EdgeRole) => {
        await db.insert(schema.edges).values({
          projectId: args.projectId, fromId, toId, role,
        });
      };
      const ids: number[] = [];
      if (args.template === "first_last") {
        const idea = await mk("text", "创意", 0, 140, { content: "写下这一镜想发生什么：一句话说清主体、场景和变化。" });
        const first = await mk("image", "首帧", 400, 0, { prompt: "镜头的第一帧画面：主体、场景、构图、光影" });
        const last = await mk("image", "尾帧", 400, 360, { prompt: "镜头的最后一帧画面：与首帧同一主体和场景，呈现变化后的状态" });
        const video = await mk("video", "镜头", 820, 160, { prompt: "描述从首帧到尾帧之间发生的动作与镜头运动" });
        const audio = await mk("audio", "旁白", 820, 540, { prompt: "写下这一镜的旁白文案" });
        await link(idea.id, first.id, "prompt");
        await link(idea.id, last.id, "prompt");
        await link(first.id, video.id, "first_frame");
        await link(last.id, video.id, "last_frame");
        await link(audio.id, video.id, "soundtrack");
        ids.push(idea.id, first.id, last.id, video.id, audio.id);
      } else if (args.template === "character") {
        const sheet = await mk("text", "角色设定", 0, 120, {
          content: "姓名/身份：\n外貌：年龄、发型、面部特征\n服装：\n性格与标志性动作：\n（后续每个镜头都连这个节点，保持人物一致）",
        });
        const ref = await mk("image", "角色参考图", 400, 80, {
          prompt: "角色定妆照：正面半身，面部清晰，服装完整，纯色背景，写实摄影",
        });
        const video = await mk("video", "镜头 1", 820, 80, { prompt: "角色在场景中的动作与镜头运动" });
        await link(sheet.id, ref.id, "character");
        await link(ref.id, video.id, "character");
        await link(sheet.id, video.id, "character");
        ids.push(sheet.id, ref.id, video.id);
      } else if (args.template === "storyboard") {
        const script = await mk("text", "脚本", 0, 200, {
          content: "在这里写完整脚本或故事梗概，然后选中这个节点点「拆成分镜」，自动生成一排镜头节点。",
        });
        ids.push(script.id);
      } else {
        const points = await mk("text", "产品卖点", 0, 120, {
          content: "产品：\n核心卖点 1：\n核心卖点 2：\n使用场景：",
        });
        const hero = await mk("image", "产品主图", 400, 60, {
          prompt: "产品英雄镜头：主体居中，干净背景，柔和棚拍光，质感细节清晰",
        });
        const video = await mk("video", "产品展示镜头", 820, 60, {
          prompt: "镜头环绕产品缓慢推进，光影流动，突出质感与卖点细节",
        });
        const audio = await mk("audio", "口播", 820, 440, { prompt: "写下口播文案，一句话一个卖点" });
        await link(points.id, hero.id, "prompt");
        await link(hero.id, video.id, "first_frame");
        await link(points.id, video.id, "prompt");
        await link(audio.id, video.id, "soundtrack");
        ids.push(points.id, hero.id, video.id, audio.id);
      }
      await touchProject(ctx, args.projectId);
      ctx.invalidateQueries();
      return { nodeIds: ids, message: "模板已载入，改掉占位文字后逐个生成或运行整链" };
    },
  }),

generateNode: defineAction({
description: "按节点类型生成内容并把结果存为新版本：上游连线按角色（提示词/首帧/尾帧/角色/风格/音轨）作为输入，参考图会先解析画面再喂给生成；count 可一次生成多个版本。",
request: z.object({
nodeId: z.number().int(),
count: z.number().int().min(1).max(4).default(1),
force: z.boolean().default(false),
references: z.array(z.object({
role: edgeRole, title: z.string().max(80),
dataBase64: z.string().min(1).max(4_000_000),
mimeType: z.enum(["image/jpeg", "image/png"]),
})).max(4).optional(),
}),
response: z.object({ status: nodeStatus, message: z.string()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const [node] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, args.nodeId));
if (!node) throw new Error("节点不存在");
if (node.status === "running") return { status: "running" as const, message: "这个节点正在生成中"};
let settings = parseSettings(node.settings);
if (settings.kind === "note") return { status: "idle" as const, message: "便签不参与生成"};
if (settings.bypass === "1") {
return { status: "idle" as const, message: "节点已旁路（bypass），取消旁路后再生成"};
}

// 上游输入：按连线角色分组，跳过被旁路的上游节点
const inEdges = await db.select().from(schema.edges).where(eq(schema.edges.toId, node.id));
const upstreamIds = inEdges.map((e) => e.fromId);
const upstreamNodes = upstreamIds.length
? await db.select().from(schema.nodes).where(inArray(schema.nodes.id, upstreamIds))
: [];
const upstream = inEdges
.map((e) => ({ edge: e, node: upstreamNodes.find((n) => n.id === e.fromId)}))
.filter((u): u is { edge: typeof inEdges[number]; node: NodeRow} =>
!!u.node && parseSettings(u.node.settings).bypass!== "1");

if (settings.seedLocked === "1" && !settings.seed) {
  const lockedSeed = String(100000 + Math.floor(Math.random() * 900000));
  settings = { ...settings, seed: lockedSeed };
  await db.update(schema.nodes).set({ settings: JSON.stringify(settings), updatedAt: new Date() })
    .where(eq(schema.nodes.id, node.id));
  node.settings = JSON.stringify(settings);
}
const fingerprint = inputFingerprint(node, upstream.map((u) => ({ role: u.edge.role, node: u.node })));
const hasCurrentResult = node.type === "text" ? !!node.content.trim() : !!node.blobKey;
if (!args.force && args.count === 1 && node.status === "done" && hasCurrentResult
  && settings.inputFingerprint === fingerprint) {
  return { status: "done" as const, message: "输入指纹未变化，已使用缓存结果（点「再生成一版」可强制重跑）" };
}
const generationSettings = JSON.stringify({
  ...settings,
  inputFingerprint: fingerprint,
  prompt: node.prompt,
  upstream: upstream.map((u) => `${ROLE_LABEL[u.edge.role]}:${u.node.title}#${parseSettings(u.node.settings).activeTakeId || "当前"}`).join("；"),
  generatedAt: new Date().toISOString(),
});

const textInputs = upstream
.filter((u) => u.node.type === "text" || u.edge.role === "prompt")
.map((u) => {
const text = (u.node.type === "text"? u.node.content: u.node.prompt).trim();
return text? `${text}`: "";
})
.filter(Boolean);
const mediaInputs = upstream.filter((u) =>
u.node.type!== "text" && u.edge.role!== "prompt" && u.edge.role!== "soundtrack");
const soundtrack = upstream.find((u) => u.edge.role === "soundtrack");

const aspect = settings.aspect || "16:9";
const duration = settings.duration || "5";
const style = settings.style || "";
const camera = settings.camera || "";
const negative = settings.negative || "";
const seed = settings.seed || "";

// 参考图解析：把上游首帧/尾帧/角色/风格图的真实画面解析成精确描述
let referenceBrief = "";
const refs = (args.references?? []).slice(0, 4);
if (refs.length > 0 && node.type!== "audio") {
try {
const out = await ctx.inference.complete(
`依次描述这 ${refs.length} 张参考图（顺序与图片一致：${refs.map((r) => `${ROLE_LABEL[r.role]}「${r.title}」`).join("、")}）。每张用一段中文精确描述：主体外观与服装、场景、构图与机位、光线与色调、关键细节。描述要足够具体，让另一个生成模型能复现同一主体、同一场景与同一构图。`,
{
schema: z.object({ descriptions: z.array(z.string())}),
images: refs.map((r) => ({
dataBase64: r.dataBase64, mimeType: r.mimeType, caption: `${ROLE_LABEL[r.role]}：${r.title}`,
})),
},
);
referenceBrief = refs.map((r, i) => {
const desc = out.descriptions[i]?? "";
const instruction = r.role === "first_frame"
? "视频必须以这一帧的构图、主体与场景作为开场画面，从这里开始运动"
: r.role === "last_frame"
? "视频必须运动并收束到这一帧的构图、主体与场景状态"
: r.role === "character"
? "主体的人物长相、发型与服装必须与这张角色参考保持一致"
: r.role === "style"
? "整体画风、色调与光影必须与这张风格参考保持一致"
: "画面元素需参考这张图";
return `${desc}（${instruction}）`;
}).join("\n");
} catch {
referenceBrief = refs
.map(() => `（参考图解析失败，按标题与提示词理解）`)
.join("\n");
}
} else if (mediaInputs.length > 0 && node.type!== "audio") {
referenceBrief = mediaInputs
.map((u) => `${u.node.prompt || "（上游媒体节点，未附画面）"}`)
.join("\n");
}

const brief = [
...textInputs,
node.prompt.trim()? `${node.prompt.trim()}`: "",
referenceBrief,
style? `${style}`: "",
camera? `${camera}`: "",
negative? `${negative}`: "",
seed? `${seed}（同一种子尽量复现相近结果）`: "",
soundtrack? `已连接音频节点「${soundtrack.node.title}」，画面节奏与旁白配合`: "",
].filter(Boolean).join("\n");

const fail = async (message: string, jobId?: number) => {
if (jobId) {
await db.update(schema.jobs).set({ status: "error", error: message, updatedAt: new Date()})
.where(eq(schema.jobs.id, jobId));
}
await db.update(schema.nodes).set({ status: "error", error: message, updatedAt: new Date()})
.where(eq(schema.nodes.id, node.id));
ctx.invalidateQueries();
return { status: "error" as const, message};
};

try {
if (node.type === "text") {
const seedText = node.content.trim() || node.prompt.trim() || textInputs.join("\n");
if (!seedText) return fail("先在节点里写一句想法或提示词，再生成扩写");
await archiveCurrent(ctx, node);
const [job] = await db.insert(schema.jobs).values({
nodeId: node.id, projectId: node.projectId, kind: node.type, status: "running", settings: generationSettings,
}).returning();
await db.update(schema.nodes).set({ status: "running", error: null, updatedAt: new Date()})
.where(eq(schema.nodes.id, node.id));
ctx.invalidateQueries();
let last = "";
let lastTakeId: number | undefined;
for (let i = 0; i < args.count; i++) {
const out = await ctx.inference.complete(
`把下面这段视频创意扩写成一段可直接用于 AI 视频生成的中文提示词：写清主体、场景、动作、镜头运动、光影与氛围，150 字以内，不要分点，不要解释。${args.count > 1? `这是第 ${i + 1} 个版本，与其他版本在构图或镜头上有明显区别。`: ""}\n\n创意：${seedText}${style? `\n风格要求：${style}`: ""}`,
{ schema: z.object({ prompt: z.string()})},
);
last = out.prompt;
const [fresh] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, node.id));
if (fresh) lastTakeId = await recordTake(ctx, fresh, { content: out.prompt, prompt: seedText, settings: generationSettings });
}
await db.update(schema.nodes).set({
content: last, status: "done", error: null, updatedAt: new Date(),
settings: withSettings(node.settings, {
  inputFingerprint: fingerprint,
  ...(lastTakeId ? { activeTakeId: String(lastTakeId) } : {}),
}),
}).where(eq(schema.nodes.id, node.id));
if (job) await db.update(schema.jobs).set({ status: "done", updatedAt: new Date()})
.where(eq(schema.jobs.id, job.id));
ctx.invalidateQueries();
return { status: "done" as const, message: args.count > 1? `已生成 ${args.count} 个文本版本`: "文本已扩写"};
}

if (!brief) return fail("先填写提示词，或从上游节点连线进来");

if (node.type === "image") {
await archiveCurrent(ctx, node);
const [job] = await db.insert(schema.jobs).values({
nodeId: node.id, projectId: node.projectId, kind: node.type, status: "running", settings: generationSettings,
}).returning();
await db.update(schema.nodes).set({ status: "running", error: null, updatedAt: new Date()})
.where(eq(schema.nodes.id, node.id));
ctx.invalidateQueries();
const orientation = aspect === "9:16"? "portrait": aspect === "1:1"? "square": "landscape";
let lastKey = "", lastType = "";
let lastImageTakeId: number | undefined;
for (let i = 0; i < args.count; i++) {
const media = await ctx.tool.generate_media(
`${brief}${args.count > 1? `\n（第 ${i + 1} 个版本，构图或机位与其他版本明显不同）`: ""}\n电影感画面，构图完整，不要文字、不要水印。`,
{ orientation},
);
lastKey = media.blobKey;
lastType = media.contentType;
const [fresh] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, node.id));
if (fresh) {
lastImageTakeId = await recordTake(ctx, fresh, {
blobKey: media.blobKey, contentType: media.contentType, prompt: brief, settings: generationSettings,
});
}
}
await db.update(schema.nodes).set({
blobKey: lastKey, contentType: lastType, status: "done", error: null,
updatedAt: new Date(),
settings: withSettings(node.settings, {
  inputFingerprint: fingerprint,
  ...(lastImageTakeId ? { activeTakeId: String(lastImageTakeId) } : {}),
}),
}).where(eq(schema.nodes.id, node.id));
if (job) await db.update(schema.jobs).set({ status: "done", updatedAt: new Date()})
.where(eq(schema.jobs.id, job.id));
ctx.invalidateQueries();
return { status: "done" as const, message: args.count > 1? `已生成 ${args.count} 个图片版本，在版本历史里对比挑选`: "图片已生成"};
}

// video / audio：派后台生成任务（适配器），完成后经 saveGenerationResult 回写
await archiveCurrent(ctx, node);
const jobs: number[] = [];
for (let i = 0; i < args.count; i++) {
const [job] = await db.insert(schema.jobs).values({
nodeId: node.id, projectId: node.projectId, kind: node.type, status: "running", settings: generationSettings,
}).returning();
if (job) jobs.push(job.id);
}
await db.update(schema.nodes).set({
  status: "running", error: null, updatedAt: new Date(),
  settings: withSettings(node.settings, { pendingFingerprint: fingerprint }),
}).where(eq(schema.nodes.id, node.id));
ctx.invalidateQueries();

let spawnedCount = 0;
let lastError = "";
for (let i = 0; i < jobs.length; i++) {
const jobId = jobs[i]!;
const variation = args.count > 1
? `这是同一镜头的第 ${i + 1} 个版本（共 ${args.count} 个），与其他版本在机位或动作节奏上有区别，但主体与场景保持一致。`
: "";
const spawned = await ctx.jobs.enqueueMedia({
kind: node.type === "video" ? "video" : "audio",
nodeId: node.id, jobId, title: node.title,
brief, prompt: node.prompt, aspect,
durationSeconds: Number(duration) || 5, style, variation,
});
if (spawned.ok) spawnedCount++;
else {
lastError = spawned.error;
await db.update(schema.jobs).set({
status: "error", error: `生成任务派发失败：${spawned.error}`, updatedAt: new Date(),
}).where(eq(schema.jobs.id, jobId));
}
}
if (spawnedCount === 0) return fail(`生成任务派发失败：${lastError}`);
return {
status: "running" as const,
message: node.type === "video"
? `视频生成中（${spawnedCount} 个版本），完成后会自动出现在节点上`
: `配音生成中（${spawnedCount} 个版本），完成后会自动出现在节点上`,
};
} catch (e) {
return fail(e instanceof Error? e.message: "生成失败，请重试");
}
},
}),

  pasteSubgraph: defineAction({
    description: "把复制的子图粘贴到画布指定位置，保留子图内部连线与分组。",
    request: z.object({
      projectId: z.number().int(), snapshot,
      offsetX: z.number().default(60), offsetY: z.number().default(60),
    }),
    response: z.object({ nodeIds: z.array(z.number()) }),
    async handler(ctx, args) {
      const nodeIds = await insertSnapshotCopy(ctx, args.projectId, args.snapshot, args.offsetX, args.offsetY);
      ctx.invalidateQueries();
      return { nodeIds };
    },
  }),

  splitNode: defineAction({
    description: "把一个视频镜头在指定秒数处分割成前后两个相邻镜头（共享同一源媒体，各自保留入出点）。",
    request: z.object({
      nodeId: z.number().int(),
      atSeconds: z.number().min(0.2).max(3600),
      durationSeconds: z.number().min(0.4).max(3600),
    }),
    response: z.object({ node: nodeOut }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [node] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, args.nodeId));
      if (!node || node.type !== "video") throw new Error("只能分割视频镜头");
      const st = parseSettings(node.settings);
      const trimStart = Number(st.trimStart) || 0;
      const trimEnd = Number(st.trimEnd) || args.durationSeconds;
      const at = Math.min(trimEnd - 0.2, Math.max(trimStart + 0.2, args.atSeconds));
      const siblings = await db.select().from(schema.nodes)
        .where(eq(schema.nodes.projectId, node.projectId));
      for (const sib of siblings) {
        if (sib.id !== node.id && (sib.shotOrder ?? -1) > (node.shotOrder ?? -1)) {
          await db.update(schema.nodes).set({ shotOrder: (sib.shotOrder ?? 0) + 1 })
            .where(eq(schema.nodes.id, sib.id));
        }
      }
      await db.update(schema.nodes).set({
        settings: withSettings(node.settings, { trimEnd: String(at) }),
        updatedAt: new Date(),
      }).where(eq(schema.nodes.id, node.id));
      const [row] = await db.insert(schema.nodes).values({
        projectId: node.projectId, type: "video",
        title: `${node.title}（后段）`.slice(0, 80),
        content: node.content, prompt: node.prompt,
        x: node.x + node.w + 60, y: node.y, w: node.w,
        status: node.blobKey ? "done" : "idle",
        blobKey: node.blobKey, contentType: node.contentType,
        settings: withSettings(node.settings, {
          trimStart: String(at), trimEnd: String(trimEnd), subtitle: "",
        }),
        shotOrder: (node.shotOrder ?? 0) + 1,
      }).returning();
      if (!row) throw new Error("分割镜头失败");
      await touchProject(ctx, node.projectId);
      ctx.invalidateQueries();
      return { node: await nodeToOut(ctx, row) };
    },
  }),

  cancelJob: defineAction({
    description: "取消一个正在运行的生成任务；已完成的版本保留，后台迟到回写会被忽略。",
    request: z.object({ jobId: z.number().int() }),
    response: z.object({ ok: z.boolean(), message: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, args.jobId));
      if (!job) throw new Error("任务不存在");
      if (job.status !== "running") return { ok: true, message: "任务已经结束，无需取消" };
      await db.update(schema.jobs).set({
        status: "cancelled", error: "用户取消（已完成版本保留）", updatedAt: new Date(),
      }).where(eq(schema.jobs.id, job.id));
      const [node] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, job.nodeId));
      if (node) {
        const jobs = await db.select().from(schema.jobs).where(eq(schema.jobs.nodeId, node.id));
        if (!jobs.some((j) => j.status === "running")) {
          await db.update(schema.nodes).set({
            status: node.blobKey || node.content.trim() ? "done" : "idle",
            error: null, updatedAt: new Date(),
            settings: withSettings(node.settings, { pendingFingerprint: "" }),
          }).where(eq(schema.nodes.id, node.id));
        }
      }
      ctx.invalidateQueries();
      return { ok: true, message: "已取消，已完成的版本保留" };
    },
  }),

  clearFinishedJobs: defineAction({
    description: "清空当前项目已结束（完成/失败/取消）的生成队列记录。",
    request: z.object({ projectId: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const jobs = await db.select().from(schema.jobs).where(eq(schema.jobs.projectId, args.projectId));
      const ids = jobs.filter((j) => j.status !== "running").map((j) => j.id);
      if (ids.length) await db.delete(schema.jobs).where(inArray(schema.jobs.id, ids));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  listAssets: defineAction({
    description: "列出跨项目资产库（角色/风格/场景/产品/声音/参考，含资产包信息）。",
    request: z.object({}),
    response: z.object({
      assets: z.array(z.object({
        id: z.number(), title: z.string(), kind: z.string(), type: nodeType,
        content: z.string(), prompt: z.string(), mediaUrl: z.string().nullable(),
        contentType: z.string().nullable(), blobKey: z.string().nullable(), settings: z.string(), tags: z.string(),
        updatedAt: z.string(),
      })),
    }),
    async handler(ctx) {
      const rows = await ctx.db<typeof schema>().select().from(schema.assets)
        .orderBy(desc(schema.assets.updatedAt));
      return {
        assets: await Promise.all(rows.map(async (a) => ({
          id: a.id, title: a.title, kind: a.kind, type: a.type,
          content: a.content, prompt: a.prompt,
          mediaUrl: a.blobKey ? await ctx.blobs.getUrl(a.blobKey).catch(() => null) : null,
          contentType: a.contentType, blobKey: a.blobKey, settings: a.settings, tags: a.tags,
          updatedAt: a.updatedAt.toISOString(),
        }))),
      };
    },
  }),

  saveNodeAsAsset: defineAction({
    description: "把一个节点保存进跨项目资产库（角色/风格/场景/产品/声音/参考）。",
    request: z.object({
      nodeId: z.number().int(),
      kind: z.enum(["character", "style", "scene", "product", "voice", "reference"]).default("reference"),
      title: z.string().trim().min(1).max(80).optional(),
      tags: z.string().max(200).default(""),
      keep: z.string().max(1000).default(""),
      variable: z.string().max(1000).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [node] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, args.nodeId));
      if (!node) throw new Error("节点不存在");
      const [row] = await db.insert(schema.assets).values({
        title: args.title || node.title, kind: args.kind, type: node.type,
        content: node.content, prompt: node.prompt,
        blobKey: node.blobKey, contentType: node.contentType,
        settings: withSettings(node.settings, { keep: args.keep, variable: args.variable }),
        tags: args.tags,
      }).returning();
      if (!row) throw new Error("保存资产失败");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  saveSelectionAsAssetPack: defineAction({
    description: "把选中的多个节点保存为一个主体/角色资产包（多参考图与说明一起跨项目复用）。",
    request: z.object({
      nodeIds: z.array(z.number().int()).min(1).max(30),
      title: z.string().trim().min(1).max(80),
      kind: z.enum(["character", "style", "scene", "product", "voice", "reference"]).default("character"),
      keep: z.string().max(1000).default(""),
      variable: z.string().max(1000).default(""),
    }),
    response: z.object({ packId: z.string(), count: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const ns = await db.select().from(schema.nodes).where(inArray(schema.nodes.id, args.nodeIds));
      if (!ns.length) throw new Error("没有可保存的节点");
      const packId = `pack-${Date.now()}`;
      for (const node of ns) {
        await db.insert(schema.assets).values({
          title: node.title, kind: args.kind, type: node.type,
          content: node.content, prompt: node.prompt,
          blobKey: node.blobKey, contentType: node.contentType,
          settings: withSettings(node.settings, {
            packId, packTitle: args.title, keep: args.keep, variable: args.variable,
          }),
          tags: args.title,
        });
      }
      ctx.invalidateQueries();
      return { packId, count: ns.length };
    },
  }),

  updateAsset: defineAction({
    description: "更新资产的名称、类型、标签与保留/可变说明。",
    request: z.object({
      assetId: z.number().int(),
      title: z.string().trim().min(1).max(80).optional(),
      kind: z.enum(["character", "style", "scene", "product", "voice", "reference"]).optional(),
      tags: z.string().max(200).optional(),
      keep: z.string().max(1000).optional(),
      variable: z.string().max(1000).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [asset] = await db.select().from(schema.assets).where(eq(schema.assets.id, args.assetId));
      if (!asset) throw new Error("资产不存在");
      await db.update(schema.assets).set({
        title: args.title ?? asset.title,
        kind: args.kind ?? asset.kind,
        tags: args.tags ?? asset.tags,
        settings: withSettings(asset.settings, {
          ...(args.keep !== undefined ? { keep: args.keep } : {}),
          ...(args.variable !== undefined ? { variable: args.variable } : {}),
        }),
        updatedAt: new Date(),
      }).where(eq(schema.assets.id, args.assetId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteAsset: defineAction({
    description: "从资产库删除一个资产（画布节点不受影响）。",
    request: z.object({ assetId: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [asset] = await db.select().from(schema.assets).where(eq(schema.assets.id, args.assetId));
      await db.delete(schema.assets).where(eq(schema.assets.id, args.assetId));
      if (asset) await maybeDeleteBlob(ctx, asset.blobKey);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  insertAsset: defineAction({
    description: "把资产库中的资产插入当前画布，可选直接连到目标节点并按资产类型定连线角色。",
    request: z.object({
      assetId: z.number().int(), projectId: z.number().int(),
      x: z.number(), y: z.number(),
      targetNodeId: z.number().int().optional(),
    }),
    response: z.object({ node: nodeOut }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [asset] = await db.select().from(schema.assets).where(eq(schema.assets.id, args.assetId));
      if (!asset) throw new Error("资产不存在");
      const [row] = await db.insert(schema.nodes).values({
        projectId: args.projectId, type: asset.type, title: asset.title,
        content: asset.content, prompt: asset.prompt,
        x: args.x, y: args.y, w: asset.type === "text" ? 300 : 320,
        status: asset.blobKey || asset.content ? "done" : "idle",
        blobKey: asset.blobKey, contentType: asset.contentType,
        settings: withSettings(asset.settings, { assetId: String(asset.id), assetKind: asset.kind }),
      }).returning();
      if (!row) throw new Error("插入资产失败");
      if (args.targetNodeId && args.targetNodeId !== row.id) {
        const role: EdgeRole = asset.kind === "character" ? "character"
          : asset.kind === "style" || asset.kind === "scene" ? "style"
          : asset.type === "audio" ? "soundtrack"
          : asset.type === "text" ? "prompt" : "reference";
        await db.insert(schema.edges).values({
          projectId: args.projectId, fromId: row.id, toId: args.targetNodeId, role,
        });
      }
      await touchProject(ctx, args.projectId);
      ctx.invalidateQueries();
      return { node: await nodeToOut(ctx, row) };
    },
  }),

  insertAssetPack: defineAction({
    description: "把一整个资产包插入画布并编组，可选全部连到目标节点。",
    request: z.object({
      packId: z.string().min(1).max(80), projectId: z.number().int(),
      x: z.number(), y: z.number(),
      targetNodeId: z.number().int().optional(),
    }),
    response: z.object({ nodeIds: z.array(z.number()) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.assets).orderBy(asc(schema.assets.id));
      const pack = rows.filter((a) => parseSettings(a.settings).packId === args.packId);
      if (!pack.length) throw new Error("资产包不存在");
      const nodeIds: number[] = [];
      for (let i = 0; i < pack.length; i++) {
        const asset = pack[i]!;
        const [row] = await db.insert(schema.nodes).values({
          projectId: args.projectId, type: asset.type, title: asset.title,
          content: asset.content, prompt: asset.prompt,
          x: args.x + (i % 2) * 380, y: args.y + Math.floor(i / 2) * 360,
          w: asset.type === "text" ? 300 : 320,
          status: asset.blobKey || asset.content ? "done" : "idle",
          blobKey: asset.blobKey, contentType: asset.contentType,
          settings: withSettings(asset.settings, { assetId: String(asset.id), assetKind: asset.kind }),
        }).returning();
        if (!row) continue;
        nodeIds.push(row.id);
        if (args.targetNodeId) {
          const role: EdgeRole = asset.kind === "character" ? "character"
            : asset.kind === "style" || asset.kind === "scene" ? "style"
            : asset.type === "audio" ? "soundtrack"
            : asset.type === "text" ? "prompt" : "reference";
          await db.insert(schema.edges).values({
            projectId: args.projectId, fromId: row.id, toId: args.targetNodeId, role,
          });
        }
      }
      const packTitle = parseSettings(pack[0]!.settings).packTitle || "资产包";
      await db.insert(schema.groups).values({
        projectId: args.projectId, title: packTitle,
        x: args.x - 36, y: args.y - 64,
        w: Math.min(2, pack.length) * 380 + 72,
        h: Math.ceil(pack.length / 2) * 360 + 100,
        color: "#f472b6",
      });
      await touchProject(ctx, args.projectId);
      ctx.invalidateQueries();
      return { nodeIds };
    },
  }),

  listCheckpoints: defineAction({
    description: "列出当前项目的命名检查点。",
    request: z.object({ projectId: z.number().int() }),
    response: z.object({
      checkpoints: z.array(z.object({
        id: z.number(), title: z.string(), nodeCount: z.number(), createdAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const rows = await ctx.db<typeof schema>().select().from(schema.checkpoints)
        .where(eq(schema.checkpoints.projectId, args.projectId))
        .orderBy(desc(schema.checkpoints.id));
      return {
        checkpoints: rows.map((c) => {
          let nodeCount = 0;
          try { nodeCount = (JSON.parse(c.snapshot) as SnapshotData).nodes.length; } catch { /* ignore */ }
          return { id: c.id, title: c.title, nodeCount, createdAt: c.createdAt.toISOString() };
        }),
      };
    },
  }),

  exportPackageData: defineAction({
    description: "导出整包工程所需的资产与真实检查点快照（不改变任何数据）。",
    request: z.object({ projectId: z.number().int() }),
    response: z.object({
      assets: z.array(z.object({
        title: z.string(), kind: z.string(), type: nodeType,
        content: z.string(), prompt: z.string(),
        blobKey: z.string().nullable(), contentType: z.string().nullable(),
        settings: z.string(), tags: z.string(),
      })),
      checkpoints: z.array(z.object({ title: z.string(), snapshot })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [assetRows, checkpointRows] = await Promise.all([
        db.select().from(schema.assets).orderBy(desc(schema.assets.updatedAt)),
        db.select().from(schema.checkpoints)
          .where(eq(schema.checkpoints.projectId, args.projectId))
          .orderBy(desc(schema.checkpoints.id)),
      ]);
      return {
        assets: assetRows.map((a) => ({
          title: a.title, kind: a.kind, type: a.type, content: a.content, prompt: a.prompt,
          blobKey: a.blobKey, contentType: a.contentType, settings: a.settings, tags: a.tags,
        })),
        checkpoints: checkpointRows.flatMap((c) => {
          const parsed = snapshot.safeParse(JSON.parse(c.snapshot));
          return parsed.success ? [{ title: c.title, snapshot: parsed.data }] : [];
        }),
      };
    },
  }),

  forkTake: defineAction({
    description: "把某个历史 take 拆成独立节点（分叉探索，不改变原节点的 Active take）。",
    request: z.object({
      takeId: z.number().int(), x: z.number(), y: z.number(),
    }),
    response: z.object({ node: nodeOut }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [take] = await db.select().from(schema.takes).where(eq(schema.takes.id, args.takeId));
      if (!take) throw new Error("版本不存在");
      const [source] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, take.nodeId));
      if (!source) throw new Error("源节点不存在");
      const settings = parseSettings(take.settings || source.settings);
      delete settings.activeTakeId;
      delete settings.inputFingerprint;
      delete settings.pendingFingerprint;
      const [row] = await db.insert(schema.nodes).values({
        projectId: source.projectId, type: source.type,
        title: `${source.title} · ${take.label} 分叉`.slice(0, 80),
        content: source.type === "text" ? take.content : source.content,
        prompt: take.prompt || source.prompt,
        x: Math.round(args.x), y: Math.round(args.y), w: source.w,
        status: take.blobKey || take.content ? "done" : "idle", error: null,
        blobKey: take.blobKey, contentType: take.contentType,
        settings: JSON.stringify(settings),
        shotOrder: null,
      }).returning();
      if (!row) throw new Error("拆分版本失败");
      const forkTakeId = await recordTake(ctx, row, {
        content: take.content, blobKey: take.blobKey, contentType: take.contentType,
        prompt: take.prompt, source: "fork", settings: row.settings,
      });
      if (forkTakeId) {
        await db.update(schema.nodes).set({
          settings: withSettings(row.settings, { activeTakeId: String(forkTakeId) }),
        }).where(eq(schema.nodes.id, row.id));
        row.settings = withSettings(row.settings, { activeTakeId: String(forkTakeId) });
      }
      await touchProject(ctx, source.projectId);
      ctx.invalidateQueries();
      return { node: await nodeToOut(ctx, row) };
    },
  }),

  createCheckpoint: defineAction({
    description: "为当前画布保存一个命名检查点，之后可整图恢复。",
    request: z.object({
      projectId: z.number().int(), title: z.string().trim().min(1).max(80), snapshot,
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const [row] = await ctx.db<typeof schema>().insert(schema.checkpoints).values({
        projectId: args.projectId, title: args.title, snapshot: JSON.stringify(args.snapshot),
      }).returning();
      if (!row) throw new Error("保存检查点失败");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  restoreCheckpoint: defineAction({
    description: "恢复一个命名检查点到当前项目（恢复前建议先存一个新检查点）。",
    request: z.object({ checkpointId: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [cp] = await db.select().from(schema.checkpoints).where(eq(schema.checkpoints.id, args.checkpointId));
      if (!cp) throw new Error("检查点不存在");
      const snap = snapshot.parse(JSON.parse(cp.snapshot));
      await applySnapshot(ctx, cp.projectId, snap);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteCheckpoint: defineAction({
    description: "删除一个命名检查点。",
    request: z.object({ checkpointId: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await ctx.db<typeof schema>().delete(schema.checkpoints)
        .where(eq(schema.checkpoints.id, args.checkpointId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  listWorkflowTemplates: defineAction({
    description: "列出用户自有工作流/子图模板。",
    request: z.object({}),
    response: z.object({
      templates: z.array(z.object({
        id: z.number(), title: z.string(), description: z.string(),
        nodeCount: z.number(), updatedAt: z.string(),
      })),
    }),
    async handler(ctx) {
      const rows = await ctx.db<typeof schema>().select().from(schema.workflowTemplates)
        .orderBy(desc(schema.workflowTemplates.updatedAt));
      return {
        templates: rows.map((t) => {
          let nodeCount = 0;
          try { nodeCount = (JSON.parse(t.snapshot) as SnapshotData).nodes.length; } catch { /* ignore */ }
          return {
            id: t.id, title: t.title, description: t.description,
            nodeCount, updatedAt: t.updatedAt.toISOString(),
          };
        }),
      };
    },
  }),

  saveWorkflowTemplate: defineAction({
    description: "把当前画布或选中子图保存为自有模板，之后可插入任意项目。",
    request: z.object({
      title: z.string().trim().min(1).max(80),
      description: z.string().max(300).default(""),
      snapshot,
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const [row] = await ctx.db<typeof schema>().insert(schema.workflowTemplates).values({
        title: args.title, description: args.description, snapshot: JSON.stringify(args.snapshot),
      }).returning();
      if (!row) throw new Error("保存模板失败");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  applyWorkflowTemplate: defineAction({
    description: "把自有模板插入当前画布指定位置，保留内部连线与分组。",
    request: z.object({
      templateId: z.number().int(), projectId: z.number().int(),
      x: z.number(), y: z.number(),
    }),
    response: z.object({ nodeIds: z.array(z.number()) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [tpl] = await db.select().from(schema.workflowTemplates)
        .where(eq(schema.workflowTemplates.id, args.templateId));
      if (!tpl) throw new Error("模板不存在");
      const snap = snapshot.parse(JSON.parse(tpl.snapshot));
      const minX = snap.nodes.length ? Math.min(...snap.nodes.map((n) => n.x)) : 0;
      const minY = snap.nodes.length ? Math.min(...snap.nodes.map((n) => n.y)) : 0;
      const nodeIds = await insertSnapshotCopy(ctx, args.projectId, snap, args.x - minX, args.y - minY);
      ctx.invalidateQueries();
      return { nodeIds };
    },
  }),

  deleteWorkflowTemplate: defineAction({
    description: "删除一个自有工作流模板。",
    request: z.object({ templateId: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await ctx.db<typeof schema>().delete(schema.workflowTemplates)
        .where(eq(schema.workflowTemplates.id, args.templateId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveCoverFrame: defineAction({
    description: "把选定的封面帧图片存回画布为图片节点。",
    request: z.object({
      projectId: z.number().int(), title: z.string().trim().min(1).max(80),
      dataBase64: z.string().min(1), mimeType: z.enum(["image/jpeg", "image/png"]),
    }),
    response: z.object({ node: nodeOut }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const bytes = Uint8Array.from(atob(args.dataBase64), (c) => c.charCodeAt(0));
      if (bytes.byteLength > 20 * 1024 * 1024) throw new Error("封面图超过 20MB");
      const existing = await db.select().from(schema.nodes)
        .where(eq(schema.nodes.projectId, args.projectId));
      const key = `covers/${args.projectId}/${Date.now()}`;
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      const [row] = await db.insert(schema.nodes).values({
        projectId: args.projectId, type: "image", title: args.title,
        prompt: "成片封面帧", x: existing.length ? Math.max(...existing.map((n) => n.x + n.w)) + 80 : 60,
        y: existing.length ? Math.min(...existing.map((n) => n.y)) + 420 : 60,
        w: 360, status: "done", blobKey: key, contentType: args.mimeType,
        settings: withSettings(DEFAULT_SETTINGS, { cover: "1" }),
      }).returning();
      if (!row) throw new Error("保存封面失败");
      const takeId = await recordTake(ctx, row, {
        blobKey: key, contentType: args.mimeType, prompt: "成片封面帧", source: "cover", settings: row.settings,
      });
      if (takeId) {
        await db.update(schema.nodes).set({
          settings: withSettings(row.settings, { activeTakeId: String(takeId) }),
        }).where(eq(schema.nodes.id, row.id));
        row.settings = withSettings(row.settings, { activeTakeId: String(takeId) });
      }
      await touchProject(ctx, args.projectId);
      ctx.invalidateQueries();
      return { node: await nodeToOut(ctx, row) };
    },
  }),

  importPackage: defineAction({
    description: "导入整包工程：项目画布、资产库条目与检查点一起恢复。",
    request: z.object({
      title: z.string().trim().min(1).max(80), snapshot,
      assets: z.array(z.object({
        title: z.string().max(80), kind: z.string().max(30), type: nodeType,
        content: z.string().max(8000), prompt: z.string().max(4000),
        blobKey: z.string().max(300).nullable(), contentType: z.string().max(100).nullable(),
        settings: z.string().max(6000), tags: z.string().max(200),
      })).max(200).default([]),
      checkpoints: z.array(z.object({
        title: z.string().max(80), snapshot,
      })).max(50).default([]),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [project] = await db.insert(schema.projects).values({ title: args.title }).returning();
      if (!project) throw new Error("导入整包失败");
      await insertSnapshotCopy(ctx, project.id, args.snapshot, 0, 0);
      const kinds = ["character", "style", "scene", "product", "voice", "reference"] as const;
      for (const a of args.assets) {
        await db.insert(schema.assets).values({
          title: a.title,
          kind: (kinds as readonly string[]).includes(a.kind) ? a.kind as typeof kinds[number] : "reference",
          type: a.type, content: a.content, prompt: a.prompt,
          blobKey: a.blobKey, contentType: a.contentType,
          settings: a.settings, tags: a.tags,
        });
      }
      for (const c of args.checkpoints) {
        await db.insert(schema.checkpoints).values({
          projectId: project.id, title: c.title, snapshot: JSON.stringify(c.snapshot),
        });
      }
      ctx.invalidateQueries();
      return { id: project.id };
    },
  }),

saveComposedFilm: defineAction({
description: "把合成好的成片视频存回画布：新建一个带「成片」标记的视频节点（不进镜头时间线），并从来源镜头与音轨连线进来。",
request: z.object({
projectId: z.number().int(),
title: z.string().trim().min(1).max(80),
dataBase64: z.string().min(1),
mimeType: z.enum(["video/mp4", "video/webm"]),
durationSeconds: z.number().min(0.5).max(3600),
aspect: z.enum(["16:9", "9:16", "1:1", "3:4", "4:5"]),
shotTitles: z.array(z.string().max(80)).max(50),
sourceNodeIds: z.array(z.number().int()).max(50).optional(),
soundtrackNodeId: z.number().int().nullable().optional(),
manifestHash: z.string().max(100).optional(),
manifest: z.string().max(20000).optional(),
}),
response: z.object({ node: nodeOut }),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const [project] = await db.select().from(schema.projects)
.where(eq(schema.projects.id, args.projectId));
if (!project) throw new Error("项目不存在");
const bytes = Uint8Array.from(atob(args.dataBase64), (c) => c.charCodeAt(0));
if (bytes.byteLength > 60 * 1024 * 1024) {
throw new Error("成片文件超过 60MB，无法存回画布，请直接下载保存");
}
const existing = await db.select().from(schema.nodes)
.where(eq(schema.nodes.projectId, args.projectId));
const x = existing.length
? Math.max(...existing.map((n) => n.x + n.w)) + 80
: 60;
const y = existing.length ? Math.min(...existing.map((n) => n.y)) : 60;
const key = `composed/${args.projectId}/${Date.now()}`;
await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
const summary = `成片合成（约 ${Math.round(args.durationSeconds)} 秒）：${args.shotTitles.join(" → ")}`;
const [row] = await db.insert(schema.nodes).values({
projectId: args.projectId, type: "video", title: args.title,
prompt: summary, x, y, w: 440,
status: "done", blobKey: key, contentType: args.mimeType,
settings: JSON.stringify({
aspect: args.aspect, duration: String(Math.round(args.durationSeconds)),
style: "", camera: "", negative: "", seed: "", bypass: "", composed: "1",
manifestHash: args.manifestHash ?? "", manifest: args.manifest ?? "",
}),
shotOrder: null,
}).returning();
if (!row) throw new Error("成片保存失败");
const composedTakeId = await recordTake(ctx, row, {
  blobKey: key, contentType: args.mimeType, prompt: summary, source: "compose", settings: row.settings,
});
if (composedTakeId) {
  await db.update(schema.nodes).set({
    settings: withSettings(row.settings, { activeTakeId: String(composedTakeId) }),
  }).where(eq(schema.nodes.id, row.id));
  row.settings = withSettings(row.settings, { activeTakeId: String(composedTakeId) });
}
const validIds = new Set(existing.map((n) => n.id));
for (const fromId of args.sourceNodeIds ?? []) {
if (!validIds.has(fromId)) continue;
await db.insert(schema.edges).values({
projectId: args.projectId, fromId, toId: row.id, role: "reference",
});
}
if (args.soundtrackNodeId && validIds.has(args.soundtrackNodeId)) {
await db.insert(schema.edges).values({
projectId: args.projectId, fromId: args.soundtrackNodeId, toId: row.id, role: "soundtrack",
});
}
await touchProject(ctx, args.projectId);
ctx.invalidateQueries();
return { node: await nodeToOut(ctx, row) };
},
}),

saveGenerationResult: defineAction({
description: "接收后台生成任务回写的视频/音频文件或失败原因，存到对应节点并记为新版本。",
request: z.object({
nodeId: z.number().int(),
jobId: z.number().int().optional(),
status: z.enum(["done", "error"]),
fileBase64: z.string().optional(),
mimeType: z.string().max(100).optional(),
error: z.string().max(500).optional(),
}),
response: z.object({ ok: z.boolean()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const [node] = await db.select().from(schema.nodes).where(eq(schema.nodes.id, args.nodeId));
if (!node) throw new Error("节点不存在");
const [job] = args.jobId
  ? await db.select().from(schema.jobs).where(eq(schema.jobs.id, args.jobId))
  : [];
if (job?.status === "cancelled") return { ok: true };
const jobSettings = job?.settings || node.settings;
const jobFingerprint = parseSettings(jobSettings).inputFingerprint
  || parseSettings(node.settings).pendingFingerprint || "";
if (args.status === "done" && args.fileBase64) {
const bytes = Uint8Array.from(atob(args.fileBase64), (c) => c.charCodeAt(0));
const mime = args.mimeType || (node.type === "video"? "video/mp4": "audio/mpeg");
const key = `nodes/${node.id}/gen-${Date.now()}-${args.jobId?? 0}`;
await ctx.blobs.put(key, bytes, { contentType: mime});
const takeId = await recordTake(ctx, node, { blobKey: key, contentType: mime, prompt: node.prompt, settings: jobSettings });
if (args.jobId) await db.update(schema.jobs)
.set({ status: "done", updatedAt: new Date()}).where(eq(schema.jobs.id, args.jobId));
const stillRunning = await db.select().from(schema.jobs)
.where(eq(schema.jobs.nodeId, node.id));
const pending = stillRunning.some((j) => j.status === "running");
await db.update(schema.nodes).set({
blobKey: key, contentType: mime,
status: pending? "running": "done", error: null, updatedAt: new Date(),
settings: withSettings(node.settings, {
  ...(jobFingerprint ? { inputFingerprint: jobFingerprint } : {}),
  pendingFingerprint: "",
  ...(takeId ? { activeTakeId: String(takeId) } : {}),
}),
}).where(eq(schema.nodes.id, node.id));
} else {
const message = args.error || "生成失败，请重试";
if (args.jobId) await db.update(schema.jobs)
.set({ status: "error", error: message, updatedAt: new Date()}).where(eq(schema.jobs.id, args.jobId));
const stillRunning = await db.select().from(schema.jobs)
.where(eq(schema.jobs.nodeId, node.id));
const pending = stillRunning.some((j) => j.status === "running");
await db.update(schema.nodes).set({
status: pending? "running": "error", error: pending? null: message,
updatedAt: new Date(),
}).where(eq(schema.nodes.id, node.id));
}
await touchProject(ctx, node.projectId);
ctx.invalidateQueries();
return { ok: true};
},
}),

} satisfies ActionsModule;
