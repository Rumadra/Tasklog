import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { seedDemoDataIfEmpty } from '../../db/seed.ts';
import type { Env } from '../../server/types.ts';
import { createMemoryDb } from './memory-db.ts';

/** A seeded in-memory database (admin, sato, suzuki, tanaka; projects TASK, WEB, MKT) and an env around it. */
export async function seededEnv(bindings: Record<string, unknown> = {}): Promise<{ env: Env; sqlite: DatabaseSync }> {
  const { DB, sqlite } = createMemoryDb();
  await seedDemoDataIfEmpty({ DB });
  return { env: { DB, ...bindings } as unknown as Env, sqlite };
}

export function userIdOf(sqlite: DatabaseSync, loginId: string): number {
  return (sqlite.prepare('SELECT id FROM users WHERE user_id = ?').get(loginId) as { id: number }).id;
}

/** Signs a user in by storing a session the way the server does, and returns the cookie a browser would send. */
export function sessionCookieFor(sqlite: DatabaseSync, userId: number): string {
  const token = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  sqlite.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, '2999-01-01 00:00:00')").run(hash, userId);
  return `tasklog_session=${token}`;
}

export interface RecordedRequest {
  method: string;
  path: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

export interface LocalServer {
  url: string;
  requests: RecordedRequest[];
  close(): Promise<void>;
}

/** An HTTP server on 127.0.0.1 that stands in for an outside service and records what it was sent. */
export async function startLocalServer(
  handle: (req: RecordedRequest) => { status: number; body: unknown } | Promise<{ status: number; body: unknown }>
): Promise<LocalServer> {
  const requests: RecordedRequest[] = [];
  const server = http.createServer((incoming, res) => {
    const chunks: Buffer[] = [];
    incoming.on('data', (chunk) => chunks.push(chunk));
    incoming.on('end', async () => {
      const recorded = {
        method: incoming.method ?? 'GET',
        path: incoming.url ?? '/',
        headers: incoming.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      requests.push(recorded);
      const { status, body } = await handle(recorded);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
