import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { buildActivityTypeClause } from '#server/dashboard.ts';
import type { ActivityFeedRow } from '#server/dashboard.ts';
import { json, safeJsonParse } from '#server/http.ts';
import { requireProject } from '#server/projects.ts';
import type { CategoryRow, MilestoneRow, ProjectMemberRow, StatusRow, UserRow } from '#server/types.ts';

type StatusStat = Pick<StatusRow, 'id' | 'name' | 'color' | 'is_closed'> & { count: number };
type MilestoneStat = Pick<MilestoneRow, 'id' | 'name' | 'start_date' | 'release_due_date'> & {
  total_count: number;
  closed_count: number | null;
};
type CategoryStat = Pick<CategoryRow, 'id' | 'name'> & { total_count: number; closed_count: number | null };
type HomeMember = Pick<UserRow, 'id' | 'name' | 'avatar_color'> & Pick<ProjectMemberRow, 'role'>;
type Burndown = { milestone: MilestoneStat; total: number; remaining: number; closed: number };

// Project Home summary
export const GET = defineHandler(async (c) => {
  const { env, url } = apiContext(c);
  const { denied, project } = await requireProject(c);
  if (denied) return denied;

  const activityFilter = url.searchParams.get('activityFilter') || 'all';
  const actTypeClause = buildActivityTypeClause(activityFilter);

  const [statusStats, milestoneStats, categoryStats, membersRes, activitiesRes] = await Promise.all([
    env.DB.prepare(
      `SELECT s.id, s.name, s.color, s.is_closed, COUNT(i.id) as count
         FROM statuses s
         LEFT JOIN issues i ON i.status_id = s.id AND i.project_id = s.project_id
         WHERE s.project_id = ?
         GROUP BY s.id
         ORDER BY s.display_order ASC`
    )
      .bind(project.id)
      .all<StatusStat>(),
    env.DB.prepare(
      `SELECT m.id, m.name, m.start_date, m.release_due_date,
                COUNT(i.id) as total_count,
                SUM(CASE WHEN COALESCE(s.is_closed, 0) = 1 THEN 1 ELSE 0 END) as closed_count
         FROM milestones m
         LEFT JOIN issues i ON i.milestone_id = m.id
         LEFT JOIN statuses s ON s.id = i.status_id
         WHERE m.project_id = ? AND m.archived = 0
         GROUP BY m.id
         ORDER BY m.release_due_date ASC, m.id ASC`
    )
      .bind(project.id)
      .all<MilestoneStat>(),
    env.DB.prepare(
      `SELECT c.id, c.name, COUNT(i.id) as total_count,
                SUM(CASE WHEN COALESCE(s.is_closed, 0) = 1 THEN 1 ELSE 0 END) as closed_count
         FROM categories c
         LEFT JOIN issues i ON i.category_id = c.id
         LEFT JOIN statuses s ON s.id = i.status_id
         WHERE c.project_id = ?
         GROUP BY c.id
         ORDER BY c.name ASC`
    )
      .bind(project.id)
      .all<CategoryStat>(),
    env.DB.prepare(
      `SELECT u.id, u.name, u.avatar_color, pm.role
         FROM project_members pm JOIN users u ON u.id = pm.user_id
         WHERE pm.project_id = ? ORDER BY u.name ASC`
    )
      .bind(project.id)
      .all<HomeMember>(),
    env.DB.prepare(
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
         WHERE a.project_id = ? ${actTypeClause ? `AND ${actTypeClause}` : ''}
         ORDER BY a.created_at DESC
         LIMIT 50`
    )
      .bind(project.id)
      .all<ActivityFeedRow>(),
  ]);

  // Compute burndown data for first active milestone with dates
  const msList = milestoneStats.results;
  const activeMs = msList.find((m) => m.start_date && m.release_due_date) || msList.at(0);
  let burndown: Burndown | null = null;
  if (activeMs && Number(activeMs.total_count) > 0) {
    const total = Number(activeMs.total_count || 0);
    const closed = Number(activeMs.closed_count || 0);
    burndown = {
      milestone: activeMs,
      total,
      remaining: Math.max(0, total - closed),
      closed,
    };
  }

  return json({
    project,
    statusStats: statusStats.results,
    milestoneStats: msList,
    categoryStats: categoryStats.results,
    members: membersRes.results,
    burndown,
    activities: activitiesRes.results.map((a) => ({
      ...a,
      content: safeJsonParse(a.content_json, {}),
    })),
  });
});
