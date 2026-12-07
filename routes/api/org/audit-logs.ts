import { defineHandler } from 'void';
import { requireAdmin } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, csvEscape } from '#server/http.ts';
import type { AuditLogRow } from '#server/types.ts';

// Audit Logs: GET /api/org/audit-logs (?category=&q=&format=csv)
export const GET = defineHandler(async (c) => {
  const { env, url } = apiContext(c);
  const { denied } = requireAdmin(c.get('currentUser'));
  if (denied) return denied;
  const category = url.searchParams.get('category') || '';
  const q = (url.searchParams.get('q') || '').trim();
  const where = ['1 = 1'];
  const params: string[] = [];
  if (category) {
    where.push('category = ?');
    params.push(category);
  }
  if (q) {
    where.push('(actor_name LIKE ? OR actor_email LIKE ? OR action LIKE ? OR target LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  const { results } = await env.DB.prepare(`SELECT * FROM audit_logs WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT 200`)
    .bind(...params)
    .all<AuditLogRow>();
  const logs = results;

  if (url.searchParams.get('format') === 'csv') {
    const header = ['日時', 'カテゴリ', '操作ユーザー', 'メール', 'アクション', '対象', 'IPアドレス'];
    const lines = [header.map(csvEscape).join(',')];
    for (const l of logs) {
      lines.push([l.created_at, l.category, l.actor_name, l.actor_email, l.action, l.target, l.ip_address].map(csvEscape).join(','));
    }
    return new Response('\uFEFF' + lines.join('\r\n'), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="tasklog-audit-logs.csv"',
      },
    });
  }
  return json({ logs });
});
