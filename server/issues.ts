import type { CloudContext } from 'void';
import { requireAuth } from './auth.ts';
import { apiContext, rawParam } from './context.ts';
import { json, error, parseBody, nowSql, extractMentions, safeJsonParse } from './http.ts';
import { recordActivity, notifyUsersAndEmail, PRIORITIES, RESOLUTIONS } from './db.ts';
import type { BackgroundContext } from './db.ts';
import { claimInlineAttachments } from './files.ts';
import { projectRole } from './projects.ts';
import { dispatchProjectWebhooks } from './webhooks.ts';
import type {
  AuthUser,
  CustomFieldRow,
  Env,
  IssueRow,
  IssueTypeRow,
  IssueWatcherRow,
  ProjectRow,
  RequestBody,
  StatusRow,
  UserRow,
} from './types.ts';

export const PRIORITY_MAP: Record<number, string> = Object.fromEntries(PRIORITIES.map((p) => [p.id, p.name]));
const RESOLUTION_MAP: Record<number, string> = Object.fromEntries(RESOLUTIONS.map((r) => [r.id, r.name]));

interface ChangeLogEntry {
  field: keyof IssueRow;
  label: string;
  old: unknown;
  new: unknown;
}

type NameRow = { name: string };

/** Custom field values of one issue, keyed by the custom field id as a string. */
export type CustomFieldValues = Partial<Record<string, string | number>>;

/**
 * Applies the `custom_fields` object of a request to `current` against the project's definitions:
 * an empty value clears the field, a value must fit the field's type and options, and every required
 * field must hold a value afterwards. Values of fields that no longer exist are dropped.
 */
export async function mergeCustomFields(
  db: D1Database,
  projectId: number,
  input: unknown,
  current: CustomFieldValues
): Promise<CustomFieldCheck> {
  const { results: fields } = await db
    .prepare('SELECT * FROM custom_fields WHERE project_id = ? ORDER BY display_order ASC, id ASC')
    .bind(projectId)
    .all<CustomFieldRow>();
  return checkCustomFields(fields, input, current);
}

type CustomFieldCheck =
  { values: CustomFieldValues; fields: CustomFieldRow[]; error: null } | { values: null; fields: null; error: string };

/** `mergeCustomFields` against definitions already loaded. */
export function checkCustomFields(fields: CustomFieldRow[], input: unknown, current: CustomFieldValues): CustomFieldCheck {
  const fail = (message: string) => ({ values: null, fields: null, error: message });
  const given = input ?? {};
  if (typeof given !== 'object' || Array.isArray(given))
    return fail('custom_fields はカスタム属性IDをキーにしたオブジェクトで指定してください');

  const merged: CustomFieldValues = {};
  for (const field of fields) {
    if (current[field.id] !== undefined) merged[field.id] = current[field.id];
  }
  for (const [key, raw] of Object.entries(given as Record<string, unknown>)) {
    const field = fields.find((f) => String(f.id) === key);
    if (!field) return fail(`このプロジェクトにないカスタム属性です: ${key}`);
    if (raw === null || raw === undefined || String(raw).trim() === '') {
      delete merged[key];
      continue;
    }
    const text = String(raw).trim();
    if (field.field_type === 'number') {
      const n = Number(text);
      if (!Number.isFinite(n)) return fail(`「${field.name}」には数値を入力してください`);
      merged[key] = n;
    } else if (field.field_type === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return fail(`「${field.name}」には YYYY-MM-DD 形式の日付を入力してください`);
      merged[key] = text;
    } else if (field.field_type === 'select') {
      const options: unknown[] = safeJsonParse(field.options_json, []);
      if (!options.map(String).includes(text)) return fail(`「${field.name}」の選択肢にない値です: ${text}`);
      merged[key] = text;
    } else {
      merged[key] = field.field_type === 'textarea' ? String(raw) : text;
    }
  }
  const missing = fields.find((f) => f.required && merged[f.id] === undefined);
  if (missing) return fail(`「${missing.name}」は必須です`);
  return { values: merged, fields, error: null };
}

/**
 * Why `parentId` cannot be the parent of an issue in the project (of `childId` when it exists), or null when it can:
 * the project must use parent and child issues, and the parent must be another issue of the same project
 * that is not itself a child of the issue.
 */
export async function parentIssueError(
  db: D1Database,
  projectId: number,
  parentId: number,
  childId: number | null
): Promise<string | null> {
  const project = await db
    .prepare('SELECT subtasking_enabled FROM projects WHERE id = ?')
    .bind(projectId)
    .first<Pick<ProjectRow, 'subtasking_enabled'>>();
  if (!project?.subtasking_enabled) return 'このプロジェクトでは親子課題を使用しない設定になっています';
  const parent = await db
    .prepare('SELECT id, project_id, parent_issue_id FROM issues WHERE id = ?')
    .bind(parentId)
    .first<Pick<IssueRow, 'id' | 'project_id' | 'parent_issue_id'>>();
  if (!parent || parent.project_id !== projectId) return '親課題には同じプロジェクトの課題を指定してください';
  if (childId !== null && (parent.id === childId || parent.parent_issue_id === childId))
    return 'この課題自身やその子課題は親課題にできません';
  return null;
}

const PROJECT_OWNED = [
  { field: 'status_id', table: 'statuses', label: '状態' },
  { field: 'issue_type_id', table: 'issue_types', label: '種別' },
  { field: 'category_id', table: 'categories', label: 'カテゴリー' },
  { field: 'milestone_id', table: 'milestones', label: 'マイルストーン' },
] as const;

/**
 * Why an issue of `projectId` cannot take what `body` names, or null: a status, type, category, or milestone must
 * belong to the project, and an assignee must be able to open it. With `current`, a value the issue already holds
 * passes, so an issue whose assignee has since left the project can still be edited.
 */
async function issueReferenceError(db: D1Database, projectId: number, body: RequestBody, current: IssueRow | null): Promise<string | null> {
  for (const { field, table, label } of PROJECT_OWNED) {
    const id = Number(body[field]) || null;
    if (id === null || id === current?.[field]) continue;
    const owned = await db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND project_id = ?`).bind(id, projectId).first();
    if (!owned) return `${label}にはこのプロジェクトのものを指定してください`;
  }
  const assigneeId = Number(body.assignee_id) || null;
  if (assigneeId !== null && assigneeId !== current?.assignee_id) {
    const canOpen = await db
      .prepare(
        `SELECT 1 FROM users u WHERE u.id = ? AND (u.role = 'admin'
           OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = ? AND pm.user_id = u.id))`
      )
      .bind(assigneeId, projectId)
      .first();
    if (!canOpen) return '担当者にはこのプロジェクトのメンバーを指定してください';
  }
  return null;
}

declare const checkedIssueInput: unique symbol;
/** The body of a new issue after `checkIssueInput` found that everything it names belongs to the project. */
export type CheckedIssueInput = RequestBody & { readonly [checkedIssueInput]: true };

/** Checks what the body of a new issue names against the project: status, type, category, milestone, assignee, and parent issue. */
export async function checkIssueInput(
  db: D1Database,
  projectId: number,
  body: RequestBody
): Promise<{ error: string; input: null } | { error: null; input: CheckedIssueInput }> {
  const referenceError = await issueReferenceError(db, projectId, body, null);
  if (referenceError) return { error: referenceError, input: null };
  if (body.parent_issue_id) {
    const parentError = await parentIssueError(db, projectId, Number(body.parent_issue_id), null);
    if (parentError) return { error: parentError, input: null };
  }
  return { error: null, input: body as CheckedIssueInput };
}

export async function resolveMentionUserIds(db: D1Database, text: string): Promise<number[]> {
  const handles = extractMentions(text);
  if (handles.length === 0) return [];
  const { results } = await db
    .prepare('SELECT id FROM users WHERE LOWER(user_id) IN (SELECT LOWER(value) FROM json_each(?))')
    .bind(JSON.stringify(handles))
    .all<Pick<UserRow, 'id'>>();
  return results.map((r) => r.id);
}

export async function getIssueByKeyOrId(db: D1Database, keyOrId: string | number): Promise<IssueRow | null> {
  if (/^\d+$/.test(String(keyOrId))) {
    return db.prepare('SELECT * FROM issues WHERE id = ?').bind(Number(keyOrId)).first<IssueRow>();
  }
  return db.prepare('SELECT * FROM issues WHERE issue_key = UPPER(?)').bind(String(keyOrId)).first<IssueRow>();
}

/**
 * Either a response to return as-is, or the signed-in user and the issue named by `:key`.
 * Destructure it so that returning `denied` narrows `user` and `issue` to non-null.
 */
export type IssueGuard = { denied: Response; user: null; issue: null } | { denied: null; user: AuthUser; issue: IssueRow };

/** The checks every `/api/issues/:key(/...)` request passes first: sign-in, the issue lookup, then membership of its project. */
export async function requireIssue(c: CloudContext): Promise<IssueGuard> {
  const { env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return { denied, user: null, issue: null };

  const issue = await getIssueByKeyOrId(env.DB, decodeURIComponent(rawParam(c, 'key')));
  if (!issue || !(await projectRole(env.DB, user, issue.project_id))) {
    return { denied: error('課題が見つかりません', 404, 'NOT_FOUND'), user: null, issue: null };
  }
  return { denied: null, user, issue };
}

/** PATCH /api/issues/:keyOrId, also reached from POST /api/issues/:keyOrId/comments with a rebuilt request. */
export async function updateIssue(request: Request, env: Env, ctx: BackgroundContext, user: AuthUser, issue: IssueRow): Promise<Response> {
  const result = await applyIssueUpdate(env, ctx, user, issue, await parseBody(request), new URL(request.url).origin);
  if (result.error !== null) return error(result.error, 400);
  return json({ issue: result.issue, changeLog: result.changeLog, commentId: result.commentId });
}

export type IssueUpdateResult =
  | { error: string; issue: null; changeLog: null; commentId: null }
  | { error: null; issue: IssueRow; changeLog: ChangeLogEntry[]; commentId: number | null };

/**
 * Changes the fields `body` names, records the change log comment, the activity, notifications and the webhook.
 * `commentId` is null when nothing changed and no comment was given, so nothing was recorded.
 */
export async function applyIssueUpdate(
  env: Env,
  ctx: BackgroundContext,
  user: AuthUser,
  issue: IssueRow,
  body: RequestBody,
  /** The site origin that links in notification mail point to. */
  origin: string
): Promise<IssueUpdateResult> {
  const referenceError = await issueReferenceError(env.DB, issue.project_id, body, issue);
  if (referenceError) return { error: referenceError, issue: null, changeLog: null, commentId: null };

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

  if (body.parent_issue_id && Number(body.parent_issue_id) !== issue.parent_issue_id) {
    const parentError = await parentIssueError(env.DB, issue.project_id, Number(body.parent_issue_id), issue.id);
    if (parentError) return { error: parentError, issue: null, changeLog: null, commentId: null };
  }
  if (body.custom_fields !== undefined) {
    const current: CustomFieldValues = safeJsonParse(issue.custom_fields_json, {});
    const merged = await mergeCustomFields(env.DB, issue.project_id, body.custom_fields, current);
    if (merged.error !== null) return { error: merged.error, issue: null, changeLog: null, commentId: null };
    for (const field of merged.fields) {
      const before = current[field.id] ?? null;
      const after = merged.values[field.id] ?? null;
      if (String(before ?? '') !== String(after ?? '')) {
        changeLog.push({ field: 'custom_fields_json', label: field.name, old: before ?? '未設定', new: after ?? '未設定' });
      }
    }
    if (JSON.stringify(merged.values) !== JSON.stringify(current)) {
      updates.push('custom_fields_json = ?');
      vals.push(JSON.stringify(merged.values));
    }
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
      origin,
      projectId: issue.project_id,
      issueId: issue.id,
      issueKey: issue.issue_key,
      summary: body.summary || issue.summary,
      commentId,
      commentText,
      changes: changeLog,
      activityId,
      reason: commentText ? 'comment' : 'update',
      mentionedIds: mentioned,
      assigneeId: changeLog.some((c) => c.field === 'assignee_id') ? Number(body.assignee_id) || null : null,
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
  return { error: null, issue: updated!, changeLog, commentId };
}

/**
 * Adds an issue to `project` with the next key, then records its activity, notifies the assignee,
 * the chosen users and those mentioned in the description, and sends the `issue.created` webhook.
 * `customFields` must already be checked with `mergeCustomFields`.
 */
export async function createIssue(
  env: Env,
  ctx: BackgroundContext,
  user: AuthUser,
  project: Pick<ProjectRow, 'id' | 'project_key'>,
  body: CheckedIssueInput,
  /** The site origin that links in notification mail point to. */
  origin: string,
  customFields: CustomFieldValues = {}
): Promise<IssueRow> {
  const summary = String(body.summary || '').trim();
  const description = String(body.description || '');
  let issueTypeId = body.issue_type_id ? Number(body.issue_type_id) : null;
  if (!issueTypeId) {
    const defType = await env.DB.prepare('SELECT id FROM issue_types WHERE project_id = ? ORDER BY display_order ASC LIMIT 1')
      .bind(project.id)
      .first<Pick<IssueTypeRow, 'id'>>();
    issueTypeId = defType?.id || null;
  }
  let statusId = body.status_id ? Number(body.status_id) : null;
  if (!statusId) {
    const defSt = await env.DB.prepare('SELECT id FROM statuses WHERE project_id = ? ORDER BY display_order ASC LIMIT 1')
      .bind(project.id)
      .first<Pick<StatusRow, 'id'>>();
    statusId = defSt?.id || null;
  }

  const now = nowSql();
  const seqRow = await env.DB.prepare('UPDATE projects SET issue_seq = issue_seq + 1, updated_at = ? WHERE id = ? RETURNING issue_seq')
    .bind(now, project.id)
    .first<Pick<ProjectRow, 'issue_seq'>>();
  const nextSeq = seqRow!.issue_seq;
  const issueKey = `${project.project_key}-${nextSeq}`;
  const hours = (v: unknown) => (v !== '' && v != null ? Number(v) : null);
  const res = await env.DB.prepare(
    `INSERT INTO issues (
      project_id, key_id, issue_key, parent_issue_id, issue_type_id, summary, description,
      status_id, priority_id, assignee_id, category_id, milestone_id,
      start_date, due_date, estimated_hours, actual_hours, custom_fields_json,
      created_by, updated_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      project.id,
      nextSeq,
      issueKey,
      body.parent_issue_id ? Number(body.parent_issue_id) : null,
      issueTypeId,
      summary,
      description,
      statusId,
      body.priority_id ? Number(body.priority_id) : 3,
      body.assignee_id ? Number(body.assignee_id) : null,
      body.category_id ? Number(body.category_id) : null,
      body.milestone_id ? Number(body.milestone_id) : null,
      String(body.start_date || ''),
      String(body.due_date || ''),
      hours(body.estimated_hours),
      hours(body.actual_hours),
      JSON.stringify(customFields),
      user.id,
      user.id,
      now,
      now
    )
    .run();

  const issueId = res.meta.last_row_id;
  await claimInlineAttachments(env.DB, { projectId: project.id, userId: user.id, text: description, issueId });
  const activityId = await recordActivity(env.DB, {
    projectId: project.id,
    type: 1,
    issueId,
    content: { issue_key: issueKey, summary, description: description.slice(0, 140) },
    userId: user.id,
  });

  const notifyList: number[] = [];
  if (body.assignee_id) notifyList.push(Number(body.assignee_id));
  if (Array.isArray(body.notify_user_ids)) notifyList.push(...body.notify_user_ids.map(Number));
  const mentioned = await resolveMentionUserIds(env.DB, description);
  notifyList.push(...mentioned);
  await notifyUsersAndEmail(env, ctx, {
    userIds: notifyList,
    sender: user,
    origin,
    projectId: project.id,
    issueId,
    issueKey,
    summary,
    description,
    activityId,
    reason: 'create',
    mentionedIds: mentioned,
    assigneeId: body.assignee_id ? Number(body.assignee_id) : null,
  });

  dispatchProjectWebhooks(env, ctx, {
    projectId: project.id,
    event: 'issue.created',
    actor: user,
    payload: { issue_id: issueId, issue_key: issueKey, summary, description: description.slice(0, 500) },
  });

  return (await env.DB.prepare('SELECT * FROM issues WHERE id = ?').bind(issueId).first<IssueRow>())!;
}
