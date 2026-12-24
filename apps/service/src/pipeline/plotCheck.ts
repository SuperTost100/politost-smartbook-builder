// The check of a function plot against its section. A program measures what the plot shows (plotFacts), a model compares that
// with the text, and a second call confirms each problem and corrects the plot. A corrected plot is compared again, so a
// correction that is wrong too never reaches the book.
import { canEqualizeUnits, parseAttrs, plotFacts, plotSlips, splitBlocks, unitsLookEqual, validatePlotSpec, withEqualUnits, type PlotSpec } from '@smartbuilder/content';
import type { AppContext } from '../context.ts';
import { json } from '../db/db.ts';
import { asPlotSpec } from '../figures/plotRequest.ts';
import { runRole } from '../llm/index.ts';
import { TaskError } from '../queue/queue.ts';
import { PLOT_HERE, plotCheckPrompt, plotCheckSchema, plotFixPrompt, plotFixSchema } from './prompts.ts';

export interface Plot { spec: PlotSpec; caption: string; alt: string }
export interface PlotPlace { projectId: string; language: string; title: string; text: string; runId?: string; taskId?: string; signal?: AbortSignal }

export type PlotVerdict =
  | { status: 'ok' }
  /** The plot was wrong and `plot` is the corrected one, which passed the comparison. */
  | { status: 'corrected'; problems: string[]; plot: Plot }
  /** The plot is wrong and no correction passed. */
  | { status: 'wrong'; problems: string[] };

/** Corrections tried before the plot is given up. */
const ROUNDS = 2;
/** The most text around the plot one call reads: a whole section nearly always fits. */
const TEXT_MAX = 24_000;

/** The text of a section around its plot, with the place marked. `at` is the number of blocks before the plot. */
export function textAround(blocks: string[], at: number): string {
  let from = at;
  let to = at;
  let size = 0;
  // Two blocks before the plot for each one after it: a figure mostly sums up what the student has just read.
  for (let step = 0; from > 0 || to < blocks.length; step++) {
    const before = to >= blocks.length || (from > 0 && step % 3 !== 2);
    const next = before ? blocks[from - 1] : blocks[to];
    if (size && size + next.length > TEXT_MAX) break;
    size += next.length;
    if (before) from--; else to++;
  }
  return [...(from > 0 ? ['[…]'] : []), ...blocks.slice(from, at), PLOT_HERE, ...blocks.slice(at, to), ...(to < blocks.length ? ['[…]'] : [])].join('\n\n');
}

/** Comparisons made of each plot. One alone misses a mistake now and then, and another one, and the second call drops what is not real. */
const READS = 2;

/** The problems the comparisons of the plot with its text find. Empty when the plot is right. */
export async function comparePlot(ctx: AppContext, place: PlotPlace, plot: Plot): Promise<string[]> {
  const prompt = plotCheckPrompt({ language: place.language, title: place.title, text: place.text, caption: plot.caption, alt: plot.alt, facts: plotFacts(plot.spec) });
  const reads = await Promise.all(Array.from({ length: READS }, () => runRole(ctx, {
    role: 'checker', ...prompt, schema: plotCheckSchema, projectId: place.projectId, runId: place.runId, taskId: place.taskId, signal: place.signal,
  })));
  const found = reads.flatMap((r) => r.data.problems.map((p) => p.trim()).filter(Boolean));
  // What a program can decide is not left to the model: it only says what kind of picture this is, and both readings have to agree,
  // because a graph of |x| or a secant is called geometric now and then.
  if (reads.every((r) => r.data.geometric) && !unitsLookEqual(plot.spec) && canEqualizeUnits(plot.spec)) found.push('The picture is geometric, and one unit is not equally long on its two axes, so its angles and shapes are false.');
  return [...new Set([...found, ...plotSlips(plot.spec)])];
}

/** What the second call says: the problems that are real, and the plot corrected for them (or why the correction cannot be used). */
async function judge(ctx: AppContext, place: PlotPlace, plot: Plot, problems: string[], tried?: string): Promise<{ confirmed: string[]; next: Plot } | { confirmed: string[]; unusable: string }> {
  const { data } = await runRole(ctx, {
    role: 'verifier', ...plotFixPrompt({ language: place.language, title: place.title, text: place.text, caption: plot.caption, alt: plot.alt, facts: plotFacts(plot.spec), spec: JSON.stringify(plot.spec), problems, tried }),
    schema: plotFixSchema, projectId: place.projectId, runId: place.runId, taskId: place.taskId, signal: place.signal,
  });
  // Only a clear no drops a problem: one the answer leaves out, or says both yes and no to, stands.
  const confirmed = problems.filter((_, i) => { const said = data.verdicts.filter((v) => v.index === i + 1); return !said.length || said.some((v) => v.real); });
  let read = data.plot ? validatePlotSpec({ ...asPlotSpec(data.plot), title: plot.spec.title }) : { ok: true as const, spec: plot.spec };
  if (read.ok && data.equalUnits) read = validatePlotSpec(withEqualUnits(read.spec));
  if (!read.ok) return { confirmed, unusable: `the specification is not valid (${read.errors.join('; ')})` };
  const next: Plot = { spec: read.spec, caption: data.caption?.trim() || plot.caption, alt: data.alt?.trim() || plot.alt };
  return JSON.stringify(next) === JSON.stringify(plot) ? { confirmed, unusable: 'it changed nothing' } : { confirmed, next };
}

/** The real mistakes of a plot, for a review that reports them. */
export async function plotMistakes(ctx: AppContext, place: PlotPlace, plot: Plot): Promise<string[]> {
  const problems = await comparePlot(ctx, place, plot);
  return problems.length ? (await judge(ctx, place, plot, problems)).confirmed : [];
}

/**
 * Confirms the problems and corrects the plot, comparing each correction again. `ok` when none of the problems is real. With
 * `soft`, a call that fails after a problem was confirmed ends as `wrong`: the plot is known to be wrong, and nothing tries again.
 */
export async function correctPlot(ctx: AppContext, place: PlotPlace, plot: Plot, found: string[], soft = false): Promise<PlotVerdict> {
  let current = plot;
  let problems = found;
  let tried: string | undefined;
  let real: string[] = [];
  try {
    for (let round = 0; round < ROUNDS; round++) {
      const verdict = await judge(ctx, place, current, problems, tried);
      // In a later round the problems are the ones left in the correction: when none is real, the correction stands.
      if (!verdict.confirmed.length) return current === plot ? { status: 'ok' } : { status: 'corrected', problems: real, plot: current };
      if (!real.length) real = verdict.confirmed;
      problems = verdict.confirmed;
      tried = 'unusable' in verdict ? verdict.unusable : undefined;
      if ('unusable' in verdict) continue;
      current = verdict.next;
      problems = await comparePlot(ctx, place, current);
      if (!problems.length) return { status: 'corrected', problems: real, plot: current };
    }
  } catch (err) {
    if (!soft || !real.length || !(err instanceof TaskError) || place.signal?.aborted) throw err;
  }
  return { status: 'wrong', problems: real };
}

/** Compares a plot with its text and corrects it when it is wrong. */
export async function checkPlot(ctx: AppContext, place: PlotPlace, plot: Plot, soft = false): Promise<PlotVerdict> {
  const problems = await comparePlot(ctx, place, plot);
  return problems.length ? correctPlot(ctx, place, plot, problems, soft) : { status: 'ok' };
}

/** The block of an image inside a box or another fenced block. */
const NESTED_IMAGE = /^([ \t]*:::image\{[^\n]*\}[ \t]*\n[ \t]*:::[ \t]*)$/m;
/** The blocks of a section, with a box cut at the images inside it, so an image there is a block too and the text around it stays. */
export const cutAtImages = (blocks: string[]) => blocks.flatMap((b) => (/^\s*:::(?!image\b)/.test(b) ? b.split(NESTED_IMAGE).map((p) => p.trim()).filter(Boolean) : [b]));

/** The function plots a section shows, in its boxes too, each with the text around it. */
export function plotsOf(ctx: AppContext, projectId: string, markdown: string): { assetId: string; filename: string; plot: Plot; text: string }[] {
  const out: ReturnType<typeof plotsOf> = [];
  const text: string[] = [];
  const found: { at: number; filename: string; attrs: Record<string, string> }[] = [];
  for (const b of cutAtImages(splitBlocks(markdown).map((x) => x.text))) {
    const filename = /^\s*:::image\{[^\n]*\bsrc="assets\/([^"]+)"/.exec(b)?.[1];
    if (filename) found.push({ at: text.length, filename, attrs: parseAttrs(b) }); else text.push(b);
  }
  for (const f of found) {
    const row = ctx.db.get<{ id: string; spec: string; caption: string; alt: string }>(`SELECT id, spec, caption, alt FROM assets WHERE project_id = ? AND filename = ? AND origin = 'plot'`, projectId, f.filename);
    const read = row && validatePlotSpec(json(row.spec, null));
    // The caption and the alt text the reader gets: the compiler takes the asset's and falls back to the block's.
    if (read?.ok) out.push({ assetId: row!.id, filename: f.filename, plot: { spec: read.spec, caption: row!.caption.trim() || (f.attrs.caption ?? ''), alt: row!.alt.trim() || (f.attrs.alt ?? '') }, text: textAround(text, f.at) });
  }
  return out;
}
