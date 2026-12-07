import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { requireProject } from '#server/projects.ts';
import type { CategoryRow, IssueCommentRow, IssueRow, IssueTypeRow, MilestoneRow, StatusRow, WikiRow } from '#server/types.ts';

type ExportedIssue = Pick<
  IssueRow,
  | 'key_id'
  | 'issue_key'
  | 'summary'
  | 'description'
  | 'priority_id'
  | 'start_date'
  | 'due_date'
  | 'estimated_hours'
  | 'actual_hours'
  | 'created_at'
> & {
  issue_type_name: string | null;
  status_name: string | null;
  category_name: string | null;
  milestone_name: string | null;
  parent_issue_key: string | null;
};

type ExportedComment = Pick<IssueCommentRow, 'content' | 'created_at'> & { issue_key: string; author_name: string | null };

// Export full Tasklog project as JSON
export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, project } = await requireProject(c);
  if (denied) return denied;

  const [issueTypes, statuses, categories, milestones, issues, comments, wikis] = await Promise.all([
    env.DB.prepare('SELECT name, color, display_order FROM issue_types WHERE project_id = ? ORDER BY display_order')
      .bind(project.id)
      .all<Pick<IssueTypeRow, 'name' | 'color' | 'display_order'>>(),
    env.DB.prepare('SELECT name, color, display_order, is_closed FROM statuses WHERE project_id = ? ORDER BY display_order')
      .bind(project.id)
      .all<Pick<StatusRow, 'name' | 'color' | 'display_order' | 'is_closed'>>(),
    env.DB.prepare('SELECT name FROM categories WHERE project_id = ?').bind(project.id).all<Pick<CategoryRow, 'name'>>(),
    env.DB.prepare('SELECT name, description, start_date, release_due_date FROM milestones WHERE project_id = ?')
      .bind(project.id)
      .all<Pick<MilestoneRow, 'name' | 'description' | 'start_date' | 'release_due_date'>>(),
    env.DB.prepare(
      `SELECT i.key_id, i.issue_key, i.summary, i.description, i.priority_id, i.start_date, i.due_date,
                i.estimated_hours, i.actual_hours, i.created_at,
                it.name as issue_type_name, st.name as status_name, c.name as category_name, m.name as milestone_name,
                pi.issue_key as parent_issue_key
         FROM issues i
         LEFT JOIN issue_types it ON it.id = i.issue_type_id
         LEFT JOIN statuses st ON st.id = i.status_id
         LEFT JOIN categories c ON c.id = i.category_id
         LEFT JOIN milestones m ON m.id = i.milestone_id
         LEFT JOIN issues pi ON pi.id = i.parent_issue_id
         WHERE i.project_id = ? ORDER BY i.key_id ASC`
    )
      .bind(project.id)
      .all<ExportedIssue>(),
    env.DB.prepare(
      `SELECT i.issue_key, cm.content, cm.created_at, u.name as author_name
         FROM issue_comments cm
         JOIN issues i ON i.id = cm.issue_id
         LEFT JOIN users u ON u.id = cm.created_by
         WHERE i.project_id = ? ORDER BY cm.created_at ASC`
    )
      .bind(project.id)
      .all<ExportedComment>(),
    env.DB.prepare('SELECT name, content, tags_json, created_at, updated_at FROM wikis WHERE project_id = ?')
      .bind(project.id)
      .all<Pick<WikiRow, 'name' | 'content' | 'tags_json' | 'created_at' | 'updated_at'>>(),
  ]);

  const commentsByIssue: Partial<Record<string, { content: string; author: string | null; created_at: string }[]>> = {};
  for (const c of comments.results) {
    (commentsByIssue[c.issue_key] ??= []).push({ content: c.content, author: c.author_name, created_at: c.created_at });
  }

  const bundle = {
    format: 'tasklog-export-v1',
    exported_at: new Date().toISOString(),
    project: {
      project_key: project.project_key,
      name: project.name,
      description: project.description,
    },
    issueTypes: issueTypes.results,
    statuses: statuses.results,
    categories: categories.results,
    milestones: milestones.results,
    issues: issues.results.map((i) => ({ ...i, comments: commentsByIssue[i.issue_key] || [] })),
    wikis: wikis.results.map((w) => ({ name: w.name, content: w.content, tags: JSON.parse(w.tags_json || '[]') })),
  };

  return new Response(JSON.stringify(bundle, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${project.project_key}-tasklog-export.json"`,
    },
  });
});
