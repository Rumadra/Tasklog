import { defineHandler } from 'void';
import type { CloudContext } from 'void';
import { requireAuth } from './auth.ts';
import { apiContext, apiNotFound, rawParam } from './context.ts';
import { getProjectByKeyOrId } from './db.ts';
import { error } from './http.ts';
import type { AuthUser, ProjectRow, UserRole } from './types.ts';

/**
 * What a user may do in one project: a space admin acts as a project admin everywhere,
 * everyone else holds the role of their `project_members` row, and null means no access.
 */
export async function projectRole(db: D1Database, user: AuthUser, projectId: number): Promise<UserRole | null> {
  if (user.role === 'admin') return 'admin';
  const row = await db
    .prepare('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?')
    .bind(projectId, user.id)
    .first<{ role: UserRole }>();
  if (!row) return null;
  // A stored `admin` can outlive the user's demotion to guest, or arrive with an import.
  return user.role === 'guest' ? 'member' : row.role;
}

/**
 * The SQL condition that keeps cross-project queries to the projects `user` belongs to.
 * `column` names the project id column of the query, such as `p.id` or `i.project_id`.
 */
export function visibleProjects(user: AuthUser, column: string): { sql: string; params: number[] } {
  if (user.role === 'admin') return { sql: '1 = 1', params: [] };
  return { sql: `${column} IN (SELECT project_id FROM project_members WHERE user_id = ?)`, params: [user.id] };
}

/**
 * Either a response to return as-is, or the signed-in user, the project named by `:key` and the user's role in it.
 * Destructure it so that returning `denied` narrows `user` and `project` to non-null.
 */
export type ProjectGuard =
  { denied: Response; user: null; project: null; role: null } | { denied: null; user: AuthUser; project: ProjectRow; role: UserRole };

/**
 * The checks every `/api/projects/:key(/...)` request passes first: sign-in, the project lookup, then membership.
 * A project the user does not belong to answers the same 404 as a missing one, so its key does not leak.
 * `notFoundCode` is the error code of that 404, for the routes that name one.
 */
export async function requireProject(c: CloudContext, notFoundCode?: string): Promise<ProjectGuard> {
  const { env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return { denied, user: null, project: null, role: null };

  const projectKey = decodeURIComponent(rawParam(c, 'key'));
  const project = await getProjectByKeyOrId(env.DB, projectKey);
  const role = project ? await projectRole(env.DB, user, project.id) : null;
  if (!project || !role) return { denied: error('プロジェクトが見つかりません', 404, notFoundCode), user: null, project: null, role: null };
  return { denied: null, user, project, role };
}

/** `requireProject`, then the project admin role that project settings, members and integrations need. */
export async function requireProjectAdmin(c: CloudContext, notFoundCode?: string): Promise<ProjectGuard> {
  const guard = await requireProject(c, notFoundCode);
  if (guard.denied || guard.role === 'admin') return guard;
  return { denied: error('変更にはプロジェクト管理者の権限が必要です。', 403, 'FORBIDDEN'), user: null, project: null, role: null };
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

export type ProjectFeature = 'chart' | 'wiki' | 'files' | 'git';

const FEATURE_LABELS: Record<ProjectFeature, string> = { chart: 'チャート', wiki: 'Wiki', files: 'ファイル共有', git: 'Git' };

/** A 403 when the project turned `feature` off in its settings, otherwise null. */
export function featureDisabled(project: ProjectRow, feature: ProjectFeature): Response | null {
  if (project[`${feature}_enabled`]) return null;
  return error(`このプロジェクトでは${FEATURE_LABELS[feature]}を使用しない設定になっています`, 403, 'FEATURE_DISABLED');
}
