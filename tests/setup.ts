import { afterAll } from 'bun:test';
import { stopServers } from './helpers/server.ts';

// Loaded before the test files (bunfig.toml), so this runs once, after the last of them.
afterAll(stopServers, 30_000);
