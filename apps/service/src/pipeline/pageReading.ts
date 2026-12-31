// Reading pages with the vision model, only after the author asks: the pages whose text is garbled or missing are
// rendered and sent to the model of the vision role, one at a time per book, in the background. The page row holds the
// state the screens show. A usage limit makes the page wait and the builder tries it again by itself at the time the
// provider gives. A restart goes on with the pages that were waiting; only a page the builder died on is a failure to retry.
import type { PageLight } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { json } from '../db/db.ts';
import { transcribePage } from '../evidence/index.ts';
import { TaskError } from '../queue/queue.ts';
import { HttpError } from '../server.ts';
import { getResource, listPages } from '../repo/resources.ts';
import { leavePagesOut } from '../repo/coverage.ts';
import { notReady } from '../repo/errors.ts';
import { inBookSql } from '../repo/util.ts';
import { splitReadCollections } from './examSplit.ts';

/** Collaborator that tests replace: the vision model. */
export const readingDeps = { transcribe: (ctx: AppContext, resourceId: string, idx: number) => transcribePage(ctx, resourceId, idx, { force: true }) };

const STOPPED = 'The builder stopped while reading this page. Read it again.';
/** A provider that names no reset time is tried again after this long. */
const DEFAULT_RETRY_MS = 30 * 60_000;

/** Services that are shutting down: they start no page, and the one under way goes back in the queue. */
const paused = new WeakSet<AppContext>();
const chains = new Map<string, Promise<void>>();
const retries = new Map<string, NodeJS.Timeout>();

function emit(ctx: AppContext, projectId: string, resourceId: string, idx: number, reading: string) {
  ctx.events.emit('resource.state', { resourceId, page: idx, reading }, { projectId });
}

function enqueue(projectId: string, job: () => Promise<void>): void {
  const next = (chains.get(projectId) ?? Promise.resolve()).then(job).catch(() => undefined);
  chains.set(projectId, next);
  void next.then(() => { if (chains.get(projectId) === next) chains.delete(projectId); });
}

/** Resolves when the book has no page left to read (tests, and a caller that wants to wait). */
export async function readingIdle(projectId: string): Promise<void> {
  while (chains.has(projectId)) await chains.get(projectId);
}

const leftOutPages = (ctx: AppContext, resourceId: string) =>
  new Set(json<{ leftOut?: number[] }>(ctx.db.get<{ meta: string }>('SELECT meta FROM resources WHERE id = ?', resourceId)?.meta, {}).leftOut ?? []);

/**
 * The pages "Read with AI" takes when the author names none: garbled or empty and not read yet, or failed before, whatever
 * their quality (the author can ask for a page with good text by name, and its failure is retried like any other).
 */
export function pagesToRead(ctx: AppContext, resourceId: string): number[] {
  const out = leftOutPages(ctx, resourceId);
  return ctx.db.all<{ idx: number }>(
    `SELECT idx FROM pages WHERE resource_id = ?
       AND ((quality IN ('garbled', 'empty') AND transcript IS NULL AND vision_state IS NULL) OR vision_state = 'failed') ORDER BY idx`, resourceId,
  ).map((r) => Number(r.idx)).filter((idx) => !out.has(idx));
}

/** Queues the pages for reading and returns the page list with their new state. A page the author names is no longer left out. */
export function readPages(ctx: AppContext, resourceId: string, pages?: number[]): PageLight[] {
  const r = getResource(ctx, resourceId);
  if (!r.inBook) throw new HttpError(409, 'excluded', 'This file is left out of the book, so its pages are not sent to a model.', 'Include the file, then read its pages.');
  if (r.status !== 'ready') throw notReady(r.status, 'its pages cannot be read with AI');
  const wanted = pages ?? pagesToRead(ctx, resourceId);
  const known = new Set(listPages(ctx, resourceId).map((p) => p.idx));
  for (const idx of wanted) if (!known.has(idx)) throw new HttpError(404, 'not_found', `Page ${idx + 1} does not exist in this file.`);
  if (pages) leavePagesOut(ctx, resourceId, pages, false);
  for (const idx of wanted) queuePage(ctx, r.projectId, resourceId, idx);
  return listPages(ctx, resourceId);
}

function queuePage(ctx: AppContext, projectId: string, resourceId: string, idx: number): void {
  const busy = ctx.db.get<{ vision_state: string | null }>('SELECT vision_state FROM pages WHERE resource_id = ? AND idx = ?', resourceId, idx);
  if (!busy || busy.vision_state === 'queued' || busy.vision_state === 'reading') return;
  const key = `${resourceId}:${idx}`;
  clearTimeout(retries.get(key));
  retries.delete(key);
  ctx.db.run(`UPDATE pages SET vision_state = 'queued', vision_error = NULL, vision_retry_at = NULL WHERE resource_id = ? AND idx = ?`, resourceId, idx);
  emit(ctx, projectId, resourceId, idx, 'queued');
  enqueue(projectId, () => readOne(ctx, projectId, resourceId, idx));
}

async function readOne(ctx: AppContext, projectId: string, resourceId: string, idx: number): Promise<void> {
  if (paused.has(ctx)) return;
  const load = () => ctx.db.get<{ vision_state: string | null; included: number }>(
    `SELECT p.vision_state, ${inBookSql('r')} AS included FROM pages p JOIN resources r ON r.id = p.resource_id WHERE p.resource_id = ? AND p.idx = ?`, resourceId, idx,
  );
  const cancel = () => {
    ctx.db.run('UPDATE pages SET vision_state = NULL WHERE resource_id = ? AND idx = ?', resourceId, idx);
    emit(ctx, projectId, resourceId, idx, 'cancelled');
  };
  const row = load();
  // The file was deleted, read again or left out while the page waited.
  if (!row || row.vision_state !== 'queued') return;
  if (!row.included) return cancel();
  ctx.db.run(`UPDATE pages SET vision_state = 'reading' WHERE resource_id = ? AND idx = ?`, resourceId, idx);
  emit(ctx, projectId, resourceId, idx, 'reading');
  try {
    await readingDeps.transcribe(ctx, resourceId, idx);
    ctx.db.run('UPDATE pages SET vision_state = NULL, vision_error = NULL, vision_retry_at = NULL WHERE resource_id = ? AND idx = ?', resourceId, idx);
    emit(ctx, projectId, resourceId, idx, 'read');
  } catch (err) {
    // The CLI was stopped together with the builder. The page is back in the queue already.
    if (paused.has(ctx)) return;
    // The transcription refuses the page of a file left out while its image was rendered: the reading is cancelled, not failed.
    const now = load();
    if (now && !now.included) return cancel();
    const message = err instanceof Error ? err.message : String(err);
    const quota = err instanceof TaskError && err.kind === 'quota';
    // Left out while the model was reading it: it is not tried again.
    const retryAt = quota && !leftOutPages(ctx, resourceId).has(idx) ? new Date(Date.now() + (err.retryAfterMs ?? DEFAULT_RETRY_MS)) : null;
    ctx.db.run(`UPDATE pages SET vision_state = 'failed', vision_error = ?, vision_retry_at = ? WHERE resource_id = ? AND idx = ?`,
      quota ? `The usage limit of the vision model was reached. ${message}`.trim() : message, retryAt?.toISOString() ?? null, resourceId, idx);
    emit(ctx, projectId, resourceId, idx, 'failed');
    if (retryAt) scheduleRetry(ctx, projectId, resourceId, idx, retryAt);
  }
  splitReadCollections(ctx, resourceId);
}

function scheduleRetry(ctx: AppContext, projectId: string, resourceId: string, idx: number, at: Date): void {
  const key = `${resourceId}:${idx}`;
  clearTimeout(retries.get(key));
  const timer = setTimeout(() => {
    retries.delete(key);
    // Leaving the page out clears its retry time, and the timer then finds nothing to do.
    const row = ctx.db.get<{ vision_state: string | null; vision_retry_at: string | null }>('SELECT vision_state, vision_retry_at FROM pages WHERE resource_id = ? AND idx = ?', resourceId, idx);
    if (row?.vision_state === 'failed' && row.vision_retry_at) queuePage(ctx, projectId, resourceId, idx);
  }, Math.max(0, at.getTime() - Date.now()));
  timer.unref();
  retries.set(key, timer);
}

/** Before a normal stop: the page being read goes back in the queue, so the next start reads it again. */
export function pauseReading(ctx: AppContext): void {
  paused.add(ctx);
  ctx.db.run(`UPDATE pages SET vision_state = 'queued' WHERE vision_state = 'reading'`);
}

/**
 * After a restart: the queued pages are read, and the ones waiting for a usage limit to reset get their timer again. A
 * page still marked as being read is one the builder crashed on. It waits for the author, so it cannot crash every start.
 */
export function resumeReading(ctx: AppContext): void {
  ctx.db.run(`UPDATE pages SET vision_state = 'failed', vision_error = ?, vision_retry_at = NULL WHERE vision_state = 'reading'`, STOPPED);
  const queued = ctx.db.all<{ resource_id: string; idx: number; project_id: string }>(
    `SELECT p.resource_id, p.idx, r.project_id FROM pages p JOIN resources r ON r.id = p.resource_id WHERE p.vision_state = 'queued' ORDER BY r.created_at, r.id, p.idx`,
  );
  for (const q of queued) enqueue(q.project_id, () => readOne(ctx, q.project_id, q.resource_id, Number(q.idx)));
  const waiting = ctx.db.all<{ resource_id: string; idx: number; at: string; project_id: string }>(
    `SELECT p.resource_id, p.idx, p.vision_retry_at AS at, r.project_id FROM pages p JOIN resources r ON r.id = p.resource_id
     WHERE p.vision_state = 'failed' AND p.vision_retry_at IS NOT NULL`,
  );
  for (const w of waiting) scheduleRetry(ctx, w.project_id, w.resource_id, Number(w.idx), new Date(w.at));
  splitReadCollections(ctx);
}

/** Stops the retry timers (tests and shutdown). */
export function stopReadingTimers(): void {
  for (const t of retries.values()) clearTimeout(t);
  retries.clear();
}
