import { beforeAll, describe, it, setDefaultTimeout } from 'bun:test';
import assert from 'node:assert/strict';
import { SERVER_HOOK_TIMEOUT_MS, previewServer } from '../helpers/server.ts';

// Requests to a cold server can take longer than the 5 s default.
setDefaultTimeout(30_000);

describe('production build', () => {
  let baseUrl: string;

  beforeAll(async () => {
    baseUrl = await previewServer();
  }, SERVER_HOOK_TIMEOUT_MS);

  it('serves the SPA shell with its bundled stylesheet and script', async () => {
    const page = await fetch(`${baseUrl}/`);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.ok(html.includes('Tasklog'));

    const cssHref = html.match(/href="(\/assets\/[^"]+\.css)"/)?.[1];
    assert.ok(cssHref, 'Expected a bundled stylesheet link in index.html');
    const css = await fetch(`${baseUrl}${cssHref}`);
    assert.equal(css.status, 200);
    assert.ok((await css.text()).toLowerCase().replaceAll(' ', '').includes('--sidebar-bg:#4caf93'));

    const scriptSrc = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
    assert.ok(scriptSrc, 'Expected a bundled script in index.html');
    const script = await fetch(`${baseUrl}${scriptSrc}`);
    assert.equal(script.status, 200);
    assert.ok((script.headers.get('Content-Type') ?? '').includes('javascript'));
  });

  it('falls back to the SPA shell for page URLs and runs the API worker', async () => {
    const deepLink = await fetch(`${baseUrl}/projects/TASK/board`);
    assert.equal(deepLink.status, 200);
    assert.ok((await deepLink.text()).includes('<title>Tasklog'));

    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json<{ status: string }>()).status, 'ok');

    const missing = await fetch(`${baseUrl}/api/no-such-endpoint`);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json<{ error: { code: string } }>()).error.code, 'NOT_FOUND');
  });
});
