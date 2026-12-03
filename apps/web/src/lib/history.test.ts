import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HistoryRevision } from '@smartbuilder/domain';
import { changeSnippet, restoredNote } from './history.ts';

const rev = (id: string, markdown: string, o: Partial<HistoryRevision> = {}): HistoryRevision => ({
  id, projectId: 'p1', nodeId: 's1', kind: 'section', markdown, origin: 'human', model: null, parentRevId: null, restoredFromId: null,
  status: 'superseded', citations: {}, createdAt: '2026-12-03T10:15:00.000Z', figureNote: null, ...o,
});

const intro = 'Il limite di una successione descrive il comportamento dei termini quando l’indice cresce senza limite.';

test('each version shows what it changed, not the same first paragraph', () => {
  const a = rev('a', `${intro}\n\nSe $a_n \\to L$ allora ogni sottosuccessione tende a $L$.\n\nEsempio finale.`);
  const b = rev('b', `${intro}\n\nSe $a_n \\to L$ allora ogni sottosuccessione estratta tende a $L$.\n\nEsempio finale.`, { parentRevId: 'a' });
  const c = rev('c', `${intro}\n\nSe $a_n \\to L$ allora ogni sottosuccessione estratta tende a $L$.`, { parentRevId: 'b' });
  const revs = [c, b, a];
  // The first version has nothing to compare with: the start of its text.
  assert.equal(changeSnippet(a, revs), `${intro} Se $a_n \\to L$ allora ogni sottosuccessione tende a $L$. Esempio finale.`);
  assert.equal(changeSnippet(b, revs), '…$a_n \\to L$ allora ogni sottosuccessione estratta tende a $L$.');
  assert.equal(changeSnippet(c, revs), 'Removed: Esempio finale.');
  // A long formula before the change does not push the change out of the snippet.
  const long = `Vale $${'x+'.repeat(120)}1$ crescente.`;
  const g = rev('g', long.replace('crescente', 'decrescente'), { parentRevId: 'f' });
  assert.match(changeSnippet(g, [g, rev('f', long)]), /^….*decrescente\.$/);
  // A Restore copies an older text: it shows the start of the text.
  assert.equal(changeSnippet(rev('d', 'Breve.', { parentRevId: 'c', restoredFromId: 'a' }), revs), 'Breve.');
});

test('two Restores of versions written in the same minute name them with the seconds', () => {
  const a = rev('a', 'Uno.', { createdAt: '2026-12-03T10:15:07.000Z' });
  const b = rev('b', 'Due.', { createdAt: '2026-12-03T10:15:41.000Z' });
  const c = rev('c', 'Tre.', { createdAt: '2026-12-03T10:20:00.000Z' });
  const revs = [c, b, a];
  const first = restoredNote('a', revs);
  const second = restoredNote('b', revs);
  assert.notEqual(first, second);
  assert.match(first, /^Restored the version of .*:15:07/);
  assert.match(second, /:15:41/);
  assert.doesNotMatch(restoredNote('c', revs), /:20:00/, 'a version alone in its minute keeps the short time');
  assert.equal(restoredNote('gone', revs), 'Restored an earlier version');
});
