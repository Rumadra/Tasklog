import { nowSql } from './http.ts';
import { sendNotificationEmail } from './email.ts';
import type { EmailSendResult } from './email.ts';
import type { Env, ProjectRow, UserRow } from './types.ts';

export interface ActivityInput {
  projectId: number | null;
  type: number;
  issueId?: number | null;
  wikiId?: number | null;
  commentId?: number | null;
  content?: Record<string, unknown>;
  userId?: number | null;
}

export interface NotifyInput {
  userIds?: (number | null | undefined)[];
  senderId?: number | null;
  projectId?: number | null;
  issueId?: number | null;
  commentId?: number | null;
  activityId?: number | null;
  reason?: string;
}

export interface NotifyAndEmailInput extends Omit<NotifyInput, 'senderId'> {
  sender?: { id?: number | null; name?: string | null } | null;
  issueKey?: string;
  summary?: string;
  commentText?: string;
}

export type NotificationEmailOutcome = { userId: number } & EmailSendResult;

/** Anything that can keep background work alive past the response. */
export type BackgroundContext = Pick<ExecutionContext, 'waitUntil'> | null | undefined;

export const DEFAULT_ISSUE_TYPES = [
  { name: 'タスク', color: '#7EA800', display_order: 1 },
  { name: 'バグ', color: '#990000', display_order: 2 },
  { name: '要望', color: '#FF9200', display_order: 3 },
  { name: 'その他', color: '#2779CA', display_order: 4 },
];

export const DEFAULT_STATUSES = [
  { name: '未対応', color: '#ED8077', display_order: 1, is_closed: 0 },
  { name: '処理中', color: '#4488C5', display_order: 2, is_closed: 0 },
  { name: '処理済み', color: '#5EB5A6', display_order: 3, is_closed: 0 },
  { name: '完了', color: '#A1AF2F', display_order: 4, is_closed: 1 },
];

export const PRIORITIES = [
  { id: 2, name: '高' },
  { id: 3, name: '中' },
  { id: 4, name: '低' },
];

export const RESOLUTIONS = [
  { id: 0, name: '対応済み' },
  { id: 1, name: '対応しない' },
  { id: 2, name: '無効' },
  { id: 3, name: '重複' },
  { id: 4, name: '再現しない' },
];

export async function initProjectDefaults(
  db: D1Database,
  projectId: number,
  creatorId: number | null | undefined,
  projectName: string
): Promise<void> {
  for (const t of DEFAULT_ISSUE_TYPES) {
    await db
      .prepare('INSERT INTO issue_types (project_id, name, color, display_order) VALUES (?, ?, ?, ?)')
      .bind(projectId, t.name, t.color, t.display_order)
      .run();
  }
  for (const s of DEFAULT_STATUSES) {
    await db
      .prepare('INSERT INTO statuses (project_id, name, color, display_order, is_closed) VALUES (?, ?, ?, ?, ?)')
      .bind(projectId, s.name, s.color, s.display_order, s.is_closed)
      .run();
  }
  if (creatorId) {
    await db
      .prepare('INSERT OR IGNORE INTO project_members (project_id, user_id, role, pinned) VALUES (?, ?, ?, 0)')
      .bind(projectId, creatorId, 'admin')
      .run();
  }
  const welcomeContent = `# ${projectName} のWikiへようこそ！

Wikiを利用することで複数のユーザーでドキュメントを編集し、記録を残していくことができます。
プロジェクトの概要や必要な情報をWikiの最初のページにまとめておけば、新しいメンバーがスムーズにプロジェクトに参加できるようになるでしょう。

## このプロジェクトの概要

プロジェクトの簡単な説明を記載します。

## 期間

おおまかなスケジュールや重要なイベント、最終的な期限を記載します。

## 事前準備

このプロジェクトに参加する方は、以下の事前準備を行ってください。

- GitHubリポジトリのアクセス権確認
- 開発環境のセットアップ
- 関連する課題の確認
`;
  const wikiRes = await db
    .prepare('INSERT INTO wikis (project_id, name, content, tags_json, version, created_by, updated_by) VALUES (?, ?, ?, ?, 1, ?, ?)')
    .bind(projectId, 'Home', welcomeContent, '["ドキュメント"]', creatorId || null, creatorId || null)
    .run();

  if (wikiRes.meta.last_row_id) {
    await db
      .prepare('INSERT INTO wiki_revisions (wiki_id, version, name, content, updated_by) VALUES (?, 1, ?, ?, ?)')
      .bind(wikiRes.meta.last_row_id, 'Home', welcomeContent, creatorId || null)
      .run();
  }
}

export async function getProjectByKeyOrId(db: D1Database, keyOrId: string | number): Promise<ProjectRow | null> {
  if (/^\d+$/.test(String(keyOrId))) {
    return db.prepare('SELECT * FROM projects WHERE id = ?').bind(Number(keyOrId)).first<ProjectRow>();
  }
  return db.prepare('SELECT * FROM projects WHERE UPPER(project_key) = UPPER(?)').bind(String(keyOrId)).first<ProjectRow>();
}

export async function recordActivity(
  db: D1Database,
  { projectId, type, issueId = null, wikiId = null, commentId = null, content = {}, userId = null }: ActivityInput
): Promise<number | null> {
  const res = await db
    .prepare(
      `INSERT INTO activities (project_id, type, issue_id, wiki_id, comment_id, content_json, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(projectId, type, issueId, wikiId, commentId, JSON.stringify(content), userId, nowSql())
    .run();
  return res.meta.last_row_id || null;
}

export async function notifyUsers(
  db: D1Database,
  { userIds = [], senderId = null, projectId = null, issueId = null, commentId = null, activityId = null, reason = 'mention' }: NotifyInput
): Promise<number[]> {
  const unique = [...new Set(userIds.filter((id) => id && id !== senderId))] as number[];
  for (const uid of unique) {
    await db
      .prepare(
        `INSERT INTO notifications (user_id, project_id, issue_id, comment_id, activity_id, reason, is_read, sender_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .bind(uid, projectId, issueId, commentId, activityId, reason, senderId, nowSql())
      .run();
  }
  return unique;
}

/**
 * Creates in-app notifications AND sends real transactional notification emails
 * (via Cloudflare Email Service or Resend) to recipients who opted into email alerts.
 */
export async function notifyUsersAndEmail(
  env: Env,
  ctx: BackgroundContext,
  {
    userIds = [],
    sender = null,
    projectId = null,
    issueId = null,
    issueKey = '',
    summary = '',
    commentId = null,
    commentText = '',
    activityId = null,
    reason = 'mention',
  }: NotifyAndEmailInput
): Promise<NotificationEmailOutcome[]> {
  const recipients = await notifyUsers(env.DB, {
    userIds,
    senderId: sender?.id || null,
    projectId,
    issueId,
    commentId,
    activityId,
    reason,
  });
  if (recipients.length === 0) return [];

  const sendJob = (async () => {
    const results: NotificationEmailOutcome[] = [];
    for (const uid of recipients) {
      const u = await env.DB.prepare('SELECT email, email_notifications FROM users WHERE id = ?')
        .bind(uid)
        .first<Pick<UserRow, 'email' | 'email_notifications'>>();
      if (!u?.email || u.email_notifications === 0) continue;
      const r = await sendNotificationEmail(env, env.DB, {
        toEmail: u.email,
        issueKey,
        summary,
        commentText,
        actorName: sender?.name || 'Tasklog',
        reason,
      });
      results.push({ userId: uid, ...r });
    }
    return results;
  })();

  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(sendJob);
  }
  return sendJob;
}

export async function trackRecent(
  db: D1Database,
  userId: number | null | undefined,
  targetType: 'issue' | 'wiki' | 'project',
  targetId: number | null | undefined
): Promise<void> {
  if (!userId || !targetId) return;
  await db
    .prepare(
      `INSERT INTO recently_viewed (user_id, target_type, target_id, viewed_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, target_type, target_id) DO UPDATE SET viewed_at = excluded.viewed_at`
    )
    .bind(userId, targetType, targetId, nowSql())
    .run();
}
