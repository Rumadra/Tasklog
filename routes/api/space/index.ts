import { defineHandler } from 'void';
import { requireAuth, requireAdmin } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, parseBody, nowSql } from '#server/http.ts';
import type { SpaceSettingsRow } from '#server/types.ts';

type SpaceView = Pick<SpaceSettingsRow, 'id' | 'space_name' | 'space_key' | 'theme' | 'default_lang' | 'allow_signup'> & {
  has_github_token: number;
};

export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const space = await env.DB.prepare(
    "SELECT id, space_name, space_key, theme, default_lang, allow_signup, CASE WHEN github_default_token != '' THEN 1 ELSE 0 END as has_github_token FROM space_settings WHERE id = 1"
  ).first<SpaceView>();
  return json({ space });
});

export const PATCH = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied } = requireAdmin(c.get('currentUser'));
  if (denied) return denied;
  const body = await parseBody(request);
  const updates: string[] = [];
  const params: (string | number)[] = [];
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
    await env.DB.prepare(`UPDATE space_settings SET ${updates.join(', ')} WHERE id = 1`)
      .bind(...params)
      .run();
  }
  const space = await env.DB.prepare(
    'SELECT id, space_name, space_key, theme, default_lang, allow_signup, CASE WHEN github_default_token != "" THEN 1 ELSE 0 END as has_github_token FROM space_settings WHERE id = 1'
  ).first<SpaceView>();
  return json({ space });
});
