// What the sources give the book: the state of every file, the ones that need the author, and the outline sections no source supports.
import { coveredTopics, needsSourceChoice, type Outline, type SourceState, type SourcesState } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { json } from '../db/db.ts';
import { getProject } from './projects.ts';
import { latestOutlineRevision } from './outline.ts';
import { listTopics } from './resources.ts';
import { inBookSql, type Rec } from './util.ts';

/** Kinds with page images, which the AI reading needs. */
const READABLE = new Set(['pdf', 'docx', 'pptx']);

/**
 * What the builder got from every source of the book, from one pass over the pages and one over the links.
 * `needsYou` is the one rule for "this file needs the author": the book uses the file, and it could not be read, its exam
 * split looks wrong, pages wait for the AI reading or could not be read, or a ticked link was not opened, failed or offers
 * a document. Pages and links the author left out do not count.
 * `totals: false` leaves `pages` and `read` at 0: counting them reads every page of the book, which the books list cannot wait for.
 */
export function sourceStates(ctx: AppContext, projectId: string, totals = true): SourceState[] {
  const files = ctx.db.all<Rec>(`SELECT r.id, r.kind, r.role, r.status, r.meta, ${inBookSql('r')} AS in_book FROM resources r WHERE r.project_id = ? ORDER BY r.created_at, r.rowid`, projectId);
  const states = new Map<string, SourceState>();
  const out = new Map<string, Set<number>>();
  for (const f of files) {
    states.set(f.id, { resourceId: f.id, pages: 0, read: 0, reading: 0, image: [], garbled: [], failed: [], leftOut: [], links: { total: 0, read: 0, reading: 0, toOpen: 0, choice: 0, failed: 0, notChosen: 0 }, needsYou: false });
    out.set(f.id, new Set(json<{ leftOut?: number[] }>(f.meta, {}).leftOut ?? []));
  }
  const readable = new Set(files.filter((f) => READABLE.has(f.kind)).map((f) => f.id as string));
  if (totals) for (const p of ctx.db.all<Rec>(
    `SELECT p.resource_id, p.quality = 'good' AS good, p.transcript IS NOT NULL AS transcribed, COUNT(*) AS n FROM pages p JOIN resources r ON r.id = p.resource_id
     WHERE r.project_id = ? GROUP BY 1, 2, 3`, projectId)) {
    const s = states.get(p.resource_id)!;
    s.pages += Number(p.n);
    if (p.good || p.transcribed) s.read += Number(p.n);
  }
  for (const p of ctx.db.all<Rec>(
    `SELECT p.resource_id, p.idx, p.label, p.quality, p.vision_state, p.vision_error, p.vision_retry_at FROM pages p JOIN resources r ON r.id = p.resource_id
     WHERE r.project_id = ? AND (p.vision_state IS NOT NULL OR (p.quality != 'good' AND p.transcript IS NULL)) ORDER BY p.resource_id, p.idx`, projectId)) {
    if (!readable.has(p.resource_id)) continue;
    const s = states.get(p.resource_id)!;
    const idx = Number(p.idx);
    if (p.vision_state === 'queued' || p.vision_state === 'reading') s.reading++;
    else if (out.get(p.resource_id)!.has(idx)) s.leftOut.push(idx);
    else if (p.vision_state === 'failed') s.failed.push({ idx, label: p.label, error: p.vision_error ?? null, retryAt: p.vision_retry_at ?? null });
    else (p.quality === 'garbled' ? s.garbled : s.image).push(idx);
  }
  for (const l of ctx.db.all<Rec>('SELECT resource_id, state, ticked, COUNT(*) AS n FROM resource_links WHERE project_id = ? GROUP BY 1, 2, 3', projectId)) {
    const links = states.get(l.resource_id)?.links;
    if (!links) continue;
    const n = Number(l.n);
    links.total += n;
    if (l.state === 'read' || l.state === 'reading') links[l.state as 'read' | 'reading'] += n;
    else if (!l.ticked) links.notChosen += n;
    else links[l.state === 'offered' ? 'choice' : l.state === 'found' || l.state === 'unreadable' ? 'toOpen' : 'failed'] += n;
  }
  for (const f of files) {
    const s = states.get(f.id)!;
    const badSplit = f.role === 'exams' && json<{ split?: { role: string; warning: string | null } }>(f.meta, {}).split;
    s.needsYou = !!f.in_book && (f.status === 'failed' || (!!badSplit && badSplit.role === 'exams' && !!badSplit.warning)
      || s.image.length + s.garbled.length + s.failed.length + s.links.toOpen + s.links.choice + s.links.failed > 0);
  }
  return [...states.values()];
}

/** The ids of the sources that need the author (see `sourceStates` for the rule). Sources lists them, and the open points of the book count them. */
export function sourcesThatNeedAuthor(ctx: AppContext, projectId: string): string[] {
  return sourceStates(ctx, projectId, false).filter((s) => s.needsYou).map((s) => s.resourceId);
}

/** The first view of the Sources screen. */
export function sourcesState(ctx: AppContext, projectId: string): SourcesState {
  const count = Number(ctx.db.get<Rec>('SELECT COUNT(*) AS n FROM topics WHERE project_id = ?', projectId)?.n ?? 0);
  const from = json<string[] | null>(ctx.db.get<Rec>('SELECT topic_sources FROM projects WHERE id = ?', projectId)?.topic_sources, null);
  const map = ctx.db.get<Rec>(`SELECT finished_at FROM tasks WHERE project_id = ? AND kind = 'topics.map' AND state = 'succeeded' ORDER BY finished_at DESC LIMIT 1`, projectId);
  const run = ctx.db.get<Rec>(`SELECT id FROM runs WHERE project_id = ? AND kind = 'prepare' ORDER BY rowid DESC LIMIT 1`, projectId);
  return {
    sources: sourceStates(ctx, projectId),
    topics: count ? { count, mappedAt: map?.finished_at ?? null, sources: from ? from.length : null } : null,
    mapRun: run ? ctx.queue.runSummary(run.id) : null,
  };
}

/** Leaves pages out, or takes them back. The list sits in the file's meta and is written in one statement, because the reading writes there too. */
export function leavePagesOut(ctx: AppContext, resourceId: string, pages: number[], leave: boolean): void {
  ctx.db.tx(() => {
    const cur = new Set(json<{ leftOut?: number[] }>(ctx.db.get<Rec>('SELECT meta FROM resources WHERE id = ?', resourceId)?.meta, {}).leftOut ?? []);
    for (const p of pages) if (leave) cur.add(p); else cur.delete(p);
    ctx.db.run(`UPDATE resources SET meta = json_set(COALESCE(meta, '{}'), '$.leftOut', json(?)) WHERE id = ?`, JSON.stringify([...cur].sort((a, b) => a - b)), resourceId);
    // A page left out is not tried again by itself, and one that waits its turn is not read.
    if (leave) ctx.db.run(`UPDATE pages SET vision_retry_at = NULL, vision_state = NULLIF(vision_state, 'queued') WHERE resource_id = ? AND idx IN (SELECT value FROM json_each(?))`, resourceId, JSON.stringify(pages));
  });
}

/** The sections of an outline that still need one of the three choices: add sources, allow outside material, or remove them. */
export function sectionsToSettle(ctx: AppContext, projectId: string, outline: Outline): number {
  const inBook = new Set(ctx.db.all<{ id: string }>(`SELECT r.id FROM resources r WHERE r.project_id = ? AND ${inBookSql('r')}`, projectId).map((r) => r.id));
  const covered = coveredTopics(listTopics(ctx, projectId), inBook);
  const anywhere = getProject(ctx, projectId).options.outsideMaterial;
  return outline.chapters.flatMap((c) => c.sections).filter((s) => needsSourceChoice(s, covered, anywhere)).length;
}

/**
 * Sections of the outline that no source material supports and that still need the author's choice. Null before there is an
 * outline, and 0 for an approved one: its approval stands, whatever it was approved with.
 */
export function sectionsWithoutSource(ctx: AppContext, projectId: string): number | null {
  const latest = latestOutlineRevision(ctx, projectId);
  if (!latest) return null;
  return latest.approvedAt ? 0 : sectionsToSettle(ctx, projectId, latest.outline);
}
