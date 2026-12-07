import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody, nowSql } from '#server/http.ts';
import { requireProject } from '#server/projects.ts';

// Bulk update/delete
export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user, project } = await requireProject(c);
  if (denied) return denied;

  const body = await parseBody(request);
  const ids: number[] = Array.isArray(body.issueIds) ? body.issueIds.map(Number).filter(Boolean) : [];
  if (ids.length === 0) return error('対象の課題を選択してください', 400);

  if (body.action === 'delete') {
    await env.DB.prepare(`DELETE FROM issues WHERE project_id = ? AND id IN (${ids.map(() => '?').join(',')})`)
      .bind(project.id, ...ids)
      .run();
    return json({ deleted: ids.length });
  }

  const updates: string[] = [];
  const vals: (string | number | null)[] = [];
  for (const [key, col] of [
    ['status_id', 'status_id'],
    ['assignee_id', 'assignee_id'],
    ['priority_id', 'priority_id'],
    ['milestone_id', 'milestone_id'],
    ['category_id', 'category_id'],
    ['issue_type_id', 'issue_type_id'],
  ]) {
    if (body[key] !== undefined && body[key] !== '__keep__') {
      updates.push(`${col} = ?`);
      vals.push(body[key] === '' || body[key] === null ? null : Number(body[key]));
    }
  }
  if (updates.length > 0) {
    updates.push('updated_by = ?', 'updated_at = ?');
    vals.push(user.id, nowSql());
    await env.DB.prepare(`UPDATE issues SET ${updates.join(', ')} WHERE project_id = ? AND id IN (${ids.map(() => '?').join(',')})`)
      .bind(...vals, project.id, ...ids)
      .run();
  }
  return json({ updated: ids.length });
});
