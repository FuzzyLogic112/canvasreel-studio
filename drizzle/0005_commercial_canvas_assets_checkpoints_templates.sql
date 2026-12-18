ALTER TABLE takes ADD COLUMN settings TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE jobs ADD COLUMN settings TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
CREATE TABLE assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'reference',
  type TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL DEFAULT '',
  blob_key TEXT,
  content_type TEXT,
  settings TEXT NOT NULL DEFAULT '{}',
  tags TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE checkpoints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE workflow_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  snapshot TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
ALTER TABLE projects ADD COLUMN archived_at INTEGER;
--> statement-breakpoint
ALTER TABLE projects ADD COLUMN deleted_at INTEGER;
