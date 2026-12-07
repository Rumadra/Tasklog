import { defineHandler } from 'void';
import { requireAdmin } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { sendNotificationEmail } from '#server/email.ts';
import { json, error, parseBody } from '#server/http.ts';

// Send real test notification email
export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user } = requireAdmin(c.get('currentUser'));
  if (denied) return denied;
  const body = await parseBody(request);
  const toEmail = String(body.to || user.email || '').trim();
  const res = (await sendNotificationEmail(env, env.DB, {
    toEmail,
    issueKey: 'TEST-1',
    summary: 'Tasklog メール通知テスト',
    commentText: 'このメールは Tasklog 組織設定からのテスト送信です。',
    actorName: user.name || 'Tasklog',
    reason: 'test',
  })) as { sent?: boolean; provider?: string; error?: string; reason?: string };
  if (!res.sent) {
    return error(
      res.error ||
        (res.reason === 'domain_blocked'
          ? `送信先ドメインが許可ドメインリストに含まれていません (${toEmail})`
          : 'メール送信プロバイダーが未設定です。wrangler.toml の [[send_email]] (Cloudflare Email Service) を有効化するか、Resend APIキーを設定してください。'),
      503,
      'EMAIL_NOT_CONFIGURED'
    );
  }
  return json({ ok: true, provider: res.provider, to: toEmail });
});
