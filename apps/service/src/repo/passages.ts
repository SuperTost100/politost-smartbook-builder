// Passages of a section: runs of whole blocks. What differs between two versions of a text, and putting one passage back
// without touching a character of the rest. Pure.
import { splitBlocks, splitBlockSpans } from '@smartbuilder/content/blocks';

/** Past this many cells the middle part is not diffed: only the common beginning and end keep their citations by identity. */
const MAX_DIFF_CELLS = 4_000_000;

/**
 * Pairs of equal blocks (old index, new index) in increasing order on both sides. The common beginning and end are paired
 * first; the middle is an ordered alignment (longest common subsequence) that, among equally long ones, keeps blocks
 * close to their old position, so a duplicated text cannot steal the evidence of the unchanged block next to it.
 */
export function alignEqualBlocks(a: string[], b: string[]): [number, number][] {
  let lo = 0;
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo++;
  let ea = a.length;
  let eb = b.length;
  while (ea > lo && eb > lo && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const pairs: [number, number][] = [];
  for (let i = 0; i < lo; i++) pairs.push([i, i]);
  const n = ea - lo;
  const m = eb - lo;
  if (n > 0 && m > 0 && n * m <= MAX_DIFF_CELLS) {
    // best[i][j]: best score aligning a[lo+i..] with b[lo+j..]. A match is worth BIG minus its displacement; BIG outweighs any total displacement.
    const BIG = (n + m + 1) * (n + m + 1);
    const w = m + 1;
    const best = new Float64Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        let v = Math.max(best[(i + 1) * w + j], best[i * w + j + 1]);
        if (a[lo + i] === b[lo + j]) v = Math.max(v, BIG - Math.abs(i - j) + best[(i + 1) * w + j + 1]);
        best[i * w + j] = v;
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[lo + i] === b[lo + j] && best[i * w + j] === BIG - Math.abs(i - j) + best[(i + 1) * w + j + 1]) { pairs.push([lo + i, lo + j]); i++; j++; }
      else if (best[(i + 1) * w + j] >= best[i * w + j + 1]) i++;
      else j++;
    }
  }
  for (let k = 0; ea + k < a.length; k++) pairs.push([ea + k, eb + k]);
  return pairs;
}

const normalize = (text: string) => text.replace(/\r\n?/g, '\n');

/** What a block is compared by. Spaces at the end of a line do not count: storing model text removes them everywhere. */
const keyOf = (block: string) => block.replace(/[ \t]+$/gm, '').trim();

export const blockKeys = (markdown: string): string[] => splitBlocks(markdown).map((b) => keyOf(b.text));

export const sameKeys = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** The old blocks [a0, a1) became the new blocks [b0, b1). One of the two may be empty. */
export interface Run { a0: number; a1: number; b0: number; b1: number }

/** The runs of changed blocks between two texts, in order. At least one unchanged block stands between two runs. */
export function diffRuns(a: string[], b: string[]): Run[] {
  const runs: Run[] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...alignEqualBlocks(a, b), [a.length, b.length] as [number, number]]) {
    if (x > i || y > j) runs.push({ a0: i, a1: x, b0: j, b1: y });
    i = x + 1;
    j = y + 1;
  }
  return runs;
}

/** The source of the blocks [from, to), with the blank lines between them as they are. */
export function sourceOf(markdown: string, from: number, to: number): string {
  if (from >= to) return '';
  const spans = splitBlockSpans(markdown);
  return normalize(markdown).split('\n').slice(spans[from].start, spans[to - 1].end + 1).join('\n');
}

/**
 * The text with the blocks [from, to) replaced by `put` ('' takes them out; from === to puts it between two blocks). Every
 * other line stays as it is. Null when the result would not read as exactly those blocks, because `put` runs into the text
 * next to it: a caller must then leave the text alone.
 */
export function replaceBlocks(markdown: string, from: number, to: number, put: string): string | null {
  const lines = normalize(markdown).split('\n');
  const spans = splitBlockSpans(markdown);
  if (!spans.length) return put;
  const first = spans[0].start;
  const last = spans[spans.length - 1].end + 1;
  const beforeEnd = from > 0 ? spans[from - 1].end + 1 : first;
  const afterStart = to < spans.length ? spans[to].start : last;
  // The blank lines on each side of the passage. Two blocks may touch in the source (a heading and its paragraph), and a
  // new neighbour could then be read as part of one of them, so there is always at least one between blocks.
  const gapBefore = from > 0 && from < to ? lines.slice(beforeEnd, spans[from].start) : [];
  const gapAfter = to < spans.length && to > 0 ? lines.slice(spans[to - 1].end + 1, afterStart) : [];
  const atLeastOne = (gap: string[]) => (gap.length ? gap : ['']);
  const out = [...lines.slice(0, beforeEnd)];
  if (put) {
    if (from > 0) out.push(...atLeastOne(gapBefore));
    out.push(...normalize(put).split('\n'));
    if (to < spans.length) out.push(...atLeastOne(gapAfter));
  } else if (from > 0 && to < spans.length) out.push(...atLeastOne(gapBefore));
  out.push(...lines.slice(afterStart));
  const text = out.join('\n');
  const keys = spans.map((b) => keyOf(b.text));
  return sameKeys(blockKeys(text), [...keys.slice(0, from), ...blockKeys(put), ...keys.slice(to)]) ? text : null;
}

/** `child` with every passage that differs from `parent` put back: what undoing all of them straight away leaves. Null when one cannot be put back. */
export function revertAll(parent: string, child: string): string | null {
  let text: string | null = child;
  for (const r of diffRuns(blockKeys(parent), blockKeys(child)).reverse()) text = text === null ? null : replaceBlocks(text, r.b0, r.b1, sourceOf(parent, r.a0, r.a1));
  return text;
}

/** Where the run of blocks `part` starts in `blocks`, every place it is found. */
export function placesOf(blocks: string[], part: string[]): number[] {
  if (!part.length) return [];
  return blocks.flatMap((_, i) => (i + part.length <= blocks.length && part.every((x, k) => blocks[i + k] === x) ? [i] : []));
}
