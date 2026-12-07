import { safeJsonParse } from './http.ts';
import type { Env, OrgSettingsRow } from './types.ts';

function ipv4ToInt(ip: unknown): number | null {
  const parts = String(ip || '')
    .trim()
    .split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    num = (num << 8) | n;
  }
  return num >>> 0;
}

export function ipMatchesRule(clientIp: unknown, rule: unknown): boolean {
  const ip = String(clientIp || '').trim();
  const r = String(rule || '').trim();
  if (!r || !ip) return false;
  if (r === '*' || r === '0.0.0.0/0') return true;
  if (r === ip) return true;

  if (r.includes('/')) {
    const [netStr, prefixStr] = r.split('/');
    const prefix = Number(prefixStr);
    const ipInt = ipv4ToInt(ip);
    const netInt = ipv4ToInt(netStr);
    if (ipInt !== null && netInt !== null && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32) {
      const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
      return (ipInt & mask) === (netInt & mask);
    }
  }
  return false;
}

export function getClientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || '127.0.0.1';
}

/**
 * Enforces Organization IP Access Restriction when `ip_restriction_enabled = 1`.
 */
export async function checkIpRestriction(request: Request, env: Pick<Env, 'DB'>): Promise<{ allowed: boolean; clientIp?: string }> {
  try {
    const org = await env.DB.prepare('SELECT ip_restriction_enabled, allowed_ips_json FROM org_settings WHERE id = 1').first<
      Pick<OrgSettingsRow, 'ip_restriction_enabled' | 'allowed_ips_json'>
    >();
    if (!org || !org.ip_restriction_enabled) return { allowed: true };

    const rules = safeJsonParse(org.allowed_ips_json, []).filter(Boolean);
    if (rules.length === 0) return { allowed: true };

    const clientIp = getClientIp(request);
    const allowed = rules.some((rule: unknown) => ipMatchesRule(clientIp, rule));
    return { allowed, clientIp };
  } catch (err) {
    console.error('IP restriction could not be checked, so the request is allowed:', err);
    return { allowed: true };
  }
}
