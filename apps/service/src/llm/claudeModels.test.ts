import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { parseClaudeModels, readClaudeModels } from './claudeModels.ts';

const answer = (models: unknown) => JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'models', response: { models } } });
const LISTED = [
  { value: 'default', resolvedModel: 'claude-opus-5-6', displayName: 'Default (recommended)', supportedEffortLevels: ['low'] },
  { value: 'opus', resolvedModel: 'claude-opus-5-6', displayName: 'Opus 5.6', supportedEffortLevels: ['low', 'max'] },
  { value: 'claude-haiku-4-5-20251001', resolvedModel: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5' },
  { value: 'sonnet', displayName: 'An alias with no full id' },
];

describe('the model list of Claude Code', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sb-claude-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = (name: string, body: string) => {
    const file = join(dir, name);
    writeFileSync(file, `#!${process.execPath}\n${body}`);
    chmodSync(file, 0o755);
    return file;
  };

  test('is read by full id, without the "default" entry and aliases that name no model', () => {
    const models = parseClaudeModels(`a warning\n{"type":"system"}\n${answer(LISTED)}\n`);
    assert.deepEqual(models.map((m) => [m.id, m.name, m.efforts.map((e) => e.id), m.source]), [
      ['claude-opus-5-6', 'Claude Opus 5.6', ['low', 'max'], 'cli'],
      ['claude-haiku-4-5-20251001', 'Claude Haiku 4.5', [], 'cli'],
    ]);
    assert.deepEqual(parseClaudeModels(answer(undefined)), []);
  });

  test('comes from asking the CLI, and is empty when the CLI fails, says nothing or is missing', { skip: process.platform === 'win32' }, async () => {
    const good = cli('good', `let s = ''; process.stdin.on('data', (d) => (s += d)).on('end', () => { if (JSON.parse(s).request.subtype === 'initialize') console.log(${JSON.stringify(answer(LISTED))}); });`);
    assert.equal((await readClaudeModels(good)).length, 2);
    assert.deepEqual(await readClaudeModels(cli('old', 'process.exit(1);')), []);
    assert.deepEqual(await readClaudeModels(cli('changed', `console.log(${JSON.stringify(answer([{ value: 'x', resolvedModel: 'x', supportedEffortLevels: 'low' }]))});`)), []);
    assert.deepEqual(await readClaudeModels(cli('hung', 'setInterval(() => {}, 1000);'), 300), []);
    assert.deepEqual(await readClaudeModels(join(dir, 'missing')), []);
    assert.deepEqual(await readClaudeModels('refused\0'), [], 'a start that Node refuses, as for a .cmd file on Windows');
  });
});
