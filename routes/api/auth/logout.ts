import { defineHandler } from 'void';
import { sessionCookieHeader, sha256Hex } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, parseCookies } from '#server/http.ts';

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const cookies = parseCookies(request);
  if (cookies.tasklog_session) {
    const tokenHash = await sha256Hex(cookies.tasklog_session);
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
  }
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookieHeader('', 0) });
});
