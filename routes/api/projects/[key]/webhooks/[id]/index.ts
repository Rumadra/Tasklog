import { defineHandler } from 'void';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import { projectFallback, requireProjectAdmin } from '#server/projects.ts';
import { isValidHttpUrl } from '#server/project-webhooks.ts';
import { parseWebhookEvents } from '#server/webhooks.ts';
import type { ProjectWebhookRow } from '#server/types.ts';

export const PATCH = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  // Only digits name a webhook; anything else is an unknown path under the project.
  if (id === null) return projectFallback(c);
  const { request, env } = apiContext(c);
  const { denied, project } = await requireProjectAdmin(c);
  if (denied) return denied;
  const whId = Number(id);
  // Id 0 is not an id, and this method needs one.
  if (!whId) return apiNotFound(c);

  const existing = await env.DB.prepare('SELECT * FROM project_webhooks WHERE id = ? AND project_id = ?')
    .bind(whId, project.id)
    .first<ProjectWebhookRow>();
  if (!existing) return error('Webhookが見つかりません', 404);
  const body = await parseBody(request);
  const nextUrl = body.url !== undefined ? String(body.url).trim() : existing.url;
  if (!isValidHttpUrl(nextUrl)) return error('有効なURL (https://...) を入力してください', 400);
  const nextName = body.name !== undefined ? String(body.name).trim() || existing.name : existing.name;
  const nextSecret = body.secret !== undefined ? String(body.secret).trim() : existing.secret;
  const nextFormat = ['json', 'slack', 'discord'].includes(body.payload_format) ? body.payload_format : existing.payload_format;
  let nextEvents = existing.events_json;
  if (body.events !== undefined) {
    const parsed = parseWebhookEvents(body.events);
    if (parsed.error !== null) return error(parsed.error, 400);
    nextEvents = JSON.stringify(parsed.events);
  }
  const nextActive = body.active !== undefined ? (body.active ? 1 : 0) : existing.active;

  await env.DB.prepare(
    `UPDATE project_webhooks SET name = ?, url = ?, secret = ?, payload_format = ?, events_json = ?, active = ? WHERE id = ?`
  )
    .bind(nextName, nextUrl, nextSecret, nextFormat, nextEvents, nextActive, whId)
    .run();
  return json({ ok: true });
});

export const DELETE = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  // Only digits name a webhook; anything else is an unknown path under the project.
  if (id === null) return projectFallback(c);
  const { env } = apiContext(c);
  const { denied, project } = await requireProjectAdmin(c);
  if (denied) return denied;
  const whId = Number(id);
  // Id 0 is not an id, and this method needs one.
  if (!whId) return apiNotFound(c);

  await env.DB.prepare('DELETE FROM project_webhooks WHERE id = ? AND project_id = ?').bind(whId, project.id).run();
  return json({ ok: true });
});
