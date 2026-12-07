import { defineHandler } from 'void';
import type { CloudContext } from 'void';
import { apiContext, apiNotFound, rawParam } from '#server/context.ts';
import { recordActivity } from '#server/db.ts';
import { claimInlineAttachments, deleteStoredFiles } from '#server/files.ts';
import { json, error, parseBody, nowSql, safeJsonParse } from '#server/http.ts';
import { featureDisabled, requireProject } from '#server/projects.ts';
import { dispatchProjectWebhooks } from '#server/webhooks.ts';
import type { AttachmentRow, AuthUser, ProjectRow, UserRow, WikiRevisionRow, WikiRow } from '#server/types.ts';

type WikiGuard =
  { denied: Response; user: null; project: null; wiki: null } | { denied: null; user: AuthUser; project: ProjectRow; wiki: WikiRow };

/** The checks every request for one wiki page passes first: sign-in, the project, then the page by id or name. */
async function requireWiki(c: CloudContext): Promise<WikiGuard> {
  const { env } = apiContext(c);
  const guard = await requireProject(c);
  if (guard.denied) return { ...guard, wiki: null };
  const off = featureDisabled(guard.project, 'wiki');
  if (off) return { denied: off, user: null, project: null, wiki: null };

  let wikiParam: string;
  try {
    wikiParam = decodeURIComponent(rawParam(c, 'wiki'));
  } catch {
    return { denied: error('Wikiページが見つかりません', 404), user: null, project: null, wiki: null };
  }
  // A page is named first; a number that names no page is taken as a page id.
  const byName = await env.DB.prepare('SELECT * FROM wikis WHERE project_id = ? AND name = ?')
    .bind(guard.project.id, wikiParam)
    .first<WikiRow>();
  const wiki =
    byName ??
    (/^\d+$/.test(wikiParam)
      ? await env.DB.prepare('SELECT * FROM wikis WHERE project_id = ? AND id = ?')
          .bind(guard.project.id, Number(wikiParam))
          .first<WikiRow>()
      : null);
  if (!wiki) return { denied: error('Wikiページが見つかりません', 404), user: null, project: null, wiki: null };
  return { ...guard, wiki };
}

export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, user, wiki } = await requireWiki(c);
  if (denied) return denied;

  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO recently_viewed (user_id, target_type, target_id, viewed_at)
       VALUES (?, 'wiki', ?, ?)
       ON CONFLICT(user_id, target_type, target_id) DO UPDATE SET viewed_at = excluded.viewed_at`
    ).bind(user.id, wiki.id, nowSql()),
    env.DB.prepare(
      `SELECT r.*, u.name as updated_by_name
         FROM wiki_revisions r LEFT JOIN users u ON u.id = r.updated_by
         WHERE r.wiki_id = ? ORDER BY r.version DESC LIMIT 30`
    ).bind(wiki.id),
    env.DB.prepare('SELECT * FROM attachments WHERE wiki_id = ? ORDER BY created_at DESC').bind(wiki.id),
    env.DB.prepare("SELECT COUNT(*) as c FROM stars WHERE target_type = 'wiki' AND target_id = ?").bind(wiki.id),
  ];
  if (wiki.created_by) stmts.push(env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(wiki.created_by));
  if (wiki.updated_by) stmts.push(env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(wiki.updated_by));
  const batchRes = await env.DB.batch(stmts);
  const revs = batchRes[1].results as (WikiRevisionRow & { updated_by_name: string | null })[];
  const attachments = batchRes[2].results as AttachmentRow[];
  const starRow = batchRes[3].results[0] as { c: number } | undefined;
  let idx = 4;
  const creator = wiki.created_by ? (batchRes[idx++].results[0] as Pick<UserRow, 'name'> | undefined) : null;
  const updater = wiki.updated_by ? (batchRes[idx].results[0] as Pick<UserRow, 'name'> | undefined) : null;
  return json({
    wiki: {
      ...wiki,
      tags: safeJsonParse(wiki.tags_json, []),
      star_count: starRow?.c || 0,
      created_by_name: creator?.name || '',
      updated_by_name: updater?.name || '',
    },
    revisions: revs,
    attachments,
  });
});

export const PATCH = defineHandler(async (c) => {
  const { request, env, ctx } = apiContext(c);
  const { denied, user, project, wiki } = await requireWiki(c);
  if (denied) return denied;

  const body = await parseBody(request);
  const nextName = body.name !== undefined ? String(body.name).trim() || wiki.name : wiki.name;
  if (nextName !== wiki.name) {
    const dup = await env.DB.prepare('SELECT 1 FROM wikis WHERE project_id = ? AND name = ? AND id != ?')
      .bind(project.id, nextName, wiki.id)
      .first();
    if (dup) return error('同じ名前のWikiページが既にあります', 409);
  }
  const nextContent = body.content !== undefined ? String(body.content) : wiki.content;
  const nextTags: string[] =
    body.tags !== undefined
      ? Array.isArray(body.tags)
        ? body.tags.map((t: unknown) => String(t).trim()).filter(Boolean)
        : String(body.tags || '')
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean)
      : safeJsonParse(wiki.tags_json, []);
  const nextVersion = (wiki.version || 1) + 1;
  const now = nowSql();

  const [updRes] = await env.DB.batch([
    env.DB.prepare(
      'UPDATE wikis SET name = ?, content = ?, tags_json = ?, version = ?, updated_by = ?, updated_at = ? WHERE id = ? RETURNING *'
    ).bind(nextName, nextContent, JSON.stringify(nextTags), nextVersion, user.id, now, wiki.id),
    env.DB.prepare('INSERT INTO wiki_revisions (wiki_id, version, name, content, updated_by, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(
      wiki.id,
      nextVersion,
      nextName,
      nextContent,
      user.id,
      now
    ),
  ]);
  if (body.content !== undefined) {
    await claimInlineAttachments(env.DB, { projectId: project.id, userId: user.id, text: String(body.content), wikiId: wiki.id });
  }

  await recordActivity(env.DB, {
    projectId: project.id,
    type: 6,
    wikiId: wiki.id,
    content: { name: nextName, version: nextVersion },
    userId: user.id,
  });
  dispatchProjectWebhooks(env, ctx, {
    projectId: project.id,
    event: 'wiki.updated',
    actor: user,
    payload: { wiki_id: wiki.id, wiki_name: nextName, version: nextVersion },
  });

  const updated = updRes.results[0] as WikiRow | undefined;
  return json({ wiki: { ...updated, tags: nextTags } });
});

export const DELETE = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, wiki } = await requireWiki(c);
  if (denied) return denied;

  await deleteStoredFiles(env, 'wiki_id = ?', [wiki.id]);
  await env.DB.prepare('DELETE FROM wikis WHERE id = ?').bind(wiki.id).run();
  return json({ ok: true });
});

// Other methods answer the wiki 404 for a missing page and the generic API 404 for an existing one.
const otherMethod = defineHandler(async (c) => {
  const { denied } = await requireWiki(c);
  if (denied) return denied;
  return apiNotFound(c);
});

export const POST = otherMethod;
export const PUT = otherMethod;
