-- Tasklog Migration 0004: Outbound Webhooks, Delivery Logs, Issue Templates, Email & OIDC SSO Settings
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS project_webhooks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  secret TEXT DEFAULT '',
  payload_format TEXT NOT NULL DEFAULT 'json' CHECK (payload_format IN ('json', 'slack', 'discord')),
  events_json TEXT NOT NULL DEFAULT '["issue.created","issue.updated","issue.commented","issue.deleted","wiki.created","wiki.updated","file.uploaded"]',
  active INTEGER NOT NULL DEFAULT 1,
  last_status INTEGER,
  last_error TEXT DEFAULT '',
  last_triggered_at TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_project_webhooks_project ON project_webhooks(project_id);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  webhook_id INTEGER NOT NULL REFERENCES project_webhooks(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  status_code INTEGER DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 0,
  response_excerpt TEXT DEFAULT '',
  duration_ms INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_wh ON webhook_deliveries(webhook_id, created_at DESC);

CREATE TABLE IF NOT EXISTS issue_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  issue_type_id INTEGER REFERENCES issue_types(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  summary_template TEXT DEFAULT '',
  description_template TEXT DEFAULT '',
  default_priority_id INTEGER DEFAULT 3,
  default_assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_issue_templates_project ON issue_templates(project_id);

ALTER TABLE users ADD COLUMN email_notifications INTEGER NOT NULL DEFAULT 1;
ALTER TABLE org_settings ADD COLUMN email_provider TEXT NOT NULL DEFAULT 'cloudflare';
ALTER TABLE org_settings ADD COLUMN resend_api_key TEXT DEFAULT '';
ALTER TABLE org_settings ADD COLUMN sso_client_id TEXT DEFAULT '';
ALTER TABLE org_settings ADD COLUMN sso_client_secret TEXT DEFAULT '';
ALTER TABLE org_settings ADD COLUMN sso_token_url TEXT DEFAULT '';
ALTER TABLE org_settings ADD COLUMN sso_userinfo_url TEXT DEFAULT '';
