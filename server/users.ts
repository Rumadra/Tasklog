import type { ApiContext } from './context.ts';
import { PRIORITIES, RESOLUTIONS } from './db.ts';
import { json } from './http.ts';
import type { AuthUser, OrgSettingsRow, SpaceSettingsRow, UserRow } from './types.ts';

export const AVATAR_COLORS = ['#4CAF93', '#4488C5', '#ED8077', '#FF9200', '#7EA800', '#8E6CEF', '#E86C9A', '#3B5998'];

type BootstrapSpace = Pick<SpaceSettingsRow, 'id' | 'space_name' | 'space_key' | 'theme' | 'default_lang' | 'allow_signup'>;

/** GET /api/bootstrap and GET /api/auth/me answer with the same payload. */
export async function bootstrapResponse({ env, user }: Pick<ApiContext, 'env' | 'user'>): Promise<Response> {
  const [space, countRow, orgSso] = await Promise.all([
    env.DB.prepare(
      'SELECT id, space_name, space_key, theme, default_lang, allow_signup FROM space_settings WHERE id = 1'
    ).first<BootstrapSpace>(),
    env.DB.prepare('SELECT COUNT(*) as cnt FROM users').first<{ cnt: number }>(),
    env.DB.prepare('SELECT sso_enabled, sso_provider_name FROM org_settings WHERE id = 1')
      .first<Pick<OrgSettingsRow, 'sso_enabled' | 'sso_provider_name'>>()
      .catch(() => null),
  ]);
  let unreadNotifications = 0;
  let fullUser: (AuthUser & { email_notifications?: number }) | null = user;
  if (user) {
    const [nRow, uRow] = await Promise.all([
      env.DB.prepare('SELECT COUNT(*) as cnt FROM notifications WHERE user_id = ? AND is_read = 0').bind(user.id).first<{ cnt: number }>(),
      env.DB.prepare('SELECT email_notifications FROM users WHERE id = ?').bind(user.id).first<Pick<UserRow, 'email_notifications'>>(),
    ]);
    unreadNotifications = nRow?.cnt || 0;
    fullUser = { ...user, email_notifications: uRow?.email_notifications ?? 1 };
  }
  return json({
    space: space || { space_name: 'Tasklog Space', space_key: 'tasklog', theme: 'fresh-green', default_lang: 'ja', allow_signup: 1 },
    user: fullUser,
    needsSetup: (countRow?.cnt || 0) === 0,
    ssoEnabled: !!(orgSso && orgSso.sso_enabled),
    ssoProviderName: orgSso?.sso_provider_name || 'SSO',
    unreadNotifications,
    priorities: PRIORITIES,
    resolutions: RESOLUTIONS,
  });
}
