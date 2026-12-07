import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';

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
  await env.DB.prepare('INSERT INTO stars (target_type, target_id, user_id) VALUES (?, ?, ?)').bind(targetType, targetId, user.id).run();
  const cnt = await env.DB.prepare('SELECT COUNT(*) as c FROM stars WHERE target_type = ? AND target_id = ?')
    .bind(targetType, targetId)
    .first<{ c: number }>();
  return json({ count: cnt?.c || 0 }, 201);
});
