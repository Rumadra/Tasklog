import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '../..');
const VITE_BIN = path.join(ROOT, 'node_modules/vite/bin/vite.js');
// `voidPlugin({ persistTo })` records the directory here so `void db` commands follow it.
// A test run must not leave that record pointing at its deleted temporary directory.
const PERSIST_STATE_FILE = path.join(ROOT, '.void', 'local-d1.json');
// What `vite build` writes about the worker, and what `vite preview` serves it by.
const WORKER_CONFIG_FILE = path.join(ROOT, '.cloudflare/output/v1/workers/default/worker.config.json');
const STATE_DIR_PREFIX = 'tasklog-test-';
const START_TIMEOUT_MS = 90_000;
/** Timeout for a `beforeAll` that waits for a server: the build and the start both fit in it. */
export const SERVER_HOOK_TIMEOUT_MS = 2 * START_TIMEOUT_MS;

type Mode = 'dev' | 'preview';

// Started servers live until `stopServers()`, which tests/setup.ts calls after the last test file,
// so every test file of the process shares them.
const servers = new Map<Mode, Promise<string>>();
const started: { child: ChildProcess; stateDir: string }[] = [];
let build: Promise<void> | undefined;
let persistStateBeforeTests: string | null = null;

/** Base URL of this test process's dev server, which runs the sources on an empty throwaway database and bucket. */
export function devServer(): Promise<string> {
  return sharedServer('dev', () => startServer('dev'));
}

/** Base URL of this test process's production build, served on an empty throwaway database and bucket. */
export function previewServer(): Promise<string> {
  return sharedServer('preview', async () => {
    build ??= runVite(['build']).then(dropAiBinding);
    await build;
    return startServer('preview');
  });
}

/**
 * Workers AI has no local simulator: for its binding `vite preview` opens a session on the developer's
 * Cloudflare account, and does not start without a login. The build is served without the binding.
 */
function dropAiBinding(): void {
  const config = JSON.parse(fs.readFileSync(WORKER_CONFIG_FILE, 'utf8'));
  delete config.env.AI;
  fs.writeFileSync(WORKER_CONFIG_FILE, JSON.stringify(config, null, 2));
}

function sharedServer(mode: Mode, start: () => Promise<string>): Promise<string> {
  if (servers.size === 0) persistStateBeforeTests = persistStateOfOthers();
  let baseUrl = servers.get(mode);
  if (!baseUrl) {
    baseUrl = start();
    servers.set(mode, baseUrl);
  }
  return baseUrl;
}

// Vite runs on Node whatever runs the tests: Void does not support other runtimes.
function spawnVite(args: string[], env: NodeJS.ProcessEnv = process.env): ChildProcess {
  return spawn('node', [VITE_BIN, ...args], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
}

function collectOutput(child: ChildProcess): () => string {
  let output = '';
  child.stdout!.on('data', (chunk) => (output += chunk));
  child.stderr!.on('data', (chunk) => (output += chunk));
  return () => output;
}

function runVite(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawnVite(args);
    const output = collectOutput(child);
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`vite ${args.join(' ')} exited with ${code}:\n${output()}`))));
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

async function startServer(mode: Mode): Promise<string> {
  const port = await freePort();
  const baseUrl = `http://localhost:${port}`;
  const stateDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), STATE_DIR_PREFIX));
  const child = spawnVite([mode, '--port', String(port), '--strictPort'], { ...process.env, TASKLOG_PERSIST_TO: stateDir });
  started.push({ child, stateDir });
  const output = collectOutput(child);
  const hasExited = () => child.exitCode !== null || child.signalCode !== null;

  const deadline = Date.now() + START_TIMEOUT_MS;
  let lastFailure = 'no answer yet';
  for (;;) {
    if (hasExited()) throw new Error(`vite ${mode} exited before the server became ready:\n${output()}`);
    try {
      const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2000) });
      if (res.status === 200) return baseUrl;
      lastFailure = `HTTP ${res.status}`;
    } catch (err) {
      lastFailure = (err as Error).message;
    }
    if (Date.now() > deadline) {
      throw new Error(`vite ${mode} did not become ready within ${START_TIMEOUT_MS / 1000}s (${lastFailure}):\n${output()}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** The record as someone other than a test run left it, or null when there is none. */
function persistStateOfOthers(): string | null {
  try {
    const state = fs.readFileSync(PERSIST_STATE_FILE, 'utf8');
    return path.basename(String(JSON.parse(state).persistRoot)).startsWith(STATE_DIR_PREFIX) ? null : state;
  } catch {
    return null;
  }
}

/** Stops every server this process started and removes what they stored. */
export async function stopServers(): Promise<void> {
  await Promise.all(started.map(stopServer));
  const startedAny = started.length > 0;
  started.length = 0;
  servers.clear();
  if (!startedAny || persistStateOfOthers() !== null) return; // nothing was written, or it was rewritten since: leave it
  if (persistStateBeforeTests === null) fs.rmSync(PERSIST_STATE_FILE, { force: true });
  else fs.writeFileSync(PERSIST_STATE_FILE, persistStateBeforeTests);
}

async function stopServer({ child, stateDir }: (typeof started)[number]): Promise<void> {
  if (child.exitCode === null && child.signalCode === null) {
    // The server runs workerd as a child, so signal the whole process group.
    const signalGroup = (signal: NodeJS.Signals) => {
      try {
        process.kill(-child.pid!, signal);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err; // ESRCH: the group is already gone
      }
    };
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    signalGroup('SIGTERM');
    const forceKill = setTimeout(() => signalGroup('SIGKILL'), 5000);
    await exited;
    clearTimeout(forceKill);
  }
  fs.rmSync(stateDir, { recursive: true, force: true });
}
