import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { brotliDecompressSync } from 'node:zlib';
import { createContext } from './context.ts';
import { buildServer } from './server.ts';

test('answers are compressed, and a browser keeps the hashed files of the app but asks again for its page', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'smartbuilder-server-'));
  const webDist = join(dir, 'web');
  mkdirSync(join(webDist, 'assets'), { recursive: true });
  const script = 'console.log("Smart Builder");'.repeat(200);
  writeFileSync(join(webDist, 'assets', 'index-a1b2c3.js'), script);
  writeFileSync(join(webDist, 'index.html'), '<!doctype html><title>Smart Builder</title>');
  const ctx = createContext({ dataDir: dir, host: '127.0.0.1', port: 0, lan: false, dev: false, webDist, version: 'test' });
  const app = await buildServer(ctx);
  try {
    const js = await app.inject({ url: '/assets/index-a1b2c3.js', headers: { 'accept-encoding': 'gzip, br' } });
    assert.equal(js.headers['content-encoding'], 'br');
    assert.equal(brotliDecompressSync(js.rawPayload).toString(), script);
    assert.equal(js.headers['cache-control'], 'public, max-age=31536000, immutable');

    for (const url of ['/', '/books/p1/review']) {
      const page = await app.inject({ url });
      assert.match(page.body, /Smart Builder/);
      assert.doesNotMatch(String(page.headers['cache-control']), /immutable/, url);
    }

    const settings = await app.inject({ url: '/api/settings', headers: { 'accept-encoding': 'gzip, br' } });
    assert.equal(settings.headers['content-encoding'], 'br');
    assert.ok(JSON.parse(brotliDecompressSync(settings.rawPayload).toString()).concurrency);
    assert.equal((await app.inject({ url: '/api/settings' })).headers['content-encoding'], undefined, 'a client that asks for no compression gets none');
  } finally {
    await app.close();
    ctx.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
