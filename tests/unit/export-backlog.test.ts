import { describe, it } from 'bun:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');

describe('CLI exporter for Backlog', () => {
  it('pages through every comment, leaves the milestone empty when Backlog has none, and says what it could not export', () => {
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tasklog-export-')), 'export.json');
    const run = spawnSync(
      'node',
      ['--import', path.join(ROOT, 'tests/helpers/backlog-api-stub.mjs'), path.join(ROOT, 'scripts/export-backlog.ts'), out],
      {
        env: { ...process.env, BACKLOG_DOMAIN: 'stub.backlog.test', BACKLOG_API_KEY: 'stub-key', BACKLOG_PROJECT_KEY: 'STUB' },
        encoding: 'utf8',
      }
    );
    assert.equal(run.status, 0, run.stderr);
    const bundle = JSON.parse(fs.readFileSync(out, 'utf8'));
    const [issue] = bundle.issues;
    assert.equal(bundle.issues.length, 1);
    assert.equal(issue.comments.length, 250);
    assert.deepEqual([issue.comments[0].content, issue.comments[249].content], ['comment 1', 'comment 250']);
    assert.equal(issue.milestone_name, null);
    assert.deepEqual(bundle.wikis, []);
    assert.match(
      run.stdout,
      /The export is incomplete \(1 warning\):\n {2}- The wiki list could not be read, so no wiki page was exported \(Backlog API 403: /
    );
  });
});
