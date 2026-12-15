-- v3: numeric backend project IDs. The runner disables foreign keys outside
-- the transaction and checks them before commit to preserve all session children.
CREATE TABLE project_id_validation (
  id TEXT NOT NULL CONSTRAINT project_id_must_be_positive_safe_integer CHECK (
    id GLOB '[1-9]*' AND id NOT GLOB '*[^0-9]*'
    AND CAST(CAST(id AS INTEGER) AS TEXT) = id
    AND CAST(id AS INTEGER) <= 9007199254740991
  )
) STRICT;
INSERT INTO project_id_validation SELECT id FROM projects;
INSERT INTO project_id_validation SELECT project_id FROM sessions;
DROP TABLE project_id_validation;

CREATE TABLE projects_new (
  id             INTEGER NOT NULL PRIMARY KEY CHECK (id > 0 AND id <= 9007199254740991),
  key            TEXT NOT NULL,
  name           TEXT NOT NULL,
  is_assigned    INTEGER NOT NULL DEFAULT 1 CHECK (is_assigned IN (0,1)),
  sort_order     INTEGER NOT NULL DEFAULT 0,
  fetched_at     INTEGER NOT NULL,
  last_opened_at INTEGER
) STRICT;
INSERT INTO projects_new SELECT CAST(id AS INTEGER), key, name, is_assigned, sort_order, fetched_at, last_opened_at FROM projects;

CREATE TABLE sessions_new (
  id           TEXT NOT NULL PRIMARY KEY,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  directory    TEXT NOT NULL,
  title        TEXT NOT NULL,
  last_preview TEXT CHECK (last_preview IS NULL OR length(last_preview) <= 200),
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL CHECK (updated_at >= created_at)
) STRICT;
INSERT INTO sessions_new SELECT id, CAST(project_id AS INTEGER), directory, title, last_preview, created_at, updated_at FROM sessions;
DROP TABLE sessions;
DROP TABLE projects;
ALTER TABLE projects_new RENAME TO projects;
ALTER TABLE sessions_new RENAME TO sessions;
CREATE INDEX sessions_sidebar ON sessions(project_id, updated_at DESC);
