import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { requireProject } from '#server/projects.ts';

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, project } = await requireProject(c, 'NOT_FOUND');
  if (denied) return denied;
  const body = await parseBody(request);
  if (!body.name) return error('カテゴリー名を入力してください', 400);
  const res = await env.DB.prepare('INSERT INTO categories (project_id, name) VALUES (?, ?)')
    .bind(project.id, String(body.name).trim())
    .run();
  return json({ category: { id: res.meta.last_row_id, project_id: project.id, name: body.name } }, 201);
});
