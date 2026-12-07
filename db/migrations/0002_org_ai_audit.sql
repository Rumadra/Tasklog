-- Tasklog Migration 0002: Organization Settings, Audit Logs, AI Assistant & Saved Prompts
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS org_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  org_name TEXT NOT NULL DEFAULT 'Tasklog Organization',
  org_domain TEXT NOT NULL DEFAULT 'tasklog.local',
  industry TEXT DEFAULT 'IT・ソフトウェア',
  timezone TEXT NOT NULL DEFAULT 'Asia/Tokyo',
  -- Access Management
  ip_restriction_enabled INTEGER NOT NULL DEFAULT 0,
  allowed_ips_json TEXT DEFAULT '[]',
  session_timeout_days INTEGER NOT NULL DEFAULT 30,
  password_min_length INTEGER NOT NULL DEFAULT 8,
  require_mfa INTEGER NOT NULL DEFAULT 0,
  -- Single Sign-On (SAML / OIDC)
  sso_enabled INTEGER NOT NULL DEFAULT 0,
  sso_protocol TEXT NOT NULL DEFAULT 'saml',
  sso_provider_name TEXT DEFAULT '',
  sso_entity_id TEXT DEFAULT '',
  sso_login_url TEXT DEFAULT '',
  sso_certificate TEXT DEFAULT '',
  sso_enforce INTEGER NOT NULL DEFAULT 0,
  -- SCIM Provisioning
  scim_enabled INTEGER NOT NULL DEFAULT 0,
  scim_token_hash TEXT DEFAULT '',
  scim_token_prefix TEXT DEFAULT '',
  -- Email Security Settings
  email_restrict_content INTEGER NOT NULL DEFAULT 1,
  email_hide_issue_body INTEGER NOT NULL DEFAULT 1,
  email_hide_comment_body INTEGER NOT NULL DEFAULT 1,
  email_hide_attachments INTEGER NOT NULL DEFAULT 1,
  email_allowed_domains_json TEXT DEFAULT '[]',
  -- AI Assistant Settings
  ai_enabled INTEGER NOT NULL DEFAULT 1,
  ai_provider TEXT NOT NULL DEFAULT 'builtin', -- builtin | openai | gemini | anthropic | custom
  ai_api_url TEXT DEFAULT '',
  ai_api_key TEXT DEFAULT '',
  ai_model TEXT DEFAULT 'gpt-4o-mini',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO org_settings (id, org_name, org_domain)
VALUES (1, 'Tasklog Organization', 'tasklog.local');

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT DEFAULT 'System',
  actor_email TEXT DEFAULT '',
  action TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general', -- auth | org | user | project | issue | security | ai
  target TEXT DEFAULT '',
  details_json TEXT DEFAULT '{}',
  ip_address TEXT DEFAULT '127.0.0.1',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_category ON audit_logs(category);

CREATE TABLE IF NOT EXISTS ai_prompts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ai_prompts_user ON ai_prompts(user_id);
