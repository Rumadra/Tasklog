import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json } from '#server/http.ts';
import { visibleProjects } from '#server/projects.ts';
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
  const visible = visibleProjects(user, 'n.project_id');
  const scope = `n.user_id = ? AND (n.project_id IS NULL OR ${visible.sql})`;
  const [listRes, unreadRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT n.*, p.project_key, p.name as project_name, i.issue_key, i.summary as issue_summary,
                s.name as sender_name, s.avatar_color as sender_color
         FROM notifications n
         LEFT JOIN projects p ON p.id = n.project_id
         LEFT JOIN issues i ON i.id = n.issue_id
         LEFT JOIN users s ON s.id = n.sender_id
         WHERE ${scope}
         ORDER BY n.created_at DESC
         LIMIT 50`
    ).bind(user.id, ...visible.params),
    env.DB.prepare(`SELECT COUNT(*) AS c FROM notifications n WHERE ${scope} AND n.is_read = 0`).bind(user.id, ...visible.params),
  ]);
  const unread = unreadRes.results[0] as { c: number } | undefined;
  return json({ notifications: listRes.results as NotificationListItem[], unreadCount: unread?.c ?? 0 });
});
