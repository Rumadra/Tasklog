import type { CloudBindings } from 'void';

declare global {
  interface VoidGeneratedEnvBindings {
    APP_URL?: string;
    EMAIL_FROM?: string;
    ALLOW_SIGNUP?: string;
    WORKERS_AI_MODEL?: string;
    EMAIL?: EmailServiceBinding;
    AI_SEARCH?: AiSearchBinding;
  }
}

declare module 'void' {
  interface CloudContextVariables {
    currentUser: AuthUser | null;
  }
}

export type Env = CloudBindings;

export interface EmailServiceBinding {
  send(message: { from: { email: string; name?: string }; to: { email: string }[]; subject: string; text: string }): Promise<unknown>;
}

export interface AiSearchBinding {
  // The AI Search response shape differs between API versions, so callers probe it at runtime.
  search(input: Record<string, unknown>): Promise<any>;
}

/** JSON request bodies are untyped external input; handlers validate each field they read. */
export type RequestBody = Record<string, any>;

export type UserRole = 'admin' | 'member' | 'guest';

// Row types mirror db/migrations/*.sql. Columns without NOT NULL are nullable.

export interface SpaceSettingsRow {
  id: number;
  space_name: string;
  space_key: string;
  theme: string;
  default_lang: string;
  allow_signup: number;
  github_default_token: string | null;
  updated_at: string;
}

export interface UserRow {
  id: number;
  user_id: string;
  email: string;
  name: string;
  password_hash: string;
  role: UserRole;
  avatar_color: string;
  avatar_url: string | null;
  api_key: string | null;
  email_notifications: number;
  created_at: string;
  updated_at: string;
}

/** The user columns loaded for every authenticated request. */
export type AuthUser = Pick<
  UserRow,
  'id' | 'user_id' | 'email' | 'name' | 'role' | 'avatar_color' | 'avatar_url' | 'api_key' | 'created_at'
>;

export interface SessionRow {
  id: number;
  token_hash: string;
  user_id: number;
  expires_at: string;
  created_at: string;
}

export interface ProjectRow {
  id: number;
  project_key: string;
  name: string;
  description: string | null;
  icon_color: string;
  chart_enabled: number;
  subtasking_enabled: number;
  wiki_enabled: number;
  files_enabled: number;
  git_enabled: number;
  issue_seq: number;
  archived: number;
  theme: string;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectMemberRow {
  project_id: number;
  user_id: number;
  role: UserRole;
  pinned: number;
  created_at: string;
}

export interface IssueTypeRow {
  id: number;
  project_id: number;
  name: string;
  color: string;
  display_order: number;
}

export interface StatusRow {
  id: number;
  project_id: number;
  name: string;
  color: string;
  display_order: number;
  is_closed: number;
}

export interface CategoryRow {
  id: number;
  project_id: number;
  name: string;
}

export interface MilestoneRow {
  id: number;
  project_id: number;
  name: string;
  description: string | null;
  start_date: string | null;
  release_due_date: string | null;
  archived: number;
  display_order: number;
}

export interface CustomFieldRow {
  id: number;
  project_id: number;
  name: string;
  field_type: 'text' | 'textarea' | 'number' | 'date' | 'select';
  options_json: string | null;
  required: number;
  display_order: number;
}

export interface IssueRow {
  id: number;
  project_id: number;
  key_id: number;
  issue_key: string;
  parent_issue_id: number | null;
  issue_type_id: number | null;
  summary: string;
  description: string | null;
  status_id: number | null;
  priority_id: number;
  resolution_id: number | null;
  assignee_id: number | null;
  category_id: number | null;
  milestone_id: number | null;
  start_date: string | null;
  due_date: string | null;
  estimated_hours: number | null;
  actual_hours: number | null;
  custom_fields_json: string | null;
  created_by: number | null;
  updated_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface IssueCommentRow {
  id: number;
  issue_id: number;
  content: string;
  change_log_json: string | null;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface IssueWatcherRow {
  issue_id: number;
  user_id: number;
  note: string | null;
  created_at: string;
}

export interface StarRow {
  id: number;
  target_type: 'issue' | 'comment' | 'wiki' | 'activity';
  target_id: number;
  user_id: number;
  created_at: string;
}

export interface WikiRow {
  id: number;
  project_id: number;
  name: string;
  content: string | null;
  tags_json: string | null;
  version: number;
  created_by: number | null;
  updated_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface WikiRevisionRow {
  id: number;
  wiki_id: number;
  version: number;
  name: string;
  content: string | null;
  updated_by: number | null;
  created_at: string;
}

export interface AttachmentRow {
  id: number;
  project_id: number;
  issue_id: number | null;
  wiki_id: number | null;
  folder_path: string | null;
  is_shared_file: number;
  is_folder: number;
  filename: string;
  content_type: string | null;
  size_bytes: number;
  r2_key: string | null;
  uploaded_by: number | null;
  created_at: string;
}

export interface GithubRepoRow {
  id: number;
  project_id: number;
  owner: string;
  repo: string;
  display_name: string | null;
  access_token: string | null;
  webhook_secret: string | null;
  default_branch: string | null;
  auto_close_issues: number;
  created_at: string;
}

export interface GithubEventRow {
  id: number;
  project_id: number;
  repo_id: number | null;
  event_type: string;
  ref_number: number | null;
  title: string;
  body: string | null;
  author: string | null;
  url: string | null;
  sha: string | null;
  state: string | null;
  linked_issue_keys_json: string | null;
  created_at: string;
}

export interface ActivityRow {
  id: number;
  project_id: number | null;
  type: number;
  issue_id: number | null;
  wiki_id: number | null;
  comment_id: number | null;
  content_json: string | null;
  created_by: number | null;
  created_at: string;
}

export interface NotificationRow {
  id: number;
  user_id: number;
  project_id: number | null;
  issue_id: number | null;
  comment_id: number | null;
  activity_id: number | null;
  reason: string;
  is_read: number;
  sender_id: number | null;
  created_at: string;
}

export interface SavedFilterRow {
  id: number;
  user_id: number;
  project_id: number | null;
  name: string;
  query_json: string;
  created_at: string;
}

export interface RecentlyViewedRow {
  user_id: number;
  target_type: 'issue' | 'wiki' | 'project';
  target_id: number;
  viewed_at: string;
}

export interface OrgSettingsRow {
  id: number;
  org_name: string;
  org_domain: string;
  industry: string | null;
  timezone: string;
  ip_restriction_enabled: number;
  allowed_ips_json: string | null;
  session_timeout_days: number;
  password_min_length: number;
  require_mfa: number;
  sso_enabled: number;
  sso_protocol: string;
  sso_provider_name: string | null;
  sso_entity_id: string | null;
  sso_login_url: string | null;
  sso_certificate: string | null;
  sso_enforce: number;
  scim_enabled: number;
  scim_token_hash: string | null;
  scim_token_prefix: string | null;
  email_restrict_content: number;
  email_hide_issue_body: number;
  email_hide_comment_body: number;
  email_hide_attachments: number;
  email_allowed_domains_json: string | null;
  ai_enabled: number;
  ai_provider: string;
  ai_api_url: string | null;
  ai_api_key: string | null;
  ai_model: string | null;
  email_provider: string;
  resend_api_key: string | null;
  sso_client_id: string | null;
  sso_client_secret: string | null;
  sso_token_url: string | null;
  sso_userinfo_url: string | null;
  updated_at: string;
}

export interface AuditLogRow {
  id: number;
  actor_id: number | null;
  actor_name: string | null;
  actor_email: string | null;
  action: string;
  category: string;
  target: string | null;
  details_json: string | null;
  ip_address: string | null;
  created_at: string;
}

export interface AiPromptRow {
  id: number;
  user_id: number;
  title: string;
  prompt: string;
  created_at: string;
  updated_at: string;
}

export interface IssueRelationRow {
  id: number;
  issue_id: number;
  related_issue_id: number;
  relation_type: string;
  created_at: string;
}

export interface TeamRow {
  id: number;
  name: string;
  description: string | null;
  created_at: string;
}

export interface TeamMemberRow {
  team_id: number;
  user_id: number;
}

export interface DocumentRow {
  id: number;
  project_id: number;
  parent_id: number | null;
  title: string;
  content: string | null;
  icon: string | null;
  display_order: number;
  created_by: number | null;
  updated_by: number | null;
  created_at: string;
  updated_at: string;
}

export type WebhookPayloadFormat = 'json' | 'slack' | 'discord';

export interface ProjectWebhookRow {
  id: number;
  project_id: number;
  name: string;
  url: string;
  secret: string | null;
  payload_format: WebhookPayloadFormat;
  events_json: string;
  active: number;
  last_status: number | null;
  last_error: string | null;
  last_triggered_at: string | null;
  created_by: number | null;
  created_at: string;
}

export interface WebhookDeliveryRow {
  id: number;
  webhook_id: number;
  event: string;
  status_code: number | null;
  ok: number;
  response_excerpt: string | null;
  duration_ms: number | null;
  created_at: string;
}

export interface IssueTemplateRow {
  id: number;
  project_id: number;
  issue_type_id: number | null;
  name: string;
  summary_template: string | null;
  description_template: string | null;
  default_priority_id: number | null;
  default_assignee_id: number | null;
  created_at: string;
}
