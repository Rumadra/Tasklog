import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json, error, isValidHexColor, parseBody } from '#server/http.ts';
import { requireProjectAdmin } from '#server/projects.ts';

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, project } = await requireProjectAdmin(c, 'NOT_FOUND');
  if (denied) return denied;
  const body = await parseBody(request);
  if (!body.name) return error('状態名を入力してください', 400);
  const color = body.color === undefined || body.color === '' ? '#4488C5' : String(body.color).trim();
  if (!isValidHexColor(color)) return error('色は #RRGGBB 形式で指定してください', 400);
  const maxOrd = await env.DB.prepare('SELECT COALESCE(MAX(display_order), 0) as m FROM statuses WHERE project_id = ?')
    .bind(project.id)
    .first<{ m: number }>();
  const res = await env.DB.prepare('INSERT INTO statuses (project_id, name, color, display_order, is_closed) VALUES (?, ?, ?, ?, ?)')
    .bind(project.id, String(body.name).trim(), color, (maxOrd?.m || 0) + 1, body.is_closed ? 1 : 0)
    .run();
  return json(
    {
      status: {
        id: res.meta.last_row_id,
        project_id: project.id,
        name: body.name,
        color,
        is_closed: body.is_closed ? 1 : 0,
      },
    },
    201
  );
});
