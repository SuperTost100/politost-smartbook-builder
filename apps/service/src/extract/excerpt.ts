// "Only the pages the slide names": from the parts a slide names ("paragrafo 3.5 p. 158") to the PDF pages of each part.
// Pure functions over page lines, so the worker runs them on a real PDF and tests run them on synthetic pages.
import type { NamedPart } from './links.ts';
import type { OutlineFlat } from './pdf-types.ts';

/** One page's text lines. `tops` gives each line's top as a share of the page height, 0 at the top edge, when known. */
export interface PageLines { idx: number; label: string; lines: string[]; tops?: number[] }

/** The pages chosen for one named part, 0-based and inclusive. `found` says how its start and end were found. */
export interface PartRange {
  number: string;
  printedPage: number;
  from: number;
  to: number;
  /** outline: the PDF's bookmarks; heading: the part's heading line in the page text; page: only the printed page number, so the end is a guess. */
  found: 'outline' | 'heading' | 'page';
}

/** Pages read from the start of a part when neither the bookmarks nor a heading show where it ends. */
const GUESSED_LENGTH = 10;
/** How far from the page the printed number points to a part's heading is looked for. */
const SEARCH_WINDOW = 12;
/** How far after a part's start the next heading is looked for. */
const MAX_PART_PAGES = 80;

const numberLine = (line: string) => /^\d{1,4}$/.test(line.trim()) ? Number(line.trim()) : null;

/**
 * Printed page number minus PDF page index, read from the page numbers printed alone on a line at the top or bottom of
 * the pages. Real page labels win when the PDF has them. Falls back to 1 (page 1 is the first page).
 */
export function printedOffset(pages: PageLines[], hasLabels: boolean): number {
  const tally = new Map<number, number>();
  const count = (offset: number) => tally.set(offset, (tally.get(offset) ?? 0) + 1);
  for (const p of pages) {
    if (hasLabels) {
      if (/^\d+$/.test(p.label)) count(Number(p.label) - p.idx);
      continue;
    }
    const lines = p.lines.map((l) => l.trim()).filter(Boolean);
    const seen = new Set<number>();
    for (const l of [...lines.slice(0, 3), ...lines.slice(-3)]) {
      const n = numberLine(l);
      if (n !== null && !seen.has(n - p.idx)) { seen.add(n - p.idx); count(n - p.idx); }
    }
  }
  let best: [number, number] | null = null;
  for (const e of tally) if (!best || e[1] > best[1]) best = e;
  // A few stray numbers (a table cell, a year) are not page numbers: the offset must hold on a fifth of the pages.
  return best && best[1] >= Math.max(3, pages.length / 5) ? best[0] : 1;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A line that is the heading of a part: its number alone, or followed by a title that starts with a capital letter. A
 * number without a dot ("4") only counts alone on its line, because a footnote starts the same way ("4 APA, Rapporto").
 */
function isHeading(line: string, number: string): boolean {
  const t = line.trim();
  if (!number.includes('.')) return t === number;
  return new RegExp(`^${escapeRe(number)}\\.?(?:\\s+\\p{Lu}.*)?$`, 'u').test(t);
}

/** The numbers a part's next heading can carry: the next sibling at its level or at any level above ("3.5" gives 3.6 and 4). */
function successors(number: string): string[] {
  const parts = number.split('.').map(Number);
  const out: string[] = [];
  for (let k = parts.length; k >= 1; k--) out.push([...parts.slice(0, k - 1), parts[k - 1] + 1].join('.'));
  return out;
}

/** Index of the first line of a page that is a heading for one of the numbers, or -1. */
function headingAt(page: PageLines, numbers: string[]): number {
  return page.lines.findIndex((l) => numbers.some((n) => isHeading(l, n)));
}

/** The bookmark of a part: its whole number, then punctuation, a space or the end. "1.2.1" and "1.20" are not "1.2". */
function outlineEntry(outline: OutlineFlat[], number: string): number {
  const re = new RegExp(`^${escapeRe(number)}(?!\\.?\\d)(?:[^\\p{L}\\p{N}]|$)`, 'u');
  return outline.findIndex((o) => re.test(o.title.trim()));
}

/** The pages of every named part, in the order the slide names them. */
export function selectParts(pages: PageLines[], outline: OutlineFlat[], parts: NamedPart[], hasLabels: boolean): PartRange[] {
  if (!pages.length) return [];
  const last = pages[pages.length - 1].idx;
  const offset = printedOffset(pages, hasLabels);
  const clamp = (n: number) => Math.min(last, Math.max(0, n));
  return parts.map((part) => {
    const o = outlineEntry(outline, part.number);
    if (o >= 0) {
      const level = outline[o].level;
      const next = outline.slice(o + 1).find((e) => e.level <= level && e.page > outline[o].page);
      return { number: part.number, printedPage: part.printedPage, from: outline[o].page, to: next ? next.page - 1 : last, found: 'outline' as const };
    }
    const expected = clamp(part.printedPage - offset);
    // The heading nearest to where the printed number points.
    let from = -1;
    for (let d = 0; d <= SEARCH_WINDOW && from < 0; d++) {
      for (const idx of d ? [expected - d, expected + d] : [expected]) {
        if (idx >= 0 && idx <= last && headingAt(pages[idx], [part.number]) >= 0) { from = idx; break; }
      }
    }
    if (from < 0) return { number: part.number, printedPage: part.printedPage, from: expected, to: clamp(expected + GUESSED_LENGTH - 1), found: 'page' as const };
    const next = successors(part.number);
    for (let idx = from + 1; idx <= Math.min(last, from + MAX_PART_PAGES); idx++) {
      const at = headingAt(pages[idx], next);
      if (at < 0) continue;
      // A heading below the top third of its page shares the page with the end of the part before it. Without line
      // positions the part ends on the page before.
      const shared = (pages[idx].tops?.[at] ?? 0) > 0.33;
      return { number: part.number, printedPage: part.printedPage, from, to: shared ? idx : idx - 1, found: 'heading' as const };
    }
    return { number: part.number, printedPage: part.printedPage, from, to: clamp(from + GUESSED_LENGTH - 1), found: 'page' as const };
  });
}

/** Sorted page indexes the ranges cover, each once. */
export function rangePages(ranges: Pick<PartRange, 'from' | 'to'>[]): number[] {
  const set = new Set<number>();
  for (const r of ranges) for (let i = r.from; i <= r.to; i++) set.add(i);
  return [...set].sort((a, b) => a - b);
}
