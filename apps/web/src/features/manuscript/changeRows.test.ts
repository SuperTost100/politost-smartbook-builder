import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changeRows } from './changeRows.ts';

const [a, b] = ['Un insieme è una collezione di oggetti distinti.', "L'unione contiene gli elementi di entrambi gli insiemi."];
const [a2, b2] = [a.replace('distinti', 'ben distinti'), b.replace('entrambi', 'tutti e due')];
const rows = (before: string[], after: string[]) => changeRows(before.join('\n\n'), after.join('\n\n'));

test('each passage of a change stands beside the old passage it came from', () => {
  assert.deepEqual(rows([a, b], [a2, b2]), [[{ before: a, after: a2 }], [{ before: b, after: b2 }]]);
  assert.deepEqual(rows([a], ['Una nota nuova.', a2]), [[{ before: '', after: 'Una nota nuova.' }], [{ before: a, after: a2 }]]);
  assert.deepEqual(rows([], [a, b]), [[{ before: '', after: a }], [{ before: '', after: b }]]);
});

test('an old passage that went shows once, at the passage before it or at the first one', () => {
  assert.deepEqual(rows([a, 'Va tolto.', b], [a2, b2]), [[{ before: a, after: a2 }, { before: 'Va tolto.', after: '' }], [{ before: b, after: b2 }]]);
  assert.deepEqual(rows(['Va tolto.', a, b], [a2, b2]), [[{ before: 'Va tolto.', after: '' }, { before: a, after: a2 }], [{ before: b, after: b2 }]]);
});

test('passages written anew are paired in their order', () => {
  assert.deepEqual(rows(['Uno.', 'Due.'], ['Tre.', 'Quattro.']).map((r) => r[0].before), ['Uno.', 'Due.']);
});
