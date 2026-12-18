ALTER TABLE edges ADD COLUMN role TEXT NOT NULL DEFAULT 'prompt';
--> statement-breakpoint
CREATE TABLE groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  x REAL NOT NULL DEFAULT 0,
  y REAL NOT NULL DEFAULT 0,
  w REAL NOT NULL DEFAULT 480,
  h REAL NOT NULL DEFAULT 360,
  color TEXT NOT NULL DEFAULT '#f5b53f',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE takes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  blob_key TEXT,
  content_type TEXT,
  prompt TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'generate',
  starred INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
