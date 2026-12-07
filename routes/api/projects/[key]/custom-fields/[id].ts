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
  await env.DB.prepare('DELETE FROM custom_fields WHERE id = ? AND project_id = ?').bind(Number(id), project.id).run();
  return json({ ok: true });
});
