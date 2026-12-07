import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { initProjectDefaults } from '#server/db.ts';
import { json, error, parseBody, sanitizeProjectKey } from '#server/http.ts';
import type { ProjectRow } from '#server/types.ts';

type ProjectListItem = ProjectRow & { pinned: number | null; open_issues: number; total_issues: number };

export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;

  const sql =
    user.role === 'admin'
      ? `SELECT p.*, COALESCE(pm.pinned, 0) as pinned,
                  (SELECT COUNT(*) FROM issues i LEFT JOIN statuses s ON s.id = i.status_id WHERE i.project_id = p.id AND COALESCE(s.is_closed, 0) = 0) as open_issues,
                  (SELECT COUNT(*) FROM issues i WHERE i.project_id = p.id) as total_issues
           FROM projects p
           LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ?
           WHERE p.archived = 0
           ORDER BY pinned DESC, p.created_at ASC`
      : `SELECT p.*, pm.pinned,
                  (SELECT COUNT(*) FROM issues i LEFT JOIN statuses s ON s.id = i.status_id WHERE i.project_id = p.id AND COALESCE(s.is_closed, 0) = 0) as open_issues,
                  (SELECT COUNT(*) FROM issues i WHERE i.project_id = p.id) as total_issues
           FROM projects p
           JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ?
           WHERE p.archived = 0
           ORDER BY pm.pinned DESC, p.created_at ASC`;

  const { results } = await env.DB.prepare(sql).bind(user.id).all<ProjectListItem>();
  return json({ projects: results });
});

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const body = await parseBody(request);
  const name = String(body.name || '').trim();
  const projectKey = sanitizeProjectKey(body.project_key || body.projectKey);
  if (!name || !projectKey || projectKey.length < 2) {
    return error('プロジェクト名と2文字以上の英大文字プロジェクトキーを入力してください', 400);
  }

  const exists = await env.DB.prepare('SELECT id FROM projects WHERE UPPER(project_key) = UPPER(?)').bind(projectKey).first();
  if (exists) return error(`プロジェクトキー ${projectKey} は既に使用されています`, 409);

  const colors = ['#4CAF93', '#4488C5', '#FF9200', '#7EA800', '#E86C9A', '#6B84B3', '#9C6ADE'];
  const iconColor = body.icon_color || colors[Math.floor(Math.random() * colors.length)];

  const validThemes = ['fresh-green', 'classic', 'charcoal', 'rose', 'navy', 'sky', 'forest', 'lavender', 'warm-orange'];
  const theme = validThemes.includes(body.theme) ? body.theme : 'fresh-green';

  const res = await env.DB.prepare(
    `INSERT INTO projects (project_key, name, description, icon_color, theme, chart_enabled, subtasking_enabled, wiki_enabled, files_enabled, git_enabled, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      projectKey,
      name,
      String(body.description || ''),
      iconColor,
      theme,
      body.chart_enabled === false ? 0 : 1,
      body.subtasking_enabled === false ? 0 : 1,
      body.wiki_enabled === false ? 0 : 1,
      body.files_enabled === false ? 0 : 1,
      body.git_enabled === false ? 0 : 1,
      user.id
    )
    .run();

  const projectId = res.meta.last_row_id;
  await initProjectDefaults(env.DB, projectId, user.id, name);

  const project = await env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(projectId).first<ProjectRow>();
  return json({ project }, 201);
});
