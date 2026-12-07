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
  if (assigneeId !== null) {
    const member = await env.DB.prepare('SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?')
      .bind(project.id, assigneeId)
      .first();
    if (!member) return error('担当者にはプロジェクトの参加ユーザーを指定してください', 400);
  }
  const issueTypeId = body.issue_type_id ? Number(body.issue_type_id) : null;
  if (issueTypeId !== null) {
    const owned = await env.DB.prepare('SELECT 1 FROM issue_types WHERE id = ? AND project_id = ?').bind(issueTypeId, project.id).first();
    if (!owned) return error('種別にはこのプロジェクトのものを指定してください', 400);
  }
  const res = await env.DB.prepare(
    `INSERT INTO issue_templates (project_id, issue_type_id, name, summary_template, description_template, default_priority_id, default_assignee_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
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
    .run();
  const created = await env.DB.prepare('SELECT * FROM issue_templates WHERE id = ?').bind(res.meta.last_row_id).first<IssueTemplateRow>();
  return json({ template: created }, 201);
});
