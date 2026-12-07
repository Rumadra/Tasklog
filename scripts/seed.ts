#!/usr/bin/env node
/**
 * Seeds the Tasklog demo data into the local D1 database, but only when it has no users yet.
 * `void db seed` on its own resets the database first, so it is only run once the database is known to be empty.
 *
 * Usage: node scripts/seed.ts
 */
import { execFileSync } from 'node:child_process';

function voidCli(args: string[]): void {
  execFileSync('npx', ['void', ...args], { stdio: 'inherit' });
}

function voidCliOutput(args: string[]): string {
  return execFileSync('npx', ['void', ...args], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
}

voidCli(['db', 'migrate']);

const output = voidCliOutput(['db', 'execute', '--json', 'SELECT COUNT(*) AS c FROM users']);
const match = output.match(/"c"\s*:\s*(\d+)/);
if (!match) {
  console.error(`Could not read the user count from \`void db execute\`:\n${output}`);
  process.exit(1);
}

if (Number(match[1]) > 0) {
  console.log('Database already contains data.');
} else {
  voidCli(['db', 'seed', '--yes']);
}
