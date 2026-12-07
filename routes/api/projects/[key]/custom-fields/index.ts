import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { requireProject } from '#server/projects.ts';

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, project } = await requireProject(c, 'NOT_FOUND');
  if (denied) return denied;
  const body = await parseBody(request);
  if (!body.name) return error('カスタム属性名を入力してください', 400);
  const fieldType = ['text', 'textarea', 'number', 'date', 'select'].includes(body.field_type) ? body.field_type : 'text';
  const options = Array.isArray(body.options) ? body.options : [];
  const res = await env.DB.prepare(
    'INSERT INTO custom_fields (project_id, name, field_type, options_json, required) VALUES (?, ?, ?, ?, ?)'
  )
    .bind(project.id, String(body.name).trim(), fieldType, JSON.stringify(options), body.required ? 1 : 0)
    .run();
  return json({ customField: { id: res.meta.last_row_id, name: body.name, field_type: fieldType, options } }, 201);
});
