import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { requireProject } from '#server/projects.ts';

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, project } = await requireProject(c, 'NOT_FOUND');
  if (denied) return denied;
  const body = await parseBody(request);
  const targetUserId = Number(body.user_id);
  if (!targetUserId) return error('ユーザーを指定してください', 400);
  const role = ['admin', 'member', 'guest'].includes(body.role) ? body.role : 'member';
  await env.DB.prepare(
    `INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)
       ON CONFLICT(project_id, user_id) DO UPDATE SET role = excluded.role`
  )
    .bind(project.id, targetUserId, role)
    .run();
  return json({ ok: true }, 201);
});
