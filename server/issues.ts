import type { CloudContext } from 'void';
import { requireAuth } from './auth.ts';
import { apiContext, rawParam } from './context.ts';
import { json, error, parseBody, nowSql, extractMentions } from './http.ts';
import { recordActivity, notifyUsersAndEmail, PRIORITIES, RESOLUTIONS } from './db.ts';
import type { BackgroundContext } from './db.ts';
import { dispatchProjectWebhooks } from './webhooks.ts';
import type { AuthUser, Env, IssueRow, IssueWatcherRow, UserRow } from './types.ts';

export const PRIORITY_MAP: Record<number, string> = Object.fromEntries(PRIORITIES.map((p) => [p.id, p.name]));
const RESOLUTION_MAP: Record<number, string> = Object.fromEntries(RESOLUTIONS.map((r) => [r.id, r.name]));

interface ChangeLogEntry {
  field: keyof IssueRow;
  label: string;
  old: unknown;
  new: unknown;
}

type NameRow = { name: string };

export async function resolveMentionUserIds(db: D1Database, text: string): Promise<number[]> {
  const handles = extractMentions(text);
  if (handles.length === 0) return [];
  const { results } = await db
    .prepare(`SELECT id FROM users WHERE LOWER(user_id) IN (${handles.map(() => 'LOWER(?)').join(',')})`)
    .bind(...handles)
    .all<Pick<UserRow, 'id'>>();
  return results.map((r) => r.id);
}

export async function getIssueByKeyOrId(db: D1Database, keyOrId: string | number): Promise<IssueRow | null> {
  if (/^\d+$/.test(String(keyOrId))) {
    return db.prepare('SELECT * FROM issues WHERE id = ?').bind(Number(keyOrId)).first<IssueRow>();
  }
  return db.prepare('SELECT * FROM issues WHERE UPPER(issue_key) = UPPER(?)').bind(String(keyOrId)).first<IssueRow>();
}

/**
 * Either a response to return as-is, or the signed-in user and the issue named by `:key`.
 * Destructure it so that returning `denied` narrows `user` and `issue` to non-null.
 */
export type IssueGuard = { denied: Response; user: null; issue: null } | { denied: null; user: AuthUser; issue: IssueRow };

/** The checks every `/api/issues/:key(/...)` request passes first: sign-in, then the issue lookup. */
export async function requireIssue(c: CloudContext): Promise<IssueGuard> {
  const { env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return { denied, user: null, issue: null };

  const issue = await getIssueByKeyOrId(env.DB, decodeURIComponent(rawParam(c, 'key')));
  if (!issue) return { denied: error('課題が見つかりません', 404, 'NOT_FOUND'), user: null, issue: null };
  return { denied: null, user, issue };
}

/** PATCH /api/issues/:keyOrId, also reached from POST /api/issues/:keyOrId/comments with a rebuilt request. */
export async function updateIssue(request: Request, env: Env, ctx: BackgroundContext, user: AuthUser, issue: IssueRow): Promise<Response> {
  const body = await parseBody(request);
  const changeLog: ChangeLogEntry[] = [];
  const updates: string[] = [];
  const vals: unknown[] = [];

  const checkChange = async (field: keyof IssueRow, label: string, newVal: unknown, lookupFn?: (v: unknown) => Promise<string>) => {
    if (newVal === undefined) return;
    const oldVal = issue[field];
    const normNew = newVal === '' ? null : newVal;
    const normOld = oldVal === '' ? null : oldVal;
    if (String(normNew ?? '') !== String(normOld ?? '')) {
      updates.push(`${field} = ?`);
      vals.push(
        field === 'start_date' || field === 'due_date' || field === 'summary' || field === 'description' ? String(newVal || '') : normNew
      );
      const oldDisp = lookupFn ? await lookupFn(normOld) : (normOld ?? '未設定');
      const newDisp = lookupFn ? await lookupFn(normNew) : (normNew ?? '未設定');
      changeLog.push({ field, label, old: oldDisp, new: newDisp });
    }
  };

  const lookupStatus = async (id: unknown) => {
    if (!id) return '未設定';
    const r = await env.DB.prepare('SELECT name FROM statuses WHERE id = ?').bind(id).first<NameRow>();
    return r?.name || String(id);
  };
  const lookupType = async (id: unknown) => {
    if (!id) return '未設定';
    const r = await env.DB.prepare('SELECT name FROM issue_types WHERE id = ?').bind(id).first<NameRow>();
    return r?.name || String(id);
  };
  const lookupUser = async (id: unknown) => {
    if (!id) return '未設定';
    const r = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(id).first<NameRow>();
    return r?.name || String(id);
  };
  const lookupCategory = async (id: unknown) => {
    if (!id) return '未設定';
    const r = await env.DB.prepare('SELECT name FROM categories WHERE id = ?').bind(id).first<NameRow>();
    return r?.name || String(id);
  };
  const lookupMilestone = async (id: unknown) => {
    if (!id) return '未設定';
    const r = await env.DB.prepare('SELECT name FROM milestones WHERE id = ?').bind(id).first<NameRow>();
    return r?.name || String(id);
  };

  await checkChange('summary', '件名', body.summary);
  await checkChange('description', '詳細', body.description);
  await checkChange(
    'status_id',
    '状態',
    body.status_id !== undefined ? (body.status_id ? Number(body.status_id) : null) : undefined,
    lookupStatus
  );
  await checkChange(
    'issue_type_id',
    '種別',
    body.issue_type_id !== undefined ? (body.issue_type_id ? Number(body.issue_type_id) : null) : undefined,
    lookupType
  );
  await checkChange(
    'priority_id',
    '優先度',
    body.priority_id !== undefined ? Number(body.priority_id) : undefined,
    async (v) => PRIORITY_MAP[v as number] || '未設定'
  );
  await checkChange(
    'resolution_id',
    '完了理由',
    body.resolution_id !== undefined
      ? body.resolution_id === '' || body.resolution_id === null
        ? null
        : Number(body.resolution_id)
      : undefined,
    async (v) => (v == null ? '未設定' : RESOLUTION_MAP[v as number] || String(v))
  );
  await checkChange(
    'assignee_id',
    '担当者',
    body.assignee_id !== undefined ? (body.assignee_id ? Number(body.assignee_id) : null) : undefined,
    lookupUser
  );
  await checkChange(
    'category_id',
    'カテゴリー',
    body.category_id !== undefined ? (body.category_id ? Number(body.category_id) : null) : undefined,
    lookupCategory
  );
  await checkChange(
    'milestone_id',
    'マイルストーン',
    body.milestone_id !== undefined ? (body.milestone_id ? Number(body.milestone_id) : null) : undefined,
    lookupMilestone
  );
  await checkChange(
    'parent_issue_id',
    '親課題',
    body.parent_issue_id !== undefined ? (body.parent_issue_id ? Number(body.parent_issue_id) : null) : undefined
  );
  await checkChange('start_date', '開始日', body.start_date);
  await checkChange('due_date', '期限日', body.due_date);
  await checkChange(
    'estimated_hours',
    '予定時間',
    body.estimated_hours !== undefined
      ? body.estimated_hours === '' || body.estimated_hours === null
        ? null
        : Number(body.estimated_hours)
      : undefined
  );
  await checkChange(
    'actual_hours',
    '実績時間',
    body.actual_hours !== undefined
      ? body.actual_hours === '' || body.actual_hours === null
        ? null
        : Number(body.actual_hours)
      : undefined
  );

  if (body.custom_fields !== undefined) {
    updates.push('custom_fields_json = ?');
    vals.push(JSON.stringify(body.custom_fields));
  }

  const commentText = String(body.comment || '').trim();
  const now = nowSql();

  if (updates.length > 0) {
    updates.push('updated_by = ?', 'updated_at = ?');
    vals.push(user.id, now, issue.id);
    await env.DB.prepare(`UPDATE issues SET ${updates.join(', ')} WHERE id = ?`)
      .bind(...vals)
      .run();
  }

  let commentId: number | null = null;
  if (changeLog.length > 0 || commentText) {
    const cmRes = await env.DB.prepare(
      'INSERT INTO issue_comments (issue_id, content, change_log_json, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind(issue.id, commentText, JSON.stringify(changeLog), user.id, now, now)
      .run();
    commentId = cmRes.meta.last_row_id;

    const activityId = await recordActivity(env.DB, {
      projectId: issue.project_id,
      type: changeLog.length > 0 ? 2 : 3,
      issueId: issue.id,
      commentId,
      content: {
        issue_key: issue.issue_key,
        summary: body.summary || issue.summary,
        comment: commentText.slice(0, 140),
        change_log: changeLog,
      },
      userId: user.id,
    });

    const watcherRows = await env.DB.prepare('SELECT user_id FROM issue_watchers WHERE issue_id = ?')
      .bind(issue.id)
      .all<Pick<IssueWatcherRow, 'user_id'>>();
    const notifyIds = watcherRows.results.map((w) => w.user_id);
    if (body.assignee_id) notifyIds.push(Number(body.assignee_id));
    else if (issue.assignee_id) notifyIds.push(issue.assignee_id);
    if (Array.isArray(body.notify_user_ids)) notifyIds.push(...body.notify_user_ids.map(Number));
    const mentioned = await resolveMentionUserIds(env.DB, commentText);
    notifyIds.push(...mentioned);

    await notifyUsersAndEmail(env, ctx, {
      userIds: notifyIds,
      sender: user,
      projectId: issue.project_id,
      issueId: issue.id,
      issueKey: issue.issue_key,
      summary: body.summary || issue.summary,
      commentId,
      commentText,
      activityId,
      reason: mentioned.length > 0 ? 'mention' : commentText ? 'comment' : 'assign',
    });

    const statusName = changeLog.find((c) => c.field === 'status_id')?.new || (await lookupStatus(body.status_id ?? issue.status_id));
    dispatchProjectWebhooks(env, ctx, {
      projectId: issue.project_id,
      event: commentText && changeLog.length === 0 ? 'issue.commented' : 'issue.updated',
      actor: user,
      payload: {
        issue_id: issue.id,
        issue_key: issue.issue_key,
        summary: body.summary || issue.summary,
        status_name: statusName,
        comment: commentText,
        change_log: changeLog,
      },
    });
  }

  const updated = await env.DB.prepare('SELECT * FROM issues WHERE id = ?').bind(issue.id).first<IssueRow>();
  return json({ issue: updated, changeLog, commentId });
}
