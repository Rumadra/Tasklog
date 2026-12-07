-- void:allow-destructive
-- Cloudflare D1 rows_read optimization: composite/covering/partial/expression indexes & github_event_issues link table

-- 1. Drop single-column indexes strictly superseded by leftmost-prefix composite indexes below
DROP INDEX IF EXISTS idx_issues_project;
DROP INDEX IF EXISTS idx_issues_updated;
DROP INDEX IF EXISTS idx_issues_assignee;
DROP INDEX IF EXISTS idx_issues_parent;
DROP INDEX IF EXISTS idx_audit_logs_created;
DROP INDEX IF EXISTS idx_audit_logs_category;
DROP INDEX IF EXISTS idx_audit_logs_actor;

-- 2. Case-insensitive key & user lookups (preserve sargability & avoid full scans)
CREATE INDEX IF NOT EXISTS idx_issues_issue_key_upper ON issues(UPPER(issue_key));
CREATE INDEX IF NOT EXISTS idx_projects_key_upper ON projects(UPPER(project_key));
CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users(LOWER(email));
CREATE INDEX IF NOT EXISTS idx_users_userid_lower ON users(LOWER(user_id));
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);

-- 3. Issues: project list, cross-project search, dashboard, home stats, burndown, calendar
CREATE INDEX IF NOT EXISTS idx_issues_project_key ON issues(project_id, key_id DESC);
CREATE INDEX IF NOT EXISTS idx_issues_project_updated ON issues(project_id, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_issues_proj_stats ON issues(project_id, status_id, milestone_id, category_id);
CREATE INDEX IF NOT EXISTS idx_issues_updated_id ON issues(updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_issues_created_id ON issues(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_issues_created_by_status ON issues(created_by, status_id, project_id, due_date);
CREATE INDEX IF NOT EXISTS idx_issues_assignee_status ON issues(assignee_id, status_id, project_id, due_date);
CREATE INDEX IF NOT EXISTS idx_issues_assignee_due ON issues(assignee_id, due_date ASC) WHERE due_date != '';
CREATE INDEX IF NOT EXISTS idx_issues_milestone_status ON issues(milestone_id, status_id) WHERE milestone_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_issues_category_status ON issues(category_id, status_id) WHERE category_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_issues_parent_status ON issues(parent_issue_id, status_id) WHERE parent_issue_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_issues_type ON issues(issue_type_id);

-- 4. Membership, watchers, recents, filters, custom fields
CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(user_id, project_id);
CREATE INDEX IF NOT EXISTS idx_issue_watchers_user ON issue_watchers(user_id, issue_id);
CREATE INDEX IF NOT EXISTS idx_recently_viewed_user_type_time ON recently_viewed(user_id, target_type, viewed_at DESC);
CREATE INDEX IF NOT EXISTS idx_custom_fields_project ON custom_fields(project_id, display_order, id);
CREATE INDEX IF NOT EXISTS idx_saved_filters_user ON saved_filters(user_id, created_at DESC);

-- 5. Notifications & Audit Logs (sort-aligned)
CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, project_id) WHERE is_read = 0;
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_id ON audit_logs(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_cat_created_id ON audit_logs(category, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created_id ON audit_logs(actor_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_cat_created_id ON audit_logs(actor_id, category, created_at DESC, id DESC);

-- 6. Wikis, attachments, GitHub, webhooks, partial FK indexes for DELETE cascades
CREATE INDEX IF NOT EXISTS idx_wikis_updated ON wikis(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_wikis_project_updated ON wikis(project_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_attachments_shared_recent ON attachments(project_id, created_at DESC) WHERE is_shared_file = 1 AND is_folder = 0;
CREATE INDEX IF NOT EXISTS idx_attachments_folder_size ON attachments(is_folder, size_bytes);
CREATE INDEX IF NOT EXISTS idx_github_repos_owner_repo ON github_repos(LOWER(owner), LOWER(repo));
CREATE INDEX IF NOT EXISTS idx_github_events_repo ON github_events(repo_id);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_wh_id ON webhook_deliveries(webhook_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_activities_issue ON activities(issue_id) WHERE issue_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_activities_comment ON activities(comment_id) WHERE comment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_issue ON notifications(issue_id) WHERE issue_id IS NOT NULL;

-- 7. Normalized GitHub event -> issue link table (replaces LIKE '%"KEY"%' scans on github_events)
CREATE TABLE IF NOT EXISTS github_event_issues (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  issue_key TEXT NOT NULL,
  event_id INTEGER NOT NULL REFERENCES github_events(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, issue_key, event_id)
);

INSERT OR IGNORE INTO github_event_issues (project_id, issue_key, event_id)
SELECT ge.project_id, UPPER(j.value), ge.id
FROM github_events ge, json_each(ge.linked_issue_keys_json) j
WHERE json_valid(ge.linked_issue_keys_json) AND json_type(ge.linked_issue_keys_json) = 'array';
