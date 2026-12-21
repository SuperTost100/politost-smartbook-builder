// Vision transcription of a page, cached in pages.transcript and mirrored into the FTS table.
import type { Page, PageQuality } from '@smartbuilder/domain';
import { TaskError } from '../queue/queue.ts';
import type { AppContext } from '../context.ts';
import { now } from '../db/db.ts';
import { repairLinksOnPage } from '../repo/links.ts';
import { inBookSql } from '../repo/util.ts';
import { deps } from './deps.ts';

interface PageRow { id: string; rowid: number; resource_id: string; idx: number; label: string; text: string; quality: string; transcript: string | null; transcript_model: string | null; project_id: string; language: string }

const toPage = (r: PageRow): Page => ({
  id: r.id, resourceId: r.resource_id, idx: r.idx, label: r.label, text: r.text, quality: r.quality as PageQuality, transcript: r.transcript, transcriptModel: r.transcript_model,
});

const SYSTEM = [
  'You transcribe a scanned or typeset page into Markdown with LaTeX, as faithfully as possible.',
  'Write inline math as $...$ and display math as $$...$$.',
  'Keep the language of the page. Do not translate, summarize, correct or explain anything.',
  'Keep headings, lists and tables as Markdown. Describe a figure in one bracketed line only if it carries information, for example [figure: ...].',
  'Mark any part you cannot read with an "illegible" marker written in the page language, for example [illeggibile] for Italian or [illegible] for English.',
  'Output only the transcription: no preamble, no commentary, no code fence around the whole page.',
].join(' ');

/** Transcriptions under way, by page: a second caller for the same page waits for the first instead of sending the image again. */
const inFlight = new Map<string, Promise<Page>>();

/**
 * The transcript of a page, read from its image by the vision model. `force` reads it again even when one is stored. A
 * call without a signal for a page whose reading is already under way (the author's "Read with AI" and the repair of a
 * garbled link address on the same slide) shares that reading.
 */
export function transcribePage(ctx: AppContext, resourceId: string, idx: number, opts: { signal?: AbortSignal; force?: boolean; runId?: string; taskId?: string } = {}): Promise<Page> {
  const key = `${resourceId}:${idx}`;
  const running = inFlight.get(key);
  if (running && !opts.signal) return running;
  const job = transcribe(ctx, resourceId, idx, opts);
  if (opts.signal) return job;
  inFlight.set(key, job);
  void job.catch(() => undefined).finally(() => { if (inFlight.get(key) === job) inFlight.delete(key); });
  return job;
}

async function transcribe(ctx: AppContext, resourceId: string, idx: number, opts: { signal?: AbortSignal; force?: boolean; runId?: string; taskId?: string }): Promise<Page> {
  const load = () => ctx.db.get<PageRow>(
    `SELECT p.id, p.rowid AS rowid, p.resource_id, p.idx, p.label, p.text, p.quality, p.transcript, p.transcript_model, r.project_id, pr.language
     FROM pages p JOIN resources r ON r.id = p.resource_id JOIN projects pr ON pr.id = r.project_id WHERE p.resource_id = ? AND p.idx = ?`,
    resourceId, idx,
  );
  const row = load();
  if (!row) throw new TaskError(`Page ${idx + 1} of resource ${resourceId} does not exist.`, 'input');
  if (!opts.force && row.transcript && row.transcript.trim()) return toPage(row);

  // Every caller (the author's reading, drafting, exam import, link repair) goes through here, so the page of a file left out
  // of the book is refused here, before the render and again after it: the author can exclude the file while it renders.
  const excluded = () => !ctx.db.get<{ inBook: number }>(`SELECT ${inBookSql('r')} AS inBook FROM resources r WHERE r.id = ?`, resourceId)?.inBook;
  const refusal = () => new TaskError(`Page ${idx + 1} belongs to a file left out of the book, so it is not sent to the vision model.`, 'input');
  if (excluded()) throw refusal();
  const png = await deps.renderPageImage(ctx, resourceId, idx, { scale: 2 });
  if (excluded()) throw refusal();
  const out = await deps.runRole(ctx, {
    role: 'vision',
    system: SYSTEM,
    prompt: `Transcribe this page (page label ${row.label}). The book language is "${row.language}" but follow the language actually printed on the page.`,
    images: [png],
    projectId: row.project_id,
    runId: opts.runId,
    taskId: opts.taskId,
    signal: opts.signal,
  });
  const transcript = stripFence(out.text);
  if (!transcript) throw new TaskError('The vision model returned an empty transcription.', 'temporary');
  const model = `${out.route.provider}/${out.route.model}`;

  // The file can be deleted, or read again with new page rows, while the model works. The page row and its search row
  // are written only if the page read is still there under the same row id, which a page added since could have reused.
  const stored = ctx.db.tx(() => {
    if (ctx.db.get<{ rowid: number }>('SELECT rowid FROM pages WHERE id = ?', row.id)?.rowid !== row.rowid) return false;
    // A reading of this page that failed before is settled by this one, whichever caller made it (link repair reads pages too).
    // Its retry timer then finds no failure and does nothing. A reading queued or under way keeps its state.
    ctx.db.run(
      `UPDATE pages SET transcript = ?, transcript_model = ?, transcript_at = ?,
         vision_error = CASE WHEN vision_state = 'failed' THEN NULL ELSE vision_error END,
         vision_retry_at = CASE WHEN vision_state = 'failed' THEN NULL ELSE vision_retry_at END,
         vision_state = CASE WHEN vision_state = 'failed' THEN NULL ELSE vision_state END
       WHERE id = ?`,
      transcript, model, now(), row.id,
    );
    const res = ctx.db.run('UPDATE pages_fts SET transcript = ? WHERE rowid = ?', transcript, row.rowid);
    if (Number(res.changes) === 0) ctx.db.run('INSERT INTO pages_fts (rowid, text, transcript) VALUES (?, ?, ?)', row.rowid, row.text, transcript);
    return true;
  });
  if (!stored) throw new TaskError(`Page ${idx + 1} was removed while the vision model read it.`, 'input');
  ctx.events.emit('resource.state', { resourceId, page: idx, transcribed: true }, { projectId: row.project_id });
  // An address the PDF text garbled can be read from the image: the page's unreadable links become normal links.
  repairLinksOnPage(ctx, resourceId, idx, transcript);
  return toPage(load()!);
}

/** Some models wrap the whole answer in a ```markdown fence. Remove it. */
function stripFence(text: string): string {
  const t = text.trim();
  const m = /^```[a-zA-Z]*\n([\s\S]*?)\n```$/.exec(t);
  return (m ? m[1] : t).trim();
}
