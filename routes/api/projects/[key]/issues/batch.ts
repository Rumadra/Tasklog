import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody, nowSql } from '#server/http.ts';
import { requireProject } from '#server/projects.ts';
import type { IssueTypeRow, StatusRow } from '#server/types.ts';

// Batch create multiple issues ("一括登録")
export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user, project } = await requireProject(c);
  if (denied) return denied;

  const body = await parseBody(request);
  const rows = Array.isArray(body.issues) ? body.issues : [];
  if (rows.length === 0) return error('登録する課題を入力してください', 400);
  const defType = await env.DB.prepare('SELECT id FROM issue_types WHERE project_id = ? ORDER BY display_order ASC LIMIT 1')
    .bind(project.id)
    .first<Pick<IssueTypeRow, 'id'>>();
  const defSt = await env.DB.prepare('SELECT id FROM statuses WHERE project_id = ? ORDER BY display_order ASC LIMIT 1')
    .bind(project.id)
    .first<Pick<StatusRow, 'id'>>();
  let seq = project.issue_seq || 0;
  const now = nowSql();
  const createdKeys: string[] = [];
  for (const item of rows.slice(0, 100)) {
    const summary = String(item.summary || '').trim();
    if (!summary) continue;
    seq++;
    const issueKey = `${project.project_key}-${seq}`;
    await env.DB.prepare(
      `INSERT INTO issues (project_id, key_id, issue_key, issue_type_id, summary, description, status_id, priority_id, assignee_id, milestone_id, category_id, start_date, due_date, created_by, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        project.id,
        seq,
        issueKey,
        item.issue_type_id ? Number(item.issue_type_id) : defType?.id || null,
        summary,
        String(item.description || ''),
        item.status_id ? Number(item.status_id) : defSt?.id || null,
        item.priority_id ? Number(item.priority_id) : 3,
        item.assignee_id ? Number(item.assignee_id) : null,
        item.milestone_id ? Number(item.milestone_id) : null,
        item.category_id ? Number(item.category_id) : null,
        String(item.start_date || ''),
        String(item.due_date || ''),
        user.id,
        user.id,
        now,
        now
      )
      .run();
    createdKeys.push(issueKey);
  }
  await env.DB.prepare('UPDATE projects SET issue_seq = ?, updated_at = ? WHERE id = ?').bind(seq, now, project.id).run();
  return json({ created: createdKeys.length, issueKeys: createdKeys }, 201);
});
