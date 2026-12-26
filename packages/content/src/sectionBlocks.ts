// How a section's source blocks line up with its compiled blocks, and where an issue's quote sits in them.
import type { ReviewIssue, SectionView } from '@smartbuilder/domain';
import { splitBlocks, type Block } from './blocks.ts';

export interface MappedBlock {
  index: number;
  kind: Block['kind'];
  /** Source dialect text, what the author edits. */
  source: string;
  /** Compiled reader Markdown for the same block, or null when the compiler output does not line up. */
  compiled: string | null;
}

export interface MappedSection {
  blocks: MappedBlock[];
  /** "p3" and the title from the compiler's heading, when present. */
  heading: { id: string; title: string } | null;
  aligned: boolean;
}

const HEADING = /^## (p\d+) \| (.+)$/;

/** Source block i maps to compiled block i+1: the compiler adds one heading first. */
export function mapSection(section: Pick<SectionView, 'current' | 'compiled'>): MappedSection {
  const src = splitBlocks(section.current?.markdown ?? '');
  const comp = splitBlocks(section.compiled ?? '');
  const h = comp[0] && HEADING.exec(comp[0].text.trim());
  const offset = h ? 1 : 0;
  const aligned = comp.length - offset === src.length;
  return {
    heading: h ? { id: h[1], title: h[2] } : null,
    aligned,
    blocks: src.map((b, i) => ({ index: i, kind: b.kind, source: b.text, compiled: comp[i + offset]?.text ?? null })),
  };
}

const norm = (s: string) => s.replace(/[\s*_`$\\]+/g, ' ').trim().toLowerCase();

/** Finds the block an issue's verbatim quote sits in. */
export function blockOfIssue(issue: Pick<ReviewIssue, 'quote'>, blocks: MappedBlock[]): number | null {
  const q = norm(issue.quote);
  if (!q) return null;
  const probes = [q, q.slice(0, 48)];
  for (const probe of probes) {
    if (probe.length < 6) continue;
    const hit = blocks.find((b) => norm(b.source).includes(probe) || (b.compiled && norm(b.compiled).includes(probe)));
    if (hit) return hit.index;
  }
  return null;
}

/**
 * What became of an issue's quote in the section's blocks: null while a block holds it whole, 'changed' when its block is
 * still found by the start of the quote (blockOfIssue) but no block holds the whole quote, 'gone' when no block is found.
 */
export function quoteState(issue: Pick<ReviewIssue, 'quote'>, blocks: MappedBlock[]): 'changed' | 'gone' | null {
  const q = norm(issue.quote);
  if (!q) return null;
  if (blocks.some((b) => norm(b.source).includes(q) || (b.compiled && norm(b.compiled).includes(q)))) return null;
  return blockOfIssue(issue, blocks) === null ? 'gone' : 'changed';
}
