// Where the author's unsaved text goes when the section has a newer version. Pure.
import { joinBlocks, splitBlocks, type Block } from '@smartbuilder/content/blocks';
import { diffSeq } from '../../lib/diff.ts';

/**
 * The author's unsaved text for one block. It lives in the page (keyed by section), not in the block
 * component and not under the revision id, so a refetch never replaces it.
 * baseRevId / baseMarkdown / baseText record what the author started from (after an autosave: what was saved last).
 * span is how many blocks of the latest text baseText covers; it is above 1 once a saved draft contains blank lines.
 * below is the text under the draft's block. It is kept from when the block was opened, because an autosave can store a block
 * or a formula that is not closed yet: the text below then reads as part of it, and replacing the draft's blocks would drop it.
 */
export interface Draft {
  id: number;
  index: number;
  text: string;
  baseText: string;
  baseRevId: string | null;
  baseMarkdown: string;
  span: number;
  below: Block[];
  /** Saved at least once while the editor stayed open. */
  saved?: boolean;
}

/**
 * Where a draft goes in the latest text: `above` it and `below` it is what the text keeps. index: the block the editor shows in.
 * fit: 'found', the block is as the draft knew it; 'replaces', it is the only thing that changed meanwhile, so the draft takes its
 * place; 'adds', more changed than the block, so the draft is added and nothing goes.
 */
export interface DraftPlace { index: number; above: Block[]; below: Block[]; fit: 'found' | 'replaces' | 'adds' }

export function locateDraft(draft: Draft, latest: Block[]): DraftPlace {
  /** The block nearest to `index` that `is` true for, or -1. */
  const nearest = (index: number, is: (i: number) => boolean) => latest.reduce((best, _, i) => (is(i) && (best < 0 || Math.abs(i - index) < Math.abs(best - index)) ? i : best), -1);
  const own = splitBlocks(draft.baseText);
  const want = joinBlocks(own);
  const here = (i: number) => joinBlocks(latest.slice(i, i + draft.span));
  const base = splitBlocks(draft.baseMarkdown);
  // Longer than the draft: a block it left open took in the text below it.
  const is = (i: number) => here(i) === want || here(i).startsWith(`${want}\n\n`);
  const placeAt = (i: number): DraftPlace => {
    const rest = here(i).slice(want.length).trimStart();
    return { index: i, above: latest.slice(0, i), below: [...(rest ? [{ kind: 'other' as const, text: rest }] : []), ...latest.slice(i + draft.span)], fit: 'found' };
  };
  // An automatic save goes to the block found here, so a block that only has the same text is not enough. The unchanged blocks
  // of the section are lined up with the draft's block at each place it could be. It is found when one place leaves more of them
  // unchanged than every other place does, and more than taking the draft's block (or one of its blocks) as changed.
  const texts = (blocks: Block[]) => blocks.map((b) => b.text);
  const same = (a: string[], b: string[]) => diffSeq(a, b).filter((o) => o.type === 'eq').length;
  const [over, mine, under] = [texts(base.slice(0, draft.index)), texts(own), texts(draft.below)];
  const places = latest.flatMap((_, i) => (is(i) ? [placeAt(i)] : []));
  // A text that is in the section once, before and now, can be nothing else, also when the blocks were put in another order.
  if (places.length === 1 && !mine.some((t) => over.includes(t) || under.includes(t))) return places[0];
  if (places.length) {
    const kept = places.map((p) => same(over, texts(p.above)) + mine.length + same(under, texts(splitBlocks(joinBlocks(p.below)))));
    const most = Math.max(...kept);
    const changed = Math.max(...mine.map((_, k) => same([...over, ...mine.filter((__, j) => j !== k), ...under], texts(latest))));
    if (most > changed && kept.filter((k) => k === most).length === 1) return places[kept.indexOf(most)];
  }
  // The block was changed or removed. With everything around it as it was, what stands in its place, if anything, is the changed block.
  const [above, below] = [latest.slice(0, draft.index), latest.slice(draft.index + draft.span)];
  if (draft.index < latest.length && joinBlocks(above) === joinBlocks(base.slice(0, draft.index)) && joinBlocks(below) === joinBlocks(draft.below)) return { index: draft.index, above, below, fit: 'replaces' };
  // Otherwise the draft goes under the nearest block above it that is still there.
  let from = 0;
  for (let b = draft.index - 1; b >= 0; b--) {
    const i = nearest(b, (k) => latest[k].text === base[b]?.text);
    if (i >= 0) { from = i + 1; break; }
  }
  return { index: Math.min(from, latest.length - 1), above: latest.slice(0, from), below: latest.slice(from), fit: 'adds' };
}

/** The text with the draft in its place: what is above it, the draft (nothing when it is removed) and what is below. */
export function applyDraft(above: Block[], text: string, below: Block[]): string {
  return joinBlocks([...above, ...(text ? [{ kind: 'paragraph' as const, text }] : []), ...below]);
}
