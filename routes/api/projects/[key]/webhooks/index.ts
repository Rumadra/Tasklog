import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody, safeJsonParse } from '#server/http.ts';
import { DEFAULT_EVENTS, isValidHttpUrl } from '#server/project-webhooks.ts';
import { parseWebhookEvents } from '#server/webhooks.ts';
import { requireProjectAdmin } from '#server/projects.ts';
import type { ProjectWebhookRow } from '#server/types.ts';

type WebhookListItem = Pick<
  ProjectWebhookRow,
  | 'id'
  | 'project_id'
  | 'name'
  | 'url'
  | 'payload_format'
  | 'events_json'
  | 'active'
  | 'last_status'
  | 'last_error'
  | 'last_triggered_at'
  | 'created_at'
> & { has_secret: number };

export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, project } = await requireProjectAdmin(c);
  if (denied) return denied;

  const { results } = await env.DB.prepare(
    `SELECT id, project_id, name, url, payload_format, events_json, active,
            CASE WHEN secret != '' THEN 1 ELSE 0 END as has_secret,
            last_status, last_error, last_triggered_at, created_at
     FROM project_webhooks WHERE project_id = ? ORDER BY id DESC`
  )
    .bind(project.id)
    .all<WebhookListItem>();
  return json({
    webhooks: results.map((w) => ({
      ...w,
      events: safeJsonParse(w.events_json, DEFAULT_EVENTS),
    })),
  });
});

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user, project } = await requireProjectAdmin(c);
  if (denied) return denied;

  const body = await parseBody(request);
  const name = String(body.name || '').trim();
  const targetUrl = String(body.url || '').trim();
  const format = ['json', 'slack', 'discord'].includes(body.payload_format) ? body.payload_format : 'json';
  if (!name || !isValidHttpUrl(targetUrl)) {
    return error('Webhook名と有効なURL (https://...) を入力してください', 400);
  }
  const parsed = body.events === undefined ? { events: DEFAULT_EVENTS, error: null } : parseWebhookEvents(body.events);
  if (parsed.error !== null) return error(parsed.error, 400);
  const events = parsed.events;
  const res = await env.DB.prepare(
    `INSERT INTO project_webhooks (project_id, name, url, secret, payload_format, events_json, active, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      project.id,
      name,
      targetUrl,
      String(body.secret || '').trim(),
      format,
      JSON.stringify(events),
      body.active === false ? 0 : 1,
      user.id
    )
    .run();
  const created = await env.DB.prepare(
    `SELECT id, project_id, name, url, payload_format, events_json, active,
            CASE WHEN secret != '' THEN 1 ELSE 0 END as has_secret,
            last_status, last_error, last_triggered_at, created_at
     FROM project_webhooks WHERE id = ?`
  )
    .bind(res.meta.last_row_id)
    .first<WebhookListItem>();
  return json({ webhook: { ...created, events: safeJsonParse(created!.events_json, DEFAULT_EVENTS) } }, 201);
});
