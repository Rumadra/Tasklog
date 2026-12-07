import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { requireProject } from '#server/projects.ts';

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, project } = await requireProject(c, 'NOT_FOUND');
  if (denied) return denied;
  const body = await parseBody(request);
  if (!body.name) return error('マイルストーン名を入力してください', 400);
  const res = await env.DB.prepare(
    'INSERT INTO milestones (project_id, name, description, start_date, release_due_date) VALUES (?, ?, ?, ?, ?)'
  )
    .bind(project.id, String(body.name).trim(), body.description || '', body.start_date || '', body.release_due_date || '')
    .run();
  return json(
    {
      milestone: {
        id: res.meta.last_row_id,
        project_id: project.id,
        name: body.name,
        start_date: body.start_date || '',
        release_due_date: body.release_due_date || '',
      },
    },
    201
  );
});
