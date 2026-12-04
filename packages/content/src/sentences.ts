// Sentences of a section's source, and where a quote copied from the screen lies in them. Shared by the web app, which
// turns a selection into a sentence, and the service, which checks the sentence of a filed finding.
import { boxOpening, lineRoles } from './blocks.ts';
import { maskMath } from './scan.ts';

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
export const sentenceKey = (s: string): string => textKey(s.replace(/!\[[^\]\n]*\]\([^)\n]*\)|\{\{[^}\n]*\}\}|\]\([^)\n]*\)/g, ' '));

export type QuotePlace =
  | { ok: true; /** The source text to store as the quote. */ quote: string }
  | { ok: false; reason: 'not-found' | 'ambiguous' };

const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * Where a quote pasted by the author lies in a section, given the section's blocks. Every sentence that holds the quote is
 * collected, as written (spaces aside) and as the page shows it: the page lacks the source's markup, so the quote is also
 * matched letters and digits only, where emphasis markers and link targets drop out and an inline formula or a formula
 * reference matches whatever the page put in its place (a browser copies KaTeX as its MathML and HTML text, never as TeX,
 * and a reference as "(1.3)"). One place, a sentence or a run of consecutive sentences of one block, gives its source text
 * as the quote; two places are ambiguous, even when they are the same sentence written twice. Text outside every sentence
 * (a display formula) is kept as written when it is in one place. Text the page adds outside a sentence (a box label, a
 * figure number) and a quote across two blocks do not match.
 */
export function placeQuote(blocks: string[], quote: string): QuotePlace {
  const q = flat(quote);
  if (!q) return { ok: false, reason: 'not-found' };
  const key = looseKey(quote);
  const found = blocks.flatMap((block, b) => {
    const sentences = sourceSentences(block);
    const place = (first: number, last: number) => ({ b, first, last, text: block.slice(sentences[first].start, sentences[last].end) });
    const written = sentences.flatMap((x, i) => (flat(x.text).includes(q) ? [place(i, i)] : []));
    return [...written, ...(key ? matchSentences(sentenceTokens(sentences), key).map(([first, last]) => place(first, last)) : [])];
  });
  if (found.length === 0) {
    let count = 0;
    for (const block of blocks.map(flat)) for (let at = block.indexOf(q); at >= 0; at = block.indexOf(q, at + q.length)) count++;
    return count === 1 ? { ok: true, quote } : { ok: false, reason: count ? 'ambiguous' : 'not-found' };
  }
  // Matches that share a sentence are one place read with a gap more or less (a formula at the end of the sentence before,
  // say); two that share none are two places.
  if (found.some((x) => found.some((y) => x.b !== y.b || x.last < y.first || y.last < x.first))) return { ok: false, reason: 'ambiguous' };
  return { ok: true, quote: found.reduce((a, x) => (x.last - x.first < a.last - a.first ? x : a)).text };
}

/** textKey with compatibility forms folded, so the maths italic letters a browser copies from MathML read as plain letters. */
const looseKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * A letter or digit of a sentence, or a gap where the page shows something else: a formula or a reference. A gap takes up
 * to `gap` letters that `fits` it, so it cannot swallow the words around it.
 */
type Token = { s: number; c: string } | { s: number; gap: number; fits: (c: string) => boolean };

const DIGIT = /\p{N}/u;
/** A letter outside ASCII: a Greek letter (\\alpha copies as α) or a symbol drawn as a letter (\\hbar copies as ℏ). */
const NOT_ASCII = /[^\0-\x7f]/;

const NOT_TEXT = /\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\\n])+\$|\{\{[^}\n]*\}\}|!\[[^\]\n]*\]\([^)\n]*\)|\]\([^)\n]*\)/g;

function sentenceTokens(sentences: SourceSentence[]): Token[] {
  const out: Token[] = [];
  sentences.forEach((sentence, s) => {
    const text = sentence.text;
    const letters = (part: string) => { for (const c of looseKey(part)) out.push({ s, c }); };
    let at = 0;
    for (const m of text.matchAll(NOT_TEXT)) {
      letters(text.slice(at, m.index));
      at = m.index + m[0].length;
      if (m[0].startsWith('](')) continue; // a link target: the page shows the link's text, which is a letter run already
      // A formula copies as up to twice its letters (MathML, then HTML), each one a letter or digit of its TeX or a letter
      // outside ASCII; a reference copies as its number, and an image as nothing.
      if (m[0].startsWith('$')) {
        const tex = new Set(looseKey(m[0]));
        out.push({ s, gap: 2 * looseKey(m[0]).length + 8, fits: (c) => tex.has(c) || NOT_ASCII.test(c) });
      } else out.push({ s, gap: 16, fits: (c) => DIGIT.test(c) });
    }
    letters(text.slice(at));
  });
  return out;
}

/**
 * The [first, last] sentence ranges where `key` occurs among the tokens, starting anywhere: a gap takes up to its size of
 * any letters, or none. Runs as a set of positions advanced one letter at a time.
 */
function matchSentences(tokens: Token[], key: string): Array<[number, number]> {
  // A position: the next token to match, letters already taken by it when it is a gap, and the token the match began at.
  type Pos = { j: number; k: number; first: number };
  const close = (ps: Pos[]): Pos[] => {
    const out: Pos[] = [];
    for (const start of ps) {
      let p: Pos | null = start;
      while (p) {
        out.push(p);
        const t: Token | undefined = tokens[p.j];
        p = t && 'gap' in t ? { j: p.j + 1, k: 0, first: p.first } : null;
      }
    }
    return out;
  };
  const chars = [...key];
  let live: Pos[] = [];
  let ends: Array<{ p: Pos; last: number }> = [];
  chars.forEach((c, i) => {
    const from = i === 0 ? tokens.map((_, j) => ({ j, k: 0, first: j })) : close(live);
    const next = new Map<string, Pos>();
    const lastOf = new Map<string, number>();
    for (const p of from) {
      const t = tokens[p.j];
      if (!t) continue;
      let to: Pos | null = null;
      if ('gap' in t) { if (p.k < t.gap && t.fits(c)) to = { j: p.j, k: p.k + 1, first: p.first }; }
      else if (t.c === c) to = { j: p.j + 1, k: 0, first: p.first };
      if (!to) continue;
      const id = `${to.j}:${to.first}`;
      const had = next.get(id);
      if (!had || to.k < had.k) { next.set(id, to); lastOf.set(id, p.j); }
    }
    live = [...next.values()];
    if (i === chars.length - 1) ends = [...next.entries()].map(([id, p]) => ({ p, last: lastOf.get(id)! }));
  });
  const ranges = new Map<string, [number, number]>();
  for (const { p, last } of ends) {
    const range: [number, number] = [tokens[p.first].s, tokens[last].s];
    const had = ranges.get(String(range[0]));
    if (!had || range[1] < had[1]) ranges.set(String(range[0]), range);
  }
  return [...ranges.values()];
}
