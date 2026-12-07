import { defineHandler } from 'void';
import { error, json } from '#server/http.ts';
import { requireProject, withProjectBody } from '#server/projects.ts';

export const POST = defineHandler(async (c) =>
  withProjectBody(c, await requireProject(c, 'NOT_FOUND'), async ({ env, project, body }) => {
    if (!body.name) return error('マイルストーン名を入力してください', 400);
    const startDate = body.start_date || '';
    const releaseDueDate = body.release_due_date || '';
    const res = await env.DB.prepare(
      'INSERT INTO milestones (project_id, name, description, start_date, release_due_date) VALUES (?, ?, ?, ?, ?)'
    )
      .bind(project.id, String(body.name).trim(), body.description || '', startDate, releaseDueDate)
      .run();
    return json(
      {
        milestone: {
          id: res.meta.last_row_id,
          project_id: project.id,
          name: body.name,
          start_date: startDate,
          release_due_date: releaseDueDate,
        },
      },
      201
    );
  })
);
