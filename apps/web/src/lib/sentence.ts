import { sentenceKey, sourceSentences, textKey } from '@smartbuilder/content/sentences';

export { sourceSentences, textKey, type SourceSentence } from '@smartbuilder/content/sentences';

/**
 * From text the author selected in the Manuscript, which is rendered (KaTeX maths, box labels, formula numbers), to the
 * sentence of the section's source that holds it. A filed finding needs such a sentence: the service finds the passage by it.
 *
 * Both sides are reduced to letters and digits. A KaTeX formula counts as its TeX source (the DOM keeps it in an
 * annotation), so `$x^2$` in the source and the formula on screen both become "x2". What the screen adds and the source
 * lacks (a box's "Teorema 2.1", a formula number "(1.3)") makes no match, so the selection is placed by short probes of the
 * rendered text found in the source rather than by counting characters.
 */

export type SentencePick =
  | { ok: true; quote: string; /** The selection runs past the end of this sentence. */ several: boolean }
  | { ok: false; reason: 'empty' | 'no-match' };

const PROBES = [32, 16, 8];

/** Where `probe` occurs in `key`, the occurrence nearest `expect` when there are several; -1 when nowhere. */
function nearest(key: string, probe: string, expect: number): number {
  let best = -1;
  for (let i = key.indexOf(probe); i >= 0; i = key.indexOf(probe, i + 1)) if (best < 0 || Math.abs(i - expect) < Math.abs(best - expect)) best = i;
  return best;
}

/**
 * The source sentence that holds the start of a selection. `rendered` is the block's text as the screen shows it, each
 * formula replaced by its TeX; `start` and `end` are the selection's offsets in it. The start is placed at the first
 * character of the selection that the source has too (the probes skip a box label or a formula number), so a selection that
 * holds only such additions finds no sentence.
 */
export function sentenceForSelection(source: string, rendered: string, start: number, end: number): SentencePick {
  const sentences = sourceSentences(source);
  const keys = sentences.map((s) => sentenceKey(s.text));
  const K = keys.join('');
  if (!K) return { ok: false, reason: 'empty' };
  const bounds: number[] = [];
  keys.reduce((n, k) => { bounds.push(n + k.length); return n + k.length; }, 0);
  const sentenceAt = (k: number) => bounds.findIndex((b) => k < b);

  const R = textKey(rendered);
  const rs = textKey(rendered.slice(0, start)).length;
  const re = Math.max(rs + 1, textKey(rendered.slice(0, end)).length);
  const min = Math.min(4, K.length);
  const scale = K.length / Math.max(1, R.length);

  // A character of the screen text is placed by a probe that starts at it or, when an addition follows it (a formula
  // number after "come in"), by one that ends at it.
  const place = (at: number): number => {
    for (const L of PROBES) {
      const ahead = R.slice(at, at + L);
      if (ahead.length >= Math.min(L, min)) { const hit = nearest(K, ahead, at * scale); if (hit >= 0) return hit; }
      const behind = R.slice(Math.max(0, at + 1 - L), at + 1);
      if (behind.length >= Math.min(L, min)) { const hit = nearest(K, behind, (at + 1 - behind.length) * scale); if (hit >= 0) return hit + behind.length - 1; }
    }
    return -1;
  };

  let first = -1;
  for (let s = rs; s < re && s < R.length && first < 0; s++) first = place(s);
  if (first < 0) return { ok: false, reason: 'no-match' };
  const index = sentenceAt(first);

  // The last character of the selection, placed the same way, tells whether the selection runs into the next sentence.
  let last = -1;
  for (let e = Math.min(re, R.length) - 1; e > rs && last < 0; e--) last = place(e);
  return { ok: true, quote: sentences[index].text, several: last >= 0 && sentenceAt(last) > index };
}

/** Parts of a rendered block that are not its text: a formula reference's pop-up and anything hidden. */
const NOT_TEXT = '.sb-fref-pop, [hidden], script, style';

/** The text of rendered content as sentenceForSelection reads it: each KaTeX formula as its TeX source. */
function flowText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? '';
  if (node instanceof Element) {
    if (node.matches(NOT_TEXT)) return '';
    if (node.matches('.katex')) return ` ${node.querySelector('annotation')?.textContent ?? node.textContent ?? ''} `;
  }
  let out = '';
  for (const child of node.childNodes) out += flowText(child);
  return out;
}

/** The text of a rendered block and where a selection starts and ends in it; a selection that begins or ends outside the block is cut at its edges. */
export function renderedSelection(root: Element, range: Range): { text: string; start: number; end: number } {
  const text = flowText(root);
  // A boundary inside a formula moves to the formula's edge, so a selection of part of a formula holds all of it.
  const upTo = (container: Node, offset: number, edge: 'start' | 'end') => {
    const before = document.createRange();
    before.setStart(root, 0);
    const formula = (container instanceof Element ? container : container.parentElement)?.closest('.katex');
    if (formula && root.contains(formula)) {
      if (edge === 'start') before.setEndBefore(formula); else before.setEndAfter(formula);
    } else before.setEnd(container, offset);
    return flowText(before.cloneContents()).length;
  };
  const start = root.contains(range.startContainer) ? upTo(range.startContainer, range.startOffset, 'start') : 0;
  const end = root.contains(range.endContainer) ? upTo(range.endContainer, range.endOffset, 'end') : text.length;
  return { text, start: Math.min(start, text.length), end: Math.min(end, text.length) };
}
