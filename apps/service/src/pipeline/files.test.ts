// Waiting for the files a book reads in the background.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AppContext } from '../context.ts';
import { extractFiles, fileDeps, filesIdle } from './files.ts';

test('a task that waits for the background reading stops waiting when it is cancelled, and the reading goes on', { timeout: 5000 }, async () => {
  const ctx = { db: { get: () => ({ status: 'queued' }) } } as unknown as AppContext;
  const real = fileDeps.extract;
  let open!: () => void;
  const gate = new Promise<void>((r) => { open = r; });
  let finished = false;
  fileDeps.extract = (async () => { await gate; finished = true; }) as unknown as typeof fileDeps.extract;
  try {
    extractFiles(ctx, 'p-files', ['r1']);
    const abort = new AbortController();
    const waiting = filesIdle('p-files', abort.signal);
    abort.abort(new Error('cancelled'));
    await assert.rejects(waiting, /cancelled/);
    assert.equal(finished, false);
    open();
    await filesIdle('p-files');
    assert.equal(finished, true);
  } finally {
    fileDeps.extract = real;
  }
});
