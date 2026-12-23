import { proseLines } from './blocks.ts';
import { maskMath } from './scan.ts';

const STEP = /^([ \t]*)(\d{1,3})([.)])[ \t]+(?=\S)/;
const ITEM = /^([ \t]*)(?:[-*+]|\d{1,3}[.)])[ \t]+(?=\S)/;
/** A heading, a table row or a quote: the layout leaves it, and the paragraph or the gap it is in, alone. */
const FIXED = /^\s*(?:#{1,6}\s|[|>])/;
/** A formula alone on its line, written as inline math in display style. */
const STYLED = /^\s*\$\\displaystyle\s+([^$]+)\$\s*([.,;:]?)\s*$/;
const DISPLAY = /^\s*\$\$([\s\S]+?)\$\$\s*([.,;:]?)\s*$/;

const width = (line: string) => /^[ \t]*/.exec(line)![0].length;

/**
 * The text of a list stays under its items, without a model. No word, number or formula changes, and a second run changes nothing.
 *
 * - The text between step N and step N+1 of a numbered list is indented under step N. At the margin it would end the list:
 *   the reader prints it outside the steps, and a step on the line right below it becomes part of that paragraph.
 * - After the last item of a list only the unfinished sentence tells what still belongs to it: a formula that follows an item
 *   without a full stop, and the text that goes on in lower case after that formula.
 *
 * Headings, tables, quotes, code and ::: blocks stay as they are, and between two steps so does the text in the same gap.
 */
export function indentLists(markdown: string): string {
  return indentSentences(indentSteps(markdown.split('\n'))).join('\n');
}

/** `settled` holds the lines of the $$ blocks that have their layout: moved to the margin, they would leave their item. */
export interface ListLayout { lines: string[]; settled: Set<number> }

/** The $$ block of a formula: on one line, or with its rows and the delimiters on lines of their own. */
function displayBlock(tex: string, punctuation: string, pad: string): string[] {
  const rows = tex.split('\n').filter((l) => l.trim()).map((l) => l.trimEnd());
  if (!/[.,;:]$/.test(rows.at(-1)!)) rows[rows.length - 1] += punctuation;
  if (rows.length === 1) return [`${pad}$$${rows[0].trim()}$$`];
  // A first row on the line of the opening $$ says nothing about the indentation of the others.
  const margin = Math.min(...(/^\s*\n/.test(tex) ? rows : rows.slice(1)).map(width));
  return ['$$', ...rows.map((l) => l.slice(Math.min(margin, width(l)))), '$$'].map((l) => pad + l);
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
    const m = STEP.exec(line);
    if (!m) return;
    const indent = m[1].length;
    steps = steps.filter((s) => s.indent <= indent);
    const last = steps.find((s) => s.indent === indent);
    if (last && Number(m[2]) === last.n + 1 && m[3] === last.mark) {
      let by = 0;
      for (let k = last.line + 1; k < i; k++) {
        if (!lines[k].trim()) continue;
        // A paragraph moves as a whole, so a list inside it keeps its shape. The lines right under the marker are the step's own.
        if (!math[k] && !lines[k - 1].trim()) by = Math.max(0, last.content - width(lines[k]) - shift[k]);
        shift[k] += by;
      }
      if (by && lines[i - 1].trim()) blankBefore.add(i);
    }
    steps = [...steps.filter((s) => s !== last), { line: i, indent, content: m[0].length, n: Number(m[2]), mark: m[3] }];
  });
  return lines.flatMap((line, i) => [...(blankBefore.has(i) ? [''] : []), shift[i] ? ' '.repeat(shift[i]) + line : line]);
}

/** The end of the paragraph that starts at line i: the next blank line outside a formula, or the next line that is not prose. */
function paragraphEnd(lines: string[], { prose, math }: ReturnType<typeof scanLines>, i: number): number {
  let end = i + 1;
  while (end < lines.length && prose[end] && (math[end] || lines[end].trim())) end++;
  return end;
}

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
  /** The item whose sentence is still open, and whether a formula is the last thing in it. */
  let item: { indent: number; content: number; formula: boolean } | null = null;
  let i = 0;
  while (i < lines.length) {
    if (!scan.prose[i]) item = null;
    if (!scan.prose[i] || !lines[i].trim()) { i++; continue; }
    const start = i;
    i = paragraphEnd(lines, scan, i);
    const block = lines.slice(start, i);
    if (block.some((l, k) => !scan.math[start + k] && FIXED.test(l))) { item = null; continue; }
    const text = block.join('\n');
    const marker = block.map((l, k) => (scan.math[start + k] ? null : ITEM.exec(l))).findLast((m) => m);
    const formula = !marker && !!formulaAlone(text);
    if (marker) item = { indent: marker[1].length, content: marker[0].length, formula };
    else if (item) {
      // "b) ..." starts a part of its own.
      const goesOn = formula || (item.formula && /^\s*\(?\p{Ll}(?!\))/u.test(text));
      if (width(block[0]) <= item.indent) {
        if (!goesOn) { item = null; continue; }
        const by = ' '.repeat(item.content - width(block[0]));
        block.forEach((l, k) => { if (l.trim()) out[start + k] = by + l; });
      }
      item.formula = formula;
    }
    if (!unfinished(text)) item = null;
  }
  return out;
}

/**
 * A formula alone on its line in a list item becomes a $$ block of its own, indented under the item. So does a line that is only
 * "$\displaystyle ...$", in a list or not: as inline math it wraps on a narrow screen and its rows overlap.
 */
export function displaysInLists(lines: string[]): ListLayout {
  const scan = scanLines(lines);
  const { prose, math } = scan;
  const out: string[] = [];
  const settled = new Set<number>();
  /** The list items the current line is in, by where their text starts. */
  let items: number[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!prose[i]) items = [];
    if (!prose[i] || !lines[i].trim()) { out.push(lines[i++]); continue; }
    const end = paragraphEnd(lines, scan, i);
    const block = lines.slice(i, end);
    const inMath = math.slice(i, end);
    i = end;
    items = items.filter((content) => width(block[0]) >= content);
    if (block.some((l, k) => !inMath[k] && FIXED.test(l))) { out.push(...block); continue; }
    /** The text of the paragraph so far: a formula is not taken out of an emphasis that is still open. */
    let before = '';
    /** A formula was just written, so what follows starts a paragraph of its own. */
    let after = false;
    /** The item has a formula block, so its lines after it need the indentation. */
    let moved = false;
    for (let k = 0; k < block.length;) {
      let last = k;
      while (last + 1 < block.length && inMath[last + 1]) last++;
      const span = block.slice(k, last + 1);
      const marker = ITEM.exec(span[0]);
      if (marker) {
        items = [...items.filter((content) => marker[1].length >= content), marker[0].length];
        before = '';
        moved = false;
      }
      const text = span.join('\n');
      const pad = ' '.repeat(items.at(-1) ?? 0);
      // Outside a list a $$ formula is laid out by separateDisplayMath.
      const m = marker || (!items.length && !STYLED.test(text)) ? null : formulaAlone(text);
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
        out.push(...(moved ? span.map((l) => (width(l) < pad.length ? pad + l.trimStart() : l)) : span));
        // The marker "*" opens no emphasis.
        before += `${text.slice(marker?.[0].length ?? 0)}\n`;
      }
      k = last + 1;
    }
    if (after && lines[i]?.trim()) out.push('');
  }
  return { lines: out, settled };
}

/** True when the **, * and _ markers outside math and code pair up. An "_" inside a word is not a marker. */
export function balanced(s: string): boolean {
  // Math and code leave a mark, so that a marker next to them does not look like one next to a space.
  const t = s.replace(/\\[*_]/g, '').replace(/`[^`\n]*`|\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g, '•');
  return (t.split('**').length - 1) % 2 === 0 && (t.replace(/\*\*/g, '').split('*').length - 1) % 2 === 0
    && (t.match(/(?<![\p{L}\p{N}_])_(?=[^\s_])|(?<=[^\s_])_(?![\p{L}\p{N}_])/gu) ?? []).length % 2 === 0;
}
