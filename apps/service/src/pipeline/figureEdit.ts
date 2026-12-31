// Figure tasks an author starts from the manuscript: redraw a drawn figure with an instruction, and draw a new figure from a
// description. Both call the illustrator, which can take about a minute, so they run in the queue like any other model work
// and show up in the Run panel. The text changes last, in one new revision of whatever the head is by then. The correction of
// a plot that does not match its text, which Fix starts, works the same way.
import { writeFileSync } from 'node:fs';
import { splitBlocks } from '@smartbuilder/content/blocks';
import { captionToPlain, renderPlotSvg } from '@smartbuilder/content';
import type { RunSummary } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { newId } from '../db/db.ts';
import { drawingSpec, redrawDrawing } from '../figures/drawing/edit.ts';
import { announce, copyAsset, discardAsset, imageBlock, insertAfterBlock, setBlockAttrs, showsFigure, swapSrc } from '../figures/author.ts';
import { buildFigures, cleanCaption, commitFigures, discardUnstored, type FigureRequest } from '../figures/materialize.ts';
import { currentHead, rewriteHead } from '../repo/content.ts';
import { assetPath, getAsset } from '../repo/assets.ts';
import { setIssuesStatus, stillOpen } from '../repo/issues.ts';
import { TaskError, type TaskContext } from '../queue/queue.ts';
import { correctPlot, plotsOf } from './plotCheck.ts';
import { findSection, loadOutline, loadProject, revisionForTask } from './util.ts';

const OPEN = `('running', 'pausing', 'paused', 'waiting', 'cancelling')`;

/** The run of a redraw that is still working on this figure. */
export function activeRedraw(ctx: AppContext, projectId: string, assetId: string): string | null {
  return ctx.db.get<{ id: string }>(
    `SELECT r.id FROM runs r JOIN tasks t ON t.run_id = r.id
     WHERE r.project_id = ? AND r.kind = 'figure' AND r.status IN ${OPEN} AND t.kind = 'figure.redraw' AND json_extract(t.input, '$.assetId') = ?
       AND t.state NOT IN ('succeeded', 'failed', 'cancelled', 'skipped') LIMIT 1`, projectId, assetId)?.id ?? null;
}

/** Starts a redraw of one drawn figure. A second request for the same figure joins the run that is already working on it. */
export function startRedraw(ctx: AppContext, projectId: string, o: { nodeId: string; assetId: string; caption: string; instruction: string; shows?: string }): RunSummary {
  const running = activeRedraw(ctx, projectId, o.assetId);
  if (running) return ctx.queue.runSummary(running)!;
  const runId = ctx.queue.createRun(projectId, 'figure', [{
    kind: 'figure.redraw', key: `redraw:${o.assetId}:${Date.now().toString(36)}`, label: `Redraw ${o.caption ? `"${captionToPlain(o.caption).slice(0, 60)}"` : 'a figure'}`,
    input: { nodeId: o.nodeId, assetId: o.assetId, instruction: o.instruction, ...(o.shows ? { shows: o.shows } : {}) }, pool: 'illustrator', maxAttempts: 2,
  }]);
  return ctx.queue.runSummary(runId)!;
}

/** Starts the drawing of a new figure that goes in after block `afterBlock`. `anchor` is that block's text, to find it again if the text moved, and `blocks` is how many blocks the section had. */
export function startDraw(ctx: AppContext, projectId: string, o: { nodeId: string; afterBlock: number; anchor: string; blocks: number; description: string; caption: string }): RunSummary {
  const runId = ctx.queue.createRun(projectId, 'figure', [{
    kind: 'figure.draw', key: `draw:${newId()}`, label: `Draw ${o.caption ? `"${captionToPlain(o.caption).slice(0, 60)}"` : 'a figure'}`,
    input: { ...o }, pool: 'illustrator', maxAttempts: 2,
  }]);
  return ctx.queue.runSummary(runId)!;
}

/** A redraw that changed nothing in the book. The warning reaches the run, so the dialog does not say the figure was redrawn. */
const unused = (why: string) => ({ skipped: why, warning: `The new drawing was not used, because ${why}.` });

/**
 * Task `figure.redraw`: the redraw is made on a copy of the figure, and the text is pointed at the copy once it exists. If the
 * author changed that figure meanwhile (a caption, a render, a replacement), the text no longer names the asset the redraw
 * started from, so the result is dropped instead of undoing their change.
 */
export async function figureRedraw(ctx: AppContext, t: TaskContext) {
  const { projectId } = t.task;
  const { nodeId, assetId, instruction, shows } = t.task.input as { nodeId: string; assetId: string; instruction: string; shows?: string };
  // A task that runs again after its revision was committed (the service stopped before the queue noted it) must not draw again.
  const mine = revisionForTask(ctx, projectId, nodeId, t.task.id);
  if (mine) return { revId: mine.id, reused: true };
  const old = getAsset(ctx, assetId);
  if (!drawingSpec(old)) throw new TaskError('This figure was not drawn from source code, so it cannot be redrawn.', 'input');
  if (!showsFigure(currentHead(ctx, projectId, nodeId)?.markdown ?? '', old.filename)) return unused('the figure is not in the text any more');

  t.progress(`Redrawing: ${old.caption || old.filename}`);
  const copy = copyAsset(ctx, old);
  // A description the author edited before asking is part of this change: the model gets it and the new drawing keeps it.
  if (shows) ctx.db.update('assets', copy.id, { spec: { ...drawingSpec(old), shows } });
  let drawn: Awaited<ReturnType<typeof redrawDrawing>>;
  try {
    drawn = await redrawDrawing(ctx, copy.id, instruction, { signal: t.signal, runId: t.task.runId, taskId: t.task.id });
  } catch (err) {
    discardAsset(ctx, copy);
    throw err;
  }
  if (!drawn.ok) {
    discardAsset(ctx, copy);
    throw new TaskError(drawn.error, 'input', 'The figure is unchanged. Change the instruction and try again.');
  }
  if (t.signal.aborted) {
    discardAsset(ctx, copy);
    throw t.signal.reason ?? new Error('cancelled');
  }
  // The head is read now: the author may have saved text meanwhile, and that text keeps what they wrote.
  const rev = rewriteHead(ctx, projectId, nodeId, (md) => swapSrc(md, old.filename, copy.filename), { origin: 'ai', model: drawn.model ?? null, taskId: t.task.id });
  if (!rev) {
    discardAsset(ctx, copy);
    return unused('the figure was changed or left the text while it was being redrawn');
  }
  announce(ctx, projectId, nodeId, rev);
  return { assetId: copy.id, revId: rev.id, look: drawn.look };
}

/** Task `figure.draw`: the illustrator draws the figure through the same path as the writer's drawings, and the block goes in after the author's block. */
export async function figureDraw(ctx: AppContext, t: TaskContext) {
  const { projectId } = t.task;
  const { nodeId, afterBlock, anchor, blocks: blockCount, description, caption } = t.task.input as { nodeId: string; afterBlock: number; anchor: string; blocks: number; description: string; caption: string };
  // A task that runs again after its revision was committed (the service stopped before the queue noted it) must not draw again.
  const mine = revisionForTask(ctx, projectId, nodeId, t.task.id);
  if (mine) return { revId: mine.id, reused: true };
  const project = loadProject(ctx, projectId);
  const key = `figure-${newId().slice(0, 6)}`;
  const clean = cleanCaption(caption);
  // The description is in English whatever the book's language, so it is not used as alt text: without a caption the alt text stays empty, which the lint reports until the author writes it in the figure dialog.
  const alt = clean;
  const request: FigureRequest = {
    key, kind: 'drawing', caption: clean, alt, plot: null, structure: null, photo: null, levels: null, orbitals: null, cell: null, periodic: null,
    drawing: { shows: description, family: 'other' },
  };
  const built = await buildFigures(ctx, {
    projectId, nodeId, language: project.language, figures: [request], photos: false, keepOwn: true, required: true,
    runId: t.task.runId, taskId: t.task.id, signal: t.signal, progress: (m) => t.progress(m),
  });
  const asset = built.assets[0];
  if (!asset) throw new TaskError(built.notes[0] ?? 'The illustrator could not draw this figure.', 'input', 'Describe the figure again, with the parts and labels you want.');

  if (t.signal.aborted) {
    discardUnstored(built, []);
    throw t.signal.reason ?? new Error('cancelled');
  }
  let stored: string[] = [];
  let rev: ReturnType<typeof rewriteHead> = null;
  try {
    rev = rewriteHead(ctx, projectId, nodeId, (md) => {
      // The block goes after the one the author chose, found again by its text in case the section was saved meanwhile.
      const blocks = splitBlocks(md);
      let at = -1;
      blocks.forEach((b, i) => { if (b.text === anchor && (at < 0 || Math.abs(i - afterBlock) < Math.abs(at - afterBlock))) at = i; });
      // The block is gone. With the same number of blocks it was corrected in place, so its place still holds. With another number it
      // was removed, and the figure would land after a block the author did not choose, so it is not inserted.
      if (at < 0 && blocks.length !== blockCount) throw new TaskError('The block this figure was to go after was removed while the figure was drawn, so the figure was not added.', 'input', 'Add the figure again after the block where you want it.');
      const text = insertAfterBlock(md, at >= 0 ? at : afterBlock, imageBlock(asset.row.filename as string, alt, clean));
      const out = commitFigures(ctx, { projectId, nodeId, built, markdown: text, replace: false, replaced: [] });
      stored = out.stored;
      return out.markdown;
    }, { origin: 'ai', taskId: t.task.id });
  } finally {
    discardUnstored(built, rev ? stored : []);
  }
  if (!rev) throw new TaskError('The section has no text to put the figure in.', 'input');
  announce(ctx, projectId, nodeId, rev);
  ctx.events.emit('asset.updated', { nodeId, assetIds: stored }, { projectId });
  return { assetId: asset.id, revId: rev.id };
}

/**
 * Task `figure.plot`: corrects the plot an open issue is about. The corrected plot was compared with the text again before it
 * gets here, and it goes in as a new asset, so an earlier revision keeps the plot it had. The author can settle the issue or
 * change the text while the models work: their decision stays, and a result about another text is not used.
 */
export async function figurePlot(ctx: AppContext, t: TaskContext) {
  const { projectId } = t.task;
  const { nodeId, issueId } = t.task.input as { nodeId: string; issueId: string };
  const settle = (status: 'open' | 'fixed', why: string) => setIssuesStatus(ctx, projectId, stillOpen(ctx, [issueId]), status, why);
  const mine = revisionForTask(ctx, projectId, nodeId, t.task.id);
  if (mine) {
    settle('fixed', `Plot corrected in revision ${mine.id}`);
    return { revId: mine.id, reused: true };
  }
  const issue = ctx.db.get<{ figure: string | null; message: string; status: string }>('SELECT figure, message, status FROM review_issues WHERE id = ? AND project_id = ?', issueId, projectId);
  if (issue?.status !== 'open') return { skipped: 'the author settled the issue' };
  const plotNow = () => plotsOf(ctx, projectId, currentHead(ctx, projectId, nodeId)?.markdown ?? '').find((p) => p.filename === issue.figure);
  const shown = plotNow();
  if (!shown) {
    settle('fixed', 'The section no longer shows this plot. The next review compares the one that took its place, if there is one.');
    return { skipped: 'the plot is not in the text any more' };
  }
  const outline = loadOutline(ctx, projectId, true);
  t.progress(`Correcting the plot: ${captionToPlain(shown.plot.caption)}`);
  const verdict = await correctPlot(ctx, {
    projectId, language: loadProject(ctx, projectId).language, title: (outline && findSection(outline.outline, nodeId)?.section.title) ?? '', text: shown.text,
    runId: t.task.runId, taskId: t.task.id, signal: t.signal,
  }, shown.plot, [issue.message]);
  if (t.signal.aborted) throw t.signal.reason ?? new Error('cancelled');
  if (!stillOpen(ctx, [issueId]).length) return { skipped: 'the author settled the issue while the plot was being corrected' };
  const after = plotNow();
  if (after && JSON.stringify(after) !== JSON.stringify(shown)) {
    settle('open', 'The section changed while the plot was being corrected, so the result was not used. Fix the issue again to correct the plot for the new text.');
    return unused('the section changed while the plot was being corrected');
  }
  if (verdict.status === 'ok') {
    settle('fixed', 'The plot matches the text now.');
    return { skipped: 'the plot matches the text' };
  }
  if (verdict.status === 'wrong') {
    settle('open', 'No corrected plot matched the text. Change the figure or remove it in the Manuscript.');
    return { skipped: 'no corrected plot matched the text', warning: `The plot "${captionToPlain(shown.plot.caption)}" was not corrected: no new version matched the text. The issue stays open.` };
  }
  const old = getAsset(ctx, shown.assetId);
  const copy = copyAsset(ctx, old);
  let rev: ReturnType<typeof rewriteHead> = null;
  try {
    const { spec, caption, alt } = verdict.plot;
    const row = ctx.db.get<{ path: string }>('SELECT path FROM assets WHERE id = ?', copy.id)!;
    writeFileSync(assetPath(ctx, { path: row.path, project_id: projectId }), renderPlotSvg(spec));
    ctx.db.update('assets', copy.id, { spec, caption, alt, checks: [{ method: 'independent', ok: true, detail: `Corrected and compared with the text again. It was wrong before: ${verdict.problems.join(' ')}` }] });
    // Null when the author changed or removed the figure meanwhile: their version stays.
    rev = rewriteHead(ctx, projectId, nodeId, (md) => (showsFigure(md, old.filename) ? setBlockAttrs(swapSrc(md, old.filename, copy.filename), copy.filename, { caption, alt }) : md), { origin: 'ai', taskId: t.task.id, changes: { reason: 'fix', runId: t.task.runId, issues: [{ id: issueId }] } });
  } finally {
    if (!rev) discardAsset(ctx, copy);
  }
  if (!rev) return unused('the figure was changed or left the text while it was being corrected');
  settle('fixed', `Plot corrected in revision ${rev.id}`);
  announce(ctx, projectId, nodeId, rev);
  ctx.events.emit('asset.updated', { nodeId, assetIds: [copy.id] }, { projectId });
  return { assetId: copy.id, revId: rev.id };
}
