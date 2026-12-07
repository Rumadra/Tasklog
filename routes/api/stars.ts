import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { projectRole } from '#server/projects.ts';

/** The project a star target belongs to: `undefined` when the target does not exist, null for a space-wide activity. */
const TARGET_PROJECT_SQL: Record<string, string> = {
  issue: 'SELECT project_id FROM issues WHERE id = ?',
  comment: 'SELECT i.project_id FROM issue_comments c JOIN issues i ON i.id = c.issue_id WHERE c.id = ?',
  wiki: 'SELECT project_id FROM wikis WHERE id = ?',
  activity: 'SELECT project_id FROM activities WHERE id = ?',
};

// Stars (multi-star)
export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const body = await parseBody(request);
  const targetType = body.target_type;
  const targetId = Number(body.target_id);
  if (!['issue', 'comment', 'wiki', 'activity'].includes(targetType) || !targetId) {
    return error('不正なスター対象です', 400);
  }
  // Only what the user can see can be starred, so a star count reveals nothing about other projects.
  const target = await env.DB.prepare(TARGET_PROJECT_SQL[targetType]).bind(targetId).first<{ project_id: number | null }>();
  if (!target || (target.project_id !== null && !(await projectRole(env.DB, user, target.project_id)))) {
    return error('スターを付ける対象が見つかりません', 404);
  }
  const [, cntRes] = await env.DB.batch([
    env.DB.prepare('INSERT INTO stars (target_type, target_id, user_id) VALUES (?, ?, ?)').bind(targetType, targetId, user.id),
    env.DB.prepare('SELECT COUNT(*) as c FROM stars WHERE target_type = ? AND target_id = ?').bind(targetType, targetId),
  ]);
  const cnt = cntRes.results[0] as { c: number } | undefined;
  return json({ count: cnt?.c || 0 }, 201);
});
