import { authenticateRequest } from './lib/auth.js';
import { error, json } from './lib/http.js';
import { handleAuthRoutes } from './routes/auth.js';
import { handleProjectRoutes } from './routes/projects.js';
import { handleDashboardRoutes } from './routes/dashboard.js';
import { handleIssueRoutes } from './routes/issues.js';
import { handleWikiRoutes } from './routes/wiki.js';
import { handleFileRoutes } from './routes/files.js';
import { handleGitRoutes } from './routes/git.js';
import { handleImportExportRoutes } from './routes/import_export.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // Health check
    if (url.pathname === '/api/health') {
      return json({ status: 'ok', service: 'tasklog', timestamp: new Date().toISOString() });
    }

    // API routing
    if (url.pathname.startsWith('/api/')) {
      try {
        const user = await authenticateRequest(request, env);

        const handlers = [
          handleAuthRoutes,
          handleDashboardRoutes,
          handleImportExportRoutes,
          handleGitRoutes,
          handleWikiRoutes,
          handleFileRoutes,
          handleIssueRoutes,
          handleProjectRoutes,
        ];

        for (const handler of handlers) {
          const res = await handler(request, env, user, url, ctx);
          if (res) return res;
        }

        return error(`APIエンドポイントが見つかりません: ${request.method} ${url.pathname}`, 404, 'NOT_FOUND');
      } catch (err) {
        console.error('Tasklog API error:', err);
        return error(err?.message || 'Internal Server Error', 500, 'INTERNAL_ERROR');
      }
    }

    // Static assets (Cloudflare Workers Assets binding)
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Tasklog Worker running. Configure [assets] in wrangler.toml.', { status: 200 });
  },
};
