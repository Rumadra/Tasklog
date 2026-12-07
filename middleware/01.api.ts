import { defineMiddleware } from 'void';
import { authenticateRequest } from '#server/auth.ts';
import { apiNotFound } from '#server/context.ts';
import { error } from '#server/http.ts';
import { checkIpRestriction } from '#server/ip-guard.ts';

function withExtensionCors(request: Request, response: Response): Response {
  const origin = request.headers.get('Origin') || '';
  if (!origin.startsWith('chrome-extension://') && !origin.includes('backlog.com') && !origin.includes('backlog.jp')) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key');
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function internalError(err: unknown): Response {
  console.error('Tasklog API error:', err);
  return error((err as Error | undefined)?.message || 'Internal Server Error', 500, 'INTERNAL_ERROR');
}

export default defineMiddleware(async (c, next) => {
  const request = c.req.raw;
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/')) return next();

  if (request.method === 'OPTIONS') {
    return withExtensionCors(request, new Response(null, { status: 204 }));
  }

  if (url.pathname !== '/api/health') {
    try {
      // Enforce Organization IP Access Restriction (exempting GitHub inbound webhooks)
      if (url.pathname !== '/api/webhooks/github') {
        const ipCheck = await checkIpRestriction(request, c.env);
        if (!ipCheck.allowed) {
          return withExtensionCors(
            request,
            error(`接続元IPアドレス (${ipCheck.clientIp}) は組織のアクセス制限により許可されていません`, 403, 'IP_NOT_ALLOWED')
          );
        }
      }
      c.set('currentUser', await authenticateRequest(request, c.env));
    } catch (err) {
      return withExtensionCors(request, internalError(err));
    }

    // The router answers HEAD from GET handlers and serves the SPA for a bare `/api/`;
    // the API itself defines neither, so both get the same 404 as any unknown endpoint.
    if (request.method === 'HEAD' || url.pathname === '/api/') {
      return withExtensionCors(request, apiNotFound(c));
    }
  }

  await next();

  // A handler that throws surfaces here as `c.error` with a plain-text 500 already in `c.res`.
  const response = c.error ? internalError(c.error) : c.res;
  c.res = undefined;
  c.res = withExtensionCors(request, response);
});
