import { parseCookies, error } from './http.js';

const enc = new TextEncoder();

function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex) {
  const arr = new Uint8Array(hex.length / 2);
  for (let i = 0; i < arr.length; i++) {
    arr[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return arr;
}

export function randomHex(bytes = 24) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return toHex(arr);
}

export async function sha256Hex(str) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(str));
  return toHex(digest);
}

export async function hashPassword(password) {
  const salt = randomHex(16);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: fromHex(salt),
      iterations: 60000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return `pbkdf2_sha256$${salt}$${toHex(bits)}`;
}

export async function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.startsWith('pbkdf2_sha256$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: fromHex(salt),
      iterations: 60000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  const actualHex = toHex(bits);
  if (actualHex.length !== expectedHex.length) return false;
  let diff = 0;
  for (let i = 0; i < actualHex.length; i++) {
    diff |= actualHex.charCodeAt(i) ^ expectedHex.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyHmacSha256(secret, payloadText, signatureHeader) {
  if (!secret || !signatureHeader) return false;
  const sigHex = signatureHeader.replace(/^sha256=/, '').trim();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(payloadText));
  const expected = toHex(mac);
  if (expected.length !== sigHex.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ sigHex.charCodeAt(i);
  }
  return diff === 0;
}

export async function createSession(db, userId) {
  const token = randomHex(32);
  const tokenHash = await sha256Hex(token);
  const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);
  await db
    .prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(tokenHash, userId, expires)
    .run();
  return { token, expires };
}

export function sessionCookieHeader(token, maxAgeSec = 30 * 24 * 60 * 60) {
  return `tasklog_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

export async function authenticateRequest(request, env) {
  const url = new URL(request.url);
  const apiKey =
    url.searchParams.get('apiKey') ||
    request.headers.get('X-API-Key') ||
    (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();

  if (apiKey && apiKey.startsWith('pk_')) {
    const user = await env.DB.prepare(
      'SELECT id, user_id, email, name, role, avatar_color, avatar_url, api_key, created_at FROM users WHERE api_key = ?'
    )
      .bind(apiKey)
      .first();
    if (user) return user;
  }

  const cookies = parseCookies(request);
  const rawToken = cookies.tasklog_session || (apiKey && !apiKey.startsWith('pk_') ? apiKey : '');
  if (!rawToken) return null;

  const tokenHash = await sha256Hex(rawToken);
  const row = await env.DB.prepare(
    `SELECT u.id, u.user_id, u.email, u.name, u.role, u.avatar_color, u.avatar_url, u.api_key, u.created_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > datetime('now')`
  )
    .bind(tokenHash)
    .first();
  return row || null;
}

export function requireAuth(user) {
  if (!user) return error('ログインが必要です', 401, 'UNAUTHORIZED');
  return null;
}

export function requireAdmin(user) {
  if (!user) return error('ログインが必要です', 401, 'UNAUTHORIZED');
  if (user.role !== 'admin') return error('管理者権限が必要です', 403, 'FORBIDDEN');
  return null;
}
