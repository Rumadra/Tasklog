import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { recordActivity, trackRecent } from '#server/db.ts';
import { json, safeJsonParse } from '#server/http.ts';
import { requireIssue, updateIssue } from '#server/issues.ts';
import type { AttachmentRow, GithubEventRow, IssueCommentRow, IssueRow, IssueWatcherRow, UserRow } from '#server/types.ts';
import { dispatchProjectWebhooks } from '#server/webhooks.ts';

type StatusAndTypeColumns = {
  status_name: string | null;
  status_color: string | null;
  issue_type_name: string | null;
  issue_type_color: string | null;
};

type IssueDetail = IssueRow &
  StatusAndTypeColumns & {
    project_key: string;
    project_name: string;
    is_closed: number | null;
    assignee_name: string | null;
    assignee_handle: string | null;
    assignee_color: string | null;
    creator_name: string | null;
    creator_handle: string | null;
    creator_color: string | null;
    category_name: string | null;
    milestone_name: string | null;
  };

type IssueCommentItem = IssueCommentRow & {
  user_name: string | null;
  user_handle: string | null;
  user_color: string | null;
  star_count: number;
};

type ChildIssueItem = Pick<IssueRow, 'id' | 'issue_key' | 'summary' | 'due_date' | 'priority_id'> &
  StatusAndTypeColumns & { assignee_name: string | null; assignee_color: string | null };

type WatcherItem = Pick<IssueWatcherRow, 'user_id'> & Pick<UserRow, 'name' | 'avatar_color'>;

type RelationItem = Pick<IssueRow, 'id' | 'issue_key' | 'summary'> & StatusAndTypeColumns & { relation_id: number; relation_type: string };

// GET /api/issues/:keyOrId
export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, user, issue } = await requireIssue(c);
  if (denied) return denied;

  await trackRecent(env.DB, user.id, 'issue', issue.id);

  const [detail, comments, children, parent, attachments, watchers, starRow, ghEvents, relationsRes] = await Promise.all([
    env.DB.prepare(
      `SELECT i.*, p.project_key, p.name as project_name,
              st.name as status_name, st.color as status_color, st.is_closed,
              it.name as issue_type_name, it.color as issue_type_color,
              u.name as assignee_name, u.user_id as assignee_handle, u.avatar_color as assignee_color,
              cu.name as creator_name, cu.user_id as creator_handle, cu.avatar_color as creator_color,
              c.name as category_name,
              m.name as milestone_name
       FROM issues i
       JOIN projects p ON p.id = i.project_id
       LEFT JOIN statuses st ON st.id = i.status_id
       LEFT JOIN issue_types it ON it.id = i.issue_type_id
       LEFT JOIN users u ON u.id = i.assignee_id
       LEFT JOIN users cu ON cu.id = i.created_by
       LEFT JOIN categories c ON c.id = i.category_id
       LEFT JOIN milestones m ON m.id = i.milestone_id
       WHERE i.id = ?`
    )
      .bind(issue.id)
      .first<IssueDetail>(),
    env.DB.prepare(
      `SELECT cm.*, u.name as user_name, u.user_id as user_handle, u.avatar_color as user_color,
              (SELECT COUNT(*) FROM stars s WHERE s.target_type = 'comment' AND s.target_id = cm.id) as star_count
       FROM issue_comments cm
       LEFT JOIN users u ON u.id = cm.created_by
       WHERE cm.issue_id = ?
       ORDER BY cm.created_at ASC`
    )
      .bind(issue.id)
      .all<IssueCommentItem>(),
    env.DB.prepare(
      `SELECT i.id, i.issue_key, i.summary, i.due_date, i.priority_id,
              st.name as status_name, st.color as status_color,
              it.name as issue_type_name, it.color as issue_type_color,
              u.name as assignee_name, u.avatar_color as assignee_color
       FROM issues i
       LEFT JOIN statuses st ON st.id = i.status_id
       LEFT JOIN issue_types it ON it.id = i.issue_type_id
       LEFT JOIN users u ON u.id = i.assignee_id
       WHERE i.parent_issue_id = ?
       ORDER BY i.key_id ASC`
    )
      .bind(issue.id)
      .all<ChildIssueItem>(),
    issue.parent_issue_id
      ? env.DB.prepare('SELECT id, issue_key, summary FROM issues WHERE id = ?')
          .bind(issue.parent_issue_id)
          .first<Pick<IssueRow, 'id' | 'issue_key' | 'summary'>>()
      : Promise.resolve(null),
    env.DB.prepare(
      `SELECT a.*, u.name as uploader_name
       FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by
       WHERE a.issue_id = ? ORDER BY a.created_at DESC`
    )
      .bind(issue.id)
      .all<AttachmentRow & { uploader_name: string | null }>(),
    env.DB.prepare(`SELECT w.user_id, u.name, u.avatar_color FROM issue_watchers w JOIN users u ON u.id = w.user_id WHERE w.issue_id = ?`)
      .bind(issue.id)
      .all<WatcherItem>(),
    env.DB.prepare("SELECT COUNT(*) as c FROM stars WHERE target_type = 'issue' AND target_id = ?").bind(issue.id).first<{ c: number }>(),
    env.DB.prepare(`SELECT * FROM github_events WHERE project_id = ? AND linked_issue_keys_json LIKE ? ORDER BY created_at DESC LIMIT 20`)
      .bind(issue.project_id, `%"${issue.issue_key}"%`)
      .all<GithubEventRow>(),
    env.DB.prepare(
      `SELECT r.id as relation_id, r.relation_type, i.id, i.issue_key, i.summary,
              st.name as status_name, st.color as status_color,
              it.name as issue_type_name, it.color as issue_type_color
       FROM issue_relations r
       JOIN issues i ON i.id = CASE WHEN r.issue_id = ? THEN r.related_issue_id ELSE r.issue_id END
       LEFT JOIN statuses st ON st.id = i.status_id
       LEFT JOIN issue_types it ON it.id = i.issue_type_id
       WHERE r.issue_id = ? OR r.related_issue_id = ?`
    )
      .bind(issue.id, issue.id, issue.id)
      .all<RelationItem>()
      .catch(() => ({ results: [] })),
  ]);

  const watcherList = watchers.results;
  return json({
    issue: {
      ...detail,
      custom_fields: safeJsonParse(detail!.custom_fields_json, {}),
      star_count: starRow?.c || 0,
      is_watching: watcherList.some((w) => w.user_id === user.id),
    },
    comments: comments.results.map((c) => ({
      ...c,
      change_log: safeJsonParse(c.change_log_json, []),
    })),
    children: children.results,
    parent,
    attachments: attachments.results,
    watchers: watcherList,
    githubEvents: ghEvents.results,
    relations: relationsRes.results,
  });
});

// PATCH /api/issues/:keyOrId
export const PATCH = defineHandler(async (c) => {
  const { request, env, ctx } = apiContext(c);
  const { denied, user, issue } = await requireIssue(c);
  if (denied) return denied;
  return updateIssue(request, env, ctx, user, issue);
});

// DELETE /api/issues/:keyOrId
export const DELETE = defineHandler(async (c) => {
  const { env, ctx } = apiContext(c);
  const { denied, user, issue } = await requireIssue(c);
  if (denied) return denied;

  await recordActivity(env.DB, {
    projectId: issue.project_id,
    type: 4,
    content: { issue_key: issue.issue_key, summary: issue.summary },
    userId: user.id,
  });
  await env.DB.prepare('DELETE FROM issues WHERE id = ?').bind(issue.id).run();
  dispatchProjectWebhooks(env, ctx, {
    projectId: issue.project_id,
    event: 'issue.deleted',
    actor: user,
    payload: { issue_key: issue.issue_key, summary: issue.summary },
  });
  return json({ ok: true });
});
