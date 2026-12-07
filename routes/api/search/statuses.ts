import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { error, json } from '#server/http.ts';
import { visibleProjects } from '#server/projects.ts';

interface StatusChoice {
  name: string;
  is_closed: number;
}

/**
 * The states the issue search offers: every status name of the given projects, or of every project the caller
 * can see when none is given. Each project holds its own status rows, so the search matches states by name,
 * and a name counts as closed when any of those projects closes issues with it.
 */
export const GET = defineHandler(async (c) => {
  const { env, url } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;

  const projectIds = url.searchParams.getAll('projectId');
  if (projectIds.some((id) => !/^\d+$/.test(id))) return error('projectId には数値を指定してください', 400, 'INVALID_PARAMETER');

  const visible = visibleProjects(user, 's.project_id');
  const where = ['p.archived = 0', visible.sql];
  const params: (number | string)[] = [...visible.params];
  if (projectIds.length) {
    // One bound parameter for the whole list: D1 allows 100 a statement.
    where.push('s.project_id IN (SELECT value FROM json_each(?))');
    params.push(JSON.stringify(projectIds.map(Number)));
  }
  const { results } = await env.DB.prepare(
    `SELECT s.name, MAX(s.is_closed) AS is_closed
       FROM statuses s JOIN projects p ON p.id = s.project_id
       WHERE ${where.join(' AND ')}
       GROUP BY s.name
       ORDER BY MIN(s.display_order), s.name`
  )
    .bind(...params)
    .all<StatusChoice>();
  return json({ statuses: results });
});
