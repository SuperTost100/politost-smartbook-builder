import { proseLines } from './blocks.ts';
import { maskMath } from './scan.ts';

const STEP = /^([ \t]*)(\d{1,3})([.)])[ \t]+(?=\S)/;
const ITEM = /^([ \t]*)(?:[-*+]|\d{1,3}[.)])[ \t]+(?=\S)/;
/** A heading, a table row or a quote: the layout leaves it, and the paragraph or the gap it is in, alone. */
const FIXED = /^\s*(?:#{1,6}\s|[|>])/;
/** A formula alone on its line, written as inline math in display style. */
const STYLED = /^\s*\$\\displaystyle\s+([^$]+)\$\s*([.,;:]?)\s*$/;
const DISPLAY = /^\s*\$\$([\s\S]+?)\$\$\s*([.,;:]?)\s*$/;

const HEADING = /^\s*#{1,6}\s/;
/** Punctuation at the end. The dot of "\\right." is a delimiter. */
const PUNCTUATED = /(?:[,;:]|(?<!\\right)\.)$/;

const width = (line: string) => /^[ \t]*/.exec(line)![0].replace(/\t/g, '    ').length;

/**
 * List forms the layout does not read: a tab before the text or after a marker, a marker alone on its line, two markers on one
 * line, and code that opens on the line of a marker. A text with one of these keeps its lists as they are.
 */
const UNREAD = /^ *(?:\t|(?:[-*+]|\d{1,3}[.)]) *(?:\t|$| (?:[-*+]|\d{1,3}[.)])(?: |$)| (?:`{3}|~{3})))/;
const unread = (lines: string[], { prose, math }: ReturnType<typeof scanLines>) => lines.some((l, i) => prose[i] && !math[i] && UNREAD.test(l));

/** The text with the punctuation that followed the formula, unless it has its own. */
export const punctuate = (tex: string, punctuation = '') => (PUNCTUATED.test(tex) ? tex : tex + punctuation);

/**
 * The text of a list stays under its items, without a model. No word, number or formula changes, and a second run changes nothing.
 *
 * - The text between step N and step N+1 of a numbered list is indented under step N. At the margin it would end the list:
 *   the reader prints it outside the steps, and a step on the line right below it becomes part of that paragraph.
 *   A last line at the margin that ends with a colon ("Sono composti ternari:") introduces the steps after it, so it stays there.
 * - After the last item of a list only the unfinished sentence tells what still belongs to it: a formula that follows an item
 *   without a full stop, and the text that goes on in lower case after that formula.
 *
 * Headings, tables, quotes, code and ::: blocks stay as they are, and between two steps so does the text in the same gap.
 */
export function indentLists(markdown: string): string {
  let lines = markdown.split('\n');
  if (unread(lines, scanLines(lines))) return markdown;
  // Moving the text of an outer step can put it between two inner steps, so the pass runs until nothing moves.
  for (let before = ''; before !== lines.join('\n');) {
    before = lines.join('\n');
    lines = indentSteps(lines);
  }
  return indentSentences(lines).join('\n');
}

export interface ListLayout {
  lines: string[];
  /** The lines of the $$ blocks that have their layout. */
  settled: Set<number>;
  /** For the lines of a paragraph that goes on in an item, where the item's text starts: further left they would leave it. */
  inItem: Map<number, number>;
}

/** The $$ block of a formula: on one line, or with its rows and the delimiters on lines of their own. */
function displayBlock(tex: string, punctuation: string, pad: string): string[] {
  const rows = tex.split('\n').filter((l) => l.trim()).map((l) => l.trimEnd());
  rows.push(punctuate(rows.pop()!, punctuation));
  if (rows.length === 1) return [`${pad}$$${rows[0].trim()}$$`];
  // A first row on the line of the opening $$ says nothing about the indentation of the others.
  const margin = Math.min(...(/^\s*\n/.test(tex) ? rows : rows.slice(1)).map(width));
  return ['$$', ...rows.map((l) => l.replace(new RegExp(`^ {0,${margin}}`), '')), '$$'].map((l) => pad + l);
}

/**
 * Where the paragraph starts that ends the gap before the step on line i and introduces the steps from there on, or -1. It ends
 * with a colon, has no list item, and all its lines are to the left of the text of the step before it.
 */
function introStart(lines: string[], content: number, i: number): number {
  let end = i - 1;
  while (!lines[end].trim()) end--;
  if (!/:[*_]*\s*$/.test(lines[end])) return -1;
  let start = end;
  while (lines[start].trim() && width(lines[start]) < content && !ITEM.test(lines[start])) start--;
  // A line that does not fit makes the paragraph part of the step, and so does the line of the step itself.
  return lines[start].trim() ? -1 : start + 1;
}

/** For each line, whether it is prose and whether it starts inside an open $$, where nothing is a marker. */
function scanLines(lines: string[]): { prose: boolean[]; math: boolean[] } {
  const prose = proseLines(lines);
  let display = false;
  const math = lines.map((line, i) => {
    if (!prose[i]) display = false;
    const was = display;
    if (prose[i]) display = maskMath(line, display).inDisplay;
    return was;
  });
  return { prose, math };
}

function indentSteps(lines: string[]): string[] {
  const { prose, math } = scanLines(lines);
  const shift = lines.map(() => 0);
  const blankBefore = new Set<number>();
  /** The last step of each list that is open, by the indentation of its marker. */
  let steps: { line: number; indent: number; content: number; n: number; mark: string }[] = [];
  lines.forEach((line, i) => {
    if (math[i] || (prose[i] && !line.trim())) return;
    if (!prose[i] || FIXED.test(line)) { steps = []; return; }
    const item = ITEM.exec(line);
    // An item further to the left ends the lists inside the item before it.
    if (item) steps = steps.filter((s) => s.indent <= item[1].length);
    const m = STEP.exec(line);
    if (!m) return;
    const indent = m[1].length;
    const last = steps.find((s) => s.indent === indent);
    if (last && Number(m[2]) === last.n + 1 && m[3] === last.mark) {
      let by = 0;
      const intro = introStart(lines, last.content, i);
      /** The items inside the step, by where their text starts. */
      let inner: number[] = [];
      for (let k = last.line + 1; k < i; k++) {
        if (!lines[k].trim()) continue;
        // A paragraph moves as a whole, and together with the item it is in, so a list keeps its shape. The lines right under
        // the marker are the step's own.
        if (!math[k] && !lines[k - 1].trim()) {
          inner = inner.filter((content) => width(lines[k]) + shift[k] >= content);
          if (!inner.length) by = k === intro ? 0 : Math.max(0, last.content - width(lines[k]) - shift[k]);
        }
        const m = math[k] ? null : ITEM.exec(lines[k]);
        if (m) inner = [...inner.filter((content) => m[1].length + shift[k] >= content), m[0].length + shift[k]];
        shift[k] += by;
      }
      if ((by || intro > 0) && lines[i - 1].trim()) blankBefore.add(i);
    }
    steps = [...steps.filter((s) => s !== last), { line: i, indent, content: m[0].length, n: Number(m[2]), mark: m[3] }];
  });
  return lines.flatMap((line, i) => [...(blankBefore.has(i) ? [''] : []), shift[i] ? ' '.repeat(shift[i]) + line : line]);
}

/** The end of the paragraph that starts at line i: the next blank line outside a formula, or the next heading or line that is not prose. */
function paragraphEnd(lines: string[], { prose, math }: ReturnType<typeof scanLines>, i: number): number {
  let end = i + 1;
  if (!math[i] && HEADING.test(lines[i])) return end;
  while (end < lines.length && prose[end] && (math[end] || (lines[end].trim() && !HEADING.test(lines[end])))) end++;
  return end;
}

/** The items that are open after a paragraph. */
function itemsIn(items: number[], block: string[], inMath: boolean[]): number[] {
  return block.reduce((open, line, k) => {
    const m = inMath[k] ? null : ITEM.exec(line);
    return m ? [...open.filter((content) => m[1].length >= content), m[0].length] : open;
  }, items.filter((content) => width(block[0]) >= content));
}

/** The items that go on after a line of code or of a block, which can stand in an item. */
const itemsAfter = (items: number[], line: string) => (line.trim() ? items.filter((content) => width(line) >= content) : items);

/** The formula, and the punctuation after it, when the text is a formula and nothing else. */
function formulaAlone(text: string): RegExpExecArray | null {
  const m = STYLED.exec(text) ?? DISPLAY.exec(text);
  return m?.[1].trim() && !m[1].includes('$$') ? m : null;
}

/** True when the sentence goes on after the text. The dot of "\\right." is a delimiter. */
const unfinished = (text: string) => !/(?:[!?;]|(?<!\\right)\.)$/.test(text.replace(/[\s$*_"'”’»)\]]+$/, ''));

function indentSentences(lines: string[]): string[] {
  const scan = scanLines(lines);
  const out = [...lines];
  /** The list items the current line is in, by where their text starts. */
  let items: number[] = [];
  /** The item whose sentence is still open, and whether a formula is the last thing in it. */
  let item: { content: number; formula: boolean } | null = null;
  let i = 0;
  while (i < lines.length) {
    if (!scan.prose[i]) { item = null; items = itemsAfter(items, lines[i]); }
    if (!scan.prose[i] || !lines[i].trim()) { i++; continue; }
    const start = i;
    i = paragraphEnd(lines, scan, i);
    const block = lines.slice(start, i);
    if (block.some((l, k) => !scan.math[start + k] && FIXED.test(l))) { item = null; items = itemsIn(items, block, scan.math.slice(start, i)); continue; }
    const text = block.join('\n');
    const around = items.filter((content) => width(block[0]) >= content);
    const marked = block.some((l, k) => !scan.math[start + k] && ITEM.test(l));
    const formula = !marked && !!formulaAlone(text);
    if (marked) {
      items = itemsIn(items, block, scan.math.slice(start, i));
      item = { content: items.at(-1)!, formula };
    } else if (around.length) {
      // The text has the indentation of an item, maybe of one around the last: it stays there.
      items = around;
      item = { content: around.at(-1)!, formula };
    } else if (item) {
      // "b) ..." starts a part of its own.
      const goesOn = formula || (item.formula && /^\s*\(?\p{Ll}(?!\))/u.test(text));
      if (!goesOn) { item = null; items = []; continue; }
      const by = ' '.repeat(item.content - width(block[0]));
      block.forEach((l, k) => { if (l.trim()) out[start + k] = by + l; });
      item.formula = formula;
    } else items = [];
    if (!unfinished(text)) item = null;
  }
  return out;
}

/**
 * A formula alone on its line in a list item becomes a $$ block of its own, indented under the item. So does a line that is only
 * "$\displaystyle ...$", in a list or not, when `styled` is set: as inline math it wraps on a narrow screen and its rows overlap.
 */
export function displaysInLists(lines: string[], styled: boolean): ListLayout {
  const scan = scanLines(lines);
  if (unread(lines, scan)) return { lines, settled: new Set(), inItem: new Map() };
  const { prose, math } = scan;
  const out: string[] = [];
  const settled = new Set<number>();
  const inItem = new Map<number, number>();
  /** The list items the current line is in, by where their text starts. */
  let items: number[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!prose[i]) items = itemsAfter(items, lines[i]);
    if (!prose[i] || !lines[i].trim()) { out.push(lines[i++]); continue; }
    const end = paragraphEnd(lines, scan, i);
    const block = lines.slice(i, end);
    const inMath = math.slice(i, end);
    i = end;
    items = items.filter((content) => width(block[0]) >= content);
    if (block.some((l, k) => !inMath[k] && FIXED.test(l))) { out.push(...block); items = itemsIn(items, block, inMath); continue; }
    const listed = block.some((l, k) => !inMath[k] && ITEM.test(l));
    /** The text of the paragraph so far: a formula is not taken out of an emphasis that is still open. */
    let before = '';
    /** A formula was just written, so what follows starts a paragraph of its own. */
    let after = false;
    /** The item has a formula block, so its lines after it need the indentation. */
    let moved = false;
    /** An item starts in the paragraph. */
    let marked = false;
    for (let k = 0; k < block.length;) {
      let last = k;
      while (last + 1 < block.length && inMath[last + 1]) last++;
      const span = block.slice(k, last + 1);
      const marker = ITEM.exec(span[0]);
      if (marker) {
        items = [...items.filter((content) => marker[1].length >= content), marker[0].length];
        before = '';
        moved = false;
        marked = true;
      }
      const text = span.join('\n');
      const pad = ' '.repeat(items.at(-1) ?? 0);
      // Away from every list a $$ formula is laid out by separateDisplayMath.
      const m = marker || (STYLED.test(text) ? !styled : !items.length && !listed) ? null : formulaAlone(text);
      if (m && balanced(before)) {
        if (out.at(-1)?.trim()) out.push('');
        for (const row of displayBlock(m[1], m[2], pad)) {
          settled.add(out.length);
          out.push(row);
        }
        after = moved = true;
      } else {
        if (after) out.push('');
        after = false;
        if (!marked || moved) for (let n = 0; n < span.length; n++) inItem.set(out.length + n, pad.length);
        out.push(...(moved ? span.map((l) => (width(l) < pad.length ? pad + l.trimStart() : l)) : span));
        // The marker "*" opens no emphasis.
        before += `${text.slice(marker?.[0].length ?? 0)}\n`;
      }
      k = last + 1;
    }
    if (after && lines[i]?.trim()) out.push('');
  }
  return { lines: out, settled, inItem };
}

/** True when the **, *, __ and _ markers outside math and code pair up. An "_" inside a word is not a marker. */
export function balanced(s: string): boolean {
  // Math and code leave a mark, so that a marker next to them does not look like one next to a space.
  const t = s.replace(/\\[*_]/g, '').replace(/`[^`\n]*`|\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g, '•');
  const runs: string[] = t.match(/(?<![\p{L}\p{N}_])_{1,3}(?=[^\s_])|(?<=[^\s_])_{1,3}(?![\p{L}\p{N}_])/gu) ?? [];
  return (t.split('**').length - 1) % 2 === 0 && (t.replace(/\*\*/g, '').split('*').length - 1) % 2 === 0
    && runs.length % 2 === 0 && runs.join('').length % 2 === 0;
}
