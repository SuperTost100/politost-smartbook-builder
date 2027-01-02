// Plan: the common index and per-chapter teaching plans, proposed by the planner model.
import { outlineSchema, subjectProfileOf, type Outline, type OutlineChapter, type OutlineRevision, type OutlineSection } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { json, newId, now } from '../db/db.ts';
import { runRole } from '../llm/index.ts';
import { TaskError, WaitForUser, type TaskContext } from '../queue/queue.ts';
import { chapterPlanPrompt, chapterPlanSchema, outlinePrompt, plannedOutlineSchema, programItemsText, type ChapterPlan } from './prompts.ts';
import { examAnswer, readyProgram } from '../repo/program.ts';
import { appendExamGuides, chapterExamStats, chapterTopicIds, examFrequency, examLabel, examSessionTotal, examSymbols, frequencyWord, type ExamQuestionRef } from './exam.ts';
import { sourceIndexesText } from './prepare.ts';
import { loadOutline, loadProject, loadTopics, slugify, truncate } from './util.ts';
import { inBookSql } from '../repo/util.ts';
import { sectionsToSettle } from '../repo/coverage.ts';
import { approvalLoss, approveOutline, getOutlineRevision, lossText } from '../repo/outline.ts';
import { startRun } from './runs.ts';

export async function outlinePlan(ctx: AppContext, t: TaskContext) {
  const projectId = t.task.projectId;
  // A retry after the outline was committed must not plan again.
  if (t.task.input.revId) return { revId: t.task.input.revId };
  const done = ctx.db.get<{ id: string }>(`SELECT id FROM outline_revisions WHERE project_id = ? AND note = ?`, projectId, `run:${t.task.runId}`);
  if (done) return { revId: done.id, reused: true };

  const project = loadProject(ctx, projectId);
  const topics = loadTopics(ctx, projectId);
  if (!topics.length) throw new TaskError('There is no topic map yet.', 'input', 'Click Map topics on the Sources page first.');
  const sessions = examSessionTotal(ctx, projectId);
  const keyOf = (id: string) => id.slice(9);
  const topicText = topics.map((tp) => `${keyOf(tp.id)} | ${tp.name} | ${tp.examSessions} | ${tp.prerequisites.map(keyOf).join(', ') || '-'}`).join('\n');
  const resources = ctx.db.all<{ id: string; filename: string }>(`SELECT r.id, r.filename FROM resources r WHERE r.project_id = ? AND ${inBookSql('r')} AND r.role IN ('theory', 'mixed') ORDER BY r.created_at`, projectId);

  const program = readyProgram(ctx, projectId);
  const { data, route } = await runRole(ctx, {
    role: 'planner',
    ...outlinePrompt({
      title: project.title, subject: project.subject, language: project.language, audience: project.audience,
      // With a program, the author's answer about the exam is part of the exam format.
      goals: [project.goals, program ? '' : examAnswer(project.options)].filter(Boolean).join('\n'), topics: topicText,
      indexes: sourceIndexesText(ctx, resources), sessions, program: program ? { items: program.items, exam: program.examFormat } : undefined, profile: subjectProfileOf(project),
    }),
    schema: plannedOutlineSchema, projectId, runId: t.task.runId, taskId: t.task.id, signal: t.signal,
  });

  const valid = new Set(topics.map((tp) => keyOf(tp.id)));
  const toId = (k: string) => topics.find((tp) => keyOf(tp.id) === k)?.id;
  // Program keys the model made up are dropped like unknown topics; an item taught somewhere is not also an exclusion.
  const itemKeys = new Set(program?.items.map((i) => i.key));
  const taught = new Set(data.chapters.flatMap((c) => c.sections.flatMap((s) => s.programItems)));
  const usedSlugs = new Set<string>();
  const outline: Outline = outlineSchema.parse({
    notation: data.notation,
    chapters: data.chapters.map((c) => {
      let slug = slugify(c.slug || c.title);
      while (usedSlugs.has(slug)) slug = `${slug}-2`;
      usedSlugs.add(slug);
      return {
        id: newId(), slug, title: c.title, objectives: c.objectives, prerequisites: c.prerequisites,
        sections: c.sections.map((s) => ({
          id: newId(), title: s.title, objectives: s.objectives, depth: s.depth,
          topicIds: s.topics.filter((k) => valid.has(k)).map(toId).filter(Boolean),
          programItems: [...new Set(s.programItems.filter((k) => itemKeys.has(k)))],
          subsections: s.subsections.map((ss) => ({ id: newId(), title: ss.title, objectives: ss.objectives })),
        })),
      };
    }),
    exclusions: data.exclusions.filter((e) => valid.has(e.topic)).map((e) => ({ topicId: toId(e.topic)!, reason: e.reason })),
    programExclusions: data.programExclusions.filter((e, i, all) => itemKeys.has(e.item) && !taught.has(e.item) && all.findIndex((x) => x.item === e.item) === i),
  });
  const guides = appendExamGuides(ctx, projectId, outline, project.language);

  const revId = newId();
  ctx.db.insert('outline_revisions', { id: revId, project_id: projectId, outline, origin: 'ai', note: `run:${t.task.runId}`, created_at: now(), approved_at: null });
  ctx.db.run(`UPDATE projects SET stage = 'outline', updated_at = ? WHERE id = ?`, now(), projectId);
  ctx.events.emit('outline.created', { revId, model: route.model }, { projectId, runId: t.task.runId });
  return { revId, chapters: outline.chapters.length, sections: outline.chapters.reduce((n, c) => n + c.sections.length, 0), examGuides: guides };
}

/** Why an outline cannot be approved yet: sections with no source that still need a choice. Null when it can. An outline approved before keeps its approval, whatever it was approved with. */
export function approvalHold(ctx: AppContext, projectId: string, rev: Pick<OutlineRevision, 'approvedAt' | 'outline'>): { message: string; action: string } | null {
  const open = rev.approvedAt ? 0 : sectionsToSettle(ctx, projectId, rev.outline);
  if (!open) return null;
  return { message: open === 1 ? 'One section has no source material.' : `${open} sections have no source material.`, action: 'For each one, add sources, allow outside material or remove it. Then approve the outline.' };
}

/**
 * Approves the outline a plan job just wrote and starts the writing, in a book that does not wait for the author. An outline
 * that needs their choice stays unapproved, as when they approve it themselves, and the job says so: a new plan of a written
 * book has none of its sections, so approving it here would take the whole text out of the book.
 */
export async function outlineAutoApprove(ctx: AppContext, t: TaskContext) {
  const { projectId } = t.task;
  const { revId } = t.deps.outline as { revId: string };
  const rev = getOutlineRevision(ctx, projectId, revId);
  const hold = approvalHold(ctx, projectId, rev) ?? lossText(approvalLoss(ctx, projectId, rev));
  if (hold) return { revId, approved: false, warning: `${hold.message} ${hold.action}` };
  approveOutline(ctx, projectId, revId);
  return { revId, generateRun: startRun(ctx, projectId, 'generate').id };
}

/**
 * Gate tasks park the run until the author presses Continue (queue.resolve marks them succeeded).
 * input.check = 'outline' passes immediately once an outline is approved.
 */
export async function gate(ctx: AppContext, t: TaskContext) {
  if (t.task.input.check === 'outline') {
    const o = loadOutline(ctx, t.task.projectId);
    if (o) return { approved: true, revId: o.revId };
    throw new WaitForUser('The outline needs your approval.', 'Open the Outline tab, adjust it if needed, then press Approve outline.');
  }
  throw new WaitForUser(String(t.task.input.reason ?? 'Waiting for your review.'), String(t.task.input.action ?? 'Press Continue when ready.'));
}

// ---------- chapter teaching plan ----------

export interface StoredChapterPlan {
  plan: ChapterPlan;
  outlineRevId: string;
  model: string | null;
  createdAt: string;
}

/** Reads the stored teaching plan for one chapter, or null when none exists or it fails validation. */
export function loadChapterPlan(ctx: AppContext, projectId: string, chapterId: string): StoredChapterPlan | null {
  const row = ctx.db.get<{ plan: string; outline_rev_id: string; model: string | null; created_at: string }>(
    'SELECT plan, outline_rev_id, model, created_at FROM chapter_plans WHERE project_id = ? AND chapter_id = ?',
    projectId, chapterId);
  if (!row) return null;
  const parsed = chapterPlanSchema.safeParse(json(row.plan, null));
  if (!parsed.success) return null;
  return { plan: parsed.data, outlineRevId: row.outline_rev_id, model: row.model, createdAt: row.created_at };
}

/** Stores or replaces the teaching plan for one chapter. */
export function saveChapterPlan(ctx: AppContext, projectId: string, chapterId: string, outlineRevId: string, plan: ChapterPlan, model: string | null) {
  ctx.db.run(
    `INSERT INTO chapter_plans (project_id, chapter_id, outline_rev_id, plan, model, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id, chapter_id) DO UPDATE SET
       outline_rev_id = excluded.outline_rev_id,
       plan = excluded.plan,
       model = excluded.model,
       created_at = excluded.created_at`,
    projectId, chapterId, outlineRevId, JSON.stringify(plan), model, now());
}

/** Resolves an id returned by a model against a list of valid ids (exact match or unique 8-char prefix). */
function resolveId(raw: string | null | undefined, validIds: readonly string[]): string | null {
  const id = (raw ?? '').trim();
  if (!id) return null;
  if (validIds.includes(id)) return id;
  if (id.length >= 8) {
    const near = validIds.filter((v) => v.slice(0, 8) === id.slice(0, 8));
    if (near.length === 1) return near[0];
  }
  return null;
}

/**
 * Cleans a planner answer before storing it: keeps only real content sections of the chapter in outline order,
 * deduplicates notation symbols, and validates every examExample id against the chapter's real exam questions
 * on that section's topics (each exam question used at most once).
 */
export function normalizeChapterPlan(raw: ChapterPlan, chapter: OutlineChapter, questions: ExamQuestionRef[]): ChapterPlan {
  const content = chapter.sections.filter((s) => s.role !== 'exam-guide');
  const sectionIds = content.map((s) => s.id);
  const questionIds = questions.map((q) => q.id);
  const byQuestionId = new Map(questions.map((q) => [q.id, q]));

  const seenSymbols = new Set<string>();
  const notation = raw.notation
    .map((n) => ({ symbol: n.symbol.trim(), meaning: n.meaning.trim() }))
    .filter((n) => {
      if (!n.symbol || !n.meaning || seenSymbols.has(n.symbol)) return false;
      seenSymbols.add(n.symbol);
      return true;
    });

  const mapped = new Map<string, ChapterPlan['sections'][number]>();
  for (const s of raw.sections) {
    const id = resolveId(s.sectionId, sectionIds);
    if (!id || mapped.has(id)) continue;
    mapped.set(id, {
      sectionId: id,
      opening: s.opening.trim(),
      owns: s.owns.map((x) => x.trim()).filter(Boolean),
      uses: s.uses.map((x) => x.trim()).filter(Boolean),
      anchorExample: s.anchorExample?.trim() || null,
      examExample: s.examExample?.trim() || null,
      misconceptions: s.misconceptions.map((x) => x.trim()).filter(Boolean),
      figureIdea: s.figureIdea?.trim() || null,
    });
  }

  const usedExams = new Set<string>();
  const sections: ChapterPlan['sections'] = [];
  for (const sec of content) {
    const entry = mapped.get(sec.id);
    if (!entry) continue;
    let examId = resolveId(entry.examExample, questionIds);
    if (examId) {
      const q = byQuestionId.get(examId)!;
      const matchesTopic = !sec.topicIds.length || q.topicIds.some((tid) => sec.topicIds.includes(tid));
      if (!matchesTopic || usedExams.has(examId)) examId = null;
      else usedExams.add(examId);
    }
    sections.push({ ...entry, examExample: examId });
  }
  return {
    thread: raw.thread?.trim() || null,
    notation,
    sections,
  };
}

const MAX_PLAN_QUESTIONS = 36;
const MIN_PER_SECTION = 4;

/**
 * Picks up to `max` exam questions for the teaching planner: questions with a stored solution come first, and each
 * content section gets represented on its own topics before remaining slots are filled.
 */
function selectPlanQuestions(questions: ExamQuestionRef[], sections: OutlineSection[], max = MAX_PLAN_QUESTIONS): ExamQuestionRef[] {
  const ordered = [
    ...questions.filter((q) => q.solution.trim().length > 0),
    ...questions.filter((q) => !q.solution.trim()),
  ];
  const picked: ExamQuestionRef[] = [];
  const seen = new Set<string>();
  const add = (q: ExamQuestionRef) => {
    if (seen.has(q.id) || picked.length >= max) return false;
    seen.add(q.id);
    picked.push(q);
    return true;
  };
  for (const s of sections) {
    if (!s.topicIds.length) continue;
    const topics = new Set(s.topicIds);
    let n = 0;
    for (const q of ordered) {
      if (n >= MIN_PER_SECTION) break;
      if (q.topicIds.some((id) => topics.has(id)) && add(q)) n++;
    }
  }
  for (const q of ordered) add(q);
  return picked;
}

/** Recorded summary of a drafted section, or undefined if not yet drafted. */
function draftedSummary(ctx: AppContext, projectId: string, nodeId: string): string | undefined {
  const done = ctx.db.get<{ result: string }>(
    `SELECT result FROM tasks WHERE project_id = ? AND kind = 'section.draft' AND state = 'succeeded' AND json_extract(input, '$.nodeId') = ? ORDER BY finished_at DESC LIMIT 1`,
    projectId, nodeId);
  return done ? json<{ summary?: string }>(done.result, {}).summary : undefined;
}

/**
 * One planner call per chapter before its content sections are drafted. Stores the teaching plan in `chapter_plans`.
 * Reuses a stored plan unless `input.force` is set. On a model/quota/input failure (anything except abort), skips
 * cleanly so drafting goes on without a teaching plan.
 */
export async function chapterPlan(ctx: AppContext, t: TaskContext) {
  const { projectId } = t.task;
  const chapterId = t.task.input.chapterId as string;
  const project = loadProject(ctx, projectId);
  const outline = loadOutline(ctx, projectId);
  const chapterIndex = outline?.outline.chapters.findIndex((c) => c.id === chapterId) ?? -1;
  if (!outline || chapterIndex < 0) return { chapterId, skipped: 'chapter not in the approved outline' };
  const chapter = outline.outline.chapters[chapterIndex];
  const content = chapter.sections.filter((s) => s.role !== 'exam-guide');
  if (!content.length) return { chapterId, skipped: 'no content sections' };

  // A stored plan is reused, so a section written again later follows the same plan. When the chapter's sections changed
  // since (one added, removed or moved away), the plan no longer fits and the chapter is planned again.
  const existing = loadChapterPlan(ctx, projectId, chapterId);
  const planned = new Set(existing?.plan.sections.map((s) => s.sectionId));
  if (existing && !t.task.input.force && planned.size === content.length && content.every((s) => planned.has(s.id))) {
    return { chapterId, reused: true, sections: existing.plan.sections.length };
  }

  const allTopics = loadTopics(ctx, projectId);
  const topicById = new Map(allTopics.map((tp) => [tp.id, tp]));
  const sessions = examSessionTotal(ctx, projectId);
  const chTopicIds = chapterTopicIds(chapter);
  const chTopics = allTopics.filter((tp) => chTopicIds.has(tp.id));
  const program = readyProgram(ctx, projectId);
  const stats = chapterExamStats(ctx, projectId, chapter);
  const pickedQuestions = selectPlanQuestions(stats.questions, content);

  const sectionsText = content.map((s, i) => {
    const tNames = s.topicIds.map((id) => topicById.get(id)?.name).filter(Boolean).join(', ') || '-';
    const subs = s.subsections.map((ss) => `${ss.title}${ss.objectives.length ? ` (${ss.objectives.join('; ')})` : ''}`).join(' | ');
    const pItems = program
      ? s.programItems.map((k) => program.items.find((it) => it.key === k)).filter((it): it is NonNullable<typeof it> => !!it)
      : [];
    const progLine = pItems.length ? `\n   program items:\n${programItemsText(pItems, 300).split('\n').map((l) => `     - ${l}`).join('\n')}` : '';
    return `${i + 1}. [${s.id}] ${s.title} (depth: ${s.depth})
   objectives: ${s.objectives.join('; ') || '-'}
   topics: ${tNames}${subs ? `\n   subsections: ${subs}` : ''}${progLine}`;
  }).join('\n');

  const topicsText = chTopics.map((tp) =>
    `- ${tp.name}: ${tp.examSessions ? `asked ${frequencyWord(examFrequency(tp.examSessions, sessions), 'en')} at the exam` : 'not asked at the exam'}${tp.priority === 'high' ? ' (high priority)' : ''}`
  ).join('\n');

  const questionsText = truncate(pickedQuestions.map((q) => {
    const tNames = q.topicIds.map((id) => topicById.get(id)?.name).filter(Boolean).join(', ') || '-';
    const stmt = truncate(q.statement.replace(/\s+/g, ' ').trim(), 500);
    const sol = q.solution.trim() ? truncate(q.solution.replace(/\s+/g, ' ').trim(), 700) : '(no stored solution)';
    return `[${q.id}] ${examLabel(q.examGroup)} | ${q.examDate ?? '-'} | n. ${q.number ?? '?'} | ${q.difficulty} | topics: ${tNames}
  Statement: ${stmt}
  Stored solution: ${sol}`;
  }).join('\n\n'), 36_000);

  const earlierChapters = truncate(outline.outline.chapters.slice(0, chapterIndex).map((c, idx) => {
    const secLines = c.sections
      .filter((s) => s.role !== 'exam-guide')
      .map((s) => `  - ${s.title}: ${draftedSummary(ctx, projectId, s.id) ?? (s.objectives.join('; ') || '-')}`)
      .join('\n');
    return `Chapter ${idx + 1}: ${c.title}\n${secLines}`;
  }).join('\n\n'), 16_000);

  t.progress(`Planning teaching for "${chapter.title}"`);
  try {
    const { data, route } = await runRole(ctx, {
      role: 'planner',
      ...chapterPlanPrompt({
        language: project.language,
        bookTitle: project.title,
        subject: project.subject,
        audience: project.audience,
        notation: outline.outline.notation,
        examSymbols: examSymbols(ctx, projectId, [...chTopicIds]),
        chapterTitle: chapter.title,
        chapterObjectives: chapter.objectives,
        chapterPrerequisites: chapter.prerequisites,
        sections: sectionsText,
        topics: topicsText,
        examQuestions: questionsText,
        earlierChapters,
        exam: program?.examFormat,
        figures: project.options.figures,
      }),
      schema: chapterPlanSchema,
      projectId, runId: t.task.runId, taskId: t.task.id, signal: t.signal,
    });
    t.setProvider(route.provider);
    const plan = normalizeChapterPlan(data, chapter, stats.questions);
    saveChapterPlan(ctx, projectId, chapterId, outline.revId, plan, route.model);
    return {
      chapterId,
      sections: plan.sections.length,
      examExamples: plan.sections.filter((s) => s.examExample).length,
      model: route.model,
    };
  } catch (err) {
    if (!(err instanceof TaskError) || t.signal.aborted) throw err;
    return { chapterId, skipped: err.message };
  }
}
