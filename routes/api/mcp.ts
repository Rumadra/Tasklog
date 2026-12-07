import { Hono } from 'hono';
import type { Handler } from 'hono';
import { defineHandler } from 'void';
import type { CloudContext } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { error, json } from '#server/http.ts';
import type { AuthUser } from '#server/types.ts';
import type { Transport } from '../../spec/client.ts';
import { PARSE_ERROR, createMcpServer } from '../../spec/mcp.ts';
import type { JsonRpcResponse } from '../../spec/mcp.ts';
import { findRouteFile, routePattern } from '../../spec/routes.ts';
import { VERSION } from '../../spec/version.ts';

type RouteModule = Partial<Record<string, Handler>>;

// Every other route file of the API, loaded on first use and keyed by its path under `routes/`.
let globModules: Record<string, () => Promise<RouteModule>> = {};
try {
  globModules = import.meta.glob<RouteModule>(['./**/*.ts', '!./mcp.ts']);
} catch (err) {
  if (!(err instanceof TypeError)) throw err;
}
const routeModules = Object.fromEntries(Object.entries(globModules).map(([file, load]) => [`api/${file.slice(2)}`, load]));
const routeFiles = Object.keys(routeModules);

/**
 * Runs an API request of a tool in this worker, as the user who called the MCP endpoint: the handler of
 * the route file that serves the path is mounted on a router of its own and called there.
 */
function inProcessTransport(c: CloudContext, user: AuthUser): Transport {
  return async (request) => {
    const file = findRouteFile(request.path, routeFiles);
    const handler = file ? (await routeModules[file]())[request.method] : undefined;
    if (!file || !handler) {
      return {
        status: 404,
        data: { error: { code: 'NOT_FOUND', message: `APIエンドポイントが見つかりません: ${request.method} ${request.path}` } },
      };
    }

    const app = new Hono<{ Variables: { currentUser: AuthUser | null } }>();
    app.use(async (inner, next) => {
      inner.set('currentUser', user);
      await next();
    });
    app.on(request.method, routePattern(file), handler);
    app.onError((err) => {
      console.error('Tasklog API error in an MCP tool call:', err);
      return error(err.message || 'Internal Server Error', 500, 'INTERNAL_ERROR');
    });

    const url = new URL(request.path, c.req.url);
    url.search = new URLSearchParams(request.query).toString();
    const init: RequestInit = { method: request.method };
    if (request.body) {
      init.headers = { 'Content-Type': 'application/json' };
      init.body = JSON.stringify(request.body);
    }
    const response = await app.request(url.toString(), init, c.env, c.executionCtx);
    const isJson = (response.headers.get('Content-Type') ?? '').includes('application/json');
    return { status: response.status, data: isJson ? await response.json() : await response.text() };
  };
}

// Model Context Protocol over Streamable HTTP, without sessions: each POST carries JSON-RPC and is answered with JSON.
export const POST = defineHandler(async (c) => {
  const { request, url } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;

  const text = await request.text();
  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    return json(PARSE_ERROR, 400);
  }

  const answer = createMcpServer({
    transport: inProcessTransport(c, user),
    version: VERSION,
    toolsets: (url.searchParams.get('toolsets') ?? '').split(',').filter(Boolean),
    readOnly: ['1', 'true'].includes(url.searchParams.get('readOnly') ?? ''),
  });
  if (Array.isArray(message)) {
    const answers = (await Promise.all(message.map(answer))).filter((one): one is JsonRpcResponse => one !== undefined);
    return answers.length > 0 ? json(answers) : new Response(null, { status: 202 });
  }
  const one = await answer(message);
  return one ? json(one) : new Response(null, { status: 202 });
});

// This endpoint opens no stream for messages from the server, and keeps no session to end.
const methodNotAllowed = defineHandler((c) => {
  const { denied } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  return new Response(null, { status: 405, headers: { Allow: 'POST' } });
});

export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
