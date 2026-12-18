import { defineConfig } from 'void/config';
import { defaultWorkersAiModel } from './spec/workers-ai.ts';

// The SQLite class belongs to a separate private Worker. A default build has no room resources.
const roomWorker = process.env.TASKLOG_DIAGRAM_ROOM_WORKER;
export default defineConfig({
  inference: {
    bindings: { db: true, storage: true, ai: true },
  },
  routing: {
    notFound: 'single-page-application',
    headers: {
      '/*': [
        'X-Frame-Options: DENY',
        'X-Content-Type-Options: nosniff',
        'Referrer-Policy: strict-origin-when-cross-origin',
        'Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()',
      ],
      '/': ['Cache-Control: no-cache'],
      '/index.html': ['Cache-Control: no-cache'],
      '/drawio-editor.js': ['Cache-Control: no-cache'],
      '/drawio-editor.css': ['Cache-Control: no-cache'],
      '/api/diagrams/*/drawio-editor': ['Referrer-Policy: same-origin'],
      // The CLI sign-in page carries the one-time code in its URL: keep the path/query out of Referer headers, caches and search indexes without tainting same-origin POST Origin.
      '/connect': ['Referrer-Policy: strict-origin', 'Cache-Control: no-store', 'X-Robots-Tag: noindex'],
      '/cli-auth': ['Referrer-Policy: strict-origin', 'Cache-Control: no-store', 'X-Robots-Tag: noindex'],
      // Header rules overwrite the worker's answer, and a later rule wins over `/*`. A file share token must not leave in a Referer.
      '/api/share/files/*': ['Referrer-Policy: no-referrer'],
    },
  },
  worker: {
    compatibility_date: '2026-03-27',
    compatibility_flags: ['nodejs_compat'],
    vars: {
      WORKERS_AI_MODEL: defaultWorkersAiModel,
    },
  },
    cloudflare: {
    name: 'tasklog',

    // Workers標準URL（動作確認用）
    workers_dev: true,

    // Custom Domain
    routes: [
      {
        pattern: 'task2022.leadf.co.jp',
        custom_domain: true,
      },
    ],

    ...(roomWorker
      ? {
          durable_objects: {
            bindings: [
              {
                name: 'DIAGRAM_ROOMS',
                class_name: 'DiagramRoom',
                script_name: roomWorker,
              },
            ],
          },
        }
      : {}),

    // D1 Database
    d1_databases: [
      {
        binding: 'DB',
        database_name: 'tasklog-db',
        database_id: 'ea2f3884-b5c9-4392-aa9b-c1294ea35a81',
        migrations_dir: 'db/migrations',
      },
    ],

    // R2 Bucket
    r2_buckets: [
      {
        binding: 'STORAGE',
        bucket_name: 'tasklog-storage',
      },
    ],

    // Optional: native Cloudflare AI Search (RAG).
    // ai_search: [{ binding: 'AI_SEARCH', instance_name: 'tasklog-search' }],
  },

  // email: { from: 'Tasklog <noreply@mail.example.com>' },
});
