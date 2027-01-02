import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitBlocks } from '@smartbuilder/content/blocks';
import { applyDraft, locateDraft, type Draft } from './draftPlace.ts';

/** A draft of `span` blocks from `index` of the text, with a word added at its end. */
function draftOf(blocks: string[], index: number, span = 1): Draft {
  const own = blocks.slice(index, index + span).join('\n\n');
  return { id: 1, index, text: `${own} MIO`, baseText: own, baseRevId: 'r1', baseMarkdown: blocks.join('\n\n'), span, below: splitBlocks(blocks.slice(index + span).join('\n\n')) };
}
const locate = (before: string[], index: number, after: string[], span = 1) => locateDraft(draftOf(before, index, span), splitBlocks(after.join('\n\n')));

test('a passage that changed is not taken for another one with the same text', () => {
  const [p, t] = ['Vale la proprietà.', 'Segue la dimostrazione.'];
  // The AI changed the first of two equal pairs, and the draft is in it.
  assert.equal(locate([p, t, p, t], 0, ['Vale la proprietà associativa.', t, p, t]).fit, 'replaces');
  // One of the two is gone, and either may be the one that stayed.
  assert.equal(locate([p, t, p, t], 0, [p, t]).fit, 'adds');
  // The rest of the section tells which one is the draft's.
  assert.deepEqual([locate([p, t, p, t], 0, [p, 'Segue un esempio.', p, t]), locate([p, t, p, t], 2, ['Vale la proprietà associativa.', t, p, t]), locate([p, t], 0, [t, 'Nuovo.', p])].map((x) => [x.index, x.fit]), [[0, 'found'], [2, 'found'], [2, 'found']]);
});

test('an open block that took in the text below it is still the block of the draft', () => {
  const open = ':::example\nUn esempio.';
  const draft: Draft = { ...draftOf(['Primo.', 'Secondo.'], 0), text: `${open}\n:::`, baseText: open, baseMarkdown: `${open}\n\nSecondo.` };
  const at = locateDraft(draft, splitBlocks(`Sopra.\n\n${open}\n\nSecondo.\n\nSotto.`));
  assert.equal(at.fit, 'found');
  assert.equal(applyDraft(at.above, draft.text, at.below), `Sopra.\n\n${open}\n:::\n\nSecondo.\n\nSotto.`);
});

// Every block knows which one of the old text it is, so the answer can be checked against what really happened.
test('in random sections full of repeated text, a passage is found only where it really is', () => {
  let seed = 7;
  const random = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  let found = 0;
  for (let round = 0; round < 20_000; round++) {
    const before = Array.from({ length: 2 + random(6) }, (_, id) => ({ id, text: `T${random(3)}` }));
    const span = 1 + random(2);
    const index = random(before.length - span + 1);
    if (index + span > before.length) continue;
    let fresh = 0;
    const after = before.flatMap((b) => {
      const what = random(8);
      const own = what === 0 ? [] : what === 1 ? [{ id: -1, text: `N${fresh++}` }] : [b];
      return random(8) === 0 ? [{ id: -1, text: `N${fresh++}` }, ...own] : own;
    });
    if (!after.length) continue;
    const at = locate(before.map((b) => b.text), index, after.map((b) => b.text), span);
    if (at.fit !== 'found') continue;
    found++;
    assert.deepEqual(after.slice(at.index, at.index + span).map((b) => b.id), before.slice(index, index + span).map((b) => b.id), JSON.stringify({ before, index, span, after, at: at.index }));
  }
  assert.ok(found > 5_000, `only ${found} were found`);
});
