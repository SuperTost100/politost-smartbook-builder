import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportRows } from './report.ts';

test('a finding is shown once, with its rule and line, also in the report of an older export', () => {
  const rows = reportRows({
    errors: [{ file: 's1', message: 'Empty.' }, { file: 's1', message: 'Empty.' }],
    warnings: [{ file: 'esercizi.md', message: 'E1.1: hint mancante' }, { file: 'package', message: 'esercizi.md: E1.1: hint mancante' }, { file: 'package', message: 'Something else' }],
    lint: [{ file: 's1', rule: 'box', message: 'Empty.', line: 6 }, { file: 's1', rule: 'box', message: 'Empty.', line: 12 }, { file: 'esercizi.md', rule: 'content-core', message: 'E1.1: hint mancante' }],
  });
  assert.deepEqual(rows.errors.map((r) => [r.rule, r.line]), [['box', 6], ['box', 12]]);
  assert.deepEqual(rows.warnings.map((r) => [r.file, r.text]), [['esercizi.md', 'E1.1: hint mancante'], ['package', 'Something else']]);
  assert.deepEqual(rows.lint, []);
});
