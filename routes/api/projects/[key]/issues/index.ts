import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { recordActivity, notifyUsersAndEmail } from '#server/db.ts';
import { json, error, parseBody, nowSql, csvEscape } from '#server/http.ts';
import { PRIORITY_MAP, resolveMentionUserIds } from '#server/issues.ts';
import { requireProject } from '#server/projects.ts';
import type { IssueRow, IssueTypeRow, StatusRow } from '#server/types.ts';
import { dispatchProjectWebhooks } from '#server/webhooks.ts';

type IssueListItem = IssueRow & {
  project_key: string;
  status_name: string | null;
  status_color: string | null;
  is_closed: number | null;
  issue_type_name: string | null;
  issue_type_color: string | null;
  assignee_name: string | null;
  assignee_handle: string | null;
  assignee_color: string | null;
  creator_name: string | null;
  category_name: string | null;
  milestone_name: string | null;
  child_count: number;
  child_closed_count: number;
  comment_count: number;
  attachment_count: number;
  star_count: number;
};

// List issues
export const GET = defineHandler(async (c) => {
  const { env, url } = apiContext(c);
  const { denied, project } = await requireProject(c);
  if (denied) return denied;

  const sp = url.searchParams;
  const where = ['i.project_id = ?'];
  const params: (string | number)[] = [project.id];

  const statusParam = sp.get('statusId');
  if (statusParam === 'not_closed') {
    where.push('COALESCE(st.is_closed, 0) = 0');
  } else if (statusParam) {
    const sids = statusParam.split(',').map(Number).filter(Boolean);
    if (sids.length) {
      where.push(`i.status_id IN (${sids.map(() => '?').join(',')})`);
      params.push(...sids);
    }
  }

  for (const [qp, col] of [
    ['issueTypeId', 'i.issue_type_id'],
    ['categoryId', 'i.category_id'],
    ['milestoneId', 'i.milestone_id'],
    ['assigneeId', 'i.assignee_id'],
    ['priorityId', 'i.priority_id'],
  ]) {
    const v = sp.get(qp);
    if (v === 'unassigned' && col === 'i.assignee_id') {
      where.push('i.assignee_id IS NULL');
    } else if (v) {
      const nums = v.split(',').map(Number).filter(Boolean);
      if (nums.length) {
        where.push(`${col} IN (${nums.map(() => '?').join(',')})`);
        params.push(...nums);
      }
    }
  }

  const parentChild = sp.get('parentChild');
  if (parentChild === 'parent_only') where.push('EXISTS (SELECT 1 FROM issues ch WHERE ch.parent_issue_id = i.id)');
  if (parentChild === 'not_child') where.push('i.parent_issue_id IS NULL');
  if (parentChild === 'child_only') where.push('i.parent_issue_id IS NOT NULL');

  const creatorId = sp.get('creatorId');
  if (creatorId) {
    where.push('i.created_by = ?');
    params.push(Number(creatorId));
  }
  const dueFrom = (sp.get('dueDateFrom') || '').trim();
  const dueTo = (sp.get('dueDateTo') || '').trim();
  if (dueFrom) {
    where.push("i.due_date != '' AND i.due_date >= ?");
    params.push(dueFrom);
  }
  if (dueTo) {
    where.push("i.due_date != '' AND i.due_date <= ?");
    params.push(dueTo);
  }

  const keyword = (sp.get('keyword') || '').trim();
  if (keyword) {
    where.push('(i.issue_key LIKE ? OR i.summary LIKE ? OR i.description LIKE ?)');
    const like = `%${keyword}%`;
    params.push(like, like, like);
  }

  const sortMap: Record<string, string> = {
    key: 'i.key_id',
    summary: 'i.summary',
    status: 'st.display_order',
    priority: 'i.priority_id',
    assignee: 'u.name',
    created: 'i.created_at',
    updated: 'i.updated_at',
    start_date: 'i.start_date',
    due_date: 'i.due_date',
    issue_type: 'it.display_order',
  };
  const sortCol = sortMap[sp.get('sort') || 'key'] || 'i.key_id';
  const orderDir = sp.get('order') === 'asc' ? 'ASC' : 'DESC';

  const limit = Math.min(Math.max(Number(sp.get('limit')) || 100, 1), 500);
  const offset = Math.max(Number(sp.get('offset')) || 0, 0);

  const countRow = await env.DB.prepare(
    `SELECT COUNT(*) as total FROM issues i LEFT JOIN statuses st ON st.id = i.status_id WHERE ${where.join(' AND ')}`
  )
    .bind(...params)
    .first<{ total: number }>();

  const { results } = await env.DB.prepare(
    `SELECT i.*, p.project_key,
            st.name as status_name, st.color as status_color, st.is_closed,
            it.name as issue_type_name, it.color as issue_type_color,
            u.name as assignee_name, u.user_id as assignee_handle, u.avatar_color as assignee_color,
            cu.name as creator_name,
            c.name as category_name,
            m.name as milestone_name,
            (SELECT COUNT(*) FROM issues ch WHERE ch.parent_issue_id = i.id) as child_count,
            (SELECT COUNT(*) FROM issues ch LEFT JOIN statuses cst ON cst.id = ch.status_id WHERE ch.parent_issue_id = i.id AND COALESCE(cst.is_closed, 0) = 1) as child_closed_count,
            (SELECT COUNT(*) FROM issue_comments cm WHERE cm.issue_id = i.id) as comment_count,
            (SELECT COUNT(*) FROM attachments at WHERE at.issue_id = i.id) as attachment_count,
            (SELECT COUNT(*) FROM stars sr WHERE sr.target_type = 'issue' AND sr.target_id = i.id) as star_count
     FROM issues i
     JOIN projects p ON p.id = i.project_id
     LEFT JOIN statuses st ON st.id = i.status_id
     LEFT JOIN issue_types it ON it.id = i.issue_type_id
     LEFT JOIN users u ON u.id = i.assignee_id
     LEFT JOIN users cu ON cu.id = i.created_by
     LEFT JOIN categories c ON c.id = i.category_id
     LEFT JOIN milestones m ON m.id = i.milestone_id
     WHERE ${where.join(' AND ')}
     ORDER BY ${sortCol} ${orderDir}, i.key_id DESC
     LIMIT ? OFFSET ?`
  )
    .bind(...params, limit, offset)
    .all<IssueListItem>();

  const issues = results;

  if (sp.get('format') === 'csv') {
    const headers = [
      'キー',
      '種別',
      '件名',
      '詳細',
      '状態',
      '優先度',
      '担当者',
      'カテゴリー',
      'マイルストーン',
      '開始日',
      '期限日',
      '予定時間',
      '実績時間',
      '登録日',
      '更新日',
    ];
    const lines = [headers.map(csvEscape).join(',')];
    for (const r of issues) {
      lines.push(
        [
          r.issue_key,
          r.issue_type_name || '',
          r.summary,
          r.description || '',
          r.status_name || '',
          PRIORITY_MAP[r.priority_id] || '中',
          r.assignee_name || '',
          r.category_name || '',
          r.milestone_name || '',
          r.start_date || '',
          r.due_date || '',
          r.estimated_hours ?? '',
          r.actual_hours ?? '',
          r.created_at,
          r.updated_at,
        ]
          .map(csvEscape)
          .join(',')
      );
    }
    return new Response('\uFEFF' + lines.join('\r\n'), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${project.project_key}-issues.csv"`,
      },
    });
  }

  return json({ issues, total: countRow?.total || 0, limit, offset });
});

// Create issue
export const POST = defineHandler(async (c) => {
  const { request, env, ctx } = apiContext(c);
  const { denied, user, project } = await requireProject(c);
  if (denied) return denied;

  const body = await parseBody(request);
  const summary = String(body.summary || '').trim();
  if (!summary) return error('件名を入力してください', 400);

  // Default issue type and status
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

  // Increment project issue sequence atomically
  const nextSeq = (project.issue_seq || 0) + 1;
  await env.DB.prepare('UPDATE projects SET issue_seq = ?, updated_at = ? WHERE id = ?').bind(nextSeq, nowSql(), project.id).run();
  const issueKey = `${project.project_key}-${nextSeq}`;

  const now = nowSql();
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
      String(body.description || ''),
      statusId,
      body.priority_id ? Number(body.priority_id) : 3,
      body.assignee_id ? Number(body.assignee_id) : null,
      body.category_id ? Number(body.category_id) : null,
      body.milestone_id ? Number(body.milestone_id) : null,
      String(body.start_date || ''),
      String(body.due_date || ''),
      body.estimated_hours !== '' && body.estimated_hours != null ? Number(body.estimated_hours) : null,
      body.actual_hours !== '' && body.actual_hours != null ? Number(body.actual_hours) : null,
      JSON.stringify(body.custom_fields || {}),
      user.id,
      user.id,
      now,
      now
    )
    .run();

  const issueId = res.meta.last_row_id;
  const activityId = await recordActivity(env.DB, {
    projectId: project.id,
    type: 1,
    issueId,
    content: { issue_key: issueKey, summary, description: String(body.description || '').slice(0, 140) },
    userId: user.id,
  });

  const notifyList: number[] = [];
  if (body.assignee_id) notifyList.push(Number(body.assignee_id));
  if (Array.isArray(body.notify_user_ids)) notifyList.push(...body.notify_user_ids.map(Number));
  const mentioned = await resolveMentionUserIds(env.DB, body.description || '');
  notifyList.push(...mentioned);
  await notifyUsersAndEmail(env, ctx, {
    userIds: notifyList,
    sender: user,
    projectId: project.id,
    issueId,
    issueKey,
    summary,
    commentText: String(body.description || '').slice(0, 500),
    activityId,
    reason: mentioned.length > 0 ? 'mention' : body.assignee_id ? 'assign' : 'update',
  });

  dispatchProjectWebhooks(env, ctx, {
    projectId: project.id,
    event: 'issue.created',
    actor: user,
    payload: {
      issue_id: issueId,
      issue_key: issueKey,
      summary,
      description: String(body.description || '').slice(0, 500),
    },
  });

  const created = await env.DB.prepare('SELECT * FROM issues WHERE id = ?').bind(issueId).first<IssueRow>();
  return json({ issue: created }, 201);
});
