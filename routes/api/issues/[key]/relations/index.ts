import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { getIssueByKeyOrId, requireIssue } from '#server/issues.ts';

// Related issues: add
export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, issue } = await requireIssue(c);
  if (denied) return denied;

  const body = await parseBody(request);
  const target = await getIssueByKeyOrId(env.DB, body.related_issue_key || body.related_issue_id);
  if (!target || target.id === issue.id) return error('有効な関連課題キーを指定してください', 400);
  await env.DB.prepare('INSERT OR IGNORE INTO issue_relations (issue_id, related_issue_id, relation_type) VALUES (?, ?, ?)')
    .bind(issue.id, target.id, String(body.relation_type || 'relates'))
    .run();
  return json({ ok: true, related: { id: target.id, issue_key: target.issue_key, summary: target.summary } }, 201);
});
