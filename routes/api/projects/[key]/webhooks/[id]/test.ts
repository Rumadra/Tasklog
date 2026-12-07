import { defineHandler } from 'void';
import { apiContext, apiNotFound, digitsParam } from '#server/context.ts';
import { json, error } from '#server/http.ts';
import { projectFallback, requireProjectAdmin } from '#server/projects.ts';
import type { ProjectWebhookRow } from '#server/types.ts';
import { deliverSingleWebhook } from '#server/webhooks.ts';

export const POST = defineHandler(async (c) => {
  const id = digitsParam(c, 'id');
  // Only digits name a webhook; anything else is an unknown path under the project.
  if (id === null) return projectFallback(c);
  const { env } = apiContext(c);
  const { denied, user, project } = await requireProjectAdmin(c);
  if (denied) return denied;
  const whId = Number(id);
  // Id 0 is not an id, and this path needs one.
  if (!whId) return apiNotFound(c);

  const hook = await env.DB.prepare('SELECT * FROM project_webhooks WHERE id = ? AND project_id = ?')
    .bind(whId, project.id)
    .first<ProjectWebhookRow>();
  if (!hook) return error('Webhookが見つかりません', 404);
  const delivery = await deliverSingleWebhook(env, hook, {
    event: 'webhook.test',
    project,
    actor: user,
    payload: {
      issue_key: `${project.project_key}-0`,
      summary: `${project.name} からのWebhookテスト通知`,
      comment: 'Tasklog の Webhook 接続テストです。',
    },
  });
  return json({ delivery });
});
