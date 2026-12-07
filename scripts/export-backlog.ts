#!/usr/bin/env node
/**
 * Tasklog CLI Exporter for Backlog API v2.
 * Exports an entire Backlog project (settings, issue types, statuses, categories,
 * milestones, all issues with comments, and all Wiki pages) to a portable JSON file
 * that can be imported directly into Tasklog.
 *
 * Usage:
 *   BACKLOG_DOMAIN=example.backlog.jp \
 *   BACKLOG_API_KEY=your_api_key \
 *   BACKLOG_PROJECT_KEY=PROJ \
 *   node scripts/export-backlog.ts [output.json]
 */
import fs from 'node:fs';

const domain = (process.env.BACKLOG_DOMAIN || '')
  .trim()
  .replace(/^https?:\/\//, '')
  .replace(/\/.*$/, '');
const apiKey = (process.env.BACKLOG_API_KEY || '').trim();
const projectKey = (process.env.BACKLOG_PROJECT_KEY || '').trim();
const outPath = process.argv[2] || `${projectKey || 'backlog'}-tasklog-export.json`;

if (!domain || !apiKey || !projectKey) {
  console.error(
    'Usage: BACKLOG_DOMAIN=xxx.backlog.jp BACKLOG_API_KEY=... BACKLOG_PROJECT_KEY=KEY node scripts/export-backlog.ts [output.json]'
  );
  process.exit(1);
}

/** Backlog API v2 responses; only the fields read below are relied on. */
type BacklogJson = any;

interface ExportedComment {
  content: string;
  author: string;
  created_at: string;
}

async function bGet(path: string): Promise<BacklogJson> {
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`https://${domain}/api/v2${path}${sep}apiKey=${encodeURIComponent(apiKey)}`);
  if (!res.ok) throw new Error(`Backlog API ${res.status}: ${path}`);
  return res.json();
}

/** What the export could not carry; printed at the end so that a partial export is never reported as complete. */
const warnings: string[] = [];
function warn(message: string): void {
  warnings.push(message);
  console.warn(`Warning: ${message}`);
}

/** Every comment of an issue, oldest first. Backlog returns at most 100 per request, so this pages by comment id. */
async function allComments(issueId: number): Promise<BacklogJson[]> {
  const comments: BacklogJson[] = [];
  for (let lastId = 0; ;) {
    const page: BacklogJson = await bGet(`/issues/${issueId}/comments?count=100&order=asc&minId=${lastId}`);
    const batch: BacklogJson[] = Array.isArray(page) ? page : [];
    // Whether minId is inclusive or not, only comments after the last one seen are new.
    const fresh = batch.filter((c) => c.id > lastId);
    comments.push(...fresh);
    if (fresh.length === 0 || batch.length < 100) return comments;
    lastId = fresh[fresh.length - 1].id;
  }
}

const ISSUE_LIMIT = 10000;

console.log(`Exporting ${domain} / ${projectKey} ...`);
const [proj, types, statuses, categories, versions, wikiList] = await Promise.all([
  bGet(`/projects/${encodeURIComponent(projectKey)}`),
  bGet(`/projects/${encodeURIComponent(projectKey)}/issueTypes`),
  bGet(`/projects/${encodeURIComponent(projectKey)}/statuses`),
  bGet(`/projects/${encodeURIComponent(projectKey)}/categories`),
  bGet(`/projects/${encodeURIComponent(projectKey)}/versions`),
  bGet(`/wikis?projectIdOrKey=${encodeURIComponent(projectKey)}`).catch((err: Error) => {
    warn(`The wiki list could not be read, so no wiki page was exported (${err.message}).`);
    return [];
  }),
]);

const allIssues: BacklogJson[] = [];
for (let offset = 0; offset < ISSUE_LIMIT; offset += 100) {
  const batch = await bGet(`/issues?projectId[]=${proj.id}&count=100&offset=${offset}&sort=created&order=asc`);
  if (!Array.isArray(batch) || batch.length === 0) break;
  allIssues.push(...batch);
  console.log(`  Fetched ${allIssues.length} issues...`);
  if (batch.length < 100) break;
  if (offset + 100 >= ISSUE_LIMIT) warn(`The project has more than ${ISSUE_LIMIT} issues; only the first ${ISSUE_LIMIT} were exported.`);
}

const idToKey = Object.fromEntries(allIssues.map((i) => [i.id, i.issueKey]));
const issues: Record<string, unknown>[] = [];
for (const i of allIssues) {
  let comments: ExportedComment[] = [];
  try {
    comments = (await allComments(i.id))
      .filter((c: BacklogJson) => c.content)
      .map((c: BacklogJson) => ({
        content: c.content,
        author: c.createdUser?.name || '',
        created_at: (c.created || '').replace('T', ' ').slice(0, 19),
      }));
  } catch (err) {
    warn(`The comments of ${i.issueKey} could not be read (${(err as Error).message}).`);
  }
  issues.push({
    key_id: i.keyId,
    issue_key: i.issueKey,
    parent_issue_key: i.parentIssueId ? idToKey[i.parentIssueId] || null : null,
    summary: i.summary,
    description: i.description || '',
    issue_type_name: i.issueType?.name,
    status_name: i.status?.name,
    priority_id: i.priority?.id || 3,
    category_name: i.category?.[0]?.name || null,
    milestone_name: i.milestone?.[0]?.name || null,
    start_date: (i.startDate || '').slice(0, 10),
    due_date: (i.dueDate || '').slice(0, 10),
    estimated_hours: i.estimatedHours ?? null,
    actual_hours: i.actualHours ?? null,
    created_at: (i.created || '').replace('T', ' ').slice(0, 19),
    comments,
  });
}

const wikis: { name: string; content: string; tags: string[] }[] = [];
for (const w of wikiList || []) {
  try {
    const detail = await bGet(`/wikis/${w.id}`);
    wikis.push({
      name: detail.name,
      content: detail.content || '',
      tags: (detail.tags || []).map((t: BacklogJson) => t.name),
    });
  } catch (err) {
    warn(`Wiki page ${w.name || w.id} could not be read (${(err as Error).message}).`);
  }
}

const bundle = {
  format: 'tasklog-export-v1',
  exported_at: new Date().toISOString(),
  source: `https://${domain}`,
  project: {
    project_key: proj.projectKey,
    name: proj.name,
    description: `Exported from Backlog (${domain}/${proj.projectKey})`,
  },
  issueTypes: (types || []).map((t: BacklogJson) => ({ name: t.name, color: t.color || '#7EA800' })),
  statuses: (statuses || []).map((s: BacklogJson, idx: number) => ({
    name: s.name,
    color: s.color || '#4488C5',
    is_closed: s.id === 4 || s.name === '完了' || s.name === 'Closed' ? 1 : 0,
    display_order: idx + 1,
  })),
  categories: (categories || []).map((c: BacklogJson) => ({ name: c.name })),
  milestones: (versions || []).map((v: BacklogJson) => ({
    name: v.name,
    description: v.description || '',
    start_date: (v.startDate || '').slice(0, 10),
    release_due_date: (v.releaseDueDate || '').slice(0, 10),
  })),
  issues,
  wikis,
};

fs.writeFileSync(outPath, JSON.stringify(bundle, null, 2), 'utf-8');
console.log(`Saved ${issues.length} issues and ${wikis.length} wiki pages to ${outPath}`);
if (warnings.length > 0) {
  console.log(`The export is incomplete (${warnings.length} warning${warnings.length === 1 ? '' : 's'}):`);
  for (const message of warnings) console.log(`  - ${message}`);
}
