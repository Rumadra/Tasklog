import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json } from '#server/http.ts';

interface RecentIssue {
  viewed_at: string;
  id: number;
  issue_key: string;
  summary: string;
  project_key: string;
  status_name: string | null;
  status_color: string | null;
}

interface RecentWiki {
  viewed_at: string;
  id: number;
  name: string;
  project_key: string;
  project_name: string;
}

export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const { results: issues } = await env.DB.prepare(
    `SELECT r.viewed_at, i.id, i.issue_key, i.summary, p.project_key, st.name as status_name, st.color as status_color
       FROM recently_viewed r
       JOIN issues i ON i.id = r.target_id
       JOIN projects p ON p.id = i.project_id
       LEFT JOIN statuses st ON st.id = i.status_id
       WHERE r.user_id = ? AND r.target_type = 'issue'
       ORDER BY r.viewed_at DESC LIMIT 15`
  )
    .bind(user.id)
    .all<RecentIssue>();

  const { results: wikis } = await env.DB.prepare(
    `SELECT r.viewed_at, w.id, w.name, p.project_key, p.name as project_name
       FROM recently_viewed r
       JOIN wikis w ON w.id = r.target_id
       JOIN projects p ON p.id = w.project_id
       WHERE r.user_id = ? AND r.target_type = 'wiki'
       ORDER BY r.viewed_at DESC LIMIT 10`
  )
    .bind(user.id)
    .all<RecentWiki>();
  return json({ issues: issues, wikis: wikis });
});
