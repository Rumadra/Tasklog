import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { requireProjectAdmin } from '#server/projects.ts';

const FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'select'];

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, project } = await requireProjectAdmin(c, 'NOT_FOUND');
  if (denied) return denied;
  const body = await parseBody(request);
  const name = String(body.name || '').trim();
  if (!name) return error('カスタム属性名を入力してください', 400);
  if (body.field_type !== undefined && !FIELD_TYPES.includes(body.field_type)) return error('カスタム属性の種類が不正です', 400);
  const fieldType = body.field_type ?? 'text';
  const rawOptions: unknown[] = Array.isArray(body.options) ? body.options : String(body.options ?? '').split(/\r?\n/);
  const options = fieldType === 'select' ? [...new Set(rawOptions.map((o) => String(o).trim()).filter(Boolean))] : [];
  if (fieldType === 'select' && options.length === 0) return error('選択リストには選択肢を1つ以上入力してください', 400);
  const required = body.required === true || body.required === 'on' || body.required === '1' || body.required === 1;
  const res = await env.DB.prepare(
    `INSERT INTO custom_fields (project_id, name, field_type, options_json, required, display_order)
     VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(display_order), 0) + 1 FROM custom_fields WHERE project_id = ?))`
  )
    .bind(project.id, name, fieldType, JSON.stringify(options), required ? 1 : 0, project.id)
    .run();
  return json({ customField: { id: res.meta.last_row_id, name, field_type: fieldType, options, required: required ? 1 : 0 } }, 201);
});
