import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lockDataDir, paths, supportedNode } from './config.ts';

test('a second service on the same data folder is refused until the first releases it', () => {
  const c = { dataDir: mkdtempSync(join(tmpdir(), 'sb-lock-')) };
  const first = lockDataDir(c);
  assert.ok('release' in first);
  // The test process itself is alive, so another PID asking for the folder finds it held.
  const second = lockDataDir(c, process.pid + 1);
  assert.deepEqual(second, { heldBy: process.pid });
  first.release();
  assert.equal(existsSync(paths.lock(c)), false);
  const third = lockDataDir(c, process.pid + 1);
  assert.ok('release' in third);
});

test('a lock left by a dead process is taken over', () => {
  const c = { dataDir: mkdtempSync(join(tmpdir(), 'sb-lock-')) };
  // PIDs above the kernel's limit never belong to a running process.
  writeFileSync(paths.lock(c), '99999999');
  const lock = lockDataDir(c);
  assert.ok('release' in lock);
  assert.equal(readFileSync(paths.lock(c), 'utf8'), String(process.pid));
});

test('supportedNode follows jsdom: 22.22.2 or a newer 22, 24.15 or newer, or 26 and up', () => {
  for (const v of ['22.22.2', '22.23.0', '24.15.0', '24.22.3', '26.0.0', '27.1.0']) assert.equal(supportedNode(v), true, v);
  for (const v of ['22.13.0', '22.22.1', '23.11.0', '24.14.9', '25.2.0', '20.19.0']) assert.equal(supportedNode(v), false, v);
});
