import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

const now = () => new Date();

export const projects = sqliteTable("projects", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
  deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
});

export const nodes = sqliteTable("nodes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull(),
  type: text("type", { enum: ["text", "image", "video", "audio"] }).notNull(),
  title: text("title").notNull(),
  content: text("content").notNull().default(""),
  prompt: text("prompt").notNull().default(""),
  x: real("x").notNull().default(0),
  y: real("y").notNull().default(0),
  w: real("w").notNull().default(280),
  status: text("status", { enum: ["idle", "queued", "running", "done", "error"] }).notNull().default("idle"),
  error: text("error"),
  blobKey: text("blob_key"),
  contentType: text("content_type"),
  settings: text("settings").notNull().default("{}"),
  shotOrder: integer("shot_order"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
});

export const edgeRoles = [
  "prompt", "first_frame", "last_frame", "character", "style", "soundtrack", "reference",
] as const;

export const edges = sqliteTable("edges", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull(),
  fromId: integer("from_id").notNull(),
  toId: integer("to_id").notNull(),
  role: text("role", { enum: edgeRoles }).notNull().default("prompt"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
});

export const groups = sqliteTable("groups", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull(),
  title: text("title").notNull(),
  x: real("x").notNull().default(0),
  y: real("y").notNull().default(0),
  w: real("w").notNull().default(480),
  h: real("h").notNull().default(360),
  color: text("color").notNull().default("#f5b53f"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
});

export const takes = sqliteTable("takes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  nodeId: integer("node_id").notNull(),
  projectId: integer("project_id").notNull(),
  content: text("content").notNull().default(""),
  blobKey: text("blob_key"),
  contentType: text("content_type"),
  prompt: text("prompt").notNull().default(""),
  label: text("label").notNull().default(""),
  source: text("source").notNull().default("generate"),
  settings: text("settings").notNull().default("{}"),
  starred: integer("starred").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
});

export const jobs = sqliteTable("jobs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  nodeId: integer("node_id").notNull(),
  projectId: integer("project_id").notNull(),
  kind: text("kind").notNull(),
  settings: text("settings").notNull().default("{}"),
  status: text("status", { enum: ["running", "done", "error", "cancelled"] }).notNull().default("running"),
  error: text("error"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
});

export const assets = sqliteTable("assets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  kind: text("kind", { enum: ["character", "style", "scene", "product", "voice", "reference"] }).notNull().default("reference"),
  type: text("type", { enum: ["text", "image", "video", "audio"] }).notNull(),
  content: text("content").notNull().default(""),
  prompt: text("prompt").notNull().default(""),
  blobKey: text("blob_key"),
  contentType: text("content_type"),
  settings: text("settings").notNull().default("{}"),
  tags: text("tags").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
});

export const checkpoints = sqliteTable("checkpoints", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull(),
  title: text("title").notNull(),
  snapshot: text("snapshot").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
});

export const workflowTemplates = sqliteTable("workflow_templates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  snapshot: text("snapshot").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(now),
});
