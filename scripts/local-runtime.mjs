import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * Cloudflare D1 compatible adapter backed by Node's built-in node:sqlite.
 */
export function createLocalD1(dbPath = ':memory:') {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec('PRAGMA foreign_keys = ON;');

  const schemaPath = path.join(ROOT_DIR, 'migrations', '0001_initial_schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf-8');
  sqlite.exec(schemaSql);

  function wrapStatement(sql, boundParams = []) {
    return {
      bind(...params) {
        return wrapStatement(sql, params.map((p) => (p === undefined ? null : p)));
      },
      async first(colName) {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...boundParams);
        if (!row) return null;
        return colName ? row[colName] : { ...row };
      },
      async all() {
        const stmt = sqlite.prepare(sql);
        const rows = stmt.all(...boundParams).map((r) => ({ ...r }));
        return { results: rows, success: true };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...boundParams);
        return {
          success: true,
          meta: {
            changes: Number(info.changes || 0),
            last_row_id: Number(info.lastInsertRowid || 0),
          },
        };
      },
    };
  }

  return {
    raw: sqlite,
    prepare(sql) {
      return wrapStatement(sql, []);
    },
    exec(sql) {
      sqlite.exec(sql);
      return Promise.resolve({ count: 1 });
    },
    close() {
      sqlite.close();
    },
  };
}

/**
 * Cloudflare R2 compatible adapter backed by local directory or memory Map.
 */
export function createLocalR2(storageDir = null) {
  const mem = new Map();
  if (storageDir) fs.mkdirSync(storageDir, { recursive: true });

  return {
    async put(key, value, options = {}) {
      let buf;
      if (value instanceof ArrayBuffer) {
        buf = Buffer.from(value);
      } else if (ArrayBuffer.isView(value)) {
        buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      } else {
        buf = Buffer.from(String(value));
      }
      if (storageDir) {
        const fullPath = path.join(storageDir, key);
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, buf);
      } else {
        mem.set(key, { buf, httpMetadata: options.httpMetadata || {} });
      }
      return { key, size: buf.byteLength };
    },
    async get(key) {
      if (storageDir) {
        const fullPath = path.join(storageDir, key);
        if (!fs.existsSync(fullPath)) return null;
        const buf = fs.readFileSync(fullPath);
        return { body: buf, size: buf.byteLength };
      }
      const entry = mem.get(key);
      if (!entry) return null;
      return { body: entry.buf, size: entry.buf.byteLength, httpMetadata: entry.httpMetadata };
    },
    async delete(key) {
      if (storageDir) {
        const fullPath = path.join(storageDir, key);
        if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
      } else {
        mem.delete(key);
      }
    },
  };
}

/**
 * Cloudflare Workers Assets adapter serving ./public with SPA fallback.
 */
export function createLocalAssets(publicDir = path.join(ROOT_DIR, 'public')) {
  return {
    async fetch(request) {
      const url = new URL(request.url);
      let reqPath = decodeURIComponent(url.pathname);
      if (reqPath === '/') reqPath = '/index.html';

      const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
      let filePath = path.join(publicDir, safePath);

      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        // SPA fallback
        filePath = path.join(publicDir, 'index.html');
      }

      if (!fs.existsSync(filePath)) {
        return new Response('Not Found', { status: 404 });
      }
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const data = fs.readFileSync(filePath);
      return new Response(data, {
        status: 200,
        headers: { 'Content-Type': contentType, 'Cache-Control': 'no-cache' },
      });
    },
  };
}

export function createLocalEnv(options = {}) {
  const dataDir = options.dataDir || path.join(ROOT_DIR, '.tasklog-data');
  const dbPath = options.memory ? ':memory:' : path.join(dataDir, 'tasklog.sqlite');
  const r2Dir = options.memory ? null : path.join(dataDir, 'r2');

  return {
    DB: createLocalD1(dbPath),
    STORAGE: createLocalR2(r2Dir),
    ASSETS: createLocalAssets(),
    SPACE_NAME: process.env.SPACE_NAME || 'Tasklog Space',
    ALLOW_SIGNUP: 'true',
    GITHUB_TOKEN: process.env.GITHUB_TOKEN || '',
    GITHUB_WEBHOOK_SECRET: process.env.GITHUB_WEBHOOK_SECRET || '',
  };
}
