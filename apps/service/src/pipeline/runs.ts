// Run planning: turns an author action into a task graph.
import { createHash } from 'node:crypto';
import { isGraphNote, type OutlineSection, type ReviewScope, type RunSummary } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { newId, now } from '../db/db.ts';
import { HttpError } from '../server.ts';
import type { TaskSpec } from '../queue/queue.ts';
import { isFormatIssue } from './formatting.ts';
import { headRevision, loadOutline, loadProject } from './util.ts';
import { bookQuestionIds } from '@smartbuilder/content/questionIds';
import { currentFixJob, issuesBeingFixed } from '../repo/issues.ts';
import { effectiveOutline, findNode } from '../repo/outline.ts';
import { listQuestions } from '../repo/questions.ts';
import { buildContents } from '../routes/views.ts';
import { getProgram } from '../repo/program.ts';
import { inBookSql } from '../repo/util.ts';

export interface RunScope {
  chapterIds?: string[]; nodeIds?: string[]; missingOnly?: boolean; issueIds?: string[]; questionIds?: string[]; instruction?: string; selection?: string; reviewMode?: 'full' | 'recheck';
  /** review runs: check again every generated question that is in a chapter of the book (instead of `questionIds`). */
  generatedQuestions?: boolean;
  /** review runs: chapters due for a sweep get one (see sweepDue). The author confirms its cost first; nothing else sets it. */
  sweep?: boolean;
  /** align runs: apply this report (the chosen finding indexes; empty means all) instead of checking the book. */
  align?: { reportId: string; findings?: number[] };
  /** prepare runs: split this exam file with the bulk model instead of the text rules. */
  splitResourceId?: string;
}

const ACTIVE = `('running', 'pausing', 'paused', 'waiting')`;

/** The active run of a kind. Section-scoped generate runs (snapshot.nodeIds) are not "the" book run. */
export function activeRun(ctx: AppContext, projectId: string, kind: string) {
  return ctx.db.get<{ id: string }>(`SELECT id FROM runs WHERE project_id = ? AND kind = ? AND status IN ${ACTIVE} AND json_extract(snapshot, '$.nodeIds') IS NULL ORDER BY created_at DESC LIMIT 1`, projectId, kind)?.id ?? null;
}

export function startRun(ctx: AppContext, projectId: string, kind: RunSummary['kind'], scope: RunScope = {}): RunSummary {
  const project = loadProject(ctx, projectId);
  let runId: string;
  switch (kind) {
    case 'prepare': runId = prepareRun(ctx, projectId, scope.splitResourceId); break;
    case 'plan': {
      const existing = activeRun(ctx, projectId, 'plan');
      if (existing) { runId = existing; break; }
      const specs: TaskSpec[] = [{ kind: 'outline.plan', key: 'outline', label: 'Plan the common index', pool: 'planner', maxAttempts: 2 }];
      if (!project.options.outlineGate) specs.push({ kind: 'outline.autoapprove', key: 'autoapprove', label: 'Approve the outline and start drafting', deps: ['outline'] });
      runId = ctx.queue.createRun(projectId, 'plan', specs);
      break;
    }
    case 'generate': {
      // A section-scoped request does not join the book run: it is its own run, unless the same drafts are already in flight.
      const existing = scope.nodeIds?.length ? runDraftingNodes(ctx, projectId, scope.nodeIds) : activeRun(ctx, projectId, 'generate');
      if (existing) { runId = existing; break; }
      runId = ctx.queue.createRun(projectId, 'generate', generateSpecs(ctx, projectId, scope.chapterIds, scope.nodeIds), scope.nodeIds?.length ? { nodeIds: scope.nodeIds } : {});
      ctx.db.run(`UPDATE projects SET stage = 'drafting', updated_at = ? WHERE id = ?`, now(), projectId);
      break;
    }
    case 'regenerate': {
      if (scope.issueIds?.length && !scope.nodeIds?.length) { runId = fixIssues(ctx, projectId, scope.issueIds); break; }
      // An issue that an unfinished run still has to fix is left to that run, so a second click cannot rewrite the passage twice.
      const busy = scope.issueIds?.length ? issuesBeingFixed(ctx, projectId) : new Map<string, string>();
      runId = ctx.queue.createRun(projectId, 'regenerate', regenerateSpecs(ctx, projectId, { ...scope, issueIds: scope.issueIds?.filter((id) => !busy.has(id)) }));
      break;
    }
    case 'research': {
      // With the book's option off, only the sections whose outline allows outside material can be researched.
      const allowed = project.options.outsideMaterial ? null
        : new Set((loadOutline(ctx, projectId)?.outline.chapters ?? []).flatMap((c) => c.sections).filter((s) => s.outside).map((s) => s.id));
      if (allowed && (scope.nodeIds?.length ? scope.nodeIds.some((id) => !allowed.has(id)) : !allowed.size)) {
        throw new HttpError(409, 'outside_off', 'Outside material is off for this book.', 'Turn on "Use verified outside material" in Setup, or allow it for the section in Outline, then try again.');
      }
      // The given sections, or every drafted section of the given chapters (all chapters when none are given).
      const nodeIds = scope.nodeIds?.length ? scope.nodeIds : (loadOutline(ctx, projectId)?.outline.chapters ?? [])
        .filter((c) => !scope.chapterIds?.length || scope.chapterIds.includes(c.id))
        .flatMap((c) => c.sections.map((s) => s.id)).filter((id) => (!allowed || allowed.has(id)) && headRevision(ctx, projectId, id));
      if (!nodeIds.length) throw new HttpError(409, 'nothing_to_research', 'No drafted section to research.', 'Draft the section first.');
      const stamp = Date.now().toString(36);
      runId = ctx.queue.createRun(projectId, 'research', nodeIds.map((nodeId) => ({ kind: 'section.research', key: `research:${nodeId}:${stamp}`, label: 'Look for outside material', input: { nodeId }, pool: 'research', maxAttempts: 2 })));
      break;
    }
    case 'figures': {
      if (!project.options.figures) throw new HttpError(409, 'figures_off', 'Figures are off for this book.', 'Turn on figures in Setup, then try again.');
      // The given sections, or every drafted section of the given chapters (all chapters when none are given); with
      // missingOnly, only sections without a figure.
      const sections = (loadOutline(ctx, projectId)?.outline.chapters ?? []).flatMap((c) => c.sections.map((s) => ({ chapterId: c.id, ...s })));
      // Exam guides are written from exam questions and carry no figures.
      const picked = sections.filter((s) => s.role !== 'exam-guide' && (scope.nodeIds?.length ? scope.nodeIds.includes(s.id) : !scope.chapterIds?.length || scope.chapterIds.includes(s.chapterId)))
        .filter((s) => { const head = headRevision(ctx, projectId, s.id); return head && (!scope.missingOnly || !head.markdown.includes(':::image{')); });
      if (!picked.length) throw new HttpError(409, 'nothing_to_illustrate', 'No drafted section to add figures to.', scope.missingOnly ? 'Every section already has a figure.' : 'Draft the section first.');
      // A section that an active figures run still has to do is left to that run, so a double click or an overlapping
      // scope can't illustrate it twice. When every picked section is taken, the request joins that run.
      const busy = sectionsInFiguresRuns(ctx, projectId);
      const fresh = picked.filter((s) => !busy.has(s.id));
      if (!fresh.length) {
        const owners = new Set(picked.map((s) => busy.get(s.id)!));
        if (owners.size > 1) throw new HttpError(409, 'figures_running', 'These sections are already getting figures in other runs.', 'Wait for those runs to finish, or open them from the Run panel.');
        runId = [...owners][0]!;
        break;
      }
      const stamp = Date.now().toString(36);
      runId = ctx.queue.createRun(projectId, 'figures', fresh.map((s) => ({ kind: 'section.figures', key: `figures:${s.id}:${stamp}`, label: `Add figures to "${s.title}"`, input: { nodeId: s.id }, pool: 'writer', maxAttempts: 2 })));
      break;
    }
    case 'review': {
      // Only chapters of the outline the export uses: a removed chapter keeps its questions, which the book leaves out.
      const inBook = new Set(effectiveOutline(ctx, projectId)?.revision.outline.chapters.map((c) => c.id));
      const questionIds = scope.generatedQuestions
        ? ctx.db.all<{ id: string; chapter_id: string }>(`SELECT id, chapter_id FROM questions WHERE project_id = ? AND origin = 'generated' AND chapter_id IS NOT NULL ORDER BY rowid`, projectId).filter((r) => inBook.has(r.chapter_id)).map((r) => r.id)
        : scope.questionIds;
      if (scope.generatedQuestions && !questionIds?.length) throw new HttpError(409, 'nothing_to_review', 'This book has no generated exercises to check.', 'Generate the chapters first.');
      const specs: TaskSpec[] = questionIds?.length
        ? questionIds.flatMap((id) => {
          // Authentic questions that were never read from their pages go through import first (it also writes missing solutions).
          // Text the author edited or that was already imported is verified as it is.
          const row = ctx.db.get<{ origin: string; edited_at: string | null; imported_at: string | null; solution: string }>('SELECT origin, edited_at, imported_at, solution FROM questions WHERE id = ?', id);
          const authentic = row?.origin === 'authentic' && !row.edited_at && !(row.imported_at && row.solution.trim());
          const verify: TaskSpec = { kind: 'question.verify', key: `verify:${id}`, label: 'Check the solution again', input: { questionId: id }, pool: 'checker', deps: authentic ? [`import:${id}`] : [] };
          return authentic ? [{ kind: 'question.import', key: `import:${id}`, label: 'Read the exam question', input: { questionId: id }, pool: 'vision' }, verify] : [verify];
        })
        : (loadOutline(ctx, projectId)?.outline.chapters ?? [])
          .filter((c) => (!scope.chapterIds?.length || scope.chapterIds.includes(c.id)) && c.sections.some((s) => headRevision(ctx, projectId, s.id)))
          .map((c) => ({
            kind: 'chapter.review', key: `review:${c.id}`, pool: 'reviewer',
            label: scope.reviewMode === 'full' ? `Full review "${c.title}"` : scope.reviewMode === 'recheck' ? `Second opinion on "${c.title}"` : `Review "${c.title}"`,
            input: { chapterId: c.id, ...(scope.reviewMode ? { mode: scope.reviewMode } : scope.sweep ? { sweep: true } : {}) },
          }));
      if (!specs.length) throw new HttpError(409, 'nothing_to_review', 'There is nothing to review yet.', 'Approve the outline and generate at least one chapter.');
      const reviewScope: ReviewScope = questionIds?.length ? { exercises: questionIds.length } : { mode: scope.reviewMode ?? (scope.sweep ? 'sweep' : 'changed') };
      runId = ctx.queue.createRun(projectId, 'review', specs, { reviewScope });
      break;
    }
    case 'program': {
      const existing = activeRun(ctx, projectId, 'program');
      if (existing) { runId = existing; break; }
      runId = ctx.queue.createRun(projectId, 'program', [{ kind: 'program.parse', key: 'program', label: 'Read the course program', pool: 'planner', maxAttempts: 2 }]);
      break;
    }
    case 'align': {
      const apply = scope.align;
      const existing = activeRun(ctx, projectId, 'align');
      if (existing) throw new HttpError(409, 'align_running', 'The book is already being checked or aligned.', 'Wait for that run to finish, or open it from the Run panel.');
      runId = ctx.queue.createRun(projectId, 'align', apply
        ? [{ kind: 'program.apply', key: `apply:${apply.reportId}`, label: 'Align the book with the program', input: { reportId: apply.reportId, findings: apply.findings ?? [] } }]
        : [{ kind: 'program.check', key: `check:${Date.now().toString(36)}`, label: 'Check the book against the program', pool: 'planner', maxAttempts: 2 }]);
      break;
    }
    default:
      throw new HttpError(400, 'bad_kind', `Runs of kind "${kind}" are not started this way.`);
  }
  return ctx.queue.runSummary(runId)!;
}

function prepareRun(ctx: AppContext, projectId: string, splitResourceId?: string) {
  const resources = ctx.db.all<{ id: string; filename: string; role: string }>(`SELECT r.id, r.filename, r.role FROM resources r WHERE r.project_id = ? AND ${inBookSql('r')} ORDER BY r.created_at`, projectId);
  if (!resources.length) throw new HttpError(409, 'no_sources', 'This book has no sources yet.', 'Add sources first.');
  if (splitResourceId && !resources.some((r) => r.id === splitResourceId && r.role === 'exams')) throw new HttpError(409, 'not_an_exam', 'Only an included source marked as Exams can be split this way.', 'Mark the source as Exams and include it in the book, then try again.');
  // The topic map of a running Prepare keeps its key, so it would not wait for a split added now and could classify the old questions.
  if (splitResourceId && activeRun(ctx, projectId, 'prepare')) throw new HttpError(409, 'prepare_running', 'Map topics is running. Split this file when it has finished.', 'Wait for the run to finish, or open it from the Run panel.');
  const specs: TaskSpec[] = [];
  for (const r of resources) {
    specs.push({ kind: 'resource.extract', key: `extract:${r.id}`, label: `Read ${r.filename}`, input: { resourceId: r.id } });
    if (r.role !== 'exams') specs.push({ kind: 'resource.index', key: `index:${r.id}`, label: `Find the index of ${r.filename}`, input: { resourceId: r.id }, deps: [`extract:${r.id}`], pool: 'bulk' });
    // The AI split takes the place of the text rules for the one file the author asked about.
    if (r.id === splitResourceId) specs.push({ kind: 'resource.split', key: `split:${r.id}`, label: `Split ${r.filename} with AI`, input: { resourceId: r.id }, deps: [`extract:${r.id}`], pool: 'bulk', maxAttempts: 2 });
    else if (r.role !== 'theory') specs.push({ kind: 'resource.questions', key: `questions:${r.id}`, label: `Split ${r.filename} into questions`, input: { resourceId: r.id }, deps: [`extract:${r.id}`] });
  }
  const set = createHash('sha1').update(resources.map((r) => r.id).join(',')).digest('hex').slice(0, 10);
  if (ctx.settings().evidenceMode === 'notebooklm') {
    specs.push({ kind: 'notebook.sync', key: `notebook:${set}`, label: 'Upload sources to NotebookLM', deps: resources.map((r) => `extract:${r.id}`), pool: 'notebooklm' });
  }
  specs.push({
    kind: 'topics.map', key: `topics:${set}`, label: 'Map topics and exam frequency',
    deps: specs.filter((s) => s.kind === 'resource.index' || s.kind === 'resource.questions' || s.kind === 'resource.split').map((s) => s.key), pool: 'editor',
  });
  ctx.db.run(`UPDATE projects SET stage = 'mapping', updated_at = ? WHERE id = ? AND stage = 'sources'`, now(), projectId);
  // A program saved with the new book is read here, with the sources, because saving it alone sends nothing. Only Map
  // topics says it sends it, so splitting one exam file does not.
  const program = splitResourceId ? null : getProgram(ctx, projectId);
  if (program?.status === 'idle' && !program.parsedAt && !program.items.length && (program.text.trim() || program.url)) {
    specs.push({ kind: 'program.parse', key: 'program', label: 'Read the course program', pool: 'planner', maxAttempts: 2 });
  }
  const existing = activeRun(ctx, projectId, 'prepare');
  if (existing) {
    ctx.queue.addTasks(existing, projectId, specs);
    ctx.queue.wake();
    return existing;
  }
  return ctx.queue.createRun(projectId, 'prepare', specs);
}

/** The active generate run that still has an unfinished draft for every one of these sections, if there is one. */
/** Sections with an unfinished task in an active figures run, mapped to that run. A cancelling run counts, because its
 * running task can still finish and apply its figures. */
function sectionsInFiguresRuns(ctx: AppContext, projectId: string): Map<string, string> {
  const rows = ctx.db.all<{ runId: string; nodeId: string }>(
    `SELECT t.run_id AS runId, json_extract(t.input, '$.nodeId') AS nodeId FROM tasks t JOIN runs r ON r.id = t.run_id
     WHERE r.project_id = ? AND r.kind = 'figures' AND r.status IN ('running', 'pausing', 'paused', 'waiting', 'cancelling') AND t.kind = 'section.figures'
       AND t.state NOT IN ('succeeded', 'failed', 'cancelled', 'skipped')`, projectId);
  return new Map(rows.map((r) => [r.nodeId, r.runId]));
}

function runDraftingNodes(ctx: AppContext, projectId: string, nodeIds: string[]): string | null {
  const runs = ctx.db.all<{ id: string }>(`SELECT id FROM runs WHERE project_id = ? AND kind = 'generate' AND status IN ${ACTIVE} ORDER BY created_at DESC`, projectId);
  for (const r of runs) {
    const open = new Set(ctx.db.all<{ key: string }>(
      `SELECT key FROM tasks WHERE run_id = ? AND kind = 'section.draft' AND state NOT IN ('succeeded', 'failed', 'cancelled', 'skipped')`, r.id).map((x) => x.key));
    if (nodeIds.every((id) => open.has(`draft:${id}`))) return r.id;
  }
  return null;
}

/**
 * Teaching plan, evidence and draft tasks of sections. The chapter's teaching plan runs once before the first content
 * section is drafted (in parallel with evidence gathering). The draft of a section waits for the draft of the section before
 * it in the same chapter, so its writer reads that section's summary and formula keys instead of writing at the same moment.
 * Evidence is gathered for all sections at once, and chapters stay parallel. In a scoped run the previous section is not in
 * the list when it is already written, and then there is nothing to wait for. A chapter's exam guide has no evidence or
 * teaching-plan task: it is written from the exam questions and waits for the drafts of the chapter's other sections, so the
 * examples it names can link to finished sections.
 */
function sectionSpecs(chapterId: string, chapterTitle: string, sections: OutlineSection[], after: string[], evidencePool: string): TaskSpec[] {
  const specs: TaskSpec[] = [];
  const content = sections.filter((s) => s.role !== 'exam-guide');
  const planKey = `plan:${chapterId}`;
  if (content.length) {
    specs.push({ kind: 'chapter.plan', key: planKey, label: `Plan teaching for "${chapterTitle}"`, input: { chapterId }, deps: after, pool: 'planner', maxAttempts: 2 });
  }
  for (const [i, s] of content.entries()) {
    specs.push({ kind: 'section.evidence', key: `evidence:${s.id}`, label: `Gather evidence for "${s.title}"`, input: { nodeId: s.id }, deps: after, pool: evidencePool });
    specs.push({ kind: 'section.draft', key: `draft:${s.id}`, label: `Write "${s.title}"`, input: { nodeId: s.id }, deps: [`evidence:${s.id}`, ...(i === 0 ? [planKey] : [`draft:${content[i - 1].id}`])], pool: 'writer' });
  }
  for (const s of sections.filter((x) => x.role === 'exam-guide')) {
    specs.push({ kind: 'section.draft', key: `draft:${s.id}`, label: `Write "${s.title}"`, input: { nodeId: s.id }, deps: [...after, ...content.map((x) => `draft:${x.id}`)], pool: 'writer' });
  }
  return specs;
}

/**
 * Task graph of a generate run. With `nodeIds` it is section-scoped: evidence and draft for those sections only, no
 * first-chapter gate, and a chapter's introduction, practice, extras and review only once every section of the chapter is
 * either in scope or already written (so a single new section does not trigger them on half a chapter).
 * A chapter id among `nodeIds` asks for that chapter's introduction.
 */
export function generateSpecs(ctx: AppContext, projectId: string, chapterIds?: string[], nodeIds?: string[]): TaskSpec[] {
  const project = loadProject(ctx, projectId);
  const outline = loadOutline(ctx, projectId);
  if (!outline) throw new HttpError(409, 'outline_not_approved', 'The outline is not approved yet.', 'Open the Outline tab and press Approve outline.');
  const scoped = !!nodeIds?.length;
  const wanted = chapterIds?.length ? chapterIds : scoped ? [] : project.options.chapterScope;
  const chapters = outline.outline.chapters.filter((c) => !wanted.length || wanted.includes(c.id));
  const evidencePool = ctx.settings().evidenceMode === 'notebooklm' ? 'notebooklm' : 'evidence';
  const specs: TaskSpec[] = [];

  if (scoped) {
    const asked = new Set(nodeIds);
    for (const c of chapters) {
      const picked = c.sections.filter((s) => asked.has(s.id));
      const introAsked = asked.has(c.id);
      if (!picked.length && !introAsked) continue;
      specs.push(...sectionSpecs(c.id, c.title, picked, [], evidencePool));
      const drafts = picked.map((s) => `draft:${s.id}`);
      if (introAsked) specs.push({ kind: 'chapter.intro', key: `intro:${c.id}`, label: `Introduce "${c.title}"`, input: { chapterId: c.id }, deps: drafts, pool: 'editor' });
      const complete = picked.length > 0 && c.sections.every((s) => asked.has(s.id) || headRevision(ctx, projectId, s.id));
      if (!complete) continue;
      if (!introAsked) specs.push({ kind: 'chapter.intro', key: `intro:${c.id}`, label: `Introduce "${c.title}"`, input: { chapterId: c.id }, deps: drafts, pool: 'editor' });
      specs.push({ kind: 'chapter.practice', key: `practice:${c.id}`, label: `Plan practice for "${c.title}"`, input: { chapterId: c.id }, deps: drafts });
      specs.push({ kind: 'chapter.enrich', key: `enrich:${c.id}`, label: `Add graphs and examples to "${c.title}"`, input: { chapterId: c.id }, deps: drafts, pool: 'bulk' });
      specs.push({ kind: 'chapter.review', key: `review:${c.id}`, label: `Review "${c.title}"`, input: { chapterId: c.id }, deps: [`intro:${c.id}`, `enrich:${c.id}`], pool: 'reviewer' });
    }
    if (!specs.length) throw new HttpError(409, 'empty_scope', 'None of the selected sections is in the approved outline.', 'Reload the page and select a section again.');
    return specs;
  }

  if (!chapters.length) throw new HttpError(409, 'empty_scope', 'No chapters match the selected scope.');
  const gated = project.options.firstChapterGate && chapters.length > 1;
  chapters.forEach((c, i) => {
    const after = gated && i > 0 ? ['gate:first-chapter'] : [];
    specs.push(...sectionSpecs(c.id, c.title, c.sections, after, evidencePool));
    const drafts = c.sections.map((s) => `draft:${s.id}`);
    specs.push({ kind: 'chapter.intro', key: `intro:${c.id}`, label: `Introduce "${c.title}"`, input: { chapterId: c.id }, deps: drafts, pool: 'editor' });
    specs.push({ kind: 'chapter.practice', key: `practice:${c.id}`, label: `Plan practice for "${c.title}"`, input: { chapterId: c.id }, deps: drafts });
    specs.push({ kind: 'chapter.enrich', key: `enrich:${c.id}`, label: `Add graphs and examples to "${c.title}"`, input: { chapterId: c.id }, deps: drafts, pool: 'bulk' });
    specs.push({ kind: 'chapter.review', key: `review:${c.id}`, label: `Review "${c.title}"`, input: { chapterId: c.id }, deps: [`intro:${c.id}`, `enrich:${c.id}`], pool: 'reviewer' });
    if (gated && i === 0) {
      // The planner only enqueues the practice work; this barrier waits until all of it (imports, generation, checks) is done.
      specs.push({ kind: 'practice.done', key: `practice-done:${c.id}`, label: `Wait for the practice of "${c.title}"`, input: { chapterId: c.id }, deps: [`practice:${c.id}`] });
      specs.push({
        kind: 'gate', key: 'gate:first-chapter', label: 'Your review of the first chapter', deps: [`review:${c.id}`, `practice-done:${c.id}`],
        input: { reason: `"${c.title}" is ready for your review.`, action: 'Read it in Write and fix what you need, then press Continue to write the remaining chapters.' },
      });
    }
  });
  return specs;
}

/**
 * Fixes issues in the fix job that is going, or in a new one. An issue that an unfinished run already holds is left to it, so
 * no passage is rewritten twice for the same issue. A paused job takes the new issues and stays paused. Everything happens in
 * one transaction, and the queue settles a job between transactions, so a job either takes the issues or has already ended:
 * then they start a new job, and the ended one stays as it was.
 */
function fixIssues(ctx: AppContext, projectId: string, issueIds: string[]): string {
  return ctx.db.tx(() => {
    const busy = issuesBeingFixed(ctx, projectId);
    const fresh = issueIds.filter((id) => !busy.has(id));
    const owners = [...new Set(issueIds.flatMap((id) => busy.get(id) ?? []))];
    const job = currentFixJob(ctx, projectId);
    const stopping = (id: string) => !!ctx.db.get(`SELECT id FROM runs WHERE id = ? AND status = 'cancelling'`, id);
    // A job that is being cancelled will not finish the work, so its issues can be neither joined nor left to it, and a new
    // job next to it could rewrite a section that its last task is still writing.
    if (job?.status === 'cancelling' || owners.some(stopping)) {
      throw new HttpError(409, 'already_fixing', 'The job that fixes findings is stopping, so it takes no new ones.', 'Wait a moment for it to stop, then try again.');
    }
    if (!fresh.length) {
      if (owners.length > 1) throw new HttpError(409, 'already_fixing', 'These findings are already being fixed, in more than one job.', 'Open the jobs of this book to see them.');
      return owners[0]!;
    }
    const specs = regenerateSpecs(ctx, projectId, { issueIds: fresh });
    if (job && ctx.queue.join(job.id, projectId, specs)) return job.id;
    return ctx.queue.createRun(projectId, 'regenerate', specs);
  });
}

/** What the Run screen calls each exercise with a number in the book: "exercise E3.2", "exam question X2023-1". */
function questionNames(ctx: AppContext, projectId: string): Map<string, string> {
  const questions = listQuestions(ctx, projectId);
  const kind = new Map(questions.map((q) => [q.id, q.kind === 'exam' ? 'exam question' : 'exercise']));
  return new Map([...bookQuestionIds(buildContents(ctx, projectId).chapters, questions)].map(([id, number]) => [id, `${kind.get(id)} ${number}`]));
}

export function regenerateSpecs(ctx: AppContext, projectId: string, scope: RunScope): TaskSpec[] {
  // Part of every key: two fixes of one section can join the same job within a millisecond, and a key the job already has adds nothing.
  const stamp = `${Date.now().toString(36)}-${newId().slice(0, 8)}`;
  const specs: TaskSpec[] = [];
  let graphNotes = 0;
  const outline = effectiveOutline(ctx, projectId)?.revision.outline;
  const inNode = (nodeId: string) => {
    const node = outline && findNode(outline, nodeId);
    return !node ? '' : node.kind === 'section' ? ` in "${node.title}"` : ` in the introduction of "${node.title}"`;
  };
  for (const nodeId of scope.nodeIds ?? []) {
    specs.push({ kind: 'section.revise', key: `revise:${nodeId}:${stamp}`, label: `Regenerate the selection${inNode(nodeId)}`, input: { nodeId, instruction: scope.instruction ?? '', selection: scope.selection ?? '' }, pool: 'writer' });
  }
  if (scope.issueIds?.length) {
    const issues = ctx.db.all<{ id: string; node_id: string | null; question_id: string | null; category: string; source: string; severity: string; status: string }>(`SELECT id, node_id, question_id, category, source, severity, status FROM review_issues WHERE project_id = ? AND id IN (${scope.issueIds.map(() => '?').join(',')})`, projectId, ...scope.issueIds);
    const byNode = new Map<string, string[]>();
    // An off-program cut may delete whole blocks, so it gets a task of its own, after the section's other fixes: its
    // permission never covers another issue's changes.
    const offByNode = new Map<string, string[]>();
    const byQuestion = new Map<string, string[]>();
    // A question whose issues are all formatting issues is settled by code and keeps its checked status, so it needs no new check.
    const formatOnly = new Set<string>();
    for (const i of issues) if (i.question_id) formatOnly.add(i.question_id);
    for (const i of issues) if (i.question_id && !isFormatIssue(i, 'question')) formatOnly.delete(i.question_id);
    // A graph finding is fixed in Extras: no text fix takes it.
    graphNotes = issues.filter((i) => isGraphNote(i.category)).length;
    for (const i of issues) {
      if (isGraphNote(i.category)) continue;
      if (i.question_id) byQuestion.set(i.question_id, [...(byQuestion.get(i.question_id) ?? []), i.id]);
      else if (i.node_id && i.category === 'program-off') offByNode.set(i.node_id, [...(offByNode.get(i.node_id) ?? []), i.id]);
      else if (i.node_id) byNode.set(i.node_id, [...(byNode.get(i.node_id) ?? []), i.id]);
    }
    for (const [nodeId, ids] of byNode) specs.push({ kind: 'section.revise', key: `fix:${nodeId}:${stamp}`, label: `Fix ${ids.length} issue${ids.length > 1 ? 's' : ''}${inNode(nodeId)}`, input: { nodeId, issueIds: ids }, pool: 'editor' });
    for (const [nodeId, ids] of offByNode) {
      specs.push({ kind: 'section.revise', key: `fix-off:${nodeId}:${stamp}`, label: `Handle ${ids.length} off-program passage${ids.length > 1 ? 's' : ''}${inNode(nodeId)}`, input: { nodeId, issueIds: ids }, pool: 'editor', deps: byNode.has(nodeId) ? [`fix:${nodeId}:${stamp}`] : [] });
    }
    const names = byQuestion.size ? questionNames(ctx, projectId) : null;
    for (const [questionId, ids] of byQuestion) {
      const name = names?.get(questionId) ?? 'an exercise';
      specs.push({ kind: 'question.revise', key: `qfix:${questionId}:${stamp}`, label: `Fix ${name}`, input: { questionId, issueIds: ids }, pool: 'editor' });
      if (formatOnly.has(questionId)) continue;
      specs.push({ kind: 'question.verify', key: `qverify:${questionId}:${stamp}`, label: `Check ${name} after the fix`, input: { questionId }, deps: [`qfix:${questionId}:${stamp}`], pool: 'checker' });
    }
  }
  if (!specs.length && graphNotes) throw new HttpError(409, 'graph_notes', 'A graph finding is not fixed by the AI fix of the text.', 'Redraw the graph or fix it in Extras, then check the package again.');
  if (!specs.length) throw new HttpError(400, 'empty', 'Select a passage or at least one issue.');
  return specs;
}

/** Called when the author approves an outline: passes outline gates waiting in active runs. */
export function onOutlineApproved(ctx: AppContext, projectId: string) {
  const waiting = ctx.db.all<{ id: string; input: string }>(`SELECT id, input FROM tasks WHERE project_id = ? AND kind = 'gate' AND state = 'waiting_for_user'`, projectId);
  for (const w of waiting) if (JSON.parse(w.input).check === 'outline') ctx.queue.resolve(w.id, 'continue');
}
