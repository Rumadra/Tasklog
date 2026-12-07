import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json } from '#server/http.ts';
import type { ProjectRow } from '#server/types.ts';

interface IssueHit {
  id: number;
  issue_key: string;
  summary: string;
  due_date: string | null;
  project_key: string;
  project_name: string;
  status_name: string | null;
  status_color: string | null;
  issue_type_name: string | null;
  issue_type_color: string | null;
}

interface WikiHit {
  id: number;
  name: string;
  updated_at: string;
  project_key: string;
  project_name: string;
}

type ProjectHit = Pick<ProjectRow, 'id' | 'project_key' | 'name' | 'description' | 'icon_color'>;

export const GET = defineHandler(async (c) => {
  const { env, url } = apiContext(c);
  const { denied } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const q = String(url.searchParams.get('q') || '').trim();
  if (!q) return json({ issues: [], wikis: [], projects: [] });
  const like = `%${q}%`;
  const { results: issues } = await env.DB.prepare(
    `SELECT i.id, i.issue_key, i.summary, i.due_date, p.project_key, p.name as project_name,
              st.name as status_name, st.color as status_color,
              it.name as issue_type_name, it.color as issue_type_color
       FROM issues i
       JOIN projects p ON p.id = i.project_id
       LEFT JOIN statuses st ON st.id = i.status_id
       LEFT JOIN issue_types it ON it.id = i.issue_type_id
       WHERE i.issue_key LIKE ? OR i.summary LIKE ? OR i.description LIKE ?
       ORDER BY i.updated_at DESC LIMIT 30`
  )
    .bind(like, like, like)
    .all<IssueHit>();
  const { results: wikis } = await env.DB.prepare(
    `SELECT w.id, w.name, w.updated_at, p.project_key, p.name as project_name
       FROM wikis w JOIN projects p ON p.id = w.project_id
       WHERE w.name LIKE ? OR w.content LIKE ?
       ORDER BY w.updated_at DESC LIMIT 20`
  )
    .bind(like, like)
    .all<WikiHit>();
  const { results: projects } = await env.DB.prepare(
    `SELECT id, project_key, name, description, icon_color FROM projects
       WHERE project_key LIKE ? OR name LIKE ? LIMIT 10`
  )
    .bind(like, like)
    .all<ProjectHit>();
  return json({ issues: issues, wikis: wikis, projects: projects });
});
