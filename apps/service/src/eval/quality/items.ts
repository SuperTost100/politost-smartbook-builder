// Items, arms and file locations of the quality round. The protocol is PROTOCOL.md in the round's folder (Q).
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

export const DEFAULT_Q = join(homedir(), '.local/share/politost-smart-builder-backups/quality-round');
export const DEFAULT_BOOKS = join(homedir(), 'code/politost-books');

/**
 * The openstax arm was dropped (PROTOCOL.md, amendment of 9 Dec 2026): its files are never read. `textbook` came with
 * amendment 2, `new-r2` (the second pipeline round) with amendment 3.
 */
export const ARMS = ['new', 'new-r2', 'current', 'human-it', 'textbook'] as const;
export type Arm = (typeof ARMS)[number];
/** The pipeline's arms, one per round. Each is judged against the baselines; the other arms are the baselines. */
export const CANDIDATE_ARMS: readonly Arm[] = ['new', 'new-r2'];

const ItemSchema = z.object({
  id: z.string(),
  split: z.enum(['dev', 'test']),
  book: z.string(),
  chapter: z.number(),
  chapterTitle: z.string(),
  nodeId: z.string(),
  title: z.string(),
  objectives: z.array(z.string()),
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

/**
 * The files an arm may come from, first match wins. The pipeline's dev runs write `arms/new-dev/<nodeId>.md`, and
 * `arms/new-dev-r2/<nodeId>.md` for round 2.
 */
export function armSources(q: string, arm: Arm, item: Item): string[] {
  switch (arm) {
    case 'new':
    case 'new-r2':
      return [join(q, 'arms', arm, `${item.id}.md`), join(q, 'arms', arm, `${item.nodeId}.md`), ...(item.split === 'dev' ? [join(q, 'arms', arm === 'new' ? 'new-dev' : 'new-dev-r2', `${item.nodeId}.md`)] : [])];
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
