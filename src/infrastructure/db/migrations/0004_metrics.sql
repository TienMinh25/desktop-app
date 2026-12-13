CREATE TABLE ai_edits (
  id TEXT PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  request_id TEXT NOT NULL,
  call_id TEXT NOT NULL,
  model_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  line_hashes TEXT NOT NULL,
  ai_lines TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (request_id, call_id, file_path)
);
CREATE INDEX ai_edits_by_file ON ai_edits (file_path, created_at);

CREATE TABLE watched_repos (
  repo_root TEXT PRIMARY KEY,
  repository_id TEXT NOT NULL,
  remote_heads TEXT NOT NULL,
  last_scan_at INTEGER,
  failure_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE counted_lines (
  line_id TEXT PRIMARY KEY,
  counted_at INTEGER NOT NULL
);
CREATE INDEX counted_lines_by_time ON counted_lines (counted_at);

CREATE TABLE metric_outbox (
  event_id TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at INTEGER NOT NULL
);

ALTER TABLE projects ADD COLUMN department_id INTEGER;
