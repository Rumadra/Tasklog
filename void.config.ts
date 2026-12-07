import { defineConfig } from 'void/config';

export default defineConfig({
  inference: {
    bindings: { db: true, storage: true, ai: true },
  },
  routing: {
    notFound: 'single-page-application',
  },
  worker: {
    compatibility_date: '2026-03-27',
    compatibility_flags: ['nodejs_compat'],
    vars: {
      APP_URL: 'http://localhost:8787',
      EMAIL_FROM: 'noreply@tasklog.example.com',
      ALLOW_SIGNUP: 'true',
      WORKERS_AI_MODEL: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    },
  },
  cloudflare: {
    name: 'tasklog',
    // Existing deployments: bind the resources that already hold your data
    // before the first `void deploy`, otherwise Void provisions new ones.
    // d1_databases: [
    //   { binding: 'DB', database_name: 'tasklog-db', database_id: '<your D1 database id>', migrations_dir: 'db/migrations' },
    // ],
    // r2_buckets: [{ binding: 'STORAGE', bucket_name: 'tasklog-storage' }],
    //
    // Optional: native Cloudflare AI Search (RAG) and Email Service bindings.
    // ai_search: [{ binding: 'AI_SEARCH', instance_name: 'tasklog-search' }],
    // send_email: [{ name: 'EMAIL' }],
  },
});
