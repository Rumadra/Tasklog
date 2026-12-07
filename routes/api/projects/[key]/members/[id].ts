import { defineHandler } from 'void';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { json } from '#server/http.ts';
import { requireProjectAdmin } from '#server/projects.ts';

export const DELETE = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, project } = await requireProjectAdmin(c, 'NOT_FOUND');
  if (denied) return denied;
  const id = digitsParam(c, 'id');
  if (id === null) return apiNotFound(c);
  await env.DB.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?').bind(project.id, Number(id)).run();
  return json({ ok: true });
});
