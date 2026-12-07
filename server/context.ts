import type { CloudContext } from 'void';
import { error } from './http.ts';
import type { AuthUser, Env } from './types.ts';

export interface ApiContext {
  request: Request;
  env: Env;
  /** The signed-in user resolved by `middleware/01.api.ts`, or null for anonymous requests. */
  user: AuthUser | null;
  mfaSetupRequired: boolean;
  url: URL;
  /** Keeps background work such as webhook delivery alive after the response is sent. */
  ctx: Pick<ExecutionContext, 'waitUntil'>;
}

export function apiContext(c: CloudContext): ApiContext {
  return {
    request: c.req.raw,
    env: c.env,
    user: c.get('currentUser') ?? null,
    mfaSetupRequired: c.get('mfaSetupRequired') ?? false,
    url: new URL(c.req.url),
    ctx: c.executionCtx,
  };
}

/**
 * The path segment bound to a route parameter, exactly as the client sent it.
 * `c.req.param()` decodes percent-escapes and swallows malformed ones, so handlers that
 * must reject a malformed key call `decodeURIComponent` on this value themselves.
 * For a catch-all parameter this is the rest of the path, slashes included.
 */
export function rawParam(c: CloudContext, name: string): string {
  const pattern = c.req.routePath.split('/');
  const segments = new URL(c.req.url).pathname.split('/');
  const index = pattern.findIndex((part) => part === `:${name}` || part.startsWith(`:${name}{`));
  if (index === -1) throw new Error(`Route ${c.req.routePath} has no parameter "${name}"`);
  if (pattern[index] !== `:${name}`) return segments.slice(index).join('/');
  return segments[index] ?? '';
}

/** A numeric route parameter as its digit string, or null when the segment is not all digits. */
export function digitsParam(c: CloudContext, name: string): string | null {
  const value = rawParam(c, name);
  return /^\d+$/.test(value) ? value : null;
}

export function apiNotFound(c: CloudContext): Response {
  return error(`APIエンドポイントが見つかりません: ${c.req.method} ${new URL(c.req.url).pathname}`, 404, 'NOT_FOUND');
}
