import { json, error, parseBody, parseCookies, nowSql, safeJsonParse } from '../lib/http.js';
import {
  hashPassword,
  verifyPassword,
  createSession,
  sessionCookieHeader,
  randomHex,
  sha256Hex,
  requireAuth,
  requireAdmin,
} from '../lib/auth.js';
import { PRIORITIES, RESOLUTIONS } from '../lib/db.js';

const AVATAR_COLORS = ['#4CAF93', '#4488C5', '#ED8077', '#FF9200', '#7EA800', '#8E6CEF', '#E86C9A', '#3B5998'];

export async function handleAuthRoutes(request, env, user, url) {
  const { pathname } = url;
  const method = request.method;

  if (pathname === '/api/bootstrap' && method === 'GET') {
    const space = await env.DB.prepare('SELECT id, space_name, space_key, theme, default_lang, allow_signup FROM space_settings WHERE id = 1').first();
    const countRow = await env.DB.prepare('SELECT COUNT(*) as cnt FROM users').first();
    let unreadNotifications = 0;
    if (user) {
      const nRow = await env.DB.prepare('SELECT COUNT(*) as cnt FROM notifications WHERE user_id = ? AND is_read = 0')
        .bind(user.id)
        .first();
      unreadNotifications = nRow?.cnt || 0;
    }
    return json({
      space: space || { space_name: 'Tasklog Space', space_key: 'tasklog', theme: 'fresh-green', default_lang: 'ja', allow_signup: 1 },
      user,
      needsSetup: (countRow?.cnt || 0) === 0,
      unreadNotifications,
      priorities: PRIORITIES,
      resolutions: RESOLUTIONS,
    });
  }

  if (pathname === '/api/auth/register' && method === 'POST') {
    const body = await parseBody(request);
    const email = String(body.email || '').trim().toLowerCase();
    const name = String(body.name || '').trim();
    const password = String(body.password || '');
    const rawUserId = String(body.user_id || email.split('@')[0] || 'user')
      .toLowerCase()
      .replace(/[^a-z0-9_.-]/g, '')
      .slice(0, 32);

    if (!email || !name || password.length < 6) {
      return error('メールアドレス、氏名、6文字以上のパスワードを入力してください', 400);
    }

    const countRow = await env.DB.prepare('SELECT COUNT(*) as cnt FROM users').first();
    const isFirst = (countRow?.cnt || 0) === 0;
    const space = await env.DB.prepare('SELECT allow_signup FROM space_settings WHERE id = 1').first();
    if (!isFirst && !space?.allow_signup && env.ALLOW_SIGNUP !== 'true') {
      return error('現在新規ユーザー登録は無効になっています', 403);
    }

    const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ? OR user_id = ?')
      .bind(email, rawUserId)
      .first();
    if (exists) {
      return error('そのメールアドレスまたはユーザーIDは既に登録されています', 409);
    }

    const pwHash = await hashPassword(password);
    const apiKey = `pk_${randomHex(20)}`;
    const avatarColor = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    const role = isFirst ? 'admin' : 'member';

    const res = await env.DB.prepare(
      `INSERT INTO users (user_id, email, name, password_hash, role, avatar_color, api_key)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(rawUserId, email, name, pwHash, role, avatarColor, apiKey)
      .run();

    const newUserId = res.meta.last_row_id;
    const { token } = await createSession(env.DB, newUserId);
    const created = await env.DB.prepare(
      'SELECT id, user_id, email, name, role, avatar_color, avatar_url, api_key, created_at FROM users WHERE id = ?'
    )
      .bind(newUserId)
      .first();

    return json({ user: created, token }, 201, { 'Set-Cookie': sessionCookieHeader(token) });
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const body = await parseBody(request);
    const login = String(body.email || body.login || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!login || !password) return error('メールアドレスとパスワードを入力してください', 400);

    const row = await env.DB.prepare('SELECT * FROM users WHERE LOWER(email) = ? OR LOWER(user_id) = ?')
      .bind(login, login)
      .first();
    if (!row || !(await verifyPassword(password, row.password_hash))) {
      return error('メールアドレスまたはパスワードが正しくありません', 401);
    }

    const { token } = await createSession(env.DB, row.id);
    const safeUser = {
      id: row.id,
      user_id: row.user_id,
      email: row.email,
      name: row.name,
      role: row.role,
      avatar_color: row.avatar_color,
      avatar_url: row.avatar_url,
      api_key: row.api_key,
      created_at: row.created_at,
    };
    return json({ user: safeUser, token }, 200, { 'Set-Cookie': sessionCookieHeader(token) });
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    const cookies = parseCookies(request);
    if (cookies.tasklog_session) {
      const tokenHash = await sha256Hex(cookies.tasklog_session);
      await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    }
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookieHeader('', 0) });
  }

  if (pathname === '/api/users' && method === 'GET') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const { results } = await env.DB.prepare(
      'SELECT id, user_id, email, name, role, avatar_color, avatar_url, created_at FROM users ORDER BY id ASC'
    ).all();
    return json({ users: results || [] });
  }

  if (pathname === '/api/users' && method === 'POST') {
    const denied = requireAdmin(user);
    if (denied) return denied;
    const body = await parseBody(request);
    const email = String(body.email || '').trim().toLowerCase();
    const name = String(body.name || '').trim();
    const password = String(body.password || 'tasklog123');
    const role = ['admin', 'member', 'guest'].includes(body.role) ? body.role : 'member';
    const uid = String(body.user_id || email.split('@')[0] || 'member')
      .toLowerCase()
      .replace(/[^a-z0-9_.-]/g, '')
      .slice(0, 32);

    if (!email || !name) return error('メールアドレスと氏名は必須です', 400);
    const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ? OR user_id = ?').bind(email, uid).first();
    if (exists) return error('既に登録されているユーザーです', 409);

    const pwHash = await hashPassword(password);
    const apiKey = `pk_${randomHex(20)}`;
    const color = body.avatar_color || AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    const res = await env.DB.prepare(
      'INSERT INTO users (user_id, email, name, password_hash, role, avatar_color, api_key) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
      .bind(uid, email, name, pwHash, role, color, apiKey)
      .run();
    const created = await env.DB.prepare(
      'SELECT id, user_id, email, name, role, avatar_color, avatar_url, created_at FROM users WHERE id = ?'
    )
      .bind(res.meta.last_row_id)
      .first();
    return json({ user: created }, 201);
  }

  if (pathname === '/api/users/me' && method === 'PATCH') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const body = await parseBody(request);
    const updates = [];
    const params = [];
    if (body.name) {
      updates.push('name = ?');
      params.push(String(body.name).trim());
    }
    if (body.avatar_color) {
      updates.push('avatar_color = ?');
      params.push(String(body.avatar_color).trim());
    }
    if (body.regenerateApiKey) {
      updates.push('api_key = ?');
      params.push(`pk_${randomHex(20)}`);
    }
    if (body.password && String(body.password).length >= 6) {
      updates.push('password_hash = ?');
      params.push(await hashPassword(String(body.password)));
    }
    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(nowSql());
      params.push(user.id);
      await env.DB.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).bind(...params).run();
    }
    const updated = await env.DB.prepare(
      'SELECT id, user_id, email, name, role, avatar_color, avatar_url, api_key, created_at FROM users WHERE id = ?'
    )
      .bind(user.id)
      .first();
    return json({ user: updated });
  }

  if (pathname === '/api/space' && method === 'GET') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const space = await env.DB.prepare(
      "SELECT id, space_name, space_key, theme, default_lang, allow_signup, CASE WHEN github_default_token != '' THEN 1 ELSE 0 END as has_github_token FROM space_settings WHERE id = 1"
    ).first();
    return json({ space });
  }

  if (pathname === '/api/space' && method === 'PATCH') {
    const denied = requireAdmin(user);
    if (denied) return denied;
    const body = await parseBody(request);
    const updates = [];
    const params = [];
    if (body.space_name !== undefined) {
      updates.push('space_name = ?');
      params.push(String(body.space_name).trim() || 'Tasklog Space');
    }
    if (body.theme !== undefined) {
      updates.push('theme = ?');
      params.push(String(body.theme));
    }
    if (body.allow_signup !== undefined) {
      updates.push('allow_signup = ?');
      params.push(body.allow_signup ? 1 : 0);
    }
    if (body.github_default_token !== undefined) {
      updates.push('github_default_token = ?');
      params.push(String(body.github_default_token).trim());
    }
    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(nowSql());
      await env.DB.prepare(`UPDATE space_settings SET ${updates.join(', ')} WHERE id = 1`).bind(...params).run();
    }
    const space = await env.DB.prepare(
      'SELECT id, space_name, space_key, theme, default_lang, allow_signup, CASE WHEN github_default_token != "" THEN 1 ELSE 0 END as has_github_token FROM space_settings WHERE id = 1'
    ).first();
    return json({ space });
  }

  if (pathname === '/api/notifications' && method === 'GET') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const { results } = await env.DB.prepare(
      `SELECT n.*, p.project_key, p.name as project_name, i.issue_key, i.summary as issue_summary,
              s.name as sender_name, s.avatar_color as sender_color
       FROM notifications n
       LEFT JOIN projects p ON p.id = n.project_id
       LEFT JOIN issues i ON i.id = n.issue_id
       LEFT JOIN users s ON s.id = n.sender_id
       WHERE n.user_id = ?
       ORDER BY n.created_at DESC
       LIMIT 50`
    )
      .bind(user.id)
      .all();
    return json({ notifications: results || [] });
  }

  if (pathname === '/api/notifications/read-all' && method === 'POST') {
    const denied = requireAuth(user);
    if (denied) return denied;
    await env.DB.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').bind(user.id).run();
    return json({ ok: true });
  }

  const notifReadMatch = pathname.match(/^\/api\/notifications\/(\d+)\/read$/);
  if (notifReadMatch && method === 'POST') {
    const denied = requireAuth(user);
    if (denied) return denied;
    await env.DB.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?')
      .bind(Number(notifReadMatch[1]), user.id)
      .run();
    return json({ ok: true });
  }

  if (pathname === '/api/recent' && method === 'GET') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const { results: issues } = await env.DB.prepare(
      `SELECT r.viewed_at, i.id, i.issue_key, i.summary, p.project_key, st.name as status_name, st.color as status_color
       FROM recently_viewed r
       JOIN issues i ON i.id = r.target_id
       JOIN projects p ON p.id = i.project_id
       LEFT JOIN statuses st ON st.id = i.status_id
       WHERE r.user_id = ? AND r.target_type = 'issue'
       ORDER BY r.viewed_at DESC LIMIT 15`
    )
      .bind(user.id)
      .all();

    const { results: wikis } = await env.DB.prepare(
      `SELECT r.viewed_at, w.id, w.name, p.project_key, p.name as project_name
       FROM recently_viewed r
       JOIN wikis w ON w.id = r.target_id
       JOIN projects p ON p.id = w.project_id
       WHERE r.user_id = ? AND r.target_type = 'wiki'
       ORDER BY r.viewed_at DESC LIMIT 10`
    )
      .bind(user.id)
      .all();
    return json({ issues: issues || [], wikis: wikis || [] });
  }

  if (pathname === '/api/filters' && method === 'GET') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const { results } = await env.DB.prepare(
      `SELECT f.*, p.project_key, p.name as project_name
       FROM saved_filters f
       LEFT JOIN projects p ON p.id = f.project_id
       WHERE f.user_id = ?
       ORDER BY f.created_at DESC`
    )
      .bind(user.id)
      .all();
    return json({
      filters: (results || []).map((f) => ({ ...f, query: safeJsonParse(f.query_json, {}) })),
    });
  }

  if (pathname === '/api/filters' && method === 'POST') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const body = await parseBody(request);
    if (!body.name) return error('フィルタ名を入力してください', 400);
    const res = await env.DB.prepare(
      'INSERT INTO saved_filters (user_id, project_id, name, query_json) VALUES (?, ?, ?, ?)'
    )
      .bind(user.id, body.project_id || null, String(body.name).trim(), JSON.stringify(body.query || {}))
      .run();
    return json({ id: res.meta.last_row_id, name: body.name, query: body.query || {} }, 201);
  }

  const filterDelMatch = pathname.match(/^\/api\/filters\/(\d+)$/);
  if (filterDelMatch && method === 'DELETE') {
    const denied = requireAuth(user);
    if (denied) return denied;
    await env.DB.prepare('DELETE FROM saved_filters WHERE id = ? AND user_id = ?')
      .bind(Number(filterDelMatch[1]), user.id)
      .run();
    return json({ ok: true });
  }

  if (pathname === '/api/search' && method === 'GET') {
    const denied = requireAuth(user);
    if (denied) return denied;
    const q = String(url.searchParams.get('q') || '').trim();
    if (!q) return json({ issues: [], wikis: [], projects: [] });
    const like = `%${q}%`;
    const { results: issues } = await env.DB.prepare(
      `SELECT i.id, i.issue_key, i.summary, i.due_date, p.project_key, p.name as project_name,
              st.name as status_name, st.color as status_color,
              it.name as issue_type_name, it.color as issue_type_color
       FROM issues i
       JOIN projects p ON p.id = i.project_id
       LEFT JOIN statuses st ON st.id = i.status_id
       LEFT JOIN issue_types it ON it.id = i.issue_type_id
       WHERE i.issue_key LIKE ? OR i.summary LIKE ? OR i.description LIKE ?
       ORDER BY i.updated_at DESC LIMIT 30`
    )
      .bind(like, like, like)
      .all();
    const { results: wikis } = await env.DB.prepare(
      `SELECT w.id, w.name, w.updated_at, p.project_key, p.name as project_name
       FROM wikis w JOIN projects p ON p.id = w.project_id
       WHERE w.name LIKE ? OR w.content LIKE ?
       ORDER BY w.updated_at DESC LIMIT 20`
    )
      .bind(like, like)
      .all();
    const { results: projects } = await env.DB.prepare(
      `SELECT id, project_key, name, description, icon_color FROM projects
       WHERE project_key LIKE ? OR name LIKE ? LIMIT 10`
    )
      .bind(like, like)
      .all();
    return json({ issues: issues || [], wikis: wikis || [], projects: projects || [] });
  }

  return null;
}
