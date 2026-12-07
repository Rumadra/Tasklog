import path from 'node:path';
import type { RuleTester } from 'oxlint/plugins-dev';
import type plugin from './plugin.ts';

type Cases = Parameters<RuleTester['run']>[2];

const ROOT = path.join(import.meta.dirname, '..');

const routeOptions = [{ guards: ['requireAuth', 'projectFallback'], publicRoutes: ['routes/api/health.ts'] }];
const guardedHandler = `defineHandler((c) => { const { denied } = requireAuth(c.get('currentUser')); if (denied) return denied; return json({}); })`;
const guardOptions = [{ lookups: { getProjectByKeyOrId: 'requireProject' } }];
const twoStatements = [{ min: 2 }];
const envOptions = [{ sources: ['lint/fixtures/env-reader.ts'] }];

/** What each rule accepts and what it reports. `tests/unit/lint.test.ts` runs them. */
export const cases: Record<keyof typeof plugin.rules, Cases> = {
  'no-silent-catch': {
    valid: [
      { name: 'the error is logged', code: 'try { run(); } catch (err) { console.error(err); }' },
      { name: 'another error is thrown', code: 'try { run(); } catch { throw new Error("run failed"); }' },
      { name: 'the try only parses', code: 'function parse(text: string) { try { return JSON.parse(text); } catch { return null; } }' },
      {
        name: 'the try only awaits a parse',
        code: 'async function read(req: Request) { try { return await req.json(); } catch { return {}; } }',
      },
    ],
    invalid: [
      {
        name: 'the error is dropped',
        code: 'async function f() { try { await save(); } catch { return null; } }',
        errors: [{ messageId: 'silent' }],
      },
      { name: 'the binding is never read', code: 'try { run(); } catch (err) { done(); }', errors: [{ messageId: 'silent' }] },
      {
        name: 'a parse with nothing done about its failure',
        code: 'try { JSON.parse(text); } catch {}',
        errors: [{ messageId: 'silent' }],
      },
      {
        name: 'a parse next to something else that can fail',
        code: 'async function f() { try { return JSON.parse(await load()); } catch { return null; } }',
        errors: [{ messageId: 'silent' }],
      },
    ],
  },

  'require-route-auth': {
    valid: [
      { name: 'the handler calls a guard', code: `export const GET = ${guardedHandler};`, options: routeOptions },
      {
        name: 'the exported name is a guarded handler of the file',
        code: `const shared = ${guardedHandler};\nexport const PUT = shared;`,
        options: routeOptions,
      },
      {
        name: 'the guard is called through a function of the file',
        code: `export const GET = defineHandler((c) => { const { denied } = requireOwner(c); return denied ?? json({}); });\nfunction requireOwner(c) { return requireAuth(c.get('currentUser')); }`,
        options: routeOptions,
      },
      { name: 'the export is a guard', code: 'export const POST = projectFallback;', options: routeOptions },
      {
        name: 'the file is listed as public',
        code: 'export const GET = defineHandler(() => json({ status: "ok" }));',
        options: routeOptions,
        filename: path.join(ROOT, 'routes/api/health.ts'),
        cwd: ROOT,
      },
      { name: 'exports that are not handlers are ignored', code: 'export const helper = () => 1;', options: routeOptions },
    ],
    invalid: [
      {
        name: 'no guard',
        code: 'export const GET = defineHandler(() => json({}));',
        options: routeOptions,
        errors: [{ messageId: 'unguarded' }],
      },
      {
        name: 'the result of the guard is thrown away',
        code: `export const DELETE = defineHandler((c) => { requireAuth(c.get('currentUser')); return json({}); });`,
        options: routeOptions,
        errors: [{ messageId: 'unguarded' }],
      },
      {
        name: 'a handler from elsewhere that is not a guard',
        code: `import { other } from './other.ts';\nexport const GET = other;`,
        options: routeOptions,
        errors: [{ messageId: 'unguarded' }],
      },
    ],
  },

  'use-route-guard': {
    valid: [
      {
        name: 'a key from the body is not the path key',
        code: 'const project = await getProjectByKeyOrId(env.DB, body.project_key);',
        options: guardOptions,
      },
      { name: 'other lookups are free', code: `const wiki = await findWiki(env.DB, rawParam(c, 'key'));`, options: guardOptions },
    ],
    invalid: [
      {
        name: 'the path key goes straight into the lookup',
        code: `const project = await getProjectByKeyOrId(env.DB, decodeURIComponent(rawParam(c, 'key')));`,
        options: guardOptions,
        errors: [{ messageId: 'handRolled', data: { guard: 'requireProject' } }],
      },
      {
        name: 'the path key goes through a constant',
        code: `function handler(c) { const key = decodeURIComponent(rawParam(c, 'key')); return getProjectByKeyOrId(env.DB, key); }`,
        options: guardOptions,
        errors: [{ messageId: 'handRolled' }],
      },
    ],
  },

  'no-repeated-statements': {
    valid: [
      { name: 'a shorter run than the minimum', code: 'function a() { one(); }\nfunction b() { one(); }', options: twoStatements },
      {
        name: 'the same calls in another order',
        code: 'function a() { one(); two(); }\nfunction b() { two(); one(); }',
        options: twoStatements,
      },
    ],
    invalid: [
      {
        name: 'a copy that differs only in layout',
        code: 'function a() { one(); two(); }\nfunction b() {\n  one();\n  two();\n}',
        options: twoStatements,
        errors: [{ messageId: 'repeated', data: { count: 2, line: 1 }, line: 3 }],
      },
      {
        name: 'a longer copy is reported once',
        code: 'function a() { one(); two(); three(); }\nfunction b() { one(); two(); three(); }',
        options: twoStatements,
        errors: [{ messageId: 'repeated' }],
      },
    ],
  },

  'no-history-comments': {
    valid: [
      { name: 'what the code does now', code: '// Id 0 is not an id, and this path needs one.\nconst a = 1;' },
      { name: 'a past tense about run time', code: '// Nothing was written, or it was rewritten since: leave it.\nconst a = 1;' },
    ],
    invalid: [
      {
        name: 'how it used to work',
        code: '// The legacy router read id 0 as "no id".\nconst a = 1;',
        errors: [{ messageId: 'history', data: { word: 'legacy' } }],
      },
      { name: 'the same in Japanese', code: '/** 以前は別のテーブルを見ていた。 */\nconst a = 1;', errors: [{ messageId: 'history' }] },
    ],
  },

  'no-emoji-or-em-dash': {
    valid: [
      { name: 'a hyphen', code: 'const title = "v2 - release";' },
      { name: 'the copyright sign is text', code: 'const footer = "© Tasklog";' },
    ],
    invalid: [
      {
        name: 'an em dash in displayed text',
        code: 'const a = 1;\nconst title = "v2 \u2014 release";',
        errors: [{ messageId: 'dash', line: 2 }],
      },
      { name: 'an emoji in a comment', code: '// done \u{1F389}\nconst a = 1;', errors: [{ messageId: 'emoji' }] },
    ],
  },

  'no-feature-flag-env': {
    valid: [{ name: 'a secret', code: 'export default defineEnv({ RESEND_API_KEY: string().optional() });' }],
    invalid: [
      {
        name: 'a switch among the secrets',
        code: 'export default defineEnv({ ENABLE_BETA: string().optional() });',
        errors: [{ messageId: 'flag', data: { name: 'ENABLE_BETA' } }],
      },
      {
        name: 'a switch among the public values',
        code: 'export default defineConfig({ worker: { vars: { SIGNUP_ENABLED: "true" } } });',
        errors: [{ messageId: 'flag' }],
      },
    ],
  },

  'no-unused-env': {
    valid: [
      {
        name: 'a variable a source file reads',
        code: 'export default defineEnv({ USED_SECRET: string() });',
        options: envOptions,
        cwd: ROOT,
      },
    ],
    invalid: [
      {
        name: 'a variable nothing reads',
        code: 'export default defineEnv({ USED_SECRET: string(), FORGOTTEN_SECRET: string() });',
        options: envOptions,
        cwd: ROOT,
        errors: [{ messageId: 'unused', data: { name: 'FORGOTTEN_SECRET' } }],
      },
    ],
  },
};
