import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { recordActivity } from '#server/db.ts';
import { json, error, parseBody, nowSql, safeJsonParse } from '#server/http.ts';
import { requireProject } from '#server/projects.ts';
import { dispatchProjectWebhooks } from '#server/webhooks.ts';
import type { WikiRow } from '#server/types.ts';

type WikiListItem = Pick<WikiRow, 'id' | 'project_id' | 'name' | 'tags_json' | 'version' | 'created_at' | 'updated_at'> & {
  updated_by_name: string | null;
  star_count: number;
};

// List wikis
export const GET = defineHandler(async (c) => {
  const { env, url } = apiContext(c);
  const { denied, project } = await requireProject(c);
  if (denied) return denied;

  const q = (url.searchParams.get('q') || '').trim();
  const tag = (url.searchParams.get('tag') || '').trim();

  let sql = `SELECT w.id, w.project_id, w.name, w.tags_json, w.version, w.created_at, w.updated_at,
                      u.name as updated_by_name,
                      (SELECT COUNT(*) FROM stars s WHERE s.target_type = 'wiki' AND s.target_id = w.id) as star_count
               FROM wikis w
               LEFT JOIN users u ON u.id = w.updated_by
               WHERE w.project_id = ?`;
  const params: (string | number)[] = [project.id];
  if (q) {
    sql += ' AND (w.name LIKE ? OR w.content LIKE ?)';
    params.push(`%${q}%`, `%${q}%`);
  }
  if (tag) {
    sql += ' AND w.tags_json LIKE ?';
    params.push(`%"${tag}"%`);
  }
  sql += " ORDER BY CASE WHEN w.name = 'Home' THEN 0 ELSE 1 END, w.name ASC";

  const { results } = await env.DB.prepare(sql)
    .bind(...params)
    .all<WikiListItem>();
  const allWikis = results.map((w) => ({ ...w, tags: safeJsonParse(w.tags_json, []) }));

  // Tag counts across all wikis in project
  const { results: tagRows } = await env.DB.prepare('SELECT tags_json FROM wikis WHERE project_id = ?')
    .bind(project.id)
    .all<Pick<WikiRow, 'tags_json'>>();
  const tagCounts: Record<string, number> = {};
  for (const r of tagRows) {
    for (const t of safeJsonParse(r.tags_json, [])) {
      tagCounts[t] = (tagCounts[t] || 0) + 1;
    }
  }
  return json({
    wikis: allWikis,
    tags: Object.entries(tagCounts).map(([name, count]) => ({ name, count })),
  });
});

// Create wiki
export const POST = defineHandler(async (c) => {
  const { request, env, ctx } = apiContext(c);
  const { denied, user, project } = await requireProject(c);
  if (denied) return denied;

  const body = await parseBody(request);
  const name = String(body.name || '').trim();
  if (!name) return error('Wikiページ名を入力してください', 400);

  const exists = await env.DB.prepare('SELECT id FROM wikis WHERE project_id = ? AND name = ?')
    .bind(project.id, name)
    .first<Pick<WikiRow, 'id'>>();
  if (exists) return error('同名のWikiページが既に存在します', 409);

  const tags: string[] = Array.isArray(body.tags)
    ? body.tags.map((t: unknown) => String(t).trim()).filter(Boolean)
    : String(body.tags || '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
  const now = nowSql();
  const res = await env.DB.prepare(
    `INSERT INTO wikis (project_id, name, content, tags_json, version, created_by, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)`
  )
    .bind(project.id, name, String(body.content || ''), JSON.stringify(tags), user.id, user.id, now, now)
    .run();

  const wikiId = res.meta.last_row_id;
  await env.DB.prepare('INSERT INTO wiki_revisions (wiki_id, version, name, content, updated_by, created_at) VALUES (?, 1, ?, ?, ?, ?)')
    .bind(wikiId, name, String(body.content || ''), user.id, now)
    .run();

  await recordActivity(env.DB, {
    projectId: project.id,
    type: 5,
    wikiId,
    content: { name },
    userId: user.id,
  });
  dispatchProjectWebhooks(env, ctx, {
    projectId: project.id,
    event: 'wiki.created',
    actor: user,
    payload: { wiki_id: wikiId, wiki_name: name },
  });

  const created = await env.DB.prepare('SELECT * FROM wikis WHERE id = ?').bind(wikiId).first<WikiRow>();
  return json({ wiki: { ...created, tags } }, 201);
});

// Every other method needs a wiki and the path names none, so after the sign-in and project checks
// these answer the wiki 404.
const missingWiki = defineHandler(async (c) => {
  const { denied } = await requireProject(c);
  if (denied) return denied;
  return error('Wikiページが見つかりません', 404);
});

export const PUT = missingWiki;
export const PATCH = missingWiki;
export const DELETE = missingWiki;
