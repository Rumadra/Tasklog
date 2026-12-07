import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { requireProject, requireProjectAdmin } from '#server/projects.ts';
import type { IssueTemplateRow } from '#server/types.ts';

type TemplateListItem = IssueTemplateRow & { issue_type_name: string | null; issue_type_color: string | null };

export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, project } = await requireProject(c);
  if (denied) return denied;

  const { results } = await env.DB.prepare(
    `SELECT t.*, it.name as issue_type_name, it.color as issue_type_color
     FROM issue_templates t
     LEFT JOIN issue_types it ON it.id = t.issue_type_id AND it.project_id = t.project_id
     WHERE t.project_id = ? ORDER BY t.id DESC`
  )
    .bind(project.id)
    .all<TemplateListItem>();
  return json({ templates: results });
});

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, project } = await requireProjectAdmin(c);
  if (denied) return denied;

  const body = await parseBody(request);
  const name = String(body.name || '').trim();
  if (!name) return error('テンプレート名を入力してください', 400);
  const assigneeId = body.default_assignee_id ? Number(body.default_assignee_id) : null;
  const issueTypeId = body.issue_type_id ? Number(body.issue_type_id) : null;
  const checks: { stmt: D1PreparedStatement; message: string }[] = [];
  if (assigneeId !== null) {
    checks.push({
      stmt: env.DB.prepare('SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?').bind(project.id, assigneeId),
      message: '担当者にはプロジェクトの参加ユーザーを指定してください',
    });
  }
  if (issueTypeId !== null) {
    checks.push({
      stmt: env.DB.prepare('SELECT 1 FROM issue_types WHERE id = ? AND project_id = ?').bind(issueTypeId, project.id),
      message: '種別にはこのプロジェクトのものを指定してください',
    });
  }
  if (checks.length > 0) {
    const checkRes = await env.DB.batch(checks.map((ch) => ch.stmt));
    const bad = checkRes.findIndex((r) => r.results.length === 0);
    if (bad !== -1) return error(checks[bad].message, 400);
  }
  const created = await env.DB.prepare(
    `INSERT INTO issue_templates (project_id, issue_type_id, name, summary_template, description_template, default_priority_id, default_assignee_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     RETURNING *`
  )
    .bind(
      project.id,
      issueTypeId,
      name,
      String(body.summary_template || ''),
      String(body.description_template || ''),
      body.default_priority_id ? Number(body.default_priority_id) : 3,
      assigneeId
    )
    .first<IssueTemplateRow>();
  return json({ template: created }, 201);
});
