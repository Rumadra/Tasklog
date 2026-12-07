import type { Transport } from '../../spec/client.ts';
import { VERSION } from '../../spec/version.ts';
import type { Connection } from './io.ts';

/** The server could not be reached at all. */
export class ConnectionError extends Error {
  constructor(url: string, cause: unknown) {
    const reason = cause instanceof Error ? ((cause.cause as Error | undefined)?.message ?? cause.message) : String(cause);
    super(`サーバーに接続できません: ${url}（${reason}）`);
    this.name = 'ConnectionError';
  }
}

function headersFor(connection: Connection): Record<string, string> {
  return { 'X-API-Key': connection.apiKey, 'User-Agent': `tasklog-cli/${VERSION}` };
}

/** Sends a request to the server as it is and returns the response as it is. */
export async function fetchFrom(connection: Connection, path: string, init: RequestInit = {}): Promise<Response> {
  const target = new URL(path, connection.url);
  try {
    return await fetch(target, {
      ...init,
      headers: { ...headersFor(connection), ...(init.headers as Record<string, string> | undefined) },
    });
  } catch (err) {
    throw new ConnectionError(target.origin, err);
  }
}

/** Calls the API of a Tasklog server over HTTP with an API key. */
export function httpTransport(connection: Connection): Transport {
  return async (request) => {
    const query = new URLSearchParams(request.query).toString();
    const init: RequestInit = { method: request.method, headers: { Accept: 'application/json' } };
    if (request.body) {
      init.headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
      init.body = JSON.stringify(request.body);
    }
    const response = await fetchFrom(connection, query ? `${request.path}?${query}` : request.path, init);
    const text = await response.text();
    if (!(response.headers.get('Content-Type') ?? '').includes('application/json')) return { status: response.status, data: text };
    try {
      return { status: response.status, data: JSON.parse(text) };
    } catch {
      return { status: response.status, data: text };
    }
  };
}
