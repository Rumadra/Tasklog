import { defineHandler } from 'void';
import { requireAdmin } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { buildNotificationEmail, readMailSettings, resolveMailTransport } from '#server/email.ts';
import { json } from '#server/http.ts';

/**
 * For the email settings: which provider the next mail would use or why none would, and the mail a comment
 * on an issue would produce under the saved security settings, built by the same code that sends it.
 */
export const GET = defineHandler(async (c) => {
  const { env, url } = apiContext(c);
  const { denied, user } = requireAdmin(c.get('currentUser'));
  if (denied) return denied;
  const settings = await readMailSettings(env.DB);
  const transport = await resolveMailTransport(env, settings);
  const preview = buildNotificationEmail(settings, {
    origin: url.origin,
    issueKey: 'TASK-3',
    summary: 'ガントチャートの実装',
    commentText: '期限を来週金曜に延ばしました。',
    changes: [{ field: 'status_id', label: '状態', old: '未対応', new: '処理中' }],
    actorName: user.name,
    reason: 'comment',
  });
  return json({ transport, preview });
});
