import { nowSql, safeJsonParse } from './http.ts';
import type { BackgroundContext } from './db.ts';
import type { Env, ProjectRow, ProjectWebhookRow } from './types.ts';

export type WebhookProject = Pick<ProjectRow, 'id' | 'project_key' | 'name'> | null | undefined;

/** A signed-in user, or a bare display name for actors without an account such as inbound email senders. */
export type WebhookActor = { id?: number; user_id?: string; name?: string | null } | null | undefined;

/** Event payloads are free-form per event type and forwarded to the receiver as-is. */
export type WebhookEventPayload = Record<string, any>;

export interface WebhookEvent {
  event: string;
  project: WebhookProject;
  actor: WebhookActor;
  payload: WebhookEventPayload | null | undefined;
}

export interface WebhookDeliveryResult {
  webhook_id: number;
  status_code: number;
  ok: boolean;
  response_excerpt: string;
  duration_ms: number;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const EVENT_LABELS: Record<string, string> = {
  'issue.created': '課題を追加しました',
  'issue.updated': '課題を更新しました',
  'issue.commented': '課題にコメントしました',
  'issue.deleted': '課題を削除しました',
  'wiki.created': 'Wikiを追加しました',
  'wiki.updated': 'Wikiを更新しました',
  'file.uploaded': '共有ファイルをアップロードしました',
  'webhook.test': 'テスト通知を送信しました',
};

function buildPayload(
  format: string,
  { event, project, actor, payload, appUrl }: WebhookEvent & { appUrl: string }
): Record<string, unknown> {
  const baseUrl = String(appUrl || '').replace(/\/$/, '');
  const label = EVENT_LABELS[event] || event;
  const actorName = actor?.name || 'Tasklog';
  const issueKey = payload?.issue_key || '';
  const summary = payload?.summary || payload?.title || payload?.wiki_name || payload?.filename || '';
  const comment = payload?.comment || '';
  const targetUrl = issueKey
    ? `${baseUrl}/view/${issueKey}`
    : payload?.wiki_name
      ? `${baseUrl}/projects/${project?.project_key || ''}/wiki?page=${encodeURIComponent(payload.wiki_name)}`
      : `${baseUrl}/projects/${project?.project_key || ''}`;

  if (format === 'slack') {
    const titleLine = issueKey
      ? `[${project?.project_key || ''}] ${actorName} が${label}: <${targetUrl}|${issueKey} ${summary}>`
      : `[${project?.project_key || ''}] ${actorName} が${label}: ${summary}`;
    const lines = [titleLine];
    if (payload?.status_name) lines.push(`状態: *${payload.status_name}*`);
    if (comment) lines.push(`> ${String(comment).slice(0, 300)}`);
    return {
      text: lines.join('\n'),
      blocks: [
        {
          type: 'section',
          text: { type: 'mrkdwn', text: lines.join('\n') },
        },
      ],
    };
  }

  if (format === 'discord') {
    const colorMap: Record<string, number> = {
      'issue.created': 0x4caf93,
      'issue.updated': 0x4488c5,
      'issue.commented': 0x5eb5a6,
      'issue.deleted': 0xd9383a,
      'wiki.created': 0x7b639b,
      'wiki.updated': 0x7b639b,
      'file.uploaded': 0xd48244,
      'webhook.test': 0x4caf93,
    };
    return {
      content: `[${project?.project_key || 'TASKLOG'}] ${actorName} が${label}`,
      embeds: [
        {
          title: issueKey ? `${issueKey} ${summary}` : summary || label,
          url: targetUrl.startsWith('http') ? targetUrl : undefined,
          description: comment
            ? String(comment).slice(0, 500)
            : payload?.description
              ? String(payload.description).slice(0, 300)
              : undefined,
          color: colorMap[event] || 0x4caf93,
          footer: { text: `Tasklog • ${project?.name || ''}` },
          timestamp: new Date().toISOString(),
        },
      ],
    };
  }

  // Default: structured JSON payload
  return {
    event,
    timestamp: new Date().toISOString(),
    project: project ? { id: project.id, projectKey: project.project_key, name: project.name } : null,
    createdUser: actor ? { id: actor.id, userId: actor.user_id, name: actor.name } : null,
    content: payload || {},
    url: targetUrl,
  };
}

export async function deliverSingleWebhook(
  env: Pick<Env, 'DB' | 'APP_URL'>,
  webhook: ProjectWebhookRow,
  { event, project, actor, payload }: WebhookEvent
): Promise<WebhookDeliveryResult> {
  const started = Date.now();
  const bodyObj = buildPayload(webhook.payload_format, {
    event,
    project,
    actor,
    payload,
    appUrl: env.APP_URL || '',
  });
  const bodyStr = JSON.stringify(bodyObj);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'User-Agent': 'Tasklog-Webhook/2.0',
    'X-Tasklog-Event': event,
  };
  if (webhook.secret) {
    const sig = await hmacSha256Hex(webhook.secret, bodyStr);
    headers['X-Tasklog-Signature-256'] = `sha256=${sig}`;
  }

  let statusCode = 0;
  let ok = false;
  let excerpt = '';
  try {
    const res = await fetch(webhook.url, {
      method: 'POST',
      headers,
      body: bodyStr,
      signal: AbortSignal.timeout(8000),
    });
    statusCode = res.status;
    ok = res.ok;
    excerpt = (await res.text().catch(() => '')).slice(0, 240);
  } catch (err) {
    excerpt = String((err as Error | undefined)?.message || 'Network error').slice(0, 240);
  }
  const durationMs = Date.now() - started;
  const now = nowSql();

  try {
    await env.DB.prepare(`UPDATE project_webhooks SET last_status = ?, last_error = ?, last_triggered_at = ? WHERE id = ?`)
      .bind(statusCode, ok ? '' : excerpt, now, webhook.id)
      .run();
    await env.DB.prepare(
      `INSERT INTO webhook_deliveries (webhook_id, event, status_code, ok, response_excerpt, duration_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(webhook.id, event, statusCode, ok ? 1 : 0, excerpt, durationMs, now)
      .run();
  } catch (err) {
    console.error('Failed to record webhook delivery:', err);
  }

  return { webhook_id: webhook.id, status_code: statusCode, ok, response_excerpt: excerpt, duration_ms: durationMs };
}

/**
 * Dispatches all active project webhooks subscribed to `event`.
 * Runs via `ctx.waitUntil` when available so API latency stays low on Cloudflare Workers.
 */
export function dispatchProjectWebhooks(
  env: Pick<Env, 'DB' | 'APP_URL'>,
  ctx: BackgroundContext,
  {
    projectId,
    event,
    actor = null,
    payload = {},
  }: { projectId: number; event: string; actor?: WebhookActor; payload?: WebhookEventPayload }
): Promise<WebhookDeliveryResult[]> {
  const work = (async () => {
    try {
      const [project, hooksRes] = await Promise.all([
        env.DB.prepare('SELECT id, project_key, name FROM projects WHERE id = ?')
          .bind(projectId)
          .first<Pick<ProjectRow, 'id' | 'project_key' | 'name'>>(),
        env.DB.prepare('SELECT * FROM project_webhooks WHERE project_id = ? AND active = 1').bind(projectId).all<ProjectWebhookRow>(),
      ]);
      const hooks = hooksRes.results;
      if (hooks.length === 0) return [];
      const matched = hooks.filter((h) => {
        const events = safeJsonParse(h.events_json, []);
        return events.includes('*') || events.includes(event);
      });
      if (matched.length === 0) return [];
      return Promise.all(matched.map((hook) => deliverSingleWebhook(env, hook, { event, project, actor, payload })));
    } catch (err) {
      console.error('dispatchProjectWebhooks error:', err);
      return [];
    }
  })();

  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(work);
  }
  return work;
}
