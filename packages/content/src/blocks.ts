import { BOX_NAMES, type BoxName } from '@politost/content-core';
import { maskMath, parseAttrs } from './scan.ts';

/** Masks the maths of one line; the web app needs it to find sentence ends outside formulas. */
export { maskMath };

/**
 * Editor blocks: a section split at blank lines, keeping ::: fenced blocks (including nested
 * hint/solution fences) and $$ display math whole. joinBlocks(splitBlocks(md)) returns md with
 * line endings normalized to \n, runs of blank lines collapsed to one, and no trailing blank lines.
 * A box (`:::definition` and the other kinds of content format 1.3) is one block with its body.
 */
export interface Block {
  kind: 'heading' | 'paragraph' | 'formula' | 'math' | 'image' | 'list' | 'box' | 'other';
  text: string;
}

/** The opening line of a box as content-core reads it: at the start of the line and alone on it, the attributes running to the last brace. */
// A carriage return is allowed at the end: a section saved with CRLF line endings reads as content-core reads it after normalizing.
const BOX_OPEN = new RegExp(`^:::(${BOX_NAMES.join('|')})(?:\\{(.*)\\})?[ \\t\\r]*$`);
const BOX_ATTRS = /^(?:[ \t]*[A-Za-z][\w-]*="[^"\n]*")*[ \t]*$/;

export interface BoxOpening {
  name: BoxName;
  /** The name="value" pairs in the order written; a repeated name keeps its first value, as in content-core. */
  attrs: [string, string][];
  /** False when the text inside the braces is not a list of name="value" pairs. */
  valid: boolean;
}

/** The box a line opens, or null. */
export function boxOpening(line: string): BoxOpening | null {
  const m = BOX_OPEN.exec(line);
  if (!m) return null;
  const raw = m[2] ?? '';
  const attrs: [string, string][] = [];
  for (const [, key, value] of raw.matchAll(/([A-Za-z][\w-]*)="([^"\n]*)"/g)) {
    if (!attrs.some(([k]) => k === key)) attrs.push([key, value]);
  }
  return { name: m[1] as BoxName, attrs, valid: BOX_ATTRS.test(raw) };
}

/**
 * The statement kind and source id of a box opening line, as `kind|id` ("theorem|8.1", "proposition|8.1" for a theorem with
 * kind="proposition"), or null without an id. The compiler matches references by this key, so two boxes of one name may share
 * an id when their kinds differ; a proof never has one.
 */
export function boxIdKey(line: string): string | null {
  const box = boxOpening(line);
  const id = box?.attrs.find(([k]) => k === 'id')?.[1];
  if (!box || id === undefined || box.name === 'proof') return null;
  const kind = box.attrs.find(([k]) => k === 'kind')?.[1];
  return `${box.name === 'theorem' && kind && ['proposition', 'corollary', 'lemma'].includes(kind) ? kind : box.name}|${id}`;
}

const FENCE_OPEN = /^:::([a-z]+)(\{.*\})?\s*$/;
const FENCE_CLOSE = /^:::\s*$/;

export function splitBlocks(markdown: string): Block[] {
  return splitBlockSpans(markdown).map(({ kind, text }) => ({ kind, text }));
}

/** A block of splitBlocks with the lines it spans in the text (0-based, `end` inclusive; line endings normalized to \n). */
export interface BlockSpan extends Block {
  start: number;
  end: number;
}

/** splitBlocks with the line range of each block. */
export function splitBlockSpans(markdown: string): BlockSpan[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: BlockSpan[] = [];
  let buf: string[] = [];
  /** Line index of buf[0]. */
  let from = 0;

  const flush = () => {
    while (buf.length && !buf[buf.length - 1].trim()) buf.pop();
    if (buf.length) blocks.push({ kind: classify(buf), text: buf.join('\n'), start: from, end: from + buf.length - 1 });
    buf = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE_OPEN.test(line.trim())) {
      flush();
      // Consume until the matching close, counting nested fences.
      from = i;
      const fenced = [line];
      let depth = 1;
      while (++i < lines.length) {
        fenced.push(lines[i]);
        const t = lines[i].trim();
        if (FENCE_OPEN.test(t)) depth++;
        else if (FENCE_CLOSE.test(t) && --depth === 0) break;
      }
      buf = fenced;
      flush();
      continue;
    }
    const single = line.trim().length > 2 && line.trim().endsWith('$$');
    // An opening $$ with no closing one is plain text: it must not take the rest of the section with it.
    if (line.trim().startsWith('$$') && !buf.length && (single || lines.slice(i + 1).some((l) => l.trim().endsWith('$$')))) {
      // Display math: keep until the closing $$, even across blank lines.
      from = i;
      const math = [line];
      if (!single) {
        while (++i < lines.length) {
          math.push(lines[i]);
          if (lines[i].trim().endsWith('$$')) break;
        }
      }
      buf = math;
      flush();
      continue;
    }
    if (/^#{1,6}\s/.test(line) && !buf.length) {
      from = i;
      buf = [line];
      flush();
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (!buf.length) from = i;
    buf.push(line);
  }
  flush();
  return blocks;
}

export function joinBlocks(blocks: Block[]): string {
  return blocks.map((b) => b.text.replace(/\s+$/, '')).filter((t) => t.trim()).join('\n\n');
}

function classify(lines: string[]): Block['kind'] {
  const first = lines[0].trim();
  if (/^#{1,6}\s/.test(first)) return 'heading';
  if (first.startsWith(':::formula')) return 'formula';
  if (first.startsWith(':::image')) return 'image';
  if (boxOpening(lines[0])) return 'box';
  if (first.startsWith(':::')) return 'other';
  if (first.startsWith('$$')) return 'math';
  if (/^([-*+]|\d+[.)])\s/.test(first)) return 'list';
  return 'paragraph';
}

/**
 * What each line of a text is: plain Markdown (`prose`), code (a fenced code block, its fences included), a line of a :::
 * directive block other than a box (`block`, its fences included), the opening or closing line of a box, or the opening or
 * closing line of the :::solution block of an example (content format 1.5). The body of a box and of an example's solution
 * is prose: it holds paragraphs, lists and display math like the text around it, and its :::formula and :::image blocks
 * are `block` lines. Text that must stay byte-identical (code, formulas, hints, figures) is the code and block lines. A
 * closing ::: that closes nothing is a `block` line too; when `stray` is given, its index is added to it.
 */
export type LineRole = 'prose' | 'code' | 'block' | 'box-open' | 'box-close' | 'solution-open' | 'solution-close';

/** The opening line of an example's worked solution, as content-core reads it: `:::solution` alone on its line, without attributes. */
export const SOLUTION_OPEN = /^:::solution[ \t\r]*$/;

export function lineRoles(lines: string[], stray?: number[], loose?: number[]): LineRole[] {
  const out: LineRole[] = [];
  /** The fence that is open: its character and its length. */
  let code: { char: string; len: number } | null = null;
  let depth = 0;
  let boxes = 0;
  /** The outer box that is open is an example, and its :::solution is open. */
  let example = false;
  let solution = false;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    const fence = /^(`{3,}|~{3,})(.*)$/.exec(t);
    if (code !== null) {
      // Only the same character, at least as long and with nothing after it closes the fence: "~~~" inside "~~~~" is code.
      if (fence && fence[1][0] === code.char && fence[1].length >= code.len && !fence[2].trim()) code = null;
      out.push('code');
    } else if (fence && !fence[2].includes('`')) {
      code = { char: fence[1][0], len: fence[1].length };
      out.push('code');
    } else if (depth === 0 && boxOpening(lines[i])) {
      // A box inside a box is invalid; it is read as one more box, as content-core does, so the closing lines still pair up.
      if (boxes === 0) example = boxOpening(lines[i])?.name === 'example';
      boxes++;
      out.push('box-open');
    } else if (depth === 0 && boxes === 1 && example && !solution && SOLUTION_OPEN.test(lines[i])) {
      // Only the last one is the solution for content-core, which reports any other; its body is still read as prose here.
      solution = true;
      out.push('solution-open');
    } else if (solution && depth === 0 && /^:::\s*$/.test(t)) {
      solution = false;
      out.push('solution-close');
    } else if (/^:::[A-Za-z]/.test(t)) {
      // A :::solution outside every box and block: content-core reads it as no block, so the reader prints it as text.
      // `loose` collects these lines.
      if (depth === 0 && boxes === 0 && /^:::solution(?![\w-])/.test(t)) loose?.push(i);
      out.push('block');
      // A figure is :::image{...} plus its closing ::: on the next line (see scan.ts).
      if (/^:::image\b/.test(t)) {
        if (lines[i + 1]?.trim() === ':::') { out.push('block'); i++; }
      } else if (depth > 0 || opensBlock(t, boxes > 0)) depth++;
    } else if (/^:::\s*$/.test(t) && depth === 0 && boxes > 0) {
      boxes--;
      if (boxes === 0) example = false;
      out.push('box-close');
    } else if (depth > 0 || /^:::\s*$/.test(t)) {
      if (/^:::\s*$/.test(t) && depth > 0) depth--;
      // A closing ::: with no block open: the reader shows it as text. `stray` collects these lines.
      else if (/^:::\s*$/.test(t)) stray?.push(i);
      out.push('block');
    } else out.push('prose');
  }
  return out;
}

/**
 * What is wrong with the ::: lines of a text: a block that is never closed, or a closing ::: with no block open and its line
 * (1-based). Null when they pair up. The editor warns with it while a block is typed.
 */
export function fenceProblem(markdown: string): { kind: 'open' } | { kind: 'stray'; line: number } | null {
  if (!markdown.includes(':::')) return null;
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const stray: number[] = [];
  // One more ::: than the text has: when it closes something, a block was still open.
  const roles = lineRoles([...lines, ':::'], stray);
  if (stray[0] !== undefined && stray[0] < lines.length) return { kind: 'stray', line: stray[0] + 1 };
  // Code left open hides the ::: added above, so what stands before the code answers.
  if (roles.at(-1) === 'code') return fenceProblem(lines.slice(0, roles.findLastIndex((r) => r !== 'code') + 1).join('\n'));
  return stray.length ? null : { kind: 'open' };
}

/** Directives whose ::: closes them. An indented box line is printed as text, but box-indented reports it, not its closer. */
const BLOCK_NAMES = new RegExp(`^:::(?:formula|exercise|hint|solution|${BOX_NAMES.join('|')})(?![\\w-])`);

/**
 * Whether a ::: line opens a block whose ::: closes it. A directive the reader does not know (":::tip") is printed as text
 * with its closing :::, except inside a box, where content-core reads ":::name{…}" as a block nested in the box.
 */
function opensBlock(line: string, inBox: boolean): boolean {
  return BLOCK_NAMES.test(line) || (inBox && /^:::[a-z][\w-]*\{/.test(line));
}

/** A line that is only a bold or italic label: "**Metodo.**". */
const LABEL_LINE = /^\s*(\*\*|\*)[^*\n]+\1\s*$/;

/**
 * The lines (0-based) that repeat, word for word, the label line just above them with only blank lines between:
 * "**Metodo.**", blank, "**Metodo.**". A fix that rewrote the block after a label used to write the label again.
 */
export function repeatedLabelLines(markdown: string): number[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const prose = proseLines(lines);
  // A line of display math is not a label, whatever it looks like: "*x*" twice in a $$ block is a formula.
  const math: boolean[] = [];
  let display = false;
  lines.forEach((line, i) => {
    if (!prose[i]) { display = false; math.push(false); return; }
    const r = maskMath(line, display);
    math.push(r.startedInDisplay || r.inDisplay || line.includes('$$'));
    display = r.inDisplay;
  });
  const out: number[] = [];
  let prev = -1;
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    if (prev >= 0 && prose[i] && prose[prev] && !math[i] && !math[prev] && LABEL_LINE.test(line) && line.trim() === lines[prev].trim()) out.push(i);
    prev = i;
  });
  return out;
}

/** The text without the label lines that repeat the one above them (repeatedLabelLines), each with the blank lines before it. */
export function dropRepeatedLabels(markdown: string): string {
  const repeated = repeatedLabelLines(markdown);
  if (!repeated.length) return markdown;
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const drop = new Set<number>();
  for (const i of repeated) {
    drop.add(i);
    for (let k = i - 1; k >= 0 && !lines[k].trim(); k--) drop.add(k);
  }
  return lines.filter((_, i) => !drop.has(i)).join('\n');
}

/** One flag per line: true for plain Markdown, the body of a box included (see lineRoles). */
export function proseLines(lines: string[]): boolean[] {
  return lineRoles(lines).map((role) => role === 'prose');
}

/** The attributes of an image block: quoted values are taken whole, so a brace inside an alt text or a caption does not end the block early. */
export const IMAGE_ATTRS = '(?:"[^"\\n]*"|[^}"\\n])*?';

/**
 * The file that an image block's attributes point at (`assets/<file>`), or null. Read them through parseAttrs, as the
 * compiler does: a name is taken whole, so `data-src` is not `src`, and a repeated attribute keeps its last value.
 */
export const assetFile = (attrs: string): string | null => /^assets\/(.+)/.exec(parseAttrs(attrs).src ?? '')?.[1] ?? null;

/** The attributes of an image block, as text, or null for any other block. */
const blockAttrs = (source: string): string | null => new RegExp(`^:::image\\{(${IMAGE_ATTRS})\\}`).exec(source)?.[1] ?? null;

/** The file name an image block points at (`assets/<file>`), or null for any other block. */
export const imageFilename = (source: string): string | null => assetFile(blockAttrs(source) ?? '');

/** The files that the image blocks of a text point at, in their order. */
export const imageFiles = (markdown: string): string[] =>
  [...markdown.matchAll(new RegExp(`:::image\\{(${IMAGE_ATTRS})\\}`, 'g'))].map((m) => assetFile(m[1])).filter((f): f is string => f !== null);

/** The number the compiler gave a figure ("4.3" from `caption="Fig. 4.3 — …"`), or null when the block has none. */
export const figureNumber = (compiled: string | null): string | null =>
  /^Fig(?:ura)?\.?\s*(\d+(?:\.\d+)*)\s*[—–:-]/i.exec(parseAttrs(blockAttrs(compiled ?? '') ?? '').caption ?? '')?.[1] ?? null;

/** True when the text opens a box outside code and other ::: blocks. */
export function hasBox(markdown: string): boolean {
  return lineRoles(markdown.replace(/\r\n?/g, '\n').split('\n')).includes('box-open');
}

/** True when an example of the text has a :::solution block (content format 1.5). */
export function hasExampleSolution(markdown: string): boolean {
  return lineRoles(markdown.replace(/\r\n?/g, '\n').split('\n')).includes('solution-open');
}
