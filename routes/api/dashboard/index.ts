import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { buildActivityTypeClause } from '#server/dashboard.ts';
import type { ActivityFeedRow } from '#server/dashboard.ts';
import { json, safeJsonParse } from '#server/http.ts';
import type { IssueRow, ProjectRow } from '#server/types.ts';

type DashboardProject = ProjectRow & { pinned: number | null };
type MyIssueItem = Pick<IssueRow, 'id' | 'issue_key' | 'summary' | 'priority_id' | 'due_date' | 'start_date'> & {
  project_key: string;
  project_name: string;
  status_id: number | null;
  status_name: string | null;
  status_color: string | null;
  is_closed: number | null;
  issue_type_name: string | null;
  issue_type_color: string | null;
};
type DueCounts = { due4days: number | null; dueToday: number | null; overdue: number | null };

function addDaysYmd(baseYmd: string, days: number): string {
  const [y, m, d] = baseYmd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export const GET = defineHandler(async (c) => {
  const { env, url } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;

  const myFilter = url.searchParams.get('myFilter') || 'assigned'; // assigned | created | watching
  const dueFilter = url.searchParams.get('dueFilter') || 'all'; // all | 4days | today | overdue
  const activityFilter = url.searchParams.get('activityFilter') || 'all';

  const projectsRes = await env.DB.prepare(
    user.role === 'admin'
      ? `SELECT p.*, COALESCE(pm.pinned, 0) as pinned
           FROM projects p
           LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ?
           WHERE p.archived = 0
           ORDER BY pinned DESC, p.created_at ASC`
      : `SELECT p.*, pm.pinned
           FROM projects p
           JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ?
           WHERE p.archived = 0
           ORDER BY pm.pinned DESC, p.created_at ASC`
  )
    .bind(user.id)
    .all<DashboardProject>();

  const todayStr = new Date().toISOString().slice(0, 10);
  const plus4Str = addDaysYmd(todayStr, 4);

  // Pill counts for "自分の課題"
  const [assignedCnt, createdCnt, watchingCnt] = await Promise.all([
    env.DB.prepare(
      `SELECT COUNT(*) as c FROM issues i LEFT JOIN statuses st ON st.id = i.status_id
         WHERE COALESCE(st.is_closed, 0) = 0 AND i.assignee_id = ?`
    )
      .bind(user.id)
      .first<{ c: number }>(),
    env.DB.prepare(
      `SELECT COUNT(*) as c FROM issues i LEFT JOIN statuses st ON st.id = i.status_id
         WHERE COALESCE(st.is_closed, 0) = 0 AND i.created_by = ?`
    )
      .bind(user.id)
      .first<{ c: number }>(),
    env.DB.prepare(
      `SELECT COUNT(*) as c FROM issues i LEFT JOIN statuses st ON st.id = i.status_id
         WHERE COALESCE(st.is_closed, 0) = 0 AND EXISTS (SELECT 1 FROM issue_watchers w WHERE w.issue_id = i.id AND w.user_id = ?)`
    )
      .bind(user.id)
      .first<{ c: number }>(),
  ]);

  let baseMyClause = 'COALESCE(st.is_closed, 0) = 0';
  const baseMyParams: number[] = [];
  if (myFilter === 'assigned') {
    baseMyClause += ' AND i.assignee_id = ?';
    baseMyParams.push(user.id);
  } else if (myFilter === 'created') {
    baseMyClause += ' AND i.created_by = ?';
    baseMyParams.push(user.id);
  } else if (myFilter === 'watching') {
    baseMyClause += ' AND EXISTS (SELECT 1 FROM issue_watchers w WHERE w.issue_id = i.id AND w.user_id = ?)';
    baseMyParams.push(user.id);
  }

  const dueCountsRow = await env.DB.prepare(
    `SELECT
         SUM(CASE WHEN i.due_date != '' AND i.due_date >= ? AND i.due_date <= ? THEN 1 ELSE 0 END) as due4days,
         SUM(CASE WHEN i.due_date = ? THEN 1 ELSE 0 END) as dueToday,
         SUM(CASE WHEN i.due_date != '' AND i.due_date < ? THEN 1 ELSE 0 END) as overdue
       FROM issues i
       LEFT JOIN statuses st ON st.id = i.status_id
       WHERE ${baseMyClause}`
  )
    .bind(todayStr, plus4Str, todayStr, todayStr, ...baseMyParams)
    .first<DueCounts>();

  let issueWhere = [baseMyClause];
  const issueParams: (string | number)[] = [...baseMyParams];

  if (dueFilter === 'today') {
    issueWhere.push('i.due_date = ?');
    issueParams.push(todayStr);
  } else if (dueFilter === '4days') {
    issueWhere.push("i.due_date != '' AND i.due_date >= ? AND i.due_date <= ?");
    issueParams.push(todayStr, plus4Str);
  } else if (dueFilter === 'overdue') {
    issueWhere.push("i.due_date != '' AND i.due_date < ?");
    issueParams.push(todayStr);
  }

  const myIssuesRes = await env.DB.prepare(
    `SELECT i.id, i.issue_key, i.summary, i.priority_id, i.due_date, i.start_date,
              p.project_key, p.name as project_name,
              st.id as status_id, st.name as status_name, st.color as status_color, st.is_closed,
              it.name as issue_type_name, it.color as issue_type_color
       FROM issues i
       JOIN projects p ON p.id = i.project_id
       LEFT JOIN statuses st ON st.id = i.status_id
       LEFT JOIN issue_types it ON it.id = i.issue_type_id
       WHERE ${issueWhere.join(' AND ')}
       ORDER BY CASE WHEN i.due_date = '' THEN 1 ELSE 0 END, i.due_date ASC, i.updated_at DESC
       LIMIT 50`
  )
    .bind(...issueParams)
    .all<MyIssueItem>();

  const actTypeClause = buildActivityTypeClause(activityFilter);
  const activitiesRes = await env.DB.prepare(
    `SELECT a.*, p.project_key, p.name as project_name,
              u.name as user_name, u.user_id as user_handle, u.avatar_color as user_color,
              i.issue_key, i.summary as issue_summary,
              w.name as wiki_name,
              (SELECT COUNT(*) FROM stars s WHERE s.target_type = 'activity' AND s.target_id = a.id) as star_count
       FROM activities a
       LEFT JOIN projects p ON p.id = a.project_id
       LEFT JOIN users u ON u.id = a.created_by
       LEFT JOIN issues i ON i.id = a.issue_id
       LEFT JOIN wikis w ON w.id = a.wiki_id
       ${actTypeClause ? `WHERE ${actTypeClause}` : ''}
       ORDER BY a.created_at DESC
       LIMIT 50`
  ).all<ActivityFeedRow>();

  return json({
    projects: projectsRes.results,
    myIssues: myIssuesRes.results,
    counts: {
      assigned: assignedCnt?.c || 0,
      created: createdCnt?.c || 0,
      watching: watchingCnt?.c || 0,
      due4days: Number(dueCountsRow?.due4days || 0),
      dueToday: Number(dueCountsRow?.dueToday || 0),
      overdue: Number(dueCountsRow?.overdue || 0),
    },
    activities: activitiesRes.results.map((a) => ({
      ...a,
      content: safeJsonParse(a.content_json, {}),
    })),
  });
});
