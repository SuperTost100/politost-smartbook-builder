// Redraft selected sections on a scratch copy of a data folder:
//   npm run redraft -- --data-dir <dir> --project <id> --sections <nodeId,…> [--out <folder>] [--reuse-plan] [--student <provider/model[/effort]>|off]
// --student puts the student reader on that route with no fallback for this run, or switches the student pass off.
// Runs the chapter teaching plan once per affected chapter, then drafts each listed section (with self-check and student
// pass), committing new revisions in the given data folder. Refuses the live data folder and never gathers evidence again:
// a section with no stored evidence packet is skipped with a message.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { lintSection, type LintFinding } from '@smartbuilder/content';
import type { Route } from '@smartbuilder/domain';
import { type Config, defaultDataDir, lockDataDir, parseArgs, paths, platformDataDir } from '../config.ts';
import { createContext, type AppContext } from '../context.ts';
import { newId, now } from '../db/db.ts';
import type { TaskContext } from '../queue/queue.ts';
import { bookFormulaKeys, sectionDraft, type SelfCheck, type StudentCheck } from '../pipeline/draft.ts';
import { chapterPlan, loadChapterPlan } from '../pipeline/plan.ts';
import type { StudentStuckPoint } from '../pipeline/prompts.ts';
import { findSection, formulaKeyLabels, headRevision, loadOutline, loadProject } from '../pipeline/util.ts';

export interface RedraftCallSummary {
  role: string;
  provider: string;
  model: string;
  calls: number;
  failed: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  ms: number;
}

export interface RedraftSectionReport {
  nodeId: string;
  projectId: string;
  chapterId: string;
  chapterTitle: string;
  title: string;
  depth: string;
  skipped?: string;
  revId?: string;
  status?: string;
  model?: string;
  summary?: string;
  selfCheck?: SelfCheck;
  selfCheckNote?: string;
  studentCheck?: StudentCheck;
  studentCheckNote?: string;
  studentStuckPoints?: StudentStuckPoint[];
  studentSecondStuckPoints?: StudentStuckPoint[];
  lintFindings?: LintFinding[];
  figures?: number;
  figureProblems?: string[];
  calls?: RedraftCallSummary[];
  chapterPlanCalls?: RedraftCallSummary[];
  chapterPlanResult?: unknown;
}

export interface RedraftSummary {
  projectId: string;
  chapters: { chapterId: string; title: string; result: unknown; calls: RedraftCallSummary[] }[];
  sections: RedraftSectionReport[];
}

/** Resolves symlinks on the path or its deepest existing ancestor so symlinked live folders are caught too. */
function canonicalPath(p: string): string {
  const abs = resolve(p);
  if (existsSync(abs)) {
    try { return realpathSync(abs); } catch { return abs; }
  }
  const parent = dirname(abs);
  if (parent === abs) return abs;
  const leaf = abs.slice(parent.length).replace(/^[/\\]+/, '');
  return join(canonicalPath(parent), leaf);
}

/**
 * Checks the section ids and takes the data folder's lock, or says why it cannot. The ids name the report files in --out, so
 * one with a path in it could write outside that folder. A service using the folder would race the rewrites, so the folder
 * must be one no service holds: a copy, or the folder of a stopped service.
 */
export function claimRedraftTarget(config: Pick<Config, 'dataDir'>, nodeIds: string[]): string | { release: () => void } {
  const badId = nodeIds.find((id) => !/^[\w-]+$/.test(id));
  if (badId) return `"${badId}" is not a section id: ids hold only letters, digits, "-" and "_".`;
  const lock = lockDataDir(config);
  if ('heldBy' in lock) return `A Smart Builder service (process ${lock.heldBy}) is using ${config.dataDir}. Stop it, or redraft a copy of the folder. A copy made while the service ran holds its lock: delete service.pid in the copy first.`;
  return lock;
}

/**
 * Refuses to run against the live data directory (or any symlink or subdirectory pointing into it).
 * Returns the resolved data directory path when safe.
 */
export function assertNotLiveDataDir(dataDir: string | undefined, extraForbidden: string[] = []): string {
  if (!dataDir?.trim()) {
    throw new Error('--data-dir is required and must point to a scratch copy, never the live data folder.');
  }
  const target = canonicalPath(dataDir);
  const forbidden = [...new Set([defaultDataDir(), platformDataDir(), ...extraForbidden].map(canonicalPath))];
  for (const live of forbidden) {
    if (target === live || target.startsWith(live + sep)) {
      throw new Error(`Refusing to run redraft on the live data folder (${live}). Copy it to a scratch folder first.`);
    }
  }
  return resolve(dataDir);
}

function summarizeTaskCalls(ctx: AppContext, taskId: string): RedraftCallSummary[] {
  const rows = ctx.db.all<{ role: string; provider: string; model: string; ok: number; input_tokens: number | null; output_tokens: number | null; cached_input_tokens: number | null; ms: number }>(
    'SELECT role, provider, model, ok, input_tokens, output_tokens, cached_input_tokens, ms FROM usage WHERE task_id = ? ORDER BY id',
    taskId);
  const byKey = new Map<string, RedraftCallSummary>();
  for (const r of rows) {
    const key = `${r.role}\0${r.provider}\0${r.model}`;
    const entry = byKey.get(key) ?? { role: r.role, provider: r.provider, model: r.model, calls: 0, failed: 0, inputTokens: null, outputTokens: null, cachedInputTokens: null, ms: 0 };
    entry.calls++;
    if (!r.ok) entry.failed++;
    if (r.input_tokens !== null) entry.inputTokens = (entry.inputTokens ?? 0) + r.input_tokens;
    if (r.output_tokens !== null) entry.outputTokens = (entry.outputTokens ?? 0) + r.output_tokens;
    if (r.cached_input_tokens !== null) entry.cachedInputTokens = (entry.cachedInputTokens ?? 0) + r.cached_input_tokens;
    entry.ms += r.ms;
    byKey.set(key, entry);
  }
  return [...byKey.values()];
}

function createTask(ctx: AppContext, runId: string, projectId: string, kind: string, key: string, label: string, input: Record<string, unknown>, onProgress?: (msg: string) => void): TaskContext {
  const id = newId();
  ctx.db.insert('tasks', { id, run_id: runId, project_id: projectId, kind, label, key, input, state: 'running', pool: 'local', attempts: 1, max_attempts: 1, created_at: now(), started_at: now() });
  return {
    task: { id, runId, projectId, kind, key, label, input, attempts: 1 },
    signal: new AbortController().signal,
    deps: {},
    enqueue: () => [],
    progress: (msg) => onProgress?.(msg),
    setProvider: (provider) => { ctx.db.run('UPDATE tasks SET provider = ? WHERE id = ?', provider, id); },
  };
}

function finishTask(ctx: AppContext, taskId: string, result: unknown) {
  ctx.db.run(`UPDATE tasks SET state = 'succeeded', result = ?, finished_at = ? WHERE id = ?`, JSON.stringify(result), now(), taskId);
}

function failTask(ctx: AppContext, taskId: string, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  ctx.db.run(`UPDATE tasks SET state = 'failed', error = ?, finished_at = ? WHERE id = ?`, JSON.stringify({ message }), now(), taskId);
}

/** The draft task's input for a --student choice: no override, the pass switched off, or a route with no fallback. */
export function studentInput(student: Route | 'off' | undefined): Record<string, unknown> {
  if (student === 'off') return { studentCheck: false };
  return student ? { studentRoute: student } : {};
}

/** Reads --student: "off", or provider/model with an optional /effort. */
export function parseStudentArg(arg: string): Route | 'off' | string {
  if (arg === 'off') return 'off';
  const [provider, model, effort, extra] = arg.split('/');
  if (!provider || !model || extra !== undefined) return `--student takes "off" or provider/model[/effort], not "${arg}".`;
  return effort ? { provider, model, effort } : { provider, model };
}

/**
 * Runs the teaching plan for each affected chapter and drafts each listed section on the given AppContext.
 * Sections without a stored evidence packet are skipped (evidence is never gathered).
 */
export async function redraftSections(
  ctx: AppContext,
  opts: { projectId: string; nodeIds: string[]; outDir?: string; reusePlan?: boolean; student?: Route | 'off'; onProgress?: (msg: string) => void },
): Promise<RedraftSummary> {
  const { projectId, outDir, reusePlan, onProgress } = opts;
  const project = loadProject(ctx, projectId);
  const outline = loadOutline(ctx, projectId);
  if (!outline) throw new Error(`Project ${projectId} has no approved outline.`);

  const requested = [...new Set(opts.nodeIds.map((s) => s.trim()).filter(Boolean))];
  if (!requested.length) throw new Error('No section ids given.');

  // Resolve and sort requested sections in outline order so earlier sections feed summaries into later ones.
  const resolved = requested.map((nodeId) => {
    const found = findSection(outline.outline, nodeId);
    if (!found) throw new Error(`Section ${nodeId} is not in the approved outline of project ${projectId}.`);
    return found;
  }).sort((a, b) => a.chapterIndex - b.chapterIndex || a.sectionIndex - b.sectionIndex);

  const runId = newId();
  ctx.db.insert('runs', { id: runId, project_id: projectId, kind: 'generate', status: 'running', snapshot: { redraft: requested }, created_at: now() });

  const chapters: RedraftSummary['chapters'] = [];
  const chapterMeta = new Map<string, { result: unknown; calls: RedraftCallSummary[] }>();
  const sections: RedraftSectionReport[] = [];

  // Check evidence packets up front: skip content sections that have none, and never gather evidence.
  const ready: typeof resolved = [];
  for (const item of resolved) {
    const { chapter, section } = item;
    if (section.role !== 'exam-guide') {
      const hasEvidence = ctx.db.get<{ id: string }>('SELECT id FROM evidence_packets WHERE project_id = ? AND node_id = ? LIMIT 1', projectId, section.id);
      if (!hasEvidence) {
        onProgress?.(`Skipping ${section.id} ("${section.title}"): no stored evidence packet.`);
        sections.push({
          nodeId: section.id, projectId, chapterId: chapter.id, chapterTitle: chapter.title,
          title: section.title, depth: section.depth, skipped: 'no stored evidence packet',
        });
        continue;
      }
    }
    ready.push(item);
  }

  try {
    // 1. Run the chapter teaching plan once per affected chapter (that has at least one ready content section).
    const affectedChapters = [...new Map(ready.filter((x) => x.section.role !== 'exam-guide').map((x) => [x.chapter.id, x.chapter])).values()];
    for (const ch of affectedChapters) {
      const t = createTask(ctx, runId, projectId, 'chapter.plan', `plan:${ch.id}`, `Plan teaching for "${ch.title}"`, { chapterId: ch.id, force: !reusePlan }, onProgress);
      try {
        const result = await chapterPlan(ctx, t);
        finishTask(ctx, t.task.id, result);
        const calls = summarizeTaskCalls(ctx, t.task.id);
        chapters.push({ chapterId: ch.id, title: ch.title, result, calls });
        chapterMeta.set(ch.id, { result, calls });
      } catch (err) {
        failTask(ctx, t.task.id, err);
        throw err;
      }
    }

    // 2. Draft each ready section in outline order, committing to the scratch DB.
    if (outDir) mkdirSync(outDir, { recursive: true });
    for (const { chapter, section } of ready) {
      const t = createTask(ctx, runId, projectId, 'section.draft', `draft:${section.id}`, `Write "${section.title}"`, { nodeId: section.id, force: true, ...studentInput(opts.student) }, onProgress);
      let draftResult: Awaited<ReturnType<typeof sectionDraft>>;
      try {
        draftResult = await sectionDraft(ctx, t);
        finishTask(ctx, t.task.id, draftResult);
      } catch (err) {
        failTask(ctx, t.task.id, err);
        throw err;
      }
      const calls = summarizeTaskCalls(ctx, t.task.id);
      const head = headRevision(ctx, projectId, section.id);
      const markdown = head?.markdown ?? '';
      const known = new Set([...bookFormulaKeys(ctx, projectId, section.id).map((k) => k.key), ...formulaKeyLabels(markdown).map((k) => k.key)]);
      const lintFindings = markdown ? lintSection(markdown, { sectionId: section.id, language: project.language, knownFormulaKeys: known, role: section.role }) : [];
      const chPlan = chapterMeta.get(chapter.id);
      const report: RedraftSectionReport = {
        nodeId: section.id,
        projectId,
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        title: section.title,
        depth: section.depth,
        ...('skipped' in draftResult && draftResult.skipped ? { skipped: String(draftResult.skipped) } : {}),
        ...('revId' in draftResult && draftResult.revId ? { revId: draftResult.revId } : {}),
        ...('status' in draftResult && draftResult.status ? { status: draftResult.status } : {}),
        ...('model' in draftResult && draftResult.model ? { model: draftResult.model } : {}),
        ...('summary' in draftResult && draftResult.summary !== undefined ? { summary: draftResult.summary } : {}),
        ...('selfCheck' in draftResult ? { selfCheck: draftResult.selfCheck, selfCheckNote: draftResult.selfCheckNote } : {}),
        ...('studentCheck' in draftResult ? { studentCheck: draftResult.studentCheck, studentCheckNote: draftResult.studentCheckNote, studentStuckPoints: draftResult.studentStuckPoints, studentSecondStuckPoints: draftResult.studentSecondStuckPoints } : {}),
        ...('figures' in draftResult ? { figures: draftResult.figures, figureProblems: draftResult.figureProblems } : {}),
        lintFindings,
        calls,
        ...(chPlan ? { chapterPlanCalls: chPlan.calls, chapterPlanResult: chPlan.result } : {}),
      };
      sections.push(report);
      if (outDir && markdown) {
        writeFileSync(join(outDir, `${section.id}.md`), `${markdown}\n`, 'utf8');
        writeFileSync(join(outDir, `${section.id}.json`), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      }
    }

    ctx.db.run(`UPDATE runs SET status = 'completed', finished_at = ? WHERE id = ?`, now(), runId);
  } catch (err) {
    ctx.db.run(`UPDATE runs SET status = 'failed', finished_at = ? WHERE id = ?`, now(), runId);
    throw err;
  }

  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    const summaryFile = join(outDir, 'results.json');
    let merged: { chapterPlans: Record<string, unknown>; sections: Record<string, RedraftSectionReport> } = { chapterPlans: {}, sections: {} };
    if (existsSync(summaryFile)) {
      try {
        const prev = JSON.parse(readFileSync(summaryFile, 'utf8')) as typeof merged;
        if (prev && typeof prev === 'object') {
          merged = { chapterPlans: prev.chapterPlans ?? {}, sections: prev.sections ?? {} };
        }
      } catch {
        // Start fresh if the existing file is unreadable.
      }
    }
    for (const ch of chapters) {
      merged.chapterPlans[ch.chapterId] = {
        projectId,
        chapterId: ch.chapterId,
        title: ch.title,
        result: ch.result,
        calls: ch.calls,
        plan: loadChapterPlan(ctx, projectId, ch.chapterId)?.plan ?? null,
      };
    }
    for (const s of sections) merged.sections[s.nodeId] = s;
    writeFileSync(summaryFile, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
  }

  return { projectId, chapters, sections };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const value = (name: string) => {
    const i = args.indexOf(`--${name}`);
    const v = i >= 0 ? args[i + 1] : undefined;
    return v && !v.startsWith('--') ? v : undefined;
  };
  const dataDirArg = value('data-dir');
  const projectId = value('project');
  const sectionsArg = value('sections');
  const outDir = value('out') ? resolve(value('out')!) : undefined;
  const reusePlan = args.includes('--reuse-plan');
  const studentArg = value('student');
  const student = studentArg === undefined ? undefined : parseStudentArg(studentArg);
  if (typeof student === 'string' && student !== 'off') {
    console.error(student);
    process.exit(1);
  }

  if (!dataDirArg || !projectId || !sectionsArg) {
    console.error('Usage: npm run redraft -- --data-dir <dir> --project <id> --sections <nodeId,…> [--out <folder>] [--reuse-plan] [--student <provider/model[/effort]>|off]');
    process.exit(1);
  }
  let dataDir: string;
  try {
    dataDir = assertNotLiveDataDir(dataDirArg);
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
  const config = parseArgs(['--data-dir', dataDir]);
  if (!existsSync(paths.db(config))) {
    console.error(`No database in ${config.dataDir}.`);
    process.exit(1);
  }
  const nodeIds = sectionsArg.split(',').map((s) => s.trim()).filter(Boolean);
  const target = claimRedraftTarget(config, nodeIds);
  if (typeof target === 'string') {
    console.error(target);
    process.exit(1);
  }
  process.on('exit', target.release);
  const ctx = createContext(config);
  try {
    const result = await redraftSections(ctx, { projectId, nodeIds, outDir, reusePlan, student, onProgress: (m) => console.error(m) });
    for (const ch of result.chapters) {
      const calls = ch.calls.map((c) => `${c.role}:${c.calls}`).join(', ') || '0';
      console.log(`Chapter plan "${ch.title}": ${JSON.stringify(ch.result)} (calls: ${calls})`);
    }
    for (const s of result.sections) {
      if (s.skipped) {
        console.log(`Skipped ${s.nodeId} ("${s.title}"): ${s.skipped}`);
      } else {
        const calls = (s.calls ?? []).map((c) => `${c.role}:${c.calls}`).join(', ') || '0';
        console.log(`Drafted ${s.nodeId} ("${s.title}"): model=${s.model ?? '?'} selfCheck=${s.selfCheck ?? '?'} studentCheck=${s.studentCheck ?? '?'} (stuck=${s.studentStuckPoints?.length ?? 0}${s.studentSecondStuckPoints ? `+${s.studentSecondStuckPoints.length}` : ''}) lint=${s.lintFindings?.length ?? 0} calls=[${calls}]`);
      }
    }
    if (outDir) console.log(`Output written to ${outDir}`);
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  } finally {
    ctx.db.close();
  }
}
