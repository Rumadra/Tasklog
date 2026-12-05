export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

export function error(message, status = 400, code = 'ERROR') {
  return json({ error: { code, message } }, status);
}

export async function parseBody(request) {
  const ct = request.headers.get('Content-Type') || '';
  if (ct.includes('application/json')) {
    try {
      return await request.json();
    } catch {
      return {};
    }
  }
  if (ct.includes('application/x-www-form-urlencoded')) {
    const fd = await request.formData();
    return Object.fromEntries(fd.entries());
  }
  return {};
}

export function parseCookies(request) {
  const header = request.headers.get('Cookie') || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) map[k] = decodeURIComponent(v);
  }
  return map;
}

export function nowSql() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

export function extractIssueKeys(text) {
  if (!text) return [];
  const matches = text.match(/\b([A-Z][A-Z0-9_]{1,19}-\d+)\b/g) || [];
  return [...new Set(matches)];
}

export function extractMentions(text) {
  if (!text) return [];
  const matches = [];
  const re = /(?:^|[\s(])@([a-zA-Z0-9_.-]{2,32})/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    matches.push(m[1]);
  }
  return [...new Set(matches)];
}

export function csvEscape(val) {
  const s = val == null ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function sanitizeProjectKey(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '')
    .slice(0, 20);
}

export function safeJsonParse(str, fallback) {
  if (str == null || str === '') return fallback;
  if (typeof str === 'object') return str;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}
