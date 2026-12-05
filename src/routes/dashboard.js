import { json, error, safeJsonParse } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { getProjectByKeyOrId } from '../lib/db.js';

export async function handleDashboardRoutes(request, env, user, url) {
  const { pathname } = url;
  const method = request.method;

  if (pathname === '/api/dashboard' && method === 'GET') {
    const denied = requireAuth(user);
    if (denied) return denied;

    const myFilter = url.searchParams.get('myFilter') || 'assigned'; // assigned | created | watching
    const dueFilter = url.searchParams.get('dueFilter') || 'all'; // all | today | overdue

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
      .all();

    let issueWhere = ['COALESCE(st.is_closed, 0) = 0'];
    const issueParams = [];
    if (myFilter === 'assigned') {
      issueWhere.push('i.assignee_id = ?');
      issueParams.push(user.id);
    } else if (myFilter === 'created') {
      issueWhere.push('i.created_by = ?');
      issueParams.push(user.id);
    } else if (myFilter === 'watching') {
      issueWhere.push('EXISTS (SELECT 1 FROM issue_watchers w WHERE w.issue_id = i.id AND w.user_id = ?)');
      issueParams.push(user.id);
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    if (dueFilter === 'today') {
      issueWhere.push('i.due_date = ?');
      issueParams.push(todayStr);
    } else if (dueFilter === 'overdue') {
      issueWhere.push("i.due_date != '' AND i.due_date < ?");
      issueParams.push(todayStr);
    }

    const myIssuesRes = await env.DB.prepare(
      `SELECT i.id, i.issue_key, i.summary, i.priority_id, i.due_date, i.start_date,
              p.project_key, p.name as project_name,
              st.id as status_id, st.name as status_name, st.color as status_color,
              it.name as issue_type_name, it.color as issue_type_color
       FROM issues i
       JOIN projects p ON p.id = i.project_id
       LEFT JOIN statuses st ON st.id = i.status_id
       LEFT JOIN issue_types it ON it.id = i.issue_type_id
       WHERE ${issueWhere.join(' AND ')}
       ORDER BY CASE WHEN i.due_date = '' THEN 1 ELSE 0 END, i.due_date ASC, i.updated_at DESC
       LIMIT 40`
    )
      .bind(...issueParams)
      .all();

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
       ORDER BY a.created_at DESC
       LIMIT 40`
    ).all();

    return json({
      projects: projectsRes.results || [],
      myIssues: myIssuesRes.results || [],
      activities: (activitiesRes.results || []).map((a) => ({
        ...a,
        content: safeJsonParse(a.content_json, {}),
      })),
    });
  }

  // Project Home summary
  const homeMatch = pathname.match(/^\/api\/projects\/([^/]+)\/home$/);
  if (homeMatch && method === 'GET') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const project = await getProjectByKeyOrId(env.DB, decodeURIComponent(homeMatch[1]));
    if (!project) return error('プロジェクトが見つかりません', 404);

    const [statusStats, milestoneStats, categoryStats, activitiesRes] = await Promise.all([
      env.DB.prepare(
        `SELECT s.id, s.name, s.color, s.is_closed, COUNT(i.id) as count
         FROM statuses s
         LEFT JOIN issues i ON i.status_id = s.id AND i.project_id = s.project_id
         WHERE s.project_id = ?
         GROUP BY s.id
         ORDER BY s.display_order ASC`
      ).bind(project.id).all(),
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
      ).bind(project.id).all(),
      env.DB.prepare(
        `SELECT c.id, c.name, COUNT(i.id) as total_count,
                SUM(CASE WHEN COALESCE(s.is_closed, 0) = 1 THEN 1 ELSE 0 END) as closed_count
         FROM categories c
         LEFT JOIN issues i ON i.category_id = c.id
         LEFT JOIN statuses s ON s.id = i.status_id
         WHERE c.project_id = ?
         GROUP BY c.id
         ORDER BY c.name ASC`
      ).bind(project.id).all(),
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
         WHERE a.project_id = ?
         ORDER BY a.created_at DESC
         LIMIT 40`
      ).bind(project.id).all(),
    ]);

    return json({
      project,
      statusStats: statusStats.results || [],
      milestoneStats: milestoneStats.results || [],
      categoryStats: categoryStats.results || [],
      activities: (activitiesRes.results || []).map((a) => ({
        ...a,
        content: safeJsonParse(a.content_json, {}),
      })),
    });
  }

  // Cross-project Gantt endpoint (プロジェクト横断ガントチャート)
  if (pathname === '/api/gantt' && method === 'GET') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const projectKeys = (url.searchParams.get('projects') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const assigneeId = url.searchParams.get('assigneeId');
    const includeClosed = url.searchParams.get('includeClosed') !== 'false';

    const where = ['p.archived = 0'];
    const params = [];
    if (projectKeys.length > 0) {
      where.push(`UPPER(p.project_key) IN (${projectKeys.map(() => 'UPPER(?)').join(',')})`);
      params.push(...projectKeys);
    }
    if (assigneeId) {
      where.push('i.assignee_id = ?');
      params.push(Number(assigneeId));
    }
    if (!includeClosed) {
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
              c.id as category_id, c.name as category_name
       FROM issues i
       JOIN projects p ON p.id = i.project_id
       LEFT JOIN statuses st ON st.id = i.status_id
       LEFT JOIN issue_types it ON it.id = i.issue_type_id
       LEFT JOIN users u ON u.id = i.assignee_id
       LEFT JOIN milestones m ON m.id = i.milestone_id
       LEFT JOIN categories c ON c.id = i.category_id
       WHERE ${where.join(' AND ')}
       ORDER BY p.id ASC, COALESCE(NULLIF(i.start_date, ''), NULLIF(i.due_date, ''), '9999-12-31') ASC, i.key_id ASC
       LIMIT 300`
    )
      .bind(...params)
      .all();

    return json({ issues: results || [] });
  }

  return null;
}
