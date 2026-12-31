// The checks of every figure a model proposes, wherever the figure is born (the figures pass, drafting, a fix), before any
// photo is searched or file drawn: a cheap one drops decorative figures, and each function plot is compared with the text.
import { IMAGE_ATTRS, validatePlotSpec } from '@smartbuilder/content';
import type { z } from 'zod';
import type { AppContext } from '../context.ts';
import { cleanKey, stem, type FigureRequest } from '../figures/materialize.ts';
import { asPlotSpec } from '../figures/plotRequest.ts';
import { runRole } from '../llm/index.ts';
import { TaskError, type TaskContext } from '../queue/queue.ts';
import { checkPlot, cutAtImages, textAround } from './plotCheck.ts';
import { figureCheckPrompt, figureCheckSchema, type FigureSetup } from './prompts.ts';
import { truncate } from './util.ts';

// Lint accepts an indented image block, so leading spaces are allowed here too.
const IMAGE_SRC = new RegExp(`^\\s*:::image\\{${IMAGE_ATTRS}src="assets/([^"]+)"`);

/**
 * Where the figures a writer proposed sit in its text: the text without those image blocks, and for each figure the
 * number of text blocks before its image block. A figure the text does not reference has no place (it is not stored anyway).
 */
export function figurePlaces<F extends FigureRequest>(blocks: string[], figures: F[]): { text: string[]; afterBlock: Map<F, number> } {
  const text: string[] = [];
  const afterBlock = new Map<F, number>();
  for (const b of cutAtImages(blocks)) {
    const src = IMAGE_SRC.exec(b)?.[1];
    const fig = src ? figures.find((f) => stem(src) === cleanKey(f.key) || stem(src) === stem(f.key)) : undefined;
    if (fig && !afterBlock.has(fig)) afterBlock.set(fig, text.length);
    else if (!src) text.push(b);
  }
  return { text, afterBlock };
}

/**
 * Asks the checker which of the proposed figures earn their place. `afterBlock` is the number of blocks of `blocks`
 * before the figure; a figure without one is not checked. With `soft`, a check that cannot run lets every figure through,
 * which suits a draft or a fix that has already cost a writer call.
 */
async function dropDecorative<F extends FigureRequest>(ctx: AppContext, t: TaskContext, o: {
  projectId: string; language: string; figures: FigureSetup; proposed: F[]; blocks: string[]; afterBlock: (f: F) => number | undefined; soft?: boolean;
}): Promise<{ kept: F[]; notes: string[] }> {
  const checked = o.proposed.filter((f) => o.afterBlock(f) !== undefined);
  if (!checked.length) return { kept: o.proposed, notes: [] };
  t.progress(`Checking ${checked.length} proposed figure${checked.length === 1 ? '' : 's'}`);
  const items = checked.map((f, i) => {
    // lonePairs only switches lone pairs on; the builder draws the ones the species has, so the check need not judge it.
    const raw = (f as Record<string, unknown>)[f.kind] ?? null;
    const spec = f.kind === 'structure' && raw ? { ...(raw as Record<string, unknown>), lonePairs: undefined } : raw;
    // The paragraph before the figure, with the one before it and the one after it: a figure often sums up several.
    const at = o.afterBlock(f)!;
    const around = [o.blocks[at - 2], o.blocks[at - 1]].filter((b): b is string => !!b).map((b) => truncate(b, 1200)).join('\n\n');
    const next = o.blocks[at];
    return `${i + 1}. kind: ${f.kind}\ncaption: ${f.caption}\nspec: ${truncate(JSON.stringify(spec), 1500)}\npassage: ${around}${next ? `\nafter the figure: ${truncate(next, 800)}` : ''}`;
  }).join('\n\n');
  let verdict: { data: z.infer<typeof figureCheckSchema> };
  try {
    verdict = await runRole(ctx, { role: 'checker', ...figureCheckPrompt({ language: o.language, items, kinds: o.figures.kinds }), schema: figureCheckSchema, projectId: o.projectId, runId: t.task.runId, taskId: t.task.id, signal: t.signal });
  } catch (err) {
    if (!o.soft || !(err instanceof TaskError) || t.signal.aborted) throw err;
    return { kept: o.proposed, notes: ['the figure check could not run, so the figures were not checked'] };
  }
  const notes: string[] = [];
  const dropped = new Set<F>();
  checked.forEach((f, i) => {
    const v = verdict.data.figures.find((x) => x.index === i + 1);
    if (!v?.keep) { dropped.add(f); notes.push(`${f.key}: dropped by the check (${v?.reason.trim() || 'no verdict'})`); }
  });
  return { kept: o.proposed.filter((f) => !dropped.has(f)), notes };
}

/**
 * Compares each proposed function plot with the text it goes into. A wrong plot is replaced by its correction, or dropped when
 * no correction passes: a student trusts a wrong graph more than a missing one.
 */
async function settlePlots<F extends FigureRequest>(ctx: AppContext, t: TaskContext, o: Parameters<typeof checkFigures<F>>[2]): Promise<{ kept: F[]; notes: string[] }> {
  const notes: string[] = [];
  const settled = await Promise.all(o.proposed.map(async (f): Promise<F | null> => {
    const at = o.afterBlock(f);
    const read = f.kind === 'plot' && f.plot && at !== undefined ? validatePlotSpec(asPlotSpec(f.plot)) : null;
    // A spec that cannot be drawn is reported by buildFigures.
    if (!read?.ok) return f;
    t.progress(`Comparing the plot "${f.key}" with the text`);
    try {
      const v = await checkPlot(ctx, { projectId: o.projectId, language: o.language, title: o.title, text: textAround(o.blocks, at!), runId: t.task.runId, taskId: t.task.id, signal: t.signal }, { spec: read.spec, caption: f.caption, alt: f.alt }, o.soft);
      if (v.status === 'ok') return f;
      notes.push(`${f.key}: ${v.status === 'corrected' ? 'corrected' : 'dropped'}, the plot did not match the text (${v.problems.join(' ')})`);
      return v.status === 'corrected' ? { ...f, plot: v.plot.spec as unknown as F['plot'], caption: v.plot.caption, alt: v.plot.alt } : null;
    } catch (err) {
      if (!o.soft || !(err instanceof TaskError) || t.signal.aborted) throw err;
      notes.push(`${f.key}: the plot could not be compared with the text`);
      return f;
    }
  }));
  return { kept: settled.filter((f): f is Awaited<F> & F => f !== null), notes };
}

/** Both checks: the figures that earn their place, with their plots corrected where they did not match the text. */
export async function checkFigures<F extends FigureRequest>(ctx: AppContext, t: TaskContext, o: {
  projectId: string; language: string; title: string; figures: FigureSetup; proposed: F[]; blocks: string[]; afterBlock: (f: F) => number | undefined; soft?: boolean;
}): Promise<{ kept: F[]; notes: string[] }> {
  const useful = await dropDecorative(ctx, t, o);
  const plots = await settlePlots(ctx, t, { ...o, proposed: useful.kept });
  return { kept: plots.kept, notes: [...useful.notes, ...plots.notes] };
}
