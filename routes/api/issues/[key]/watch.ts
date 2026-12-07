import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json } from '#server/http.ts';
import { requireIssue } from '#server/issues.ts';

// POST /api/issues/:keyOrId/watch
export const POST = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, user, issue } = await requireIssue(c);
  if (denied) return denied;

  const existing = await env.DB.prepare('SELECT 1 FROM issue_watchers WHERE issue_id = ? AND user_id = ?').bind(issue.id, user.id).first();
  if (existing) {
    await env.DB.prepare('DELETE FROM issue_watchers WHERE issue_id = ? AND user_id = ?').bind(issue.id, user.id).run();
    return json({ watching: false });
  } else {
    await env.DB.prepare('INSERT INTO issue_watchers (issue_id, user_id) VALUES (?, ?)').bind(issue.id, user.id).run();
    return json({ watching: true });
  }
});
