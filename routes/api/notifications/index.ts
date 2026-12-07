import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json } from '#server/http.ts';
import type { NotificationRow } from '#server/types.ts';

type NotificationListItem = NotificationRow & {
  project_key: string | null;
  project_name: string | null;
  issue_key: string | null;
  issue_summary: string | null;
  sender_name: string | null;
  sender_color: string | null;
};

export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const { results } = await env.DB.prepare(
    `SELECT n.*, p.project_key, p.name as project_name, i.issue_key, i.summary as issue_summary,
              s.name as sender_name, s.avatar_color as sender_color
       FROM notifications n
       LEFT JOIN projects p ON p.id = n.project_id
       LEFT JOIN issues i ON i.id = n.issue_id
       LEFT JOIN users s ON s.id = n.sender_id
       WHERE n.user_id = ?
       ORDER BY n.created_at DESC
       LIMIT 50`
  )
    .bind(user.id)
    .all<NotificationListItem>();
  return json({ notifications: results });
});
