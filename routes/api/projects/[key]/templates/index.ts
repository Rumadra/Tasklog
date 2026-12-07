import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { requireProject } from '#server/projects.ts';
import type { IssueTemplateRow } from '#server/types.ts';

type TemplateListItem = IssueTemplateRow & { issue_type_name: string | null; issue_type_color: string | null };

export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, project } = await requireProject(c);
  if (denied) return denied;

  const { results } = await env.DB.prepare(
    `SELECT t.*, it.name as issue_type_name, it.color as issue_type_color
     FROM issue_templates t
     LEFT JOIN issue_types it ON it.id = t.issue_type_id
     WHERE t.project_id = ? ORDER BY t.id DESC`
  )
    .bind(project.id)
    .all<TemplateListItem>();
  return json({ templates: results });
});

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, project } = await requireProject(c);
  if (denied) return denied;

  const body = await parseBody(request);
  const name = String(body.name || '').trim();
  if (!name) return error('テンプレート名を入力してください', 400);
  const res = await env.DB.prepare(
    `INSERT INTO issue_templates (project_id, issue_type_id, name, summary_template, description_template, default_priority_id, default_assignee_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      project.id,
      body.issue_type_id ? Number(body.issue_type_id) : null,
      name,
      String(body.summary_template || ''),
      String(body.description_template || ''),
      body.default_priority_id ? Number(body.default_priority_id) : 3,
      body.default_assignee_id ? Number(body.default_assignee_id) : null
    )
    .run();
  const created = await env.DB.prepare('SELECT * FROM issue_templates WHERE id = ?').bind(res.meta.last_row_id).first<IssueTemplateRow>();
  return json({ template: created }, 201);
});
