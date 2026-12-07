import { defineHandler } from 'void';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { json } from '#server/http.ts';
import { requireIssue } from '#server/issues.ts';

// Related issues: remove
export const DELETE = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  if (id === null) return apiNotFound(c);
  const { env } = apiContext(c);
  const { denied, issue } = await requireIssue(c);
  if (denied) return denied;
  const subId = Number(id);
  // Id 0 is not an id, and this path needs one.
  if (!subId) return apiNotFound(c);

  await env.DB.prepare('DELETE FROM issue_relations WHERE id = ? AND (issue_id = ? OR related_issue_id = ?)')
    .bind(subId, issue.id, issue.id)
    .run();
  return json({ ok: true });
});
