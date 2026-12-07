import { describe, it } from 'bun:test';
import assert from 'node:assert/strict';

type Listener = (message: unknown, sender: unknown, sendResponse: (response: any) => void) => boolean;

const stored: Record<string, unknown> = {};
const downloads: string[] = [];
let listener: Listener | undefined;

/**
 * Loads the extension's service worker against a stand-in for the `chrome` APIs it uses and returns its message listener.
 * The module registers its listener once, so every test shares it and starts with no downloads.
 */
async function loadServiceWorker() {
  downloads.length = 0;
  Object.assign(globalThis, {
    chrome: {
      storage: {
        local: {
          async set(values: Record<string, unknown>) {
            Object.assign(stored, values);
          },
          async get(key: string) {
            return { [key]: stored[key] };
          },
        },
      },
      downloads: {
        async download(options: { url: string }) {
          downloads.push(options.url);
        },
      },
      runtime: {
        onMessage: {
          addListener(fn: Listener) {
            listener = fn;
          },
        },
      },
    },
  });
  // A computed path keeps the root type check out of the extension, which has its own tsconfig with the chrome types.
  const modulePath = '../../chrome-extension/src/service-worker.ts';
  await import(modulePath);
  const send = (message: unknown) => new Promise<any>((resolve) => listener!(message, {}, resolve));
  return { send, downloads };
}

/** A Backlog API v2 that answers from memory. `minId` is inclusive here; the export pages correctly either way. */
function fakeBacklog() {
  const comments = Array.from({ length: 150 }, (_, n) => ({
    id: 5001 + n,
    content: n === 149 ? '' : `コメント ${n + 1}`,
    changeLog: n === 149 ? [{ field: 'status', originalValue: '処理中', newValue: '完了' }] : [],
    createdUser: { id: 9, name: '佐藤' },
    created: '2024-03-01T00:00:00Z',
  }));
  const routes: Record<string, unknown> = {
    '/projects/OLD': { id: 77, projectKey: 'OLD', name: '旧プロジェクト' },
    '/projects/OLD/issueTypes': [],
    '/projects/OLD/statuses': [],
    '/projects/OLD/categories': [],
    '/projects/OLD/versions': [{ name: 'v1.0' }],
    '/projects/OLD/users': [],
    '/wikis': [
      { id: 1, name: 'Home' },
      { id: 2, name: '秘密' },
    ],
    '/wikis/1': { name: 'Home', content: '# Home', tags: [], created: '2023-05-06T07:08:09Z', updated: '2023-06-07T08:09:10Z' },
    '/issues': [
      {
        id: 300,
        keyId: 1,
        issueKey: 'OLD-1',
        summary: '移行する課題',
        versions: [{ name: 'v1.0' }],
        milestone: [],
        category: [{ name: 'A' }, { name: 'B' }],
        resolution: { id: 1 },
        created: '2024-01-01T00:00:00Z',
      },
    ],
  };
  return (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const route = url.pathname.replace('/api/v2', '');
    if (route === '/issues/300/comments') {
      const minId = Number(url.searchParams.get('minId'));
      return Response.json(comments.filter((c) => c.id >= minId).slice(0, Number(url.searchParams.get('count'))));
    }
    if (route === '/issues' && Number(url.searchParams.get('offset')) > 0) return Response.json([]);
    if (route in routes) return Response.json(routes[route]);
    return new Response('{"errors":[{"message":"No permission."}]}', { status: 403 });
  }) as unknown as typeof fetch;
}

describe('Chrome extension export', () => {
  it('pages through every comment, keeps status changes and names what it could not carry', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = fakeBacklog();
    try {
      const { send, downloads } = await loadServiceWorker();
      const res = await send({
        type: 'EXPORT_PROJECTS',
        domain: 'example.backlog.test',
        apiKey: 'k',
        projectKeys: ['OLD'],
        includeComments: true,
        mode: 'download',
        tasklogUrl: '',
        tasklogApiKey: '',
      });
      assert.equal(res.ok, true, res.error);
      const bundle = JSON.parse(decodeURIComponent(downloads[0].slice(downloads[0].indexOf(',') + 1)));
      const issue = bundle.issues[0];

      assert.equal(issue.comments.length, 150);
      assert.deepEqual(issue.comments.at(-1).change_log, [{ field: 'status_id', label: '状態', old: '処理中', new: '完了' }]);
      // 発生バージョン is not the milestone.
      assert.equal(issue.milestone_name, null);
      assert.equal(issue.resolution_id, 1);
      assert.equal(bundle.wikis[0].created_at, '2023-05-06 07:08:09');

      assert.ok(res.warnings.some((w: string) => w.includes('秘密') && w.includes('403')));
      assert.ok(res.warnings.some((w: string) => w.includes('複数のカテゴリー')));
      assert.ok(!res.warnings.some((w: string) => w.includes('20000件')));
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('stops at 20000 issues of a project and says that newer issues are left out', async () => {
    const realFetch = globalThis.fetch;
    const lists: Record<string, unknown> = { '/projects/BIG': { id: 88, projectKey: 'BIG', name: '大きなプロジェクト' }, '/wikis': [] };
    let issuePages = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const route = url.pathname.replace('/api/v2', '');
      if (route !== '/issues') return Response.json(lists[route] ?? []);
      issuePages += 1;
      const offset = Number(url.searchParams.get('offset'));
      return Response.json(
        Array.from({ length: 100 }, (_, n) => ({
          id: offset + n + 1,
          keyId: offset + n + 1,
          issueKey: `BIG-${offset + n + 1}`,
          summary: '課題',
        }))
      );
    }) as unknown as typeof fetch;
    try {
      const { send, downloads } = await loadServiceWorker();
      const res = await send({
        type: 'EXPORT_PROJECTS',
        domain: 'example.backlog.test',
        apiKey: 'k',
        projectKeys: ['BIG'],
        includeComments: false,
        mode: 'download',
        tasklogUrl: '',
        tasklogApiKey: '',
      });
      assert.equal(res.ok, true, res.error);
      const bundle = JSON.parse(decodeURIComponent(downloads[0].slice(downloads[0].indexOf(',') + 1)));

      assert.equal(issuePages, 200);
      assert.equal(bundle.issues.length, 20000);
      assert.equal(bundle.issues.at(-1).key_id, 20000);
      assert.deepEqual(res.warnings, [
        'BIG: 課題は作成日の古い順に20000件までをエクスポートしました。それより新しい課題は含まれていません',
      ]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
