import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json } from '#server/http.ts';
import { visibleProjects } from '#server/projects.ts';
import type { ProjectRow } from '#server/types.ts';

interface WikiHit {
  id: number;
  name: string;
  updated_at: string;
  project_key: string;
  project_name: string;
}

type ProjectHit = Pick<ProjectRow, 'id' | 'project_key' | 'name' | 'description' | 'icon_color'>;

/** The Wiki pages and projects a keyword matches, shown under the issue search results. Issues have `/api/search/issues`. */
export const GET = defineHandler(async (c) => {
  const { env, url } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const visible = visibleProjects(user, 'p.id');
  const q = String(url.searchParams.get('q') || '').trim();
  if (!q) return json({ wikis: [], projects: [] });
  const like = `%${q}%`;
  const [wikisRes, projectsRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT w.id, w.name, w.updated_at, p.project_key, p.name as project_name
         FROM wikis w JOIN projects p ON p.id = w.project_id
         WHERE (w.name LIKE ? OR w.content LIKE ?) AND p.archived = 0 AND ${visible.sql}
         ORDER BY w.updated_at DESC LIMIT 20`
    ).bind(like, like, ...visible.params),
    env.DB.prepare(
      `SELECT p.id, p.project_key, p.name, p.description, p.icon_color FROM projects p
         WHERE (p.project_key LIKE ? OR p.name LIKE ?) AND p.archived = 0 AND ${visible.sql} LIMIT 10`
    ).bind(like, like, ...visible.params),
  ]);
  return json({ wikis: wikisRes.results as WikiHit[], projects: projectsRes.results as ProjectHit[] });
});
