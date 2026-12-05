import { json, error, parseBody, nowSql, csvEscape, extractMentions, safeJsonParse } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { getProjectByKeyOrId, recordActivity, notifyUsers, trackRecent, PRIORITIES, RESOLUTIONS } from '../lib/db.js';

const PRIORITY_MAP = Object.fromEntries(PRIORITIES.map((p) => [p.id, p.name]));
const RESOLUTION_MAP = Object.fromEntries(RESOLUTIONS.map((r) => [r.id, r.name]));

async function resolveMentionUserIds(db, text) {
  const handles = extractMentions(text);
  if (handles.length === 0) return [];
  const { results } = await db
    .prepare(`SELECT id FROM users WHERE LOWER(user_id) IN (${handles.map(() => 'LOWER(?)').join(',')})`)
    .bind(...handles)
    .all();
  return (results || []).map((r) => r.id);
}

async function getIssueByKeyOrId(db, keyOrId) {
  if (/^\d+$/.test(String(keyOrId))) {
    return db.prepare('SELECT * FROM issues WHERE id = ?').bind(Number(keyOrId)).first();
  }
  return db.prepare('SELECT * FROM issues WHERE UPPER(issue_key) = UPPER(?)').bind(String(keyOrId)).first();
}

export async function handleIssueRoutes(request, env, user, url) {
  const { pathname } = url;
  const method = request.method;

  // Stars (multi-star)
  if (pathname === '/api/stars' && method === 'POST') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const body = await parseBody(request);
    const targetType = body.target_type;
    const targetId = Number(body.target_id);
    if (!['issue', 'comment', 'wiki', 'activity'].includes(targetType) || !targetId) {
      return error('不正なスター対象です', 400);
    }
    await env.DB.prepare('INSERT INTO stars (target_type, target_id, user_id) VALUES (?, ?, ?)')
      .bind(targetType, targetId, user.id)
      .run();
    const cnt = await env.DB.prepare('SELECT COUNT(*) as c FROM stars WHERE target_type = ? AND target_id = ?')
      .bind(targetType, targetId)
      .first();
    return json({ count: cnt?.c || 0 }, 201);
  }

  // Project-scoped issues: /api/projects/:key/issues[/bulk]
  const projIssuesMatch = pathname.match(/^\/api\/projects\/([^/]+)\/issues(?:\/(bulk))?$/);
  if (projIssuesMatch) {
    const denied = requireAuth(user);
    if (denied) return denied;
    const project = await getProjectByKeyOrId(env.DB, decodeURIComponent(projIssuesMatch[1]));
    if (!project) return error('プロジェクトが見つかりません', 404);
    const isBulk = projIssuesMatch[2] === 'bulk';

    // Bulk update/delete
    if (isBulk && method === 'POST') {
      const body = await parseBody(request);
      const ids = Array.isArray(body.issueIds) ? body.issueIds.map(Number).filter(Boolean) : [];
      if (ids.length === 0) return error('対象の課題を選択してください', 400);

      if (body.action === 'delete') {
        await env.DB.prepare(
          `DELETE FROM issues WHERE project_id = ? AND id IN (${ids.map(() => '?').join(',')})`
        )
          .bind(project.id, ...ids)
          .run();
        return json({ deleted: ids.length });
      }

      const updates = [];
      const vals = [];
      for (const [key, col] of [
        ['status_id', 'status_id'],
        ['assignee_id', 'assignee_id'],
        ['priority_id', 'priority_id'],
        ['milestone_id', 'milestone_id'],
        ['category_id', 'category_id'],
        ['issue_type_id', 'issue_type_id'],
      ]) {
        if (body[key] !== undefined && body[key] !== '__keep__') {
          updates.push(`${col} = ?`);
          vals.push(body[key] === '' || body[key] === null ? null : Number(body[key]));
        }
      }
      if (updates.length > 0) {
        updates.push('updated_by = ?', 'updated_at = ?');
        vals.push(user.id, nowSql());
        await env.DB.prepare(
          `UPDATE issues SET ${updates.join(', ')} WHERE project_id = ? AND id IN (${ids.map(() => '?').join(',')})`
        )
          .bind(...vals, project.id, ...ids)
          .run();
      }
      return json({ updated: ids.length });
    }

    // List issues
    if (!isBulk && method === 'GET') {
      const sp = url.searchParams;
      const where = ['i.project_id = ?'];
      const params = [project.id];

      const statusParam = sp.get('statusId');
      if (statusParam === 'not_closed') {
        where.push('COALESCE(st.is_closed, 0) = 0');
      } else if (statusParam) {
        const sids = statusParam.split(',').map(Number).filter(Boolean);
        if (sids.length) {
          where.push(`i.status_id IN (${sids.map(() => '?').join(',')})`);
          params.push(...sids);
        }
      }

      for (const [qp, col] of [
        ['issueTypeId', 'i.issue_type_id'],
        ['categoryId', 'i.category_id'],
        ['milestoneId', 'i.milestone_id'],
        ['assigneeId', 'i.assignee_id'],
        ['priorityId', 'i.priority_id'],
      ]) {
        const v = sp.get(qp);
        if (v === 'unassigned' && col === 'i.assignee_id') {
          where.push('i.assignee_id IS NULL');
        } else if (v) {
          const nums = v.split(',').map(Number).filter(Boolean);
          if (nums.length) {
            where.push(`${col} IN (${nums.map(() => '?').join(',')})`);
            params.push(...nums);
          }
        }
      }

      const parentChild = sp.get('parentChild');
      if (parentChild === 'parent_only') where.push('i.parent_issue_id IS NULL');
      if (parentChild === 'child_only') where.push('i.parent_issue_id IS NOT NULL');

      const keyword = (sp.get('keyword') || '').trim();
      if (keyword) {
        where.push('(i.issue_key LIKE ? OR i.summary LIKE ? OR i.description LIKE ?)');
        const like = `%${keyword}%`;
        params.push(like, like, like);
      }

      const sortMap = {
        key: 'i.key_id',
        summary: 'i.summary',
        status: 'st.display_order',
        priority: 'i.priority_id',
        assignee: 'u.name',
        created: 'i.created_at',
        updated: 'i.updated_at',
        start_date: 'i.start_date',
        due_date: 'i.due_date',
        issue_type: 'it.display_order',
      };
      const sortCol = sortMap[sp.get('sort') || 'key'] || 'i.key_id';
      const orderDir = sp.get('order') === 'asc' ? 'ASC' : 'DESC';

      const limit = Math.min(Math.max(Number(sp.get('limit')) || 100, 1), 500);
      const offset = Math.max(Number(sp.get('offset')) || 0, 0);

      const countRow = await env.DB.prepare(
        `SELECT COUNT(*) as total FROM issues i LEFT JOIN statuses st ON st.id = i.status_id WHERE ${where.join(' AND ')}`
      )
        .bind(...params)
        .first();

      const { results } = await env.DB.prepare(
        `SELECT i.*, p.project_key,
                st.name as status_name, st.color as status_color, st.is_closed,
                it.name as issue_type_name, it.color as issue_type_color,
                u.name as assignee_name, u.user_id as assignee_handle, u.avatar_color as assignee_color,
                cu.name as creator_name,
                c.name as category_name,
                m.name as milestone_name,
                (SELECT COUNT(*) FROM issues ch WHERE ch.parent_issue_id = i.id) as child_count,
                (SELECT COUNT(*) FROM issue_comments cm WHERE cm.issue_id = i.id) as comment_count,
                (SELECT COUNT(*) FROM attachments at WHERE at.issue_id = i.id) as attachment_count,
                (SELECT COUNT(*) FROM stars sr WHERE sr.target_type = 'issue' AND sr.target_id = i.id) as star_count
         FROM issues i
         JOIN projects p ON p.id = i.project_id
         LEFT JOIN statuses st ON st.id = i.status_id
         LEFT JOIN issue_types it ON it.id = i.issue_type_id
         LEFT JOIN users u ON u.id = i.assignee_id
         LEFT JOIN users cu ON cu.id = i.created_by
         LEFT JOIN categories c ON c.id = i.category_id
         LEFT JOIN milestones m ON m.id = i.milestone_id
         WHERE ${where.join(' AND ')}
         ORDER BY ${sortCol} ${orderDir}, i.key_id DESC
         LIMIT ? OFFSET ?`
      )
        .bind(...params, limit, offset)
        .all();

      const issues = results || [];

      if (sp.get('format') === 'csv') {
        const headers = ['キー', '種別', '件名', '詳細', '状態', '優先度', '担当者', 'カテゴリー', 'マイルストーン', '開始日', '期限日', '予定時間', '実績時間', '登録日', '更新日'];
        const lines = [headers.map(csvEscape).join(',')];
        for (const r of issues) {
          lines.push(
            [
              r.issue_key,
              r.issue_type_name || '',
              r.summary,
              r.description || '',
              r.status_name || '',
              PRIORITY_MAP[r.priority_id] || '中',
              r.assignee_name || '',
              r.category_name || '',
              r.milestone_name || '',
              r.start_date || '',
              r.due_date || '',
              r.estimated_hours ?? '',
              r.actual_hours ?? '',
              r.created_at,
              r.updated_at,
            ]
              .map(csvEscape)
              .join(',')
          );
        }
        return new Response('\uFEFF' + lines.join('\r\n'), {
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${project.project_key}-issues.csv"`,
          },
        });
      }

      return json({ issues, total: countRow?.total || 0, limit, offset });
    }

    // Create issue
    if (!isBulk && method === 'POST') {
      const body = await parseBody(request);
      const summary = String(body.summary || '').trim();
      if (!summary) return error('件名を入力してください', 400);

      // Default issue type and status
      let issueTypeId = body.issue_type_id ? Number(body.issue_type_id) : null;
      if (!issueTypeId) {
        const defType = await env.DB.prepare('SELECT id FROM issue_types WHERE project_id = ? ORDER BY display_order ASC LIMIT 1')
          .bind(project.id)
          .first();
        issueTypeId = defType?.id || null;
      }
      let statusId = body.status_id ? Number(body.status_id) : null;
      if (!statusId) {
        const defSt = await env.DB.prepare('SELECT id FROM statuses WHERE project_id = ? ORDER BY display_order ASC LIMIT 1')
          .bind(project.id)
          .first();
        statusId = defSt?.id || null;
      }

      // Increment project issue sequence atomically
      const nextSeq = (project.issue_seq || 0) + 1;
      await env.DB.prepare('UPDATE projects SET issue_seq = ?, updated_at = ? WHERE id = ?')
        .bind(nextSeq, nowSql(), project.id)
        .run();
      const issueKey = `${project.project_key}-${nextSeq}`;

      const now = nowSql();
      const res = await env.DB.prepare(
        `INSERT INTO issues (
          project_id, key_id, issue_key, parent_issue_id, issue_type_id, summary, description,
          status_id, priority_id, assignee_id, category_id, milestone_id,
          start_date, due_date, estimated_hours, actual_hours, custom_fields_json,
          created_by, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          project.id,
          nextSeq,
          issueKey,
          body.parent_issue_id ? Number(body.parent_issue_id) : null,
          issueTypeId,
          summary,
          String(body.description || ''),
          statusId,
          body.priority_id ? Number(body.priority_id) : 3,
          body.assignee_id ? Number(body.assignee_id) : null,
          body.category_id ? Number(body.category_id) : null,
          body.milestone_id ? Number(body.milestone_id) : null,
          String(body.start_date || ''),
          String(body.due_date || ''),
          body.estimated_hours !== '' && body.estimated_hours != null ? Number(body.estimated_hours) : null,
          body.actual_hours !== '' && body.actual_hours != null ? Number(body.actual_hours) : null,
          JSON.stringify(body.custom_fields || {}),
          user.id,
          user.id,
          now,
          now
        )
        .run();

      const issueId = res.meta.last_row_id;
      const activityId = await recordActivity(env.DB, {
        projectId: project.id,
        type: 1,
        issueId,
        content: { issue_key: issueKey, summary, description: String(body.description || '').slice(0, 140) },
        userId: user.id,
      });

      const notifyList = [];
      if (body.assignee_id) notifyList.push(Number(body.assignee_id));
      if (Array.isArray(body.notify_user_ids)) notifyList.push(...body.notify_user_ids.map(Number));
      const mentioned = await resolveMentionUserIds(env.DB, body.description || '');
      notifyList.push(...mentioned);
      await notifyUsers(env.DB, {
        userIds: notifyList,
        senderId: user.id,
        projectId: project.id,
        issueId,
        activityId,
        reason: body.assignee_id ? 'assign' : 'mention',
      });

      const created = await env.DB.prepare('SELECT * FROM issues WHERE id = ?').bind(issueId).first();
      return json({ issue: created }, 201);
    }
  }

  // Single issue routes: /api/issues/:keyOrId[/comments|/watch]
  const issueMatch = pathname.match(/^\/api\/issues\/([^/]+)(?:\/(comments|watch))?$/);
  if (!issueMatch) return null;

  const denied = requireAuth(user);
  if (denied) return denied;

  const keyOrId = decodeURIComponent(issueMatch[1]);
  const sub = issueMatch[2] || '';
  const issue = await getIssueByKeyOrId(env.DB, keyOrId);
  if (!issue) return error('課題が見つかりません', 404, 'NOT_FOUND');

  // GET /api/issues/:keyOrId
  if (!sub && method === 'GET') {
    await trackRecent(env.DB, user.id, 'issue', issue.id);

    const [detail, comments, children, parent, attachments, watchers, starRow, ghEvents] = await Promise.all([
      env.DB.prepare(
        `SELECT i.*, p.project_key, p.name as project_name,
                st.name as status_name, st.color as status_color, st.is_closed,
                it.name as issue_type_name, it.color as issue_type_color,
                u.name as assignee_name, u.user_id as assignee_handle, u.avatar_color as assignee_color,
                cu.name as creator_name, cu.user_id as creator_handle, cu.avatar_color as creator_color,
                c.name as category_name,
                m.name as milestone_name
         FROM issues i
         JOIN projects p ON p.id = i.project_id
         LEFT JOIN statuses st ON st.id = i.status_id
         LEFT JOIN issue_types it ON it.id = i.issue_type_id
         LEFT JOIN users u ON u.id = i.assignee_id
         LEFT JOIN users cu ON cu.id = i.created_by
         LEFT JOIN categories c ON c.id = i.category_id
         LEFT JOIN milestones m ON m.id = i.milestone_id
         WHERE i.id = ?`
      ).bind(issue.id).first(),
      env.DB.prepare(
        `SELECT cm.*, u.name as user_name, u.user_id as user_handle, u.avatar_color as user_color,
                (SELECT COUNT(*) FROM stars s WHERE s.target_type = 'comment' AND s.target_id = cm.id) as star_count
         FROM issue_comments cm
         LEFT JOIN users u ON u.id = cm.created_by
         WHERE cm.issue_id = ?
         ORDER BY cm.created_at ASC`
      ).bind(issue.id).all(),
      env.DB.prepare(
        `SELECT i.id, i.issue_key, i.summary, i.due_date, i.priority_id,
                st.name as status_name, st.color as status_color,
                it.name as issue_type_name, it.color as issue_type_color,
                u.name as assignee_name, u.avatar_color as assignee_color
         FROM issues i
         LEFT JOIN statuses st ON st.id = i.status_id
         LEFT JOIN issue_types it ON it.id = i.issue_type_id
         LEFT JOIN users u ON u.id = i.assignee_id
         WHERE i.parent_issue_id = ?
         ORDER BY i.key_id ASC`
      ).bind(issue.id).all(),
      issue.parent_issue_id
        ? env.DB.prepare('SELECT id, issue_key, summary FROM issues WHERE id = ?').bind(issue.parent_issue_id).first()
        : Promise.resolve(null),
      env.DB.prepare(
        `SELECT a.*, u.name as uploader_name
         FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by
         WHERE a.issue_id = ? ORDER BY a.created_at DESC`
      ).bind(issue.id).all(),
      env.DB.prepare(
        `SELECT w.user_id, u.name, u.avatar_color FROM issue_watchers w JOIN users u ON u.id = w.user_id WHERE w.issue_id = ?`
      ).bind(issue.id).all(),
      env.DB.prepare("SELECT COUNT(*) as c FROM stars WHERE target_type = 'issue' AND target_id = ?").bind(issue.id).first(),
      env.DB.prepare(
        `SELECT * FROM github_events WHERE project_id = ? AND linked_issue_keys_json LIKE ? ORDER BY created_at DESC LIMIT 20`
      ).bind(issue.project_id, `%"${issue.issue_key}"%`).all(),
    ]);

    const watcherList = watchers.results || [];
    return json({
      issue: {
        ...detail,
        custom_fields: safeJsonParse(detail.custom_fields_json, {}),
        star_count: starRow?.c || 0,
        is_watching: watcherList.some((w) => w.user_id === user.id),
      },
      comments: (comments.results || []).map((c) => ({
        ...c,
        change_log: safeJsonParse(c.change_log_json, []),
      })),
      children: children.results || [],
      parent,
      attachments: attachments.results || [],
      watchers: watcherList,
      githubEvents: ghEvents.results || [],
    });
  }

  // PATCH /api/issues/:keyOrId
  if (!sub && method === 'PATCH') {
    const body = await parseBody(request);
    const changeLog = [];
    const updates = [];
    const vals = [];

    const checkChange = async (field, label, newVal, lookupFn) => {
      if (newVal === undefined) return;
      const oldVal = issue[field];
      const normNew = newVal === '' ? null : newVal;
      const normOld = oldVal === '' ? null : oldVal;
      if (String(normNew ?? '') !== String(normOld ?? '')) {
        updates.push(`${field} = ?`);
        vals.push(field === 'start_date' || field === 'due_date' || field === 'summary' || field === 'description' ? String(newVal || '') : normNew);
        const oldDisp = lookupFn ? await lookupFn(normOld) : (normOld ?? '未設定');
        const newDisp = lookupFn ? await lookupFn(normNew) : (normNew ?? '未設定');
        changeLog.push({ field, label, old: oldDisp, new: newDisp });
      }
    };

    const lookupStatus = async (id) => {
      if (!id) return '未設定';
      const r = await env.DB.prepare('SELECT name FROM statuses WHERE id = ?').bind(id).first();
      return r?.name || String(id);
    };
    const lookupType = async (id) => {
      if (!id) return '未設定';
      const r = await env.DB.prepare('SELECT name FROM issue_types WHERE id = ?').bind(id).first();
      return r?.name || String(id);
    };
    const lookupUser = async (id) => {
      if (!id) return '未設定';
      const r = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(id).first();
      return r?.name || String(id);
    };
    const lookupCategory = async (id) => {
      if (!id) return '未設定';
      const r = await env.DB.prepare('SELECT name FROM categories WHERE id = ?').bind(id).first();
      return r?.name || String(id);
    };
    const lookupMilestone = async (id) => {
      if (!id) return '未設定';
      const r = await env.DB.prepare('SELECT name FROM milestones WHERE id = ?').bind(id).first();
      return r?.name || String(id);
    };

    await checkChange('summary', '件名', body.summary);
    await checkChange('description', '詳細', body.description);
    await checkChange('status_id', '状態', body.status_id !== undefined ? (body.status_id ? Number(body.status_id) : null) : undefined, lookupStatus);
    await checkChange('issue_type_id', '種別', body.issue_type_id !== undefined ? (body.issue_type_id ? Number(body.issue_type_id) : null) : undefined, lookupType);
    await checkChange('priority_id', '優先度', body.priority_id !== undefined ? Number(body.priority_id) : undefined, async (v) => PRIORITY_MAP[v] || '未設定');
    await checkChange('resolution_id', '完了理由', body.resolution_id !== undefined ? (body.resolution_id === '' || body.resolution_id === null ? null : Number(body.resolution_id)) : undefined, async (v) => (v == null ? '未設定' : RESOLUTION_MAP[v] || String(v)));
    await checkChange('assignee_id', '担当者', body.assignee_id !== undefined ? (body.assignee_id ? Number(body.assignee_id) : null) : undefined, lookupUser);
    await checkChange('category_id', 'カテゴリー', body.category_id !== undefined ? (body.category_id ? Number(body.category_id) : null) : undefined, lookupCategory);
    await checkChange('milestone_id', 'マイルストーン', body.milestone_id !== undefined ? (body.milestone_id ? Number(body.milestone_id) : null) : undefined, lookupMilestone);
    await checkChange('parent_issue_id', '親課題', body.parent_issue_id !== undefined ? (body.parent_issue_id ? Number(body.parent_issue_id) : null) : undefined);
    await checkChange('start_date', '開始日', body.start_date);
    await checkChange('due_date', '期限日', body.due_date);
    await checkChange('estimated_hours', '予定時間', body.estimated_hours !== undefined ? (body.estimated_hours === '' || body.estimated_hours === null ? null : Number(body.estimated_hours)) : undefined);
    await checkChange('actual_hours', '実績時間', body.actual_hours !== undefined ? (body.actual_hours === '' || body.actual_hours === null ? null : Number(body.actual_hours)) : undefined);

    if (body.custom_fields !== undefined) {
      updates.push('custom_fields_json = ?');
      vals.push(JSON.stringify(body.custom_fields));
    }

    const commentText = String(body.comment || '').trim();
    const now = nowSql();

    if (updates.length > 0) {
      updates.push('updated_by = ?', 'updated_at = ?');
      vals.push(user.id, now, issue.id);
      await env.DB.prepare(`UPDATE issues SET ${updates.join(', ')} WHERE id = ?`).bind(...vals).run();
    }

    let commentId = null;
    if (changeLog.length > 0 || commentText) {
      const cmRes = await env.DB.prepare(
        'INSERT INTO issue_comments (issue_id, content, change_log_json, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
        .bind(issue.id, commentText, JSON.stringify(changeLog), user.id, now, now)
        .run();
      commentId = cmRes.meta.last_row_id;

      const activityId = await recordActivity(env.DB, {
        projectId: issue.project_id,
        type: changeLog.length > 0 ? 2 : 3,
        issueId: issue.id,
        commentId,
        content: {
          issue_key: issue.issue_key,
          summary: body.summary || issue.summary,
          comment: commentText.slice(0, 140),
          change_log: changeLog,
        },
        userId: user.id,
      });

      const watcherRows = await env.DB.prepare('SELECT user_id FROM issue_watchers WHERE issue_id = ?').bind(issue.id).all();
      const notifyIds = (watcherRows.results || []).map((w) => w.user_id);
      if (body.assignee_id) notifyIds.push(Number(body.assignee_id));
      else if (issue.assignee_id) notifyIds.push(issue.assignee_id);
      if (Array.isArray(body.notify_user_ids)) notifyIds.push(...body.notify_user_ids.map(Number));
      const mentioned = await resolveMentionUserIds(env.DB, commentText);
      notifyIds.push(...mentioned);

      await notifyUsers(env.DB, {
        userIds: notifyIds,
        senderId: user.id,
        projectId: issue.project_id,
        issueId: issue.id,
        commentId,
        activityId,
        reason: commentText ? 'comment' : 'assign',
      });
    }

    const updated = await env.DB.prepare('SELECT * FROM issues WHERE id = ?').bind(issue.id).first();
    return json({ issue: updated, changeLog, commentId });
  }

  // DELETE /api/issues/:keyOrId
  if (!sub && method === 'DELETE') {
    await recordActivity(env.DB, {
      projectId: issue.project_id,
      type: 4,
      content: { issue_key: issue.issue_key, summary: issue.summary },
      userId: user.id,
    });
    await env.DB.prepare('DELETE FROM issues WHERE id = ?').bind(issue.id).run();
    return json({ ok: true });
  }

  // POST /api/issues/:keyOrId/comments (a comment can update fields too)
  if (sub === 'comments' && method === 'POST') {
    const body = await parseBody(request);
    // Delegate to PATCH logic if field updates are included alongside comment
    const patchReq = new Request(request.url.replace(/\/comments$/, ''), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        comment: body.content ?? body.comment ?? '',
        status_id: body.status_id,
        assignee_id: body.assignee_id,
        resolution_id: body.resolution_id,
        milestone_id: body.milestone_id,
        due_date: body.due_date,
        actual_hours: body.actual_hours,
        notify_user_ids: body.notify_user_ids,
      }),
    });
    return handleIssueRoutes(patchReq, env, user, new URL(patchReq.url));
  }

  // POST /api/issues/:keyOrId/watch
  if (sub === 'watch' && method === 'POST') {
    const existing = await env.DB.prepare('SELECT 1 FROM issue_watchers WHERE issue_id = ? AND user_id = ?')
      .bind(issue.id, user.id)
      .first();
    if (existing) {
      await env.DB.prepare('DELETE FROM issue_watchers WHERE issue_id = ? AND user_id = ?')
        .bind(issue.id, user.id)
        .run();
      return json({ watching: false });
    } else {
      await env.DB.prepare('INSERT INTO issue_watchers (issue_id, user_id) VALUES (?, ?)')
        .bind(issue.id, user.id)
        .run();
      return json({ watching: true });
    }
  }

  return null;
}
