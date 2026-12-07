import { recordActivity } from './db.ts';
import { nowSql, extractIssueKeys } from './http.ts';
import { dispatchProjectWebhooks } from './webhooks.ts';
import type { Env, IssueRow, IssueTypeRow, ProjectRow, StatusRow, UserRow } from './types.ts';

/** The fields read from an inbound message. `text` stands in for `raw` when the body is already decoded. */
export interface InboundEmail {
  from: string;
  to: string;
  headers?: Pick<Headers, 'get'>;
  raw?: ReadableStream | null;
  text?: string;
}

/**
 * Inbound Email-to-Issue:
 * - Address `<PROJECT_KEY>@your-domain` creates a new issue in that project.
 * - If the subject contains an existing issue key (e.g. `[TASK-12]`), appends a comment to that issue.
 */
export async function handleInboundEmail(
  message: InboundEmail,
  env: Pick<Env, 'DB' | 'APP_URL'>,
  ctx: Pick<ExecutionContext, 'waitUntil'>
): Promise<void> {
  const fromEmail = String(message.from || '')
    .trim()
    .toLowerCase();
  const toEmail = String(message.to || '').trim();
  const rawSubject = String(message.headers?.get('subject') || '(件名なし)').trim();
  const subject = rawSubject.replace(/=\?utf-8\?b\?([^?]+)\?=/gi, (_, b64) => {
    try {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      return new TextDecoder('utf-8').decode(bytes);
    } catch {
      return _;
    }
  });
  const rawBody = message.raw ? await new Response(message.raw).text() : String(message.text || '');
  // Strip MIME headers if raw RFC822 message was supplied
  const splitIdx =
    rawBody.indexOf('\r\n\r\n') >= 0 ? rawBody.indexOf('\r\n\r\n') + 4 : rawBody.indexOf('\n\n') >= 0 ? rawBody.indexOf('\n\n') + 2 : 0;
  const bodyText = rawBody.slice(splitIdx).trim().slice(0, 10000);

  const sender = await env.DB.prepare('SELECT id, user_id, name FROM users WHERE LOWER(email) = ?')
    .bind(fromEmail)
    .first<Pick<UserRow, 'id' | 'user_id' | 'name'>>();
  const now = nowSql();

  // 1. Check if subject references an existing issue key -> append comment
  const keys = extractIssueKeys(subject);
  if (keys.length > 0) {
    const existing = await env.DB.prepare('SELECT * FROM issues WHERE UPPER(issue_key) = UPPER(?)').bind(keys[0]).first<IssueRow>();
    if (existing) {
      const content = `メール返信 (${fromEmail}):\n\n${bodyText}`;
      const cmRes = await env.DB.prepare(
        'INSERT INTO issue_comments (issue_id, content, change_log_json, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
        .bind(existing.id, content, '[]', sender?.id || null, now, now)
        .run();
      await recordActivity(env.DB, {
        projectId: existing.project_id,
        type: 3,
        issueId: existing.id,
        commentId: cmRes.meta.last_row_id,
        content: { issue_key: existing.issue_key, summary: existing.summary, comment: content.slice(0, 140) },
        userId: sender?.id || null,
      });
      dispatchProjectWebhooks(env, ctx, {
        projectId: existing.project_id,
        event: 'issue.commented',
        actor: sender || { name: fromEmail },
        payload: { issue_key: existing.issue_key, summary: existing.summary, comment: content },
      });
      return;
    }
  }

  // 2. Match target project by local part of recipient address (`TASK@domain` or `issues+TASK@domain`)
  const localPart = toEmail.split('@')[0] || '';
  const candidateKey = (localPart.includes('+') ? localPart.split('+').pop()! : localPart).toUpperCase();
  const project = await env.DB.prepare('SELECT * FROM projects WHERE UPPER(project_key) = ?').bind(candidateKey).first<ProjectRow>();
  if (!project) return;

  const [defType, defSt] = await Promise.all([
    env.DB.prepare('SELECT id FROM issue_types WHERE project_id = ? ORDER BY display_order ASC LIMIT 1')
      .bind(project.id)
      .first<Pick<IssueTypeRow, 'id'>>(),
    env.DB.prepare('SELECT id FROM statuses WHERE project_id = ? ORDER BY display_order ASC LIMIT 1')
      .bind(project.id)
      .first<Pick<StatusRow, 'id'>>(),
  ]);
  const nextSeq = (project.issue_seq || 0) + 1;
  await env.DB.prepare('UPDATE projects SET issue_seq = ?, updated_at = ? WHERE id = ?').bind(nextSeq, now, project.id).run();
  const issueKey = `${project.project_key}-${nextSeq}`;
  const desc = `送信元: ${fromEmail}\n\n${bodyText}`;
  const res = await env.DB.prepare(
    `INSERT INTO issues (project_id, key_id, issue_key, issue_type_id, summary, description, status_id, priority_id, created_by, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, ?, ?, ?)`
  )
    .bind(
      project.id,
      nextSeq,
      issueKey,
      defType?.id || null,
      subject,
      desc,
      defSt?.id || null,
      sender?.id || null,
      sender?.id || null,
      now,
      now
    )
    .run();
  await recordActivity(env.DB, {
    projectId: project.id,
    type: 1,
    issueId: res.meta.last_row_id,
    content: { issue_key: issueKey, summary: subject, description: desc.slice(0, 140) },
    userId: sender?.id || null,
  });
  dispatchProjectWebhooks(env, ctx, {
    projectId: project.id,
    event: 'issue.created',
    actor: sender || { name: fromEmail },
    payload: { issue_key: issueKey, summary: subject, description: desc.slice(0, 400) },
  });
}
