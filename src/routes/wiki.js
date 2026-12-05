import { json, error, parseBody, nowSql, safeJsonParse } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { getProjectByKeyOrId, recordActivity, trackRecent } from '../lib/db.js';

export async function handleWikiRoutes(request, env, user, url) {
  const { pathname } = url;
  const method = request.method;

  const match = pathname.match(/^\/api\/projects\/([^/]+)\/wikis(?:\/(.+))?$/);
  if (!match) return null;

  const denied = requireAuth(user);
  if (denied) return denied;

  const project = await getProjectByKeyOrId(env.DB, decodeURIComponent(match[1]));
  if (!project) return error('プロジェクトが見つかりません', 404);
  const wikiParam = match[2] ? decodeURIComponent(match[2]) : null;

  // List wikis
  if (!wikiParam && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim();
    const tag = (url.searchParams.get('tag') || '').trim();

    let sql = `SELECT w.id, w.project_id, w.name, w.tags_json, w.version, w.created_at, w.updated_at,
                      u.name as updated_by_name,
                      (SELECT COUNT(*) FROM stars s WHERE s.target_type = 'wiki' AND s.target_id = w.id) as star_count
               FROM wikis w
               LEFT JOIN users u ON u.id = w.updated_by
               WHERE w.project_id = ?`;
    const params = [project.id];
    if (q) {
      sql += ' AND (w.name LIKE ? OR w.content LIKE ?)';
      params.push(`%${q}%`, `%${q}%`);
    }
    if (tag) {
      sql += ' AND w.tags_json LIKE ?';
      params.push(`%"${tag}"%`);
    }
    sql += " ORDER BY CASE WHEN w.name = 'Home' THEN 0 ELSE 1 END, w.name ASC";

    const { results } = await env.DB.prepare(sql).bind(...params).all();
    const allWikis = (results || []).map((w) => ({ ...w, tags: safeJsonParse(w.tags_json, []) }));

    // Tag counts across all wikis in project
    const { results: tagRows } = await env.DB.prepare('SELECT tags_json FROM wikis WHERE project_id = ?')
      .bind(project.id)
      .all();
    const tagCounts = {};
    for (const r of tagRows || []) {
      for (const t of safeJsonParse(r.tags_json, [])) {
        tagCounts[t] = (tagCounts[t] || 0) + 1;
      }
    }
    return json({
      wikis: allWikis,
      tags: Object.entries(tagCounts).map(([name, count]) => ({ name, count })),
    });
  }

  // Create wiki
  if (!wikiParam && method === 'POST') {
    const body = await parseBody(request);
    const name = String(body.name || '').trim();
    if (!name) return error('Wikiページ名を入力してください', 400);

    const exists = await env.DB.prepare('SELECT id FROM wikis WHERE project_id = ? AND name = ?')
      .bind(project.id, name)
      .first();
    if (exists) return error('同名のWikiページが既に存在します', 409);

    const tags = Array.isArray(body.tags)
      ? body.tags.map((t) => String(t).trim()).filter(Boolean)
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

    const created = await env.DB.prepare('SELECT * FROM wikis WHERE id = ?').bind(wikiId).first();
    return json({ wiki: { ...created, tags } }, 201);
  }

  // Resolve wiki by ID or name
  const wiki = /^\d+$/.test(wikiParam)
    ? await env.DB.prepare('SELECT * FROM wikis WHERE project_id = ? AND id = ?').bind(project.id, Number(wikiParam)).first()
    : await env.DB.prepare('SELECT * FROM wikis WHERE project_id = ? AND name = ?').bind(project.id, wikiParam).first();
  if (!wiki) return error('Wikiページが見つかりません', 404);

  if (method === 'GET') {
    await trackRecent(env.DB, user.id, 'wiki', wiki.id);
    const [revs, attachments, starRow, creator, updater] = await Promise.all([
      env.DB.prepare(
        `SELECT r.*, u.name as updated_by_name
         FROM wiki_revisions r LEFT JOIN users u ON u.id = r.updated_by
         WHERE r.wiki_id = ? ORDER BY r.version DESC LIMIT 30`
      ).bind(wiki.id).all(),
      env.DB.prepare('SELECT * FROM attachments WHERE wiki_id = ? ORDER BY created_at DESC').bind(wiki.id).all(),
      env.DB.prepare("SELECT COUNT(*) as c FROM stars WHERE target_type = 'wiki' AND target_id = ?").bind(wiki.id).first(),
      wiki.created_by ? env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(wiki.created_by).first() : null,
      wiki.updated_by ? env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(wiki.updated_by).first() : null,
    ]);
    return json({
      wiki: {
        ...wiki,
        tags: safeJsonParse(wiki.tags_json, []),
        star_count: starRow?.c || 0,
        created_by_name: creator?.name || '',
        updated_by_name: updater?.name || '',
      },
      revisions: revs.results || [],
      attachments: attachments.results || [],
    });
  }

  if (method === 'PATCH') {
    const body = await parseBody(request);
    const nextName = body.name !== undefined ? String(body.name).trim() || wiki.name : wiki.name;
    const nextContent = body.content !== undefined ? String(body.content) : wiki.content;
    const nextTags =
      body.tags !== undefined
        ? Array.isArray(body.tags)
          ? body.tags.map((t) => String(t).trim()).filter(Boolean)
          : String(body.tags || '')
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean)
        : safeJsonParse(wiki.tags_json, []);
    const nextVersion = (wiki.version || 1) + 1;
    const now = nowSql();

    await env.DB.prepare(
      'UPDATE wikis SET name = ?, content = ?, tags_json = ?, version = ?, updated_by = ?, updated_at = ? WHERE id = ?'
    )
      .bind(nextName, nextContent, JSON.stringify(nextTags), nextVersion, user.id, now, wiki.id)
      .run();

    await env.DB.prepare(
      'INSERT INTO wiki_revisions (wiki_id, version, name, content, updated_by, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind(wiki.id, nextVersion, nextName, nextContent, user.id, now)
      .run();

    await recordActivity(env.DB, {
      projectId: project.id,
      type: 6,
      wikiId: wiki.id,
      content: { name: nextName, version: nextVersion },
      userId: user.id,
    });

    const updated = await env.DB.prepare('SELECT * FROM wikis WHERE id = ?').bind(wiki.id).first();
    return json({ wiki: { ...updated, tags: nextTags } });
  }

  if (method === 'DELETE') {
    await env.DB.prepare('DELETE FROM wikis WHERE id = ?').bind(wiki.id).run();
    return json({ ok: true });
  }

  return null;
}
