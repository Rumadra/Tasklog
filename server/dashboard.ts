import type { ActivityRow } from './types.ts';

/** An activity joined with what the feed shows next to it. */
export type ActivityFeedRow = ActivityRow & {
  project_key: string | null;
  project_name: string | null;
  user_name: string | null;
  user_handle: string | null;
  user_color: string | null;
  issue_key: string | null;
  issue_summary: string | null;
  wiki_name: string | null;
  star_count: number;
};

export function buildActivityTypeClause(filter: string): string | null {
  if (filter === 'issue') return 'a.type IN (1, 2, 4)';
  if (filter === 'comment') return 'a.type = 3';
  if (filter === 'wiki') return 'a.type IN (5, 6)';
  if (filter === 'file') return 'a.type = 8';
  if (filter === 'git') return 'a.type IN (12, 18, 19)';
  return null;
}
