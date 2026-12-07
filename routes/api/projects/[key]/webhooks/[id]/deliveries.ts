import { defineHandler } from 'void';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { json, error } from '#server/http.ts';
import { projectFallback, requireProjectAdmin } from '#server/projects.ts';
import type { WebhookDeliveryRow } from '#server/types.ts';

export const GET = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  // Only digits name a webhook; anything else is an unknown path under the project.
  if (id === null) return projectFallback(c);
  const { env } = apiContext(c);
  const { denied, project } = await requireProjectAdmin(c);
  if (denied) return denied;
  const whId = Number(id);
  // Id 0 is not an id, and this path needs one.
  if (!whId) return apiNotFound(c);

  const [hookRes, deliveriesRes] = await env.DB.batch([
    env.DB.prepare('SELECT id FROM project_webhooks WHERE id = ? AND project_id = ?').bind(whId, project.id),
    env.DB.prepare('SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY id DESC LIMIT 20').bind(whId),
  ]);
  if (hookRes.results.length === 0) return error('Webhookが見つかりません', 404);
  return json({ deliveries: deliveriesRes.results as WebhookDeliveryRow[] });
});
