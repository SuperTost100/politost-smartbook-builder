// What the author's sources give the book: how much of each file was read, and which outline sections they support.
import type { OutlineSection, RunSummary, Topic } from './index.ts';

/** What the builder got from one source. Page numbers are 0-based. */
export interface SourceState {
  resourceId: string;
  pages: number;
  /** Pages with text the builder can use. */
  read: number;
  /** Queued for the AI reading or being read. */
  reading: number;
  /** Pages that wait for the AI reading, because they have no text or the text is garbled. */
  image: number[];
  garbled: number[];
  /** Pages the AI could not read. */
  failed: { idx: number; label: string; error: string | null; retryAt: string | null }[];
  /** Pages still not read that the author left out, so the builder stops asking about them. */
  leftOut: number[];
  /** Links found in the file. toOpen: ticked and not opened yet. choice: a document waits for the author's choice. */
  links: { total: number; read: number; reading: number; toOpen: number; choice: number; failed: number; notChosen: number };
  /** The one rule for "this file needs the author", used by Sources and by the open points of the book. */
  needsYou: boolean;
}

/** The first view of Sources: counts for every source, and where Map topics stands. */
export interface SourcesState {
  sources: SourceState[];
  /** The topics of the last map, when it was made and from how many sources. Null without topics. */
  topics: { count: number; mappedAt: string | null; sources: number | null } | null;
  /** The latest Map topics job, finished or not. */
  mapRun: RunSummary | null;
}

/** The topics that a source of the book covers. `inBook` holds the ids of the sources the book uses. */
export function coveredTopics(topics: Pick<Topic, 'id' | 'sources'>[], inBook: ReadonlySet<string>): Set<string> {
  return new Set(topics.filter((t) => t.sources.some((s) => inBook.has(s.resourceId))).map((t) => t.id));
}

/** An exam guide is written from the exam questions, so it needs no source of its own. */
export function hasSourceMaterial(s: Pick<OutlineSection, 'role' | 'topicIds'>, covered: ReadonlySet<string>): boolean {
  return s.role === 'exam-guide' || s.topicIds.some((id) => covered.has(id));
}

/** The author has to add sources for the section, allow outside material for it or remove it before the outline can be approved. */
export function needsSourceChoice(s: Pick<OutlineSection, 'role' | 'topicIds' | 'outside'>, covered: ReadonlySet<string>, bookAllowsOutside: boolean): boolean {
  return !bookAllowsOutside && !s.outside && !hasSourceMaterial(s, covered);
}
