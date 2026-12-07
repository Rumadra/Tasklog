import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json } from '#server/http.ts';
import type { IssueRow, MilestoneRow } from '#server/types.ts';

type GanttIssue = Pick<
  IssueRow,
  | 'id'
  | 'project_id'
  | 'issue_key'
  | 'parent_issue_id'
  | 'summary'
  | 'start_date'
  | 'due_date'
  | 'estimated_hours'
  | 'actual_hours'
  | 'priority_id'
> & {
  project_key: string;
  project_name: string;
  project_color: string;
  status_id: number | null;
  status_name: string | null;
  status_color: string | null;
  is_closed: number | null;
  issue_type_id: number | null;
  issue_type_name: string | null;
  issue_type_color: string | null;
  assignee_id: number | null;
  assignee_name: string | null;
  assignee_color: string | null;
  milestone_id: number | null;
  milestone_name: string | null;
  category_id: number | null;
  category_name: string | null;
  child_count: number;
};

// Gantt endpoint (Single project & Cross-Project)
export const GET = defineHandler(async (c) => {
  const { env, url } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const sp = url.searchParams;
  const projectKeys = (sp.get('projects') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const assigneeId = sp.get('assigneeId');
  const issueTypeId = sp.get('issueTypeId');
  const categoryId = sp.get('categoryId');
  const milestoneId = sp.get('milestoneId');
  const statusIds = (sp.get('statusIds') || '').split(',').map(Number).filter(Boolean);
  const includeClosed = sp.get('includeClosed') !== 'false';

  const where = ['p.archived = 0'];
  const params: (string | number)[] = [];
  if (projectKeys.length > 0) {
    where.push(`UPPER(p.project_key) IN (${projectKeys.map(() => 'UPPER(?)').join(',')})`);
    params.push(...projectKeys);
  }
  if (assigneeId === 'me') {
    where.push('i.assignee_id = ?');
    params.push(user.id);
  } else if (assigneeId) {
    where.push('i.assignee_id = ?');
    params.push(Number(assigneeId));
  }
  if (issueTypeId) {
    where.push('i.issue_type_id = ?');
    params.push(Number(issueTypeId));
  }
  if (categoryId) {
    where.push('i.category_id = ?');
    params.push(Number(categoryId));
  }
  if (milestoneId) {
    where.push('i.milestone_id = ?');
    params.push(Number(milestoneId));
  }
  if (statusIds.length > 0) {
    where.push(`i.status_id IN (${statusIds.map(() => '?').join(',')})`);
    params.push(...statusIds);
  } else if (!includeClosed) {
    where.push('COALESCE(st.is_closed, 0) = 0');
  }

  const { results } = await env.DB.prepare(
    `SELECT i.id, i.project_id, i.issue_key, i.parent_issue_id, i.summary, i.start_date, i.due_date,
              i.estimated_hours, i.actual_hours, i.priority_id,
              p.project_key, p.name as project_name, p.icon_color as project_color,
              st.id as status_id, st.name as status_name, st.color as status_color, st.is_closed,
              it.id as issue_type_id, it.name as issue_type_name, it.color as issue_type_color,
              u.id as assignee_id, u.name as assignee_name, u.avatar_color as assignee_color,
              m.id as milestone_id, m.name as milestone_name,
              c.id as category_id, c.name as category_name,
              (SELECT COUNT(*) FROM issues ch WHERE ch.parent_issue_id = i.id) as child_count
       FROM issues i
       JOIN projects p ON p.id = i.project_id
       LEFT JOIN statuses st ON st.id = i.status_id
       LEFT JOIN issue_types it ON it.id = i.issue_type_id
       LEFT JOIN users u ON u.id = i.assignee_id
       LEFT JOIN milestones m ON m.id = i.milestone_id
       LEFT JOIN categories c ON c.id = i.category_id
       WHERE ${where.join(' AND ')}
       ORDER BY p.id ASC, COALESCE(i.parent_issue_id, i.id) ASC, CASE WHEN i.parent_issue_id IS NULL THEN 0 ELSE 1 END ASC, i.key_id ASC
       LIMIT 350`
  )
    .bind(...params)
    .all<GanttIssue>();

  const allIssues = results;
  const datedIssues = allIssues.filter((i) => i.start_date || i.due_date);
  const undatedIssues = allIssues.filter((i) => !i.start_date && !i.due_date);

  // Fetch milestones for flag markers on the Gantt timeline
  let milestones: (MilestoneRow & { project_key: string })[] = [];
  if (projectKeys.length > 0) {
    const msRes = await env.DB.prepare(
      `SELECT m.*, p.project_key FROM milestones m
         JOIN projects p ON p.id = m.project_id
         WHERE UPPER(p.project_key) IN (${projectKeys.map(() => 'UPPER(?)').join(',')}) AND m.archived = 0
         ORDER BY m.release_due_date ASC`
    )
      .bind(...projectKeys)
      .all<MilestoneRow & { project_key: string }>();
    milestones = msRes.results;
  }

  return json({
    issues: allIssues,
    datedCount: datedIssues.length,
    undatedCount: undatedIssues.length,
    undatedIssues: undatedIssues.slice(0, 50),
    milestones,
  });
});
