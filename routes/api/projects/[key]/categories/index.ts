import { defineHandler } from 'void';
import { error, json } from '#server/http.ts';
import { requireProject, withProjectBody } from '#server/projects.ts';

export const POST = defineHandler(async (c) =>
  withProjectBody(c, await requireProject(c, 'NOT_FOUND'), async ({ env, project, body }) => {
    if (!body.name) return error('カテゴリー名を入力してください', 400);
    const res = await env.DB.prepare('INSERT INTO categories (project_id, name) VALUES (?, ?)')
      .bind(project.id, String(body.name).trim())
      .run();
    return json({ category: { id: res.meta.last_row_id, project_id: project.id, name: body.name } }, 201);
  })
);
