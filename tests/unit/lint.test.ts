import { expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { cases } from '../../lint/cases.ts';

const ROOT = path.join(import.meta.dirname, '../..');

it('every lint rule accepts and reports what its cases say', () => {
  const run = spawnSync('node', ['--test', '--test-reporter=tap', 'lint/run-cases.ts'], { cwd: ROOT, encoding: 'utf8' });
  const output = run.stdout + run.stderr;
  const expected = Object.values(cases).reduce((count, { valid, invalid }) => count + valid.length + invalid.length, 0);

  expect(output).toContain('# fail 0');
  expect(output).toContain(`# pass ${expected}`);
  expect(run.status).toBe(0);
});
