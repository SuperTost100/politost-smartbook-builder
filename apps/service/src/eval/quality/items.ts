// Items, arms and file locations of the quality round. The protocol is PROTOCOL.md in the round's folder (Q).
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

export const DEFAULT_Q = join(homedir(), '.local/share/politost-smart-builder-backups/quality-round');
export const DEFAULT_BOOKS = join(homedir(), 'code/politost-books');

/**
 * The openstax arm was dropped (PROTOCOL.md, amendment of 9 Dec 2026): its files are never read. `textbook` came with
 * amendment 2, `new-r2` (the second pipeline round) with amendment 3, `new-r3` (the third, academic register) with
 * amendment 5, `new-r4` (the fourth, length budget) with amendment 6, `new-r5` (round 3's texts with the over-budget ones
 * tightened once) with amendment 8.
 */
export const ARMS = ['new', 'new-r2', 'new-r3', 'new-r4', 'new-r5', 'current', 'human-it', 'textbook'] as const;
export type Arm = (typeof ARMS)[number];
/** The arms a run takes when --arms is not given: those of rounds 1 and 2, so a run without --arms does what it did before round 3. */
export const DEFAULT_ARMS: readonly Arm[] = ['new', 'new-r2', 'current', 'human-it', 'textbook'];
/** The pipeline's arms, one per round. Each is judged against the baselines; the other arms are the baselines. */
export const CANDIDATE_ARMS: readonly Arm[] = ['new', 'new-r2', 'new-r3', 'new-r4', 'new-r5'];
/** The rounds whose pass bar is the one of amendment 5 (register jury, sentence shape) instead of the original one. */
export const REGISTER_ROUNDS: readonly Arm[] = ['new-r3'];
/** The rounds whose pass bar is the one of amendment 6 (length budget, register jury against round 3). */
export const LENGTH_ROUNDS: readonly Arm[] = ['new-r4'];
/** The rounds whose pass bar is the one of amendment 8 (round 3's texts, the over-budget ones tightened once). */
export const TIGHTEN_ROUNDS: readonly Arm[] = ['new-r5'];
/**
 * An arm built from another arm's texts (amendment 8): where its text is the other arm's text, it takes the other arm's
 * cached answers and is never judged against it.
 */
export const BUILT_FROM: Partial<Record<Arm, Arm>> = { 'new-r5': 'new-r3' };
/** Where the pipeline's dev runs write each round: `arms/<dir>/<nodeId>.md`. */
const DEV_DIRS: Partial<Record<Arm, string>> = { new: 'new-dev', 'new-r2': 'new-dev-r2', 'new-r3': 'new-dev-r3', 'new-r4': 'new-dev-r4', 'new-r5': 'new-dev-r5' };

const ItemSchema = z.object({
  id: z.string(),
  split: z.enum(['dev', 'test']),
  book: z.string(),
  chapter: z.number(),
  chapterTitle: z.string(),
  nodeId: z.string(),
  title: z.string(),
  objectives: z.array(z.string()),
  /** The section's depth in the outline; amendment 6 checks its length against the depth's word limit. */
  depth: z.enum(['brief', 'standard', 'deep']).optional(),
});
export type Item = z.infer<typeof ItemSchema>;

export function loadManifest(q: string): Item[] {
  return z.object({ items: z.array(ItemSchema) }).parse(JSON.parse(readFileSync(join(q, 'manifest.json'), 'utf8'))).items;
}

/** What the prompts say about an item besides its objectives. Written by current-arm.ts from the published books. */
export interface ItemContext {
  bookTitle: string;
  /** Titles of the earlier chapters and of the earlier sections of the same chapter. */
  prerequisites: string[];
}

export interface Contexts {
  booksCommit: string;
  items: Record<string, ItemContext>;
}

export const contextPath = (q: string) => join(q, 'context.json');

export function loadContexts(q: string): Contexts {
  const path = contextPath(q);
  if (!existsSync(path)) throw new Error(`${path} is missing: run "npm run eval:quality:current" first.`);
  return JSON.parse(readFileSync(path, 'utf8')) as Contexts;
}

/** The files an arm may come from, first match wins. On the dev split a pipeline arm also reads its dev run (DEV_DIRS). */
export function armSources(q: string, arm: Arm, item: Item): string[] {
  switch (arm) {
    case 'new':
    case 'new-r2':
    case 'new-r3':
    case 'new-r4':
    case 'new-r5':
      return [join(q, 'arms', arm, `${item.id}.md`), join(q, 'arms', arm, `${item.nodeId}.md`), ...(item.split === 'dev' ? [join(q, 'arms', DEV_DIRS[arm]!, `${item.nodeId}.md`)] : [])];
    case 'current':
      return [join(q, 'arms/current', `${item.id}.md`)];
    case 'human-it':
      return [join(q, 'baseline', item.id, 'human-it.md')];
    case 'textbook':
      return [join(q, 'baseline', item.id, 'textbook.md')];
  }
}

/** Items whose textbook passage covers the objectives only in part (their source.json notes; named by the coordinator). */
export const TEXTBOOK_PARTIAL = new Set(['fisica-1-13-trasformazioni-dei-gas', 'analisi-1-8-polinomio-e-formula', 'analisi-1-11-equazioni-lineari-del', 'analisi-1-7-derivata-e-retta']);

export function armSource(q: string, arm: Arm, item: Item): string | null {
  return armSources(q, arm, item).find((p) => existsSync(p)) ?? null;
}

export const normalisedPath = (q: string, arm: Arm, item: Item) => join(q, 'arms-normalised', arm, `${item.id}.md`);
