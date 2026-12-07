-- Tasklog Migration 0003: Per-Project Themes, Related Issues, Teams, and Hierarchical Documents
PRAGMA foreign_keys = ON;

ALTER TABLE projects ADD COLUMN theme TEXT NOT NULL DEFAULT 'fresh-green';

CREATE TABLE IF NOT EXISTS issue_relations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  related_issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  relation_type TEXT NOT NULL DEFAULT 'relates',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(issue_id, related_issue_id)
);
CREATE INDEX IF NOT EXISTS idx_issue_relations_issue ON issue_relations(issue_id);
CREATE INDEX IF NOT EXISTS idx_issue_relations_related ON issue_relations(related_issue_id);

CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS team_members (
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (team_id, user_id)
);

CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES documents(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  content TEXT DEFAULT '',
  icon TEXT DEFAULT 'file',
  display_order INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_documents_project ON documents(project_id, parent_id, display_order);
