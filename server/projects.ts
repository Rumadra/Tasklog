import { defineHandler } from 'void';
import type { CloudContext } from 'void';
import { requireAuth } from './auth.ts';
import { apiContext, apiNotFound, rawParam } from './context.ts';
import { getProjectByKeyOrId } from './db.ts';
import { error } from './http.ts';
import type { AuthUser, ProjectRow } from './types.ts';

/**
 * Either a response to return as-is, or the signed-in user and the project named by `:key`.
 * Destructure it so that returning `denied` narrows `user` and `project` to non-null.
 */
export type ProjectGuard = { denied: Response; user: null; project: null } | { denied: null; user: AuthUser; project: ProjectRow };

/**
 * The checks every `/api/projects/:key(/...)` request passes first: sign-in, then the project lookup.
 * `notFoundCode` is the error code of the 404 for an unknown project, for the routes that name one.
 */
export async function requireProject(c: CloudContext, notFoundCode?: string): Promise<ProjectGuard> {
  const { env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return { denied, user: null, project: null };

  const projectKey = decodeURIComponent(rawParam(c, 'key'));
  const project = await getProjectByKeyOrId(env.DB, projectKey);
  if (!project) return { denied: error('プロジェクトが見つかりません', 404, notFoundCode), user: null, project: null };
  return { denied: null, user, project };
}

/**
 * Any request under `/api/projects/:key` that no route serves: these answer 401, then the project 404,
 * and only then the generic API 404.
 */
export const projectFallback = defineHandler(async (c) => {
  const { denied } = await requireProject(c, 'NOT_FOUND');
  if (denied) return denied;
  return apiNotFound(c);
});
