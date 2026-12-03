import { boxOpening, lineRoles, maskMath } from '@smartbuilder/content/blocks';

/**
 * From text the author selected in the Manuscript, which is rendered (KaTeX maths, box labels, formula numbers), to the
 * sentence of the section's source that holds it. A filed finding needs such a sentence: the service finds the passage by it.
 *
 * Both sides are reduced to letters and digits. A KaTeX formula counts as its TeX source (the DOM keeps it in an
 * annotation), so `$x^2$` in the source and the formula on screen both become "x2". What the screen adds and the source
 * lacks (a box's "Teorema 2.1", a formula number "(1.3)") makes no match, so the selection is placed by short probes of the
 * rendered text found in the source rather than by counting characters.
 */

/** One sentence of a block's source: its text as written and where it lies in the block. */
export interface SourceSentence { text: string; start: number; end: number }

/** A list item, a heading or a box title: a run of text that a sentence never crosses. */
interface Run { start: number; end: number }

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+/;
const HEADING = /^#{1,6}\s+/;

/**
 * The sentences of a block's source, in order: paragraphs, list items, headings, the body of a box and its title. Display
 * maths, :::formula and :::image blocks and the box fences hold no sentence. A sentence ends at ".", "!", "?" or "…"
 * outside maths, followed by a space and by anything but a lowercase letter, so "ecc. e" and "3.5" stay whole.
 */
export function sourceSentences(block: string): SourceSentence[] {
  const lines = block.split('\n');
  const roles = lineRoles(lines);
  const runs: Run[] = [];
  let run: Run | null = null;
  const flush = () => { if (run) runs.push(run); run = null; };
  let display = false;
  let at = 0;
  lines.forEach((line, i) => {
    const from = at;
    at += line.length + 1;
    if (roles[i] === 'box-open') {
      flush();
      const title = boxOpening(line)?.attrs.find(([k]) => k === 'title')?.[1];
      if (title?.trim()) { const s = from + line.indexOf(`"${title}"`) + 1; runs.push({ start: s, end: s + title.length }); }
      return;
    }
    if (roles[i] !== 'prose') { flush(); display = false; return; }
    const m = maskMath(line, display);
    display = m.inDisplay;
    if (m.startedInDisplay || m.inDisplay || line.includes('$$') || !line.trim()) { flush(); return; }
    const marker = LIST_ITEM.exec(line) ?? HEADING.exec(line);
    if (marker) { flush(); run = { start: from + marker[0].length, end: from + line.length }; return; }
    if (run) run.end = from + line.length;
    else run = { start: from + line.length - line.trimStart().length, end: from + line.length };
  });
  flush();
  return runs.flatMap((r) => splitRun(block, r));
}

const CLOSERS = new Set([')', ']', '"', "'", '»', '”', '*', '_']);

function splitRun(block: string, r: Run): SourceSentence[] {
  const text = block.slice(r.start, r.end);
  // The maths of the run blanked out, so a full stop inside a formula never ends a sentence. The lines of a run are plain
  // prose (display maths ended it), so each line is masked on its own.
  const masked = text.split('\n').map((l) => maskMath(l, false).masked).join('\n').replace(/\{\{[^}\n]*\}\}|\]\([^)\n]*\)/g, (m) => ' '.repeat(m.length));
  const out: SourceSentence[] = [];
  let start = 0;
  const push = (end: number) => {
    const raw = text.slice(start, end);
    const lead = raw.length - raw.trimStart().length;
    const body = raw.trim();
    if (/[\p{L}\p{N}]/u.test(masked.slice(start, end)) || /\$/.test(body)) out.push({ text: body, start: r.start + start + lead, end: r.start + start + lead + body.length });
    start = end;
  };
  for (let i = 0; i < masked.length; i++) {
    if (!'.!?…'.includes(masked[i])) continue;
    let j = i + 1;
    while (j < masked.length && ('.!?…'.includes(masked[j]) || CLOSERS.has(masked[j]))) j++;
    if (j < masked.length && !/\s/.test(masked[j])) { i = j - 1; continue; }
    let k = j;
    while (k < masked.length && /\s/.test(masked[k])) k++;
    if (k < masked.length && /\p{Ll}/u.test(masked[k])) { i = j - 1; continue; }
    push(j);
    i = j - 1;
  }
  push(masked.length);
  return out;
}

/** Letters and digits only, lower case: what the source and the screen have in common. */
export const textKey = (s: string): string => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** The key of a sentence: a link keeps its text, a formula reference and an image leave nothing (the screen shows a number or a picture). */
const sentenceKey = (s: string) => textKey(s.replace(/!\[[^\]\n]*\]\([^)\n]*\)|\{\{[^}\n]*\}\}|\]\([^)\n]*\)/g, ' '));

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
  const min = Math.min(6, K.length);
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
