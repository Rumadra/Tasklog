import { nowSql } from './http.ts';
import type { AuthUser } from './types.ts';

export interface AuditLogInput {
  user?: Pick<AuthUser, 'id' | 'name' | 'email'> | null;
  action: string;
  category?: string;
  target?: string;
  details?: Record<string, unknown>;
  request?: Request | null;
}

export async function recordAuditLog(
  db: D1Database,
  { user = null, action, category = 'general', target = '', details = {}, request = null }: AuditLogInput
): Promise<void> {
  try {
    const ip = request?.headers.get('CF-Connecting-IP') || request?.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || '127.0.0.1';
    await db
      .prepare(
        `INSERT INTO audit_logs (actor_id, actor_name, actor_email, action, category, target, details_json, ip_address, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(user?.id || null, user?.name || 'System', user?.email || '', action, category, target, JSON.stringify(details), ip, nowSql())
      .run();
  } catch (err) {
    console.error('Failed to record audit log:', err);
  }
}
