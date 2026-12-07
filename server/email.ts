import { safeJsonParse } from './http.ts';
import type { Env, OrgSettingsRow } from './types.ts';

export interface NotificationEmailInput {
  toEmail: string | null | undefined;
  issueKey: string;
  summary?: string;
  commentText?: string;
  actorName?: string;
  reason?: string;
}

export type EmailSendResult =
  { skipped: true; reason: string } | { sent: boolean; provider: 'cloudflare-email' | 'resend'; error?: string };

/**
 * Sends a transactional notification email via:
 *  1) Cloudflare Email Service (`env.EMAIL.send`), or
 *  2) Resend HTTP API (`env.RESEND_API_KEY` or `org_settings.resend_api_key`).
 * Automatically enforces Organization Email Security Settings (allowed domains, hide issue/comment body).
 */
export async function sendNotificationEmail(
  env: Pick<Env, 'APP_URL' | 'EMAIL_FROM' | 'EMAIL' | 'RESEND_API_KEY'>,
  db: D1Database,
  { toEmail, issueKey, summary = '', commentText = '', actorName = 'Tasklog', reason = 'update' }: NotificationEmailInput
): Promise<EmailSendResult> {
  if (!toEmail) return { skipped: true, reason: 'missing_recipient' };

  const org = await db.prepare('SELECT * FROM org_settings WHERE id = 1').first<OrgSettingsRow>();
  const allowedDomains = safeJsonParse(org?.email_allowed_domains_json, []);
  if (allowedDomains.length > 0) {
    const domain = String(toEmail).split('@')[1]?.toLowerCase() || '';
    if (!allowedDomains.some((d: string) => d.toLowerCase() === domain)) {
      return { skipped: true, reason: 'domain_blocked' };
    }
  }

  const restrict = org ? !!org.email_restrict_content : false;
  const hideIssue = org ? !!org.email_hide_issue_body : false;
  const hideComment = org ? !!org.email_hide_comment_body : false;
  const appUrl = (env.APP_URL || '').replace(/\/$/, '');
  const issueUrl = appUrl ? `${appUrl}/view/${issueKey}` : `/view/${issueKey}`;

  const actionLabel =
    reason === 'mention'
      ? 'あなたにメンションしました'
      : reason === 'assign'
        ? 'あなたを担当者に設定しました'
        : reason === 'comment'
          ? 'コメントを投稿しました'
          : reason === 'test'
            ? 'テストメールを送信しました'
            : '課題を更新しました';

  const subject = restrict || hideIssue ? `[Tasklog] ${issueKey} ${actionLabel}` : `[Tasklog] ${issueKey} ${summary}`;

  const bodyLines = [
    `${actorName} が ${issueKey} で${actionLabel}。`,
    '',
    restrict || hideIssue ? '（メールセキュリティ設定により課題内容は非表示です）' : `件名: ${summary}`,
    !restrict && !hideComment && commentText ? `\nコメント:\n${commentText}` : '',
    '',
    `詳細を確認: ${issueUrl}`,
  ].filter((l) => l !== '');

  const fromEmail = env.EMAIL_FROM || 'noreply@tasklog.example.com';
  const textBody = bodyLines.join('\n');

  const provider = org?.email_provider || 'cloudflare';
  const resendKey = org?.resend_api_key || env.RESEND_API_KEY || '';

  // 1. Cloudflare Email Service (`[[send_email]] name = "EMAIL"`)
  if (env.EMAIL && (provider === 'cloudflare' || !resendKey)) {
    try {
      await env.EMAIL.send({
        from: { email: fromEmail, name: 'Tasklog' },
        to: [{ email: toEmail }],
        subject,
        text: textBody,
      });
      return { sent: true, provider: 'cloudflare-email' };
    } catch (err) {
      console.error('Cloudflare Email Service error:', err);
      return { sent: false, provider: 'cloudflare-email', error: (err as Error | undefined)?.message };
    }
  }

  // 2. Resend HTTP API (works on Cloudflare Free & Paid plans without Email Service onboarding)
  if (resendKey) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resendKey}`,
        },
        body: JSON.stringify({
          from: `Tasklog <${fromEmail}>`,
          to: [toEmail],
          subject,
          text: textBody,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return { sent: false, provider: 'resend', error: `Resend HTTP ${res.status}: ${errText.slice(0, 180)}` };
      }
      return { sent: true, provider: 'resend' };
    } catch (err) {
      return { sent: false, provider: 'resend', error: (err as Error | undefined)?.message };
    }
  }

  return { skipped: true, reason: 'no_provider_configured' };
}
