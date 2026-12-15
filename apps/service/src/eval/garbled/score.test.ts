import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tallyDocument, type Tally } from './score.ts';

test('a labelled page the database does not have is listed apart and counts neither as a miss nor as a pass', () => {
  const t: Tally = { caught: 0, missed: 0, flagged: 0, passed: 0 };
  // The database has pages 1 to 3; page 3 is the only one the check marks garbled.
  const out = tallyDocument(t, { garbled: [2, 3, 7], clean: [1, 9] }, (n) => n <= 3, (n) => n === 3);
  assert.deepEqual(t, { caught: 1, missed: 1, flagged: 0, passed: 1 });
  assert.deepEqual(out, { missed: [2], flagged: [], absent: [7, 9] });
});
