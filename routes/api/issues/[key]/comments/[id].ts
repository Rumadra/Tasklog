import { defineHandler } from 'void';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { json, parseBody, nowSql } from '#server/http.ts';
import { requireIssue } from '#server/issues.ts';

// Comment edit
export const PATCH = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  if (id === null) return apiNotFound(c);
  const { request, env } = apiContext(c);
  const { denied, issue } = await requireIssue(c);
  if (denied) return denied;
  const subId = Number(id);
  // Id 0 is not an id, and this path needs one.
  if (!subId) return apiNotFound(c);

  const body = await parseBody(request);
  await env.DB.prepare('UPDATE issue_comments SET content = ?, updated_at = ? WHERE id = ? AND issue_id = ?')
    .bind(String(body.content || ''), nowSql(), subId, issue.id)
    .run();
  return json({ ok: true });
});

// Comment delete
export const DELETE = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  if (id === null) return apiNotFound(c);
  const { env } = apiContext(c);
  const { denied, issue } = await requireIssue(c);
  if (denied) return denied;
  const subId = Number(id);
  // Id 0 is not an id, and this path needs one.
  if (!subId) return apiNotFound(c);

  await env.DB.prepare('DELETE FROM issue_comments WHERE id = ? AND issue_id = ?').bind(subId, issue.id).run();
  return json({ ok: true });
});
