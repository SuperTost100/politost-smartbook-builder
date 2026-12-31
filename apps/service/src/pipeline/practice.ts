// Practice: authentic exam questions cleaned from page transcriptions, generated exercises to topic targets,
// and an independent check of every solution.
import { changedWords, formatModelText, formatterHandles, lintQuestionText, stripDifficultyDecoration } from '@smartbuilder/content';
import { subjectProfileOf, type Question, type SubjectProfile } from '@smartbuilder/domain';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { json, newId, now } from '../db/db.ts';
import { transcribePage } from '../evidence/index.ts';
import { searchPages } from '../extract/index.ts';
import { runRole } from '../llm/index.ts';
import { TaskError, type TaskContext, type TaskSpec } from '../queue/queue.ts';
import { comparePrompt, compareSchema, consistencyRecheckPrompt, consistencyRecheckSchema, type ConsistencyRecheck, reconcilePrompt, reconcileSchema, type MismatchCause, type ReconcileAnswer, solvePrompt, solveSchema, stepAuditPrompt, stepAuditSchema, authenticExtractPrompt, examReadParser, exercisesPrompt, formatRules, generatedQuestionsSchema, parseQuestionText, questionTextAnswerRule, sessionExtractPrompt, verifyItemsSchema, verifyPrompt, verifySchema, type CheckedItem, type ProblemKind } from './prompts.ts';
import { bookFormulaKeys } from './draft.ts';
import { isFormatIssue, settleQuestionFormatting } from './formatting.ts';
import { compareValues, mismatchMessage, parseQuantity, printedValues, roundsOutput, readMismatches, recomputeFinalValues, runConsistency, type Comparison, type ConsistencyCheck, type NumericCheck, type StatedValue } from './numeric.ts';
import { runPython, type PythonResult } from './python.ts';
import { issuesChanged, stillOpen } from '../repo/issues.ts';
import { withdrawChanges } from '../repo/changeTracking.ts';
import { getQuestion, questionsChanged, recordQuestionRevision, type QuestionText } from '../repo/questions.ts';
import { questionPages } from '../repo/questionViews.ts';
import { placeholders } from '../repo/util.ts';
import { COUNTED_QUESTION_SQL, loadOutline, loadProject, loadTopics, truncate } from './util.ts';

/** Authentic exam questions included per chapter, most recent sessions first. */
const AUTHENTIC_PER_CHAPTER = 8;
/** Items from uploaded exercise collections shown to the writer of a chapter's exercises. They are never put in the book. */
const COLLECTION_EXAMPLES = 6;
/**
 * One extraction call reads a whole exam session when the pages of its exercises (each question's own window of
 * MAX_PAGES_PER_QUESTION) add up to at most this many pages and this many characters of transcript. A longer session is read
 * exercise by exercise, as before. The longest session in the Analisi, Fisica and Chimica books spans 6 pages by this count.
 */
export const MAX_SESSION_PAGES = 12;
const MAX_SESSION_CHARS = 60_000;
/** Pages of the exercise collections the full-text search returns when looking for examples for one chapter. */
const COLLECTION_SEARCH_PAGES = 100;

const ruleOf = (category: string) => category.replace(/^compile:/, '');

/** The text of a question as it is stored: model-written, so formatted. */
const layout = (text: string) => formatModelText(text, { kind: 'question' });

/** Why a formatting repair of question text must not replace the original: it changed a word or a number, in the first part that did. Null when it may. */
function wordsChanged(before: QuestionText, after: QuestionText): string | null {
  for (const part of ['statement', 'hint', 'solution'] as const) {
    const why = changedWords(before[part], after[part]);
    if (why) return `${part}: ${why}`;
  }
  return null;
}
/** Lint rules whose fix is about words (a leaked comment, a placeholder, a figure in an exercise, difficulty marks, drifted language, a reference to a formula the book lacks, a stray digit or letter, a list that lost an item). Every other rule is formatting. */
const WORD_RULES = new Set(['meta-leak', 'placeholder', 'exercise-fence', 'difficulty-decoration', 'language-drift', 'formula-ref-unknown', 'stray-digit-wrap', 'foreign-script', 'list-start', 'decimal-comma']);

/**
 * One formatting repair for question text that would not render or reads broken (unbalanced $, LaTeX KaTeX rejects,
 * a colon leading nowhere): the editor fixes only the listed problems, and its text is kept when it has fewer of them.
 */
async function repairQuestionFormat(ctx: AppContext, t: TaskContext, projectId: string, language: string, text: QuestionText): Promise<QuestionText> {
  const problems = (x: QuestionText) => (['statement', 'hint', 'solution'] as const).flatMap((part) =>
    lintQuestionText(layout(x[part]), { file: part, language, skipRules: ['formula-ref-unknown'] })
      .filter((f) => f.severity !== 'minor' && !formatterHandles(f.rule, f.severity, 'question'))
      .map((f) => `[${part}] ${f.rule}: ${f.message}${f.quote ? ` — "${truncate(f.quote, 160)}"` : ''}`));
  const found = problems(text);
  if (!found.length) return text;
  t.progress(`Fixing ${found.length} formatting problem${found.length > 1 ? 's' : ''} in a question`);
  try {
    const { data } = await runRole(ctx, {
      role: 'editor',
      system: `You fix formatting problems in a university exercise written in ${language === 'it' ? 'Italian' : language} without changing its wording, numbers or results.\n\n${formatRules(language, 'exercise')}`,
      prompt: `PROBLEMS:\n${found.join('\n')}\n\nSTATEMENT:\n${text.statement}\n\nHINT:\n${text.hint}\n\nSOLUTION:\n${text.solution}\n\nChange only what the problems require and keep an empty hint empty.\n\n${questionTextAnswerRule}`,
      parse: parseQuestionText, projectId, runId: t.task.runId, taskId: t.task.id, signal: t.signal,
    });
    const next = { ...data, hint: text.hint ? data.hint : '' };
    const why = wordsChanged(text, next);
    if (why) t.progress(`A formatting repair was not applied: ${why}`);
    else if (problems(data).length < found.length) return next;
  } catch (err) {
    if (err instanceof TaskError && err.kind !== 'input') throw err;
  }
  return text;
}

export function rowToQuestion(r: Record<string, unknown>): Question {
  return {
    id: r.id as string, projectId: r.project_id as string, kind: r.kind as Question['kind'], origin: r.origin as Question['origin'],
    resourceId: (r.resource_id as string) ?? null, pageFrom: (r.page_from as number) ?? null, pageTo: (r.page_to as number) ?? null,
    examGroup: (r.exam_group as string) ?? null, examDate: (r.exam_date as string) ?? null, number: (r.number as string) ?? null,
    statement: r.statement as string, hint: r.hint as string, solution: r.solution as string, difficulty: r.difficulty as Question['difficulty'],
    topicIds: json(r.topic_ids, []), chapterId: (r.chapter_id as string) ?? null, status: r.status as Question['status'], checks: json(r.checks, []),
    rev: Number(r.rev), createdAt: r.created_at as string, updatedAt: r.updated_at as string,
  };
}

/** Plans the chapter's practice: assigns authentic exam questions and enqueues import, generation and verification tasks. */
export async function chapterPractice(ctx: AppContext, t: TaskContext) {
  const { projectId } = t.task;
  const chapterId = t.task.input.chapterId as string;
  const outline = loadOutline(ctx, projectId);
  const chapter = outline?.outline.chapters.find((c) => c.id === chapterId);
  if (!chapter) return { skipped: true };
  const project = loadProject(ctx, projectId);
  const topicIds = new Set(chapter.sections.flatMap((s) => s.topicIds));
  const all = ctx.db.all(`SELECT * FROM questions WHERE project_id = ?`, projectId).map(rowToQuestion);
  // Candidates come only from sources that are still included and can hold questions.
  const counted = new Set(ctx.db.all<{ id: string }>(`SELECT id FROM questions WHERE project_id = ? AND ${COUNTED_QUESTION_SQL}`, projectId).map((r) => r.id));

  // Authentic exam questions whose main topic belongs to this chapter. One the chapter already holds from a source excluded
  // since is left out too: reading it again would ask the vision model for a page of that source, which is refused.
  let authentic = all.filter((q) => q.kind === 'exam' && q.origin === 'authentic' && q.chapterId === chapterId && counted.has(q.id));
  if (!authentic.length) {
    const candidates = all
      .filter((q) => counted.has(q.id))
      .filter((q) => q.kind === 'exam' && q.origin === 'authentic' && !q.chapterId && q.topicIds[0] && topicIds.has(q.topicIds[0]))
      .sort((a, b) => (b.examDate ?? '').localeCompare(a.examDate ?? ''));
    authentic = candidates.slice(0, AUTHENTIC_PER_CHAPTER);
    ctx.db.tx(() => { for (const q of authentic) ctx.db.run('UPDATE questions SET chapter_id = ?, updated_at = ? WHERE id = ?', chapterId, now(), q.id); });
    questionsChanged(ctx, projectId, authentic.map((q) => q.id));
  }

  const specs: TaskSpec[] = [];
  // Text the author typed or corrected is verified as it is: it is never read from the source pages again.
  const editedIds = new Set(ctx.db.all<{ id: string }>(`SELECT id FROM questions WHERE project_id = ? AND edited_at IS NOT NULL`, projectId).map((r) => r.id));
  const imported = authentic.filter((q) => !editedIds.has(q.id));
  // A session with two or more questions still to read is read in one call, by a task of its own that the imports wait for.
  const sessionTasks = new Map<string, boolean>();
  const sessionKeyOf = new Map<string, string>();
  for (const q of imported) {
    if (q.resourceId === null || q.pageFrom === null) continue;
    const key = sessionImportKey(q.resourceId, q.examGroup);
    if (!sessionTasks.has(key)) {
      // A session task another chapter already made in this run holds the reading of every question it listed, so wait for it too.
      const several = questionsToRead(ctx, q.resourceId, q.examGroup).length >= 2 || !!ctx.db.get('SELECT 1 FROM tasks WHERE run_id = ? AND key = ?', t.task.runId, key);
      sessionTasks.set(key, several);
      if (several) specs.push({ kind: 'question.session', key, label: `Read exam session ${q.examGroup ?? ''}`.trim(), input: { resourceId: q.resourceId, examGroup: q.examGroup }, pool: 'vision' });
    }
    if (sessionTasks.get(key)) sessionKeyOf.set(q.id, key);
  }
  for (const q of authentic) {
    const label = `${q.examGroup ?? 'exam question'} n. ${q.number ?? ''}`.trim();
    if (!editedIds.has(q.id)) specs.push({ kind: 'question.import', key: `import:${q.id}`, label: `Read exam question ${q.examGroup ?? ''} n. ${q.number ?? ''}`.trim(), input: { questionId: q.id }, pool: 'vision', deps: sessionKeyOf.has(q.id) ? [sessionKeyOf.get(q.id)!] : [] });
    specs.push({ kind: 'question.verify', key: `verify:${q.id}`, label: `Check solution of ${label}`, input: { questionId: q.id }, deps: editedIds.has(q.id) ? [] : [`import:${q.id}`], pool: 'checker' });
  }
  const imports = imported.map((q) => `import:${q.id}`);
  specs.push({ kind: 'practice.generate', key: `generate:${chapterId}:exercise`, label: `Write exercises for "${chapter.title}"`, input: { chapterId, kind: 'exercise' }, pool: 'exercises', deps: imports });
  // Without observed exams for this chapter, add labeled exam-style practice.
  if (authentic.length === 0) specs.push({ kind: 'practice.generate', key: `generate:${chapterId}:exam`, label: `Write exam-style practice for "${chapter.title}"`, input: { chapterId, kind: 'exam' }, pool: 'exercises', deps: imports });
  t.enqueue(specs);
  t.progress(`${authentic.length} exam questions from past sessions; exercises to write next`);
  return { authentic: authentic.length, language: project.language };
}

/** What one import reads for a question: its cleaned statement and official solution, or that it is not readable. */
type ImportRead = { statement: string; solution: string; readable: boolean };

/** The key of the task that reads a whole session. Questions of one source file with the same session name share it. */
export const sessionImportKey = (resourceId: string, examGroup: string | null) => `import-session:${resourceId}:${examGroup ?? ''}`;

/** The questions of a session that an import would still read: not edited by the author, not read from the pages yet, with a page range. */
function questionsToRead(ctx: AppContext, resourceId: string, examGroup: string | null): Question[] {
  return ctx.db.all(`SELECT * FROM questions WHERE resource_id = ? AND exam_group IS ? AND kind = 'exam' AND edited_at IS NULL AND page_from IS NOT NULL ORDER BY rowid`, resourceId, examGroup)
    .filter((r) => !(r.imported_at && String(r.solution).trim())).map(rowToQuestion);
}

/** The questions a "Read again with AI" task lists, exercises too and read before or not, less the ones the author edited since. */
function questionsAskedAgain(ctx: AppContext, ids: string[]): Question[] {
  return ctx.db.all(`SELECT * FROM questions WHERE id IN (${placeholders(ids.length)}) AND edited_at IS NULL AND page_from IS NOT NULL ORDER BY rowid`, ...ids).map(rowToQuestion);
}

const wordsOf = (s: string) => new Set(s.normalize('NFKC').toLowerCase().match(/\p{L}{3,}/gu) ?? []);

/**
 * Whether the text layer wrote digits for some letters of `word` in `text` ("circui7o" for "circuito").
 * shortcut: a letter read as another letter doesn't count, because "derivata" and "derivate" differ in the same way. Such a
 * question is left to the author. Upgrade when a real file has one.
 */
const misread = (word: string, text: string[]) => text.some((t) => t.length === word.length && /\p{L}/u.test(t) && [...t].every((c, i) => c === word[i] || /\d/.test(c)));

/**
 * Whether a reading holds the text of another exercise: nearly all the words of one of `others` that `own`, the statement the
 * split stored for this question, does not have. It is true for a swapped exercise and for a whole paper put under one number.
 * When nearly all those words are in `own` with digits for letters, the two are one exercise printed in two papers.
 * shortcut: exercises that differ in less than 40% of their words, or in fewer than 4, are not told apart, nor is a swap with
 * an exercise that is not stored, so their only guard is the prompt. A right reading is refused when it repeats text the split
 * stored with a neighbour (a shared preamble, a part b stored on its own). Upgrade when a real file has one of these.
 */
export function holdsAnotherExercise(read: string, own: string, others: string[]): boolean {
  const ownWords = wordsOf(own);
  if (ownWords.size < 4) return false;
  const readWords = wordsOf(read);
  const ownText = own.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return others.some((o) => {
    const all = wordsOf(o);
    const foreign = [...all].filter((w) => !ownWords.has(w));
    if (foreign.filter((w) => misread(w, ownText)).length >= 0.8 * foreign.length) return false;
    return foreign.length >= Math.max(4, all.size * 0.4) && foreign.filter((w) => readWords.has(w)).length >= 0.8 * foreign.length;
  });
}

/** `examReadParser` for these questions, which also sends back a reading that holds another exercise of the same pages. `swapped` counts how many answers in a row did, up to the last one. */
function readingParser(ctx: AppContext, questions: Question[]) {
  const parse = examReadParser(questions.map((q) => (q.number ?? '').trim()));
  const pages = new Set(questions.flatMap(questionPages));
  const onPages = ctx.db.all(`SELECT * FROM questions WHERE resource_id = ? AND origin <> 'generated' AND page_from IS NOT NULL`, questions[0]!.resourceId)
    .map(rowToQuestion).filter((q) => questionPages(q).some((p) => pages.has(p)));
  const state = { swapped: 0 };
  return {
    state,
    parse: (text: string): ReturnType<typeof parse> => {
      const read = parse(text);
      if (!read.ok) { state.swapped = 0; return read; }
      const i = questions.findIndex((q, k) => holdsAnotherExercise(read.data.exercises[k]!.statement, q.statement, onPages.filter((o) => o.id !== q.id).map((o) => o.statement)));
      if (i < 0) { state.swapped = 0; return read; }
      state.swapped++;
      return { ok: false, problem: `Exercise ${questions[i]!.number} holds the text of another exercise of these pages. Copy only the exercise that starts with: "${truncate(questions[i]!.statement.replace(/\s+/g, ' ').trim(), 300)}".` };
    },
  };
}

const pageText = (p: { label: string; transcript: string | null; text: string }) => `--- page ${p.label} ---\n${p.transcript ?? p.text}`;

/**
 * Reads every question of a session that still needs reading in one call, so the pages are sent once and the fixed cost of a
 * call is paid once. The answer is used only when it lists exactly the questions' numbers: none missing, none invented, none
 * twice. In every other case (a session too long for one call, an answer that does not match, a model that cannot give a valid
 * one) the result says `fallback` and each question's import reads its own pages, as it did before. Errors that a retry can
 * cure (a limit, a login, a timeout) are thrown, so the queue retries this task like any other, except a temporary error on its last attempt, which also falls back.
 */
/**
 * Whether a failed session read hands over to the single reads: on its last attempt, for a temporary TaskError and for an error
 * that is not a TaskError (a page that would not render), which the queue retries the same way. A cancelled task does not, and
 * neither does an error that waits for the author or for a quota reset.
 */
export const sessionGivesWay = (err: unknown, o: { aborted: boolean; lastAttempt: boolean }): boolean =>
  o.lastAttempt && !o.aborted && (!(err instanceof TaskError) || err.kind === 'temporary');

export async function sessionImport(ctx: AppContext, t: TaskContext) {
  const resourceId = t.task.input.resourceId as string;
  const examGroup = (t.task.input.examGroup as string | null) ?? null;
  const questions = t.task.input.again ? questionsAskedAgain(ctx, t.task.input.questionIds as string[]) : questionsToRead(ctx, resourceId, examGroup);
  if (questions.length < 2) return { fallback: 'fewer than two questions to read' };
  const numbers = questions.map((q) => (q.number ?? '').trim());
  if (numbers.some((n) => !n) || new Set(numbers.map((n) => n.toLowerCase())).size !== numbers.length) return { fallback: 'the questions of the session have no distinct numbers' };
  const pageIdx = [...new Set(questions.flatMap(questionPages))].sort((a, b) => a - b);
  if (pageIdx.length > MAX_SESSION_PAGES) return { fallback: `the session spans ${pageIdx.length} pages, more than ${MAX_SESSION_PAGES}` };
  try {
    const pages: string[] = [];
    for (const idx of pageIdx) pages.push(pageText(await transcribePage(ctx, resourceId, idx, { signal: t.signal, runId: t.task.runId, taskId: t.task.id })));
    const text = pages.join('\n\n');
    if (text.length > MAX_SESSION_CHARS) return { fallback: `the pages hold ${text.length} characters, more than ${MAX_SESSION_CHARS}` };
    t.progress(`Reading ${questions.length} exercises of ${examGroup ?? 'the session'} together`);
    const project = loadProject(ctx, t.task.projectId);
    // The parser accepts only an answer that has every listed number once and no other, in the listed order, each with its own text.
    const { data, route } = await runRole(ctx, {
      role: 'bulk', ...sessionExtractPrompt({ language: project.language, examGroup: examGroup ?? '', exercises: questions.map((q, i) => ({ number: numbers[i]!, statement: q.statement, solutionText: truncate(q.solution, 4000) })), pages: text }),
      parse: readingParser(ctx, questions).parse, projectId: t.task.projectId, runId: t.task.runId, taskId: t.task.id, signal: t.signal,
    });
    return { exercises: questions.length, model: route.model, extracted: Object.fromEntries(questions.map((q, i) => { const e = data.exercises[i]!; return [q.id, { statement: e.statement, solution: e.solution, readable: e.readable }]; })) };
  } catch (err) {
    if (err instanceof TaskError && err.kind === 'input') return { fallback: err.message };
    // The imports wait for this task, so a task that failed for good would fail the chapter. On the last attempt an error a retry could have cured gives way to their own reads.
    const lastAttempt = t.task.attempts >= (ctx.db.get<{ max_attempts: number }>('SELECT max_attempts FROM tasks WHERE id = ?', t.task.id)?.max_attempts ?? 1);
    if (sessionGivesWay(err, { aborted: t.signal.aborted, lastAttempt })) return { fallback: err instanceof Error ? err.message : String(err) };
    throw err;
  }
}

/** The session task's reading of this question and the model that read it, when the question waited for one and it gave a usable answer. */
function sessionRead(t: TaskContext, q: Question): { read: ImportRead; model: string | null } | null {
  // An import waits for one session task at most, and nothing else it waits for has this key.
  const result = Object.entries(t.deps).find(([key]) => key.startsWith('import-session:'))?.[1] as { extracted?: Record<string, ImportRead>; model?: string } | null | undefined;
  const read = result?.extracted?.[q.id];
  return read ? { read, model: result?.model ?? null } : null;
}

/**
 * Clean statement and official solution from vision transcripts of the question's pages: from its session's single reading, or else one call of its own.
 * With `again` in the input the author asked to read a question that was read before, or whose text looks garbled. The result is
 * marked as a change by the AI. A solution the pages do not hold is written only when the question has none, and a page that
 * cannot be read leaves the question as it is, in the book.
 */
export async function questionImport(ctx: AppContext, t: TaskContext) {
  const q = ctx.db.get('SELECT * FROM questions WHERE id = ?', t.task.input.questionId as string);
  if (!q) return { skipped: true };
  const question = rowToQuestion(q);
  // The author's own text is never replaced by a re-read of the source pages.
  if (q.edited_at) return { skipped: 'edited by the author' };
  const again = t.task.input.again === true;
  // Already read from the pages (the marker survives later edits and check changes).
  if (!again && q.imported_at && question.solution.trim()) return { reused: true };
  if (question.resourceId === null || question.pageFrom === null) return { skipped: 'no page range' };
  // Every update below applies only if the author has not edited the question since this read.
  const rev = question.rev;
  const project = loadProject(ctx, question.projectId);
  const session = sessionRead(t, question);
  let data = session?.read ?? null;
  const models: string[] = session?.model ? [session.model] : [];
  let swapped = false;
  if (!data) {
    const pages: string[] = [];
    for (const idx of questionPages(question)) pages.push(pageText(await transcribePage(ctx, question.resourceId, idx, { signal: t.signal, runId: t.task.runId, taskId: t.task.id })));
    const solutionPages = question.solution ? `(text layer, math may be garbled)\n${truncate(question.solution, 6000)}` : '(same pages)';
    const { parse, state } = readingParser(ctx, [question]);
    const read = await runRole(ctx, {
      role: 'bulk', ...authenticExtractPrompt({ language: project.language, examGroup: question.examGroup ?? '', number: question.number ?? '', statement: question.statement, statementPages: pages.join('\n\n'), solutionPages }),
      parse, projectId: question.projectId, runId: t.task.runId, taskId: t.task.id, signal: t.signal,
    }).catch((err: unknown) => {
      // The model gave another exercise twice. Its text must not take this question's place, and the chapter can go on without it.
      // After one such answer the error is the provider's, in the turn that asked for a correction.
      if (state.swapped > 1 && err instanceof TaskError && err.kind === 'input') return null;
      throw err;
    });
    swapped = !read;
    data = read ? read.data.exercises[0]! : { statement: '', solution: '', readable: false };
    if (read) models.push(read.route.model);
  }
  if (!data.readable && again) {
    return { readable: false, warning: `Question ${question.number ?? ''} of ${question.examGroup ?? 'the exam'} could not be read from its pages, so its text was left as it was.` };
  }
  if (!data.readable) {
    // Out of the book until the author types it in: its raw text-layer statement is garbled.
    const changed = ctx.db.run(`UPDATE questions SET status = 'issue', chapter_id = NULL, rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ?`, now(), question.id, rev).changes;
    if (!changed) return { stale: true };
    questionsChanged(ctx, question.projectId, [question.id]);
    addIssue(ctx, question, 'major', 'unreadable', swapped ? 'The model read another exercise of the same pages in place of this exam question, so it was left out of the book.' : 'This exam question could not be read from its pages, so it was left out of the book.', 'Open the source pages, type the statement and solution in Practice, and assign it to a chapter.');
    return { readable: false };
  }
  // The old checks say nothing about a text that is read again.
  const checks = [...(again ? [] : question.checks), { method: 'lint' as const, ok: true, detail: 'imported' }];
  let solution = again && !data.solution.trim() ? question.solution : data.solution;
  if (!solution.trim()) {
    // Some sessions are published without solutions; the book needs a worked one, which verification then checks.
    t.progress('Writing the missing solution');
    const solved = await runRole(ctx, {
      role: 'exercises',
      system: `You solve a university exam exercise for a textbook in ${project.language === 'it' ? 'Italian' : project.language}, with every step and the final results clearly stated.\n\n${formatRules(project.language, 'exercise')}`,
      prompt: `EXERCISE:\n${data.statement}\n\nReturn JSON {"markdown": "<the worked solution>"}.`,
      schema: z.object({ markdown: z.string() }), projectId: question.projectId, runId: t.task.runId, taskId: t.task.id, signal: t.signal,
    });
    solution = solved.data.markdown;
    models.push(solved.route.model);
    checks.push({ method: 'lint', ok: true, detail: `No official solution; written by ${solved.route.model}` });
  }
  const fixed = await repairQuestionFormat(ctx, t, question.projectId, project.language, { statement: data.statement, hint: '', solution });
  const at = now();
  const after = { statement: layout(fixed.statement), hint: question.hint, solution: layout(fixed.solution) };
  // Read again to the same text: its checks still hold.
  if (again && after.statement === question.statement && after.solution === question.solution) {
    ctx.db.run('UPDATE questions SET imported_at = ? WHERE id = ?', at, question.id);
    return { readable: true, unchanged: true };
  }
  // A new text needs a new check, so a question read again is a draft until then.
  const status = again ? 'draft' : question.status;
  const changed = ctx.db.tx(() => {
    const n = ctx.db.run('UPDATE questions SET statement = ?, solution = ?, status = ?, checks = ?, imported_at = ?, rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ?', after.statement, after.solution, status, JSON.stringify(checks), at, at, question.id, rev).changes;
    if (n) recordQuestionRevision(ctx, question.id, question, after, { origin: 'imported', model: models.join(', ') || null, taskId: t.task.id, ...(again ? { changes: { reason: 'read-again' as const, runId: t.task.runId } } : {}) });
    return n;
  });
  if (!changed) {
    keepStaleOutput(ctx, question, data.statement, data.solution);
    return { stale: true };
  }
  questionsChanged(ctx, question.projectId, [question.id]);
  return { readable: true };
}

/** The question was edited while the model worked: keep the model's text in an issue instead of overwriting the author. */
function keepStaleOutput(ctx: AppContext, q: Question, statement: string, solution: string, hint?: string) {
  addIssue(ctx, q, 'minor', 'stale-ai-output', 'This question was edited while the AI was working, so the AI result was not applied. It is kept here.',
    `STATEMENT:\n${statement}\n${hint !== undefined ? `\nHINT:\n${hint}\n` : ''}\nSOLUTION:\n${solution}`);
}

/**
 * One stage of chapter practice: `kind` is 'exercise' or 'exam' (inputs from before the split have no kind and do both when
 * `examStyle` is set). A stage reuses the generated questions of its (chapter, kind) instead of calling the model again, and
 * always enqueues their verification (idempotent by key), so a retry rebuilds whatever downstream work is missing.
 */
export async function practiceGenerate(ctx: AppContext, t: TaskContext) {
  const kinds: ('exercise' | 'exam')[] = t.task.input.kind === 'exam' ? ['exam'] : t.task.input.kind === 'exercise' ? ['exercise'] : t.task.input.examStyle ? ['exercise', 'exam'] : ['exercise'];
  let generated = 0;
  let reused = 0;
  for (const kind of kinds) {
    const r = await generateStage(ctx, t, kind);
    if ('skipped' in r) return r;
    generated += r.generated;
    reused += r.reused;
  }
  return { generated, reused };
}

/**
 * Up to COLLECTION_EXAMPLES items of the included exercise collections on these topics, those with a known answer first.
 * Items already classified on the topics come first. For the rest, Prepare does not classify collection items: the pages of
 * the collections that best match the chapter's topic and section names (the full-text index of the pages) narrow the search,
 * and the items on those pages are ranked by how many of those words their own text contains. This costs no model call. A
 * classification would only add a topic and a difficulty, and the writer uses the items for level and style.
 */
function collectionExamples(ctx: AppContext, projectId: string, topicIds: Set<string>, query: string): string {
  const rows = ctx.db.all(`SELECT * FROM questions WHERE project_id = ? AND kind = 'exercise' AND origin = 'authentic' AND resource_id IS NOT NULL AND ${COUNTED_QUESTION_SQL} ORDER BY rowid`, projectId).map(rowToQuestion);
  const known = (q: Question) => (q.solution.trim() ? 0 : 1);
  const classified = rows.filter((q) => q.topicIds.some((id) => topicIds.has(id))).sort((a, b) => known(a) - known(b)).slice(0, COLLECTION_EXAMPLES);
  const picked = [...classified];
  if (picked.length < COLLECTION_EXAMPLES) {
    const unclassified = rows.filter((q) => !q.topicIds.length && q.pageFrom !== null);
    const resourceIds = [...new Set(unclassified.map((q) => q.resourceId!))];
    const pageRank = new Map(searchPages(ctx, projectId, query, { limit: COLLECTION_SEARCH_PAGES, resourceIds }).map((h, i) => [`${h.resourceId}:${h.idx}`, i]));
    const words = searchWords(query);
    const found = unclassified.flatMap((q) => {
      let rank = Infinity;
      for (let page = q.pageFrom!; page <= (q.pageTo ?? q.pageFrom!); page++) rank = Math.min(rank, pageRank.get(`${q.resourceId}:${page}`) ?? Infinity);
      const text = q.statement.normalize('NFKC').toLowerCase();
      const hits = words.filter((w) => text.includes(w)).length;
      return Number.isFinite(rank) && hits ? [{ q, rank, hits }] : [];
    }).sort((a, b) => known(a.q) - known(b.q) || b.hits - a.hits || a.rank - b.rank);
    picked.push(...found.slice(0, COLLECTION_EXAMPLES - picked.length).map((f) => f.q));
  }
  return picked.map((q) => `${truncate(q.statement, 800)}${q.solution.trim() ? `\n${truncate(q.solution, 300)}` : ''}`).join('\n\n');
}

/** The words of a search text that an item must contain to count as on the topic: at least 4 letters, cut by 2 when long, as the page search does. */
function searchWords(query: string): string[] {
  const words = query.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words.filter((w) => w.length >= 4).map((w) => (w.length >= 7 ? w.slice(0, -2) : w)))];
}

async function generateStage(ctx: AppContext, t: TaskContext, kind: 'exercise' | 'exam') {
  const { projectId } = t.task;
  const chapterId = t.task.input.chapterId as string;
  const outline = loadOutline(ctx, projectId);
  const chapter = outline?.outline.chapters.find((c) => c.id === chapterId);
  if (!chapter) return { skipped: true as const };
  const chapterNumber = outline!.outline.chapters.indexOf(chapter) + 1;

  let ids = t.task.input.force ? [] : ctx.db.all<{ id: string }>(`SELECT id FROM questions WHERE project_id = ? AND chapter_id = ? AND origin = 'generated' AND kind = ? ORDER BY rowid`, projectId, chapterId, kind).map((r) => r.id);
  const reused = ids.length;
  if (!ids.length) {
    const project = loadProject(ctx, projectId);
    const topics = loadTopics(ctx, projectId).filter((tp) => chapter.sections.some((s) => s.topicIds.includes(tp.id)));
    const keyOf = (id: string) => id.slice(9);
    const target = (p: string) => (p === 'high' ? project.options.exercisesPerHotTopic : project.options.exercisesPerTopic);
    const known = bookFormulaKeys(ctx, projectId).map((k) => `${k.key}: ${k.label}`).join('\n');
    const examples = ctx.db.all(`SELECT * FROM questions WHERE project_id = ? AND chapter_id = ? AND kind = 'exam' AND origin = 'authentic'`, projectId, chapterId)
      .map(rowToQuestion).slice(0, 3).map((q) => `${q.examGroup}, Esercizio ${q.number}:\n${truncate(q.statement, 1500)}`).join('\n\n');
    const searchText = [...topics.map((tp) => tp.name), ...chapter.sections.map((s) => s.title)].join(' ');
    const collection = kind === 'exercise' ? collectionExamples(ctx, projectId, new Set(topics.map((tp) => tp.id)), searchText) : '';
    const list = kind === 'exercise'
      ? topics.map((tp) => ({ key: keyOf(tp.id), name: tp.name, n: target(tp.priority) }))
      : topics.filter((tp) => tp.priority !== 'low').slice(0, 2).map((tp) => ({ key: keyOf(tp.id), name: tp.name, n: 1 }));
    const count = list.reduce((a, b) => a + b.n, 0);
    if (count) {
      const { data, route } = await runRole(ctx, {
        role: 'exercises',
        ...exercisesPrompt({ language: project.language, kind, chapterTitle: chapter.title, topics: list.map((x) => `${x.key}: ${x.name} — ${x.n}`).join('\n'), count, examples, collection, knownFormulas: known }),
        schema: generatedQuestionsSchema, projectId, runId: t.task.runId, taskId: t.task.id, signal: t.signal,
      });
      const valid = new Map(topics.map((tp) => [keyOf(tp.id), tp.id]));
      // A problem the writer itself says has no answer (E17.5 of Chimica: "the data imply 3.75 oxygen atoms") is not kept.
      const solvable = data.questions.filter((g) => g.solvable);
      if (solvable.length < data.questions.length) t.progress(`${data.questions.length - solvable.length} generated problem${data.questions.length - solvable.length > 1 ? 's' : ''} without an answer left out`);
      const written: typeof data.questions = [];
      for (const g of solvable) written.push({ ...g, ...await repairQuestionFormat(ctx, t, projectId, project.language, { statement: stripDifficultyDecoration(g.statement), hint: kind === 'exam' ? '' : g.hint, solution: g.solution }) });
      ids = ctx.db.tx(() => written.map((g) => {
        const id = newId();
        const text = { statement: layout(g.statement), hint: layout(g.hint), solution: layout(g.solution) };
        ctx.db.insert('questions', {
          id, project_id: projectId, kind, origin: 'generated', resource_id: null, page_from: null, page_to: null, exam_group: null, exam_date: null,
          number: null, ...text, difficulty: g.difficulty,
          topic_ids: g.topics.map((k) => valid.get(k)).filter(Boolean), chapter_id: chapterId, status: 'draft',
          checks: [{ method: 'lint', ok: true, detail: `final answer: ${g.finalAnswer}` }], rev: 1, created_at: now(), updated_at: now(),
        });
        recordQuestionRevision(ctx, id, null, text, { origin: 'generated', model: route.model, taskId: t.task.id });
        return id;
      }));
    }
  }
  questionsChanged(ctx, projectId, ids.slice(reused));
  // Always: enqueue is idempotent by key, so questions that lost their verification task get it back.
  t.enqueue(ids.map((id) => ({ kind: 'question.verify', key: `verify:${id}`, label: `Check generated ${kind === 'exam' ? 'exam question' : 'exercise'} (chapter ${chapterNumber})`, input: { questionId: id }, pool: 'checker' })));
  return { generated: ids.length - reused, reused };
}

/**
 * Barrier for the first-chapter gate: succeeds when every task of the chapter's practice in this run (imports, generation,
 * verification) has finished. Until then it asks the queue to try again shortly.
 */
export async function practiceDone(ctx: AppContext, t: TaskContext) {
  const chapterId = t.task.input.chapterId as string;
  // A task behind a failed or cancelled dependency, at any depth, never runs: it counts as finished, not as open.
  const rows = ctx.db.all<{ state: string; blocked: number }>(
    `WITH RECURSIVE blocked(id) AS (
       SELECT d.task_id FROM task_deps d JOIN tasks dt ON dt.id = d.dep_id WHERE dt.run_id = ? AND dt.state IN ('failed', 'cancelled')
       UNION
       SELECT d.task_id FROM task_deps d JOIN blocked b ON d.dep_id = b.id
     )
     SELECT t.state, t.id IN (SELECT id FROM blocked) AS blocked FROM tasks t WHERE t.run_id = ? AND (
       (t.kind = 'practice.generate' AND json_extract(t.input, '$.chapterId') = ?)
       OR (t.kind IN ('question.import', 'question.verify') AND json_extract(t.input, '$.questionId') IN (SELECT id FROM questions WHERE project_id = ? AND chapter_id = ?)))`,
    t.task.runId, t.task.runId, chapterId, t.task.projectId, chapterId);
  const open = rows.filter((r) => !r.blocked && !['succeeded', 'failed', 'cancelled', 'skipped'].includes(r.state)).length;
  if (open) {
    t.progress(`${open} practice task${open > 1 ? 's' : ''} still running`);
    throw new TaskError(`${open} practice tasks are still running.`, 'later');
  }
  return { tasks: rows.length, failed: rows.filter((r) => r.state === 'failed').length, blocked: rows.filter((r) => r.blocked).length };
}

/** The answer of one exercise check (`verifySchema`). */
export type VerifyAnswer = z.infer<typeof verifySchema>;

/**
 * Why the statement's data fail the check, in one message for one blocker, or null when they pass: the problem is well posed,
 * no data problem is listed, and the consistency program printed CONSISTENT. A program that crashed, timed out or printed no
 * verdict fails. No program at all passes only because the prompt allows that for a problem with no numeric data.
 */
export function dataFailure(d: Pick<VerifyAnswer, 'wellPosed' | 'wellPosedReason' | 'dataProblems'>, consistency: ConsistencyCheck | null): string | null {
  const parts: string[] = [];
  if (!d.wellPosed) parts.push(`The statement's data do not determine one answer${d.wellPosedReason.trim() ? `: ${d.wellPosedReason.trim().replace(/\.$/, '')}` : ''}.`);
  const problems = d.dataProblems.map((p) => p.trim().replace(/\.$/, '')).filter(Boolean);
  if (problems.length) parts.push(`Data problems: ${problems.join('; ')}.`);
  if (consistency?.verdict === 'inconsistent') parts.push(`The consistency check printed: ${consistency.detail}`);
  if (consistency?.verdict === 'failed') parts.push(consistency.detail);
  return parts.length ? parts.join(' ') : null;
}

/**
 * The severity of a problem the exercise check found, from its kind alone: a wrong number or unit, a requested answer never
 * stated, an impossible statement or a wrong step is major, so the question is not verified and the fix flow gets it; the rest
 * are minor notes. The model rates nothing: Sonnet rated real defects minor however the prompt asked.
 */
export function problemSeverity(kind: ProblemKind): 'major' | 'minor' {
  return kind === 'rigor' || kind === 'wording' || kind === 'other' ? 'minor' : 'major';
}

/** A problem of the exercise check. `evidence` says whether code found it (a quote missing from the solution) or only a model said so. */
/** `item` marks a problem the item table set, and `request` names its item. */
export interface CheckProblem { kind: ProblemKind; message: string; suggestion: string; evidence: 'code' | 'model'; item?: boolean; request?: string }

/** Text as the quote check compares it: without markup, spacing, braces and the variants of dashes and quote marks. */
function quoteKey(text: string): string {
  return text.normalize('NFKC')
    .replace(/\\(?:left|right|displaystyle|textstyle|[bB]igg?[lr]?)(?![a-zA-Z])/g, '')
    .replace(/\\(?:mathrm|text|textbf|mathbf|operatorname|boldsymbol)(?![a-zA-Z])/g, '')
    .replace(/\\[dt]frac(?![a-zA-Z])/g, '\\frac')
    .replace(/\\[,;:! ]/g, '').replace(/\{,\}/g, ',')
    .replace(/[−–—]/g, '-').replace(/[‘’`´]/g, "'").replace(/[«»“”]/g, '"')
    .replace(/[\s$*{}~]/g, '').toLowerCase();
}

/**
 * True when the quote occurs in the solution once markup and spacing are set aside. A quote may skip text with an ellipsis:
 * its pieces must then occur in order.
 */
export function quoteFound(quote: string, solution: string): boolean {
  const hay = quoteKey(solution);
  const pieces = quote.split(/…|\.\.\./).map(quoteKey).filter(Boolean);
  if (!pieces.length) return false;
  let from = 0;
  for (const piece of pieces) {
    const at = hay.indexOf(piece, from);
    if (at < 0) return false;
    from = at + piece.length;
  }
  return true;
}

/**
 * The problems the item table shows. An item whose answer the solution never states is answer-missing, whatever the model
 * says elsewhere: set in code when the quote is empty or not in the solution, on the model's word when the quote does not
 * state the answer in the form the item asks for. An item whose answer differs from the independent one is a wrong value.
 */
export function itemProblems(items: CheckedItem[], solution: string): CheckProblem[] {
  const out: CheckProblem[] = [];
  for (const it of items) {
    const what = `"${truncate(it.request.trim().replace(/\s+/g, ' '), 160)}"`;
    const quote = it.quote.trim();
    const answer = truncate(it.answer.trim(), 300);
    if (!quote || !quoteFound(quote, solution)) {
      // An answer never stated cannot also differ: one issue says it, with the check's answer as the suggestion.
      out.push({ kind: 'answer-missing', evidence: 'code', item: true, request: it.request, message: `The solution never states the answer to ${what}.`, suggestion: `State it explicitly${answer ? `: ${answer}` : ''}.` });
      continue;
    }
    if (!it.stated) {
      out.push({ kind: 'answer-missing', evidence: 'model', item: true, request: it.request, message: `The solution does not state the answer to ${what} in the form asked: it only says "${truncate(quote, 200)}".`, suggestion: `Write the answer out${answer ? `: ${answer}` : ''}.` });
    }
    if (!it.matches && it.stated) {
      // A quote that does not state the answer (correct addends of a total never written) cannot differ from it: its
      // answer-missing above says what is wrong. The recompute never clears it: nothing ties the item to the values it compared, and the answer may not be a number.
      out.push({ kind: 'wrong-value', evidence: 'model', item: true, request: it.request, message: `The answer to ${what} differs from the independent one: the solution says "${truncate(quote, 200)}", the check gets ${answer}.`, suggestion: 'Compare both answers and correct the solution, or accept the issue if the check is wrong.' });
    }
  }
  return out;
}

/** The words of a text that can name an item: five letters or more, accents dropped, cut to six letters (precipitato, precipitate). */
function stems(text: string): Set<string> {
  return new Set(text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/\p{L}{5,}/gu)?.map((w) => w.slice(0, 6)) ?? []);
}

/**
 * True when a missing answer the model listed is one the item table already reports: same kind, and its message uses
 * a word of that item's request that no other request uses ("La soluzione non indica esplicitamente il precipitato" and the
 * item "Indica il precipitato"). The item's problem stays, so the verdict does not change; the editor gets one problem.
 */
export function restates(p: CheckProblem, fromItems: CheckProblem[], requests: string[]): boolean {
  // Only a missing answer: a wrong value the model reports may sit in another step of the same item (the density used for
  // a volume), and its message is the only place that names it.
  if (p.item || p.kind !== 'answer-missing') return false;
  const words = stems(p.message);
  return fromItems.some((c) => {
    if (c.kind !== p.kind || !c.request) return false;
    const others = requests.filter((r) => r !== c.request).flatMap((r) => [...stems(r)]);
    return [...stems(c.request)].some((w) => !others.includes(w) && words.has(w));
  });
}

/**
 * Whether a check whose results differ needs its own "different result" blocker. It does when the recompute found a
 * mismatch (the blocker names the numbers), or when a stated answer differs from the check's. When the only difference is
 * an answer the solution never states, or does not state in the form asked, that item already has its issue.
 */
export function differentResultBlocker(resultsAgree: boolean, mismatches: Comparison[], items: CheckedItem[] | undefined, problems: CheckProblem[], solution: string): boolean {
  if (resultsAgree) return false;
  if (mismatches.length || !items?.length) return true;
  const missing = problems.some((p) => p.item && p.kind === 'answer-missing');
  const differs = items.some((i) => !i.matches && i.stated && i.quote.trim() && quoteFound(i.quote, solution));
  return !missing || differs;
}

/** A bracketed note that stands for a picture: "[figure: …]", as the page transcription writes one, or "[grafico: …]". */
const PLACEHOLDER = /\[\s*(?:figure|figura|immagine|grafico|graph|image|disegno|diagram|diagramma)\s*:[^\]\n]*\]?/gi;

/**
 * A figure placeholder in a solution is a defect found in code: the reader shows the bracketed note as text, and the answer
 * it stands for (a graph, a drawing) is never given. Six verified Analisi 1 solutions carried one after the 2026-11-20 re-check.
 */
export function placeholderProblems(solution: string): CheckProblem[] {
  return [...solution.matchAll(PLACEHOLDER)].map((m) => ({
    kind: 'answer-missing' as const, evidence: 'code' as const,
    message: `The solution has a figure placeholder instead of the answer it stands for: "${truncate(m[0].trim(), 200)}".`,
    suggestion: 'Replace it with the answer in words: for a graph, a description that names every feature a sketch would show.',
  }));
}

/**
 * The verdict of the exercise check. A question is verified only when the two solutions agree, no listed problem is major
 * (`problemSeverity`), the numeric recompute found no mismatch, and the statement's data pass (`dataFailure`). Two models that
 * agree on a problem with impossible data (Chimica E17.5: both said "no solution") do not pass.
 *
 * The Python recompute settles the numbers: a mismatch it finds is a different result whatever the model says, and when it
 * compared every stated value without a mismatch the results agree and a wrong-value problem is dropped. Fisica E5.3 (339
 * against 339,7 N) was blocked on the model's word while the recompute matched all four values. `problems` is what is left,
 * each with its severity. With an item table (`items`), its problems (`itemProblems`) join the model's.
 */
export function verifyVerdict(d: VerifyAnswer & { items?: CheckedItem[] }, numeric: NumericCheck | null, consistency: ConsistencyCheck | null, solution = '') {
  const settled = !!numeric?.complete && !numeric.mismatches.length;
  const resultsAgree = numeric?.mismatches.length ? false : settled || d.resultsAgree;
  const fromItems = d.items ? itemProblems(d.items, solution) : [];
  const requests = (d.items ?? []).map((i) => i.request);
  const listed: CheckProblem[] = [...d.problems.map((p) => ({ ...p, evidence: 'model' as const })).filter((p) => !restates(p, fromItems, requests)), ...fromItems, ...placeholderProblems(solution)];
  const problems = listed.filter((p) => !(settled && p.kind === 'wrong-value' && p.evidence === 'model' && !p.item)).map((p) => ({ ...p, severity: problemSeverity(p.kind) }));
  // The model's `agrees` covers its results and its reasoning: once the recompute settled the results, or the model named what
  // it disagrees with as problems, the kinds of those problems decide.
  const agrees = d.agrees || (settled && !d.resultsAgree) || listed.length > 0;
  const data = dataFailure(d, consistency);
  const ok = agrees && resultsAgree && !problems.some((p) => p.severity !== 'minor') && !data;
  return { ok, resultsAgree, data, problems };
}

/**
 * The final-value check and the step check as one: every mismatch of either counts, once per name. A step mismatch is dropped
 * only when the blind program confirms the stated value within its last digit (`confirmed`): the step program may then use
 * another sign convention (ω′ printed negative for a rotation the solution calls anticlockwise and positive) or label a value
 * in mol/m³ as mol/L. The results are settled when the blind program compared every final value and every stated value was
 * compared by one of the two programs.
 */
function mergeChecks(finals: NumericCheck | null, steps: NumericCheck | null, confirmed: NumericCheck | null, stated: StatedValue[], hasFinals: boolean): NumericCheck | null {
  const right = new Set((confirmed?.compared ?? []).filter((c) => !confirmed!.mismatches.some((m) => m.name === c.name)).map((c) => c.name));
  const stepsLeft = steps && { ...steps, mismatches: steps.mismatches.filter((m) => !right.has(m.name)) };
  if (!finals && !stepsLeft) return null;
  const named = (list: Comparison[]) => new Set(list.map((m) => m.name));
  const compared = named(finals?.compared ?? []);
  const wrong = named(finals?.mismatches ?? []);
  const all = [...(finals?.compared ?? []), ...(stepsLeft?.compared ?? []).filter((c) => !compared.has(c.name))];
  // Settled only when the blind program compared every final value (the step program follows the solution's own numbers,
  // so its match proves nothing about the answer) and every stated value was compared by one of the two, so a model's
  // objection to a value neither could read still stands. A listing counts by its name and value: the final 0.55 kg
  // compared does not cover an intermediate 0.50 kg under the same name.
  const covered = (v: StatedValue) => all.some((c) => c.name === v.name && c.stated === v.value.trim());
  return { compared: all, mismatches: [...(finals?.mismatches ?? []), ...(stepsLeft?.mismatches ?? []).filter((m) => !wrong.has(m.name))], complete: (hasFinals ? !!finals?.complete : true) && stated.every(covered) };
}

/** A recomputed value that differs from the solution's, and the program that printed it: the blind one or the step one. */
export type OpenMismatch = Comparison & { program: 'blind' | 'steps'; relative?: number };
/** What the reconcile step decided about one mismatch: `cleared` when a corrected program reached the solution's value. */
export interface Reconciled { name: string; program: OpenMismatch['program']; cause: MismatchCause | 'unexplained'; why: string; cleared: boolean; computed?: string; refused?: string }

/** The numbers written in a text or a program, as values: 0,337 and 0.337 alike, a minus sign dropped. */
function numbersIn(text: string): number[] {
  // 2{,}3\cdot10^{-7} and 2,3 × 10^-7 are the one number 2.3e-7, as a program writes it.
  const sci = text.replace(/\s*(?:\\cdot|\\times|×|·)\s*10\s*\^\s*\{?\s*([-+−]?\d+)\s*\}?/g, (_, e: string) => `e${e.replace('−', '-')}`);
  return [...sci.replace(/\{,\}/g, ',').replace(/(\d),(\d)/g, '$1.$2').matchAll(/(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?/g)].map((m) => Number(m[0])).filter(Number.isFinite);
}
const sameNumber = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
const powerOfTen = (x: number) => x > 0 && sameNumber(10 ** Math.round(Math.log10(x)), x);

/** The stated value's number when the program types it as a literal and the statement does not give it, or null. */
export function typedValue(code: string, stated: string, statement: string): number | null {
  const q = parseQuantity(stated);
  if (!q) return null;
  const inStatement = numbersIn(statement);
  const typed = numbersIn(code);
  return [q, ...q.alt].map((reading) => Math.abs(reading.asWritten)).find((v) => typed.some((t) => sameNumber(t, v)) && !inStatement.some((t) => sameNumber(t, v))) ?? null;
}

/**
 * Why a corrected program may not clear a mismatch, or null when it may. It may not type the value it checks (the solution's
 * wrong number would then match by construction) unless the statement gives that number, and every number it adds to the
 * program it corrects must come from the statement or the solution (a tabulated constant the solution uses), or be a power
 * of ten (a change of unit). A program that adds 3.4999 to land on the solution's 3.5 is refused.
 */
export function correctionRefused(before: string, after: string, mismatch: Comparison, texts: { statement: string; solution: string }): string | null {
  const own = typedValue(after, mismatch.stated, texts.statement);
  if (own !== null) return `the corrected program types the stated value ${own}`;
  const inStatement = numbersIn(texts.statement);
  const typed = numbersIn(after);
  const known = [...numbersIn(before), ...inStatement, ...numbersIn(texts.solution)];
  const added = typed.find((t) => !known.some((k) => sameNumber(k, t)) && !powerOfTen(t));
  return added === undefined ? null : `the corrected program adds the number ${added}, which neither text gives`;
}

/**
 * The reconcile step of the exercise check, asked only when a recomputed value differs from the solution's. In the Chimica
 * re-check of 2026-11-20, three correct exercises were blocked this way: a program printed ΔV in m³ under the label L, one
 * printed J/mol under kJ/mol, and the blind one assumed E° = 0,340 V where the solution used the tabulated 0,337 V. One call
 * names the cause of each mismatch and corrects the programs. The code decides: a mismatch is cleared only when its cause is
 * not the solution, the corrected program passes `correctionRefused`, runs, and prints the solution's value within the same
 * tolerance; every other mismatch stands as proved.
 */
export async function reconcileMismatches(
  texts: { statement: string; solution: string },
  open: OpenMismatch[],
  programs: Record<OpenMismatch['program'], { code: string; output: string; relative?: number }>,
  stated: { name: string; value: string }[],
  ask: (prompt: { system: string; prompt: string }) => Promise<{ data: ReconcileAnswer }>,
  run: (code: string, timeoutMs: number) => Promise<PythonResult> = runPython,
): Promise<Reconciled[]> {
  const used = (['blind', 'steps'] as const).filter((p) => open.some((m) => m.program === p));
  let data: ReconcileAnswer;
  try {
    ({ data } = await ask(reconcilePrompt({
    ...texts,
    programs: used.map((p) => ({ name: p, role: p === 'blind' ? 'written from the statement alone' : 'written to redo the solution step by step', code: programs[p].code, output: programs[p].output })),
    mismatches: open.map((m) => ({ name: m.name, program: m.program, computed: m.computed, stated: m.stated })),
  })));
  } catch (err) {
    // A cancelled task stops here. Any other failure leaves every mismatch as it was, as before this step existed.
    if ((err as Error)?.name === 'AbortError') throw err;
    return open.map((m) => ({ name: m.name, program: m.program, cause: 'unexplained', why: '', cleared: false, refused: `the reconcile call failed: ${truncate((err as Error)?.message ?? String(err), 200)}` }));
  }
  const outputs = new Map<string, string | null>();
  const out: Reconciled[] = [];
  for (const m of open) {
    // A name listed under both programs comes back as "x (blind)" and "x (steps)". Under its bare name it is ambiguous
    // then, and stays open.
    const twice = open.filter((o) => o.name === m.name).length > 1;
    const said = data.mismatches.find((x) => x.name.trim() === `${m.name.trim()} (${m.program})`) ?? (twice ? undefined : data.mismatches.find((x) => x.name.trim() === m.name.trim()));
    const base = { name: m.name, program: m.program, cause: said?.cause ?? 'unexplained' as const, why: said?.why.trim() ?? '', cleared: false };
    if (!said || said.cause === 'solution-wrong') { out.push(base); continue; }
    const code = data.programs.find((x) => x.program.trim() === m.program)?.code ?? '';
    if (!code.trim()) { out.push({ ...base, refused: 'no corrected program' }); continue; }
    const refused = correctionRefused(programs[m.program].code, code, m, texts);
    if (refused) { out.push({ ...base, refused }); continue; }
    if (!outputs.has(m.program)) outputs.set(m.program, await printedValues(code, run));
    const printed = outputs.get(m.program)!;
    const value = stated.filter((s) => s.name === m.name && s.value.trim() === m.stated);
    const again = printed && value.length ? compareValues(value, printed, { byName: true, rounded: roundsOutput(code), relative: m.relative ?? programs[m.program].relative }) : null;
    const cleared = !!again?.compared.length && !again.mismatches.length;
    out.push({ ...base, cleared, ...(cleared ? { computed: again!.compared[0]!.computed } : { refused: again?.mismatches.length ? `the corrected program still prints ${again.mismatches[0]!.computed}` : 'the corrected program printed no comparable value' }) });
  }
  return out;
}

/** True when the statement gives a number with a unit (2,0 L, 1,20 atm, 450 J) or heads values with one (Masse (g)), as `parseQuantity` reads units. */
export function measuredData(statement: string): boolean {
  const text = statement.replace(/\\(?:mathrm|text|operatorname)\{([^}]*)\}/g, '$1').replace(/\{,\}/g, ',').replace(/\\[,;: !]|~|\$/g, ' ');
  // A unit may also head a list of values: "Masse (g): 12, 15", "T [K]".
  if ([...text.matchAll(/[([]\s*([^\s()[\]\d]+(?:\s*\/\s*[^\s()[\]\d]+)?)\s*[)\]]/g)].some((m) => !!parseQuantity(`1 ${m[1]}`)?.unit)) return true;
  return [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*([^\s\d.,;:()]+(?:\s*\/\s*[^\s\d$.,;:()]+)?)/g)].some((m) => !!parseQuantity(`${m[1]} ${m[2]}`)?.unit);
}

/** True when the reviewer's quote adds nothing to the checker's: the same passage, or a part of it. */
function noNewWords(checker: string, reviewer: string): boolean {
  const [x, y] = [quoteKey(checker), quoteKey(reviewer)];
  return !!x && !!y && x.includes(y);
}

/**
 * The checker's item-level answer-missing problems the reviewer did not clear. The reviewer clears one only with its own
 * item for the same request, marked stated, whose quote is in the solution and adds words to the passage the checker
 * judged as not stating the answer. Measured on 2026-11-20, gpt-6.1-sol cleared a hypothesis never written (Chimica
 * d353e14e) and a graph given in one sentence (Analisi 1) on its word alone.
 */
export function unclearedMissing(problems: CheckProblem[], checkerItems: CheckedItem[], reviewerItems: CheckedItem[] | undefined, solution: string): (CheckProblem & { severity: 'major' | 'minor' })[] {
  return problems.filter((p) => p.item && p.kind === 'answer-missing' && p.request).filter((p) => {
    const key = itemKey(p.request!);
    const mine = checkerItems.find((i) => itemKey(i.request) === key);
    // The same request, or the same request split into parts that together cover nearly all of it (Chimica f3781eb8: "il
    // rapporto tra gli ioni … e il numero totale di atomi" answered as two items). "Calcola la massa" is not
    // "Calcola la massa molare": a part that covers too little, or a reworded request, leaves the finding.
    const same = (reviewerItems ?? []).filter((i) => itemKey(i.request) === key);
    const parts = (reviewerItems ?? []).filter((i) => { const k = itemKey(i.request); return !!k && k !== key && key.includes(k); });
    // Each position of the request counts once, so a part listed twice or two overlapping parts do not add up.
    const marked = new Array<boolean>(key.length).fill(false);
    for (const i of parts) { const k = itemKey(i.request); const at = key.indexOf(k); for (let j = at; j < at + k.length; j++) marked[j] = true; }
    const covered = marked.filter(Boolean).length >= 0.85 * key.length;
    const theirs = same.length === 1 ? same : parts.length >= 2 && covered ? parts : [];
    const shown = (i: CheckedItem) => i.stated && !!i.quote.trim() && quoteFound(i.quote, solution);
    const cleared = theirs.length > 0 && theirs.every(shown) && theirs.some((i) => !(mine?.quote.trim() && noNewWords(mine.quote, i.quote)));
    return !cleared;
  }).map((p) => ({ ...p, severity: problemSeverity(p.kind) }));
}

/**
 * The second look at a consistency program that printed INCONSISTENT, crashed or printed no verdict, asked only when the
 * blind solve said the data determine one answer and neither call listed a data problem. In the Analisi 2 re-check of
 * 2026-11-20, three correct series exercises were blocked this way (a sum of 7/3, an indeterminate series, a radius of 2).
 * The code decides: the failure is cleared only when the cause is the program and its correction runs and prints
 * CONSISTENT, or when the statement has no numeric data to check (the correction is then empty, as the solve prompt allows).
 * Everything else, a failed call included, keeps the first result.
 */
export async function recheckConsistency(
  statement: string,
  code: string,
  first: ConsistencyCheck,
  ask: (prompt: { system: string; prompt: string }) => Promise<{ data: ConsistencyRecheck }>,
  run: (code: string, timeoutMs: number) => Promise<PythonResult> = runPython,
): Promise<ConsistencyCheck | null> {
  let data: ConsistencyRecheck;
  try {
    ({ data } = await ask(consistencyRecheckPrompt({ statement, code, result: first.detail })));
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    return first;
  }
  if (data.cause !== 'program-wrong') return first;
  // No program is right only for a statement with no measured data (a series, a limit): one with a value and a unit keeps
  // the failure unless a corrected program shows the data consistent.
  if (!data.consistency.trim()) return measuredData(statement) ? first : null;
  const again = await runConsistency(data.consistency, run);
  return again?.verdict === 'consistent' ? { verdict: 'consistent', detail: truncate(`${again.detail} (corrected program; the first was wrong: ${data.why.trim()})`, 400) } : first;
}

/** A request as the item check matches it between the two calls: letters and digits only. */
const itemKey = (request: string) => request.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** One model call of the exercise check: the service passes `runRole`, the measurement harness a cached one. */
export type CheckCall = <T>(role: 'checker' | 'reviewer', prompt: { system: string; prompt: string }, schema: z.ZodType<T>, tag: string) => Promise<{ data: T; route: { model: string } }>;

/**
 * The exercise check in three calls of one role. The first solves the exercise from the statement alone, so it cannot read
 * the given answer charitably, and writes the Python that computes its numbers and checks the data. The second lists the
 * requested items against the given solution, with a quote of the solution for each, and every number the solution
 * computes. The third redoes every step of the solution: in the same call as the rest, Sonnet passed a wrong sign in
 * Φ(R) = −∫ GM/s² ds and a wrong term of a sequence. The numbers are settled by the Python recompute, the items by
 * `itemProblems`, and a step the audit finds false counts only when its quote is in the solution.
 */
export async function solveAndCompare(q: { statement: string; solution: string; language: string; profile?: SubjectProfile }, role: 'checker' | 'reviewer', call: CheckCall) {
  const solved = await call(role, solvePrompt({ language: q.language, statement: q.statement, profile: q.profile }), solveSchema, 'solve');
  const solve = solved.data;
  const [printed, firstConsistency] = await Promise.all([printedValues(solve.computation), runConsistency(solve.consistency)]);
  // The comparison and the step audit read the solution independently of each other, so they run together.
  const [{ data: cmp, route }, { data: audit }] = await Promise.all([
    call(role, comparePrompt({ language: q.language, statement: q.statement, solution: q.solution, answers: solve.items, printed, profile: q.profile }), compareSchema, 'compare'),
    call(role, stepAuditPrompt({ language: q.language, statement: q.statement, solution: q.solution }), stepAuditSchema, 'steps'),
  ]);
  // A consistency program that fails while both calls found the data fine gets a second look, which may correct it.
  const doubted = (firstConsistency?.verdict === 'inconsistent' || firstConsistency?.verdict === 'failed') && solve.wellPosed && !solve.dataProblems.length && !cmp.dataProblems.length;
  const consistency = doubted
    ? await recheckConsistency(q.statement, solve.consistency, firstConsistency!, (prompt) => call(role, prompt, consistencyRecheckSchema, 'consistency'))
    : firstConsistency;
  // Two recomputes: each final value against the blind program, and every stated value against the step program, which
  // follows the solution's own rounded values so that a wrong line shows and a carried rounding does not.
  const steps = await printedValues(cmp.computation);
  // A name listed again with the same value is that value restated, final when any of its listings says so. Listings of
  // one name with different values stay apart, each with its own mark.
  const same = (a: { name: string; value: string }, b: { name: string; value: string }) => a.name.trim() === b.name.trim() && a.value.trim() === b.value.trim();
  const stated = cmp.statedValues.filter((v, i, all) => all.findIndex((w) => same(w, v)) === i)
    .map((v) => ({ ...v, final: cmp.statedValues.some((w) => same(w, v) && w.final) }));
  const finals = stated.filter((v) => v.final);
  // The blind program computes without the solution's rounded intermediate values, so a final value gets 0.1 % more room;
  // the step check catches a smaller error in the line where it is made.
  const blind = { byName: true, rounded: roundsOutput(solve.computation) };
  const finalCheck = finals.length ? compareValues(finals, printed, { ...blind, relative: 1e-3 }) : null;
  // A value the step program types instead of computing (Chimica bba65124: it printed the solution's p = 6,615e-24 as a
  // literal) matches by construction, so it is compared with the blind program, which computed it from the statement.
  // Only an intermediate value printed as a literal counts: a final one is compared with the blind program anyway, and a
  // number used inside a formula is not the value printed. One the blind program cannot pair keeps its step comparison.
  const printedLines = (cmp.computation ?? '').split('\n').filter((l) => /\bprint\s*\(/.test(l)).join('\n');
  const candidates = stated.filter((v) => !v.final && typedValue(printedLines, v.value, q.statement) !== null);
  const fromBlind = candidates.length ? compareValues(candidates, printed, blind) : null;
  const typed = new Set((fromBlind?.compared ?? []).map((c) => c.name));
  const confirmed = stated.length ? compareValues(stated, printed, blind) : null;
  const computedStep = stated.filter((v) => !typed.has(v.name));
  const ownStep = computedStep.length ? compareValues(computedStep, steps, { byName: true, rounded: roundsOutput(cmp.computation) }) : null;
  const stepCheck = ownStep || fromBlind ? { compared: [...(ownStep?.compared ?? []), ...(fromBlind?.compared ?? [])], mismatches: [...(ownStep?.mismatches ?? []), ...(fromBlind?.mismatches ?? [])], complete: false } : null;
  // A mismatch left after the merge gets one reconcile call, which may show that a program measured the value differently.
  // Not when the data check fails: the question is blocked anyway, and data that do not fix one answer (Fisica 41d80bd6: which
  // end of the rod is hit) let the reconcile rewrite the blind program to the solution's choice and drop the evidence.
  const badData = dataFailure({ wellPosed: solve.wellPosed, wellPosedReason: solve.wellPosedReason, dataProblems: [...solve.dataProblems, ...cmp.dataProblems] }, consistency);
  const right = new Set((confirmed?.compared ?? []).filter((c) => !confirmed!.mismatches.some((m) => m.name === c.name)).map((c) => c.name));
  const open: OpenMismatch[] = [
    ...(finalCheck?.mismatches ?? []).map((m) => ({ ...m, program: 'blind' as const })),
    ...(stepCheck?.mismatches ?? []).filter((m) => typed.has(m.name) || !right.has(m.name)).map((m) => ({ ...m, ...(typed.has(m.name) ? { program: 'blind' as const, relative: 0 } : { program: 'steps' as const }) })),
  ];
  const reconciled = open.length && !badData
    ? await reconcileMismatches({ statement: q.statement, solution: q.solution }, open, {
      blind: { code: solve.computation ?? '', output: printed, relative: 1e-3 },
      steps: { code: cmp.computation ?? '', output: steps },
    }, stated, (prompt) => call(role, prompt, reconcileSchema, 'reconcile'))
    : [];
  const keep = (check: NumericCheck | null, program: OpenMismatch['program']) => check && { ...check, mismatches: check.mismatches.filter((m) => !reconciled.some((r) => r.cleared && r.program === (typed.has(m.name) && program === 'steps' ? 'blind' : program) && r.name === m.name)) };
  const merged = mergeChecks(keep(finalCheck, 'blind'), keep(stepCheck, 'steps'), confirmed, stated, finals.length > 0);
  // A cleared value is shown as the corrected program printed it, so a passing check never lists 0.0035 L against 3.5 L.
  const shown = (c: Comparison) => ({ ...c, computed: reconciled.find((r) => r.cleared && r.name === c.name)?.computed ?? c.computed });
  const recomputed = merged && { ...merged, compared: merged.compared.map(shown) };
  // An item the blind solve listed and the comparison left out was never checked: a doubt for the reviewer.
  const said = new Set(cmp.items.map((i) => itemKey(i.request)));
  const unmatched = solve.items.filter((i) => !said.has(itemKey(i.request)));
  // Counted by distinct requests, so an item listed twice does not stand in for one left out. Requests are often reworded
  // between the calls, so a missing one is found by text when it can be, and otherwise the last ones count as left out.
  const skipped = said.size >= solve.items.length ? [] : unmatched.length ? unmatched : solve.items.slice(said.size);
  const answer: VerifyAnswer & { items: CheckedItem[] } = {
    independentAnswer: cmp.items.map((i) => `${i.request.trim()}: ${i.answer.trim()}`).join('; '),
    resultsAgree: cmp.resultsAgree, agrees: cmp.agrees, items: cmp.items,
    // A line that does not hold is a wrong step; a quote that is not in the solution was made up and is dropped.
    problems: [...cmp.problems, ...skipped.map((i) => ({ kind: 'answer-missing' as const, message: `The check found no answer to "${truncate(i.request.trim(), 160)}" in the solution: the comparison left this item out.`, suggestion: `State it explicitly: ${truncate(i.answer.trim(), 300)}.` })), ...audit.steps.filter((x) => !x.holds && x.quote.trim() && quoteFound(x.quote, q.solution)).map((x) => ({ kind: 'wrong-method' as const, message: `"${truncate(x.quote.trim(), 200)}" does not hold: ${x.why.trim()}`, suggestion: 'Correct this line and what follows from it.' }))],
    wellPosed: solve.wellPosed, wellPosedReason: solve.wellPosedReason, dataProblems: [...solve.dataProblems, ...cmp.dataProblems],
    consistency: solve.consistency,
  };
  return { answer, recomputed, consistency, reconciled, model: route.model };
}

/**
 * The exercise check: the checker's blind solve and comparison (`solveAndCompare`), and the reviewer only when the checker
 * blocks on its word about the solution alone. Measured on 2026-11-19 (gpt-6.1-sol on 35 real defects and 6 blocked clean
 * exercises), the reviewer cleared 3 of 5 false alarms about the solution and none of 14 real defects of that kind, but 2 of
 * 3 real data defects (a ΔU equal to the tabulated ΔH, a screening constant Slater's rules contradict) and 2 of 13 that code
 * had proved. So a finding that code proved (a quote of the requested answer missing from the solution, a recomputed number
 * that differs) and a failed data check stand without a second opinion. When the reviewer is asked, in one call, its verdict
 * is the one recorded.
 */
export async function checkExercise(q: { statement: string; solution: string; language: string; profile?: SubjectProfile }, call: CheckCall, opts: { reviewer: boolean; progress?: (m: string) => void }) {
  const first = await solveAndCompare(q, 'checker', call);
  const v = verifyVerdict(first.answer, first.recomputed, first.consistency, q.solution);
  const checked = { ...v, ...first, reviewerAsked: false };
  const proved = v.problems.some((p) => p.evidence === 'code' && p.severity !== 'minor') || !!first.recomputed?.mismatches.length;
  if (v.ok || proved || v.data || !opts.reviewer) return checked;
  opts.progress?.('Asking the reviewer for a second opinion');
  const { data, route } = await call('reviewer', verifyPrompt({ ...q, items: true }), verifyItemsSchema, 'review');
  // Only its own program settles its numbers: the checker's found no mismatch in the values it listed, which on the
  // held-out set did not include a wrong term inside an expression (√13 changed to √16) that the reviewer reported.
  const recomputed = await recomputeFinalValues(data.computation, data.statedValues);
  // Its consistency program is its verdict on the data; with no program, the checker's result stands.
  const consistency = (await runConsistency(data.consistency)) ?? first.consistency;
  const second = verifyVerdict(data, recomputed, consistency, q.solution);
  // An answer the checker found not stated in the form asked stands unless the reviewer quotes other words that state it.
  const kept = unclearedMissing(v.problems, first.answer.items, data.items, q.solution)
    .filter((p) => !second.problems.some((r) => r.item && r.kind === 'answer-missing' && r.request && itemKey(r.request) === itemKey(p.request!)));
  const problems = [...second.problems, ...kept];
  const ok = second.ok && !kept.length;
  // reviewerOk and missingKept tell the measurement harness what the reviewer said and what the rule kept.
  return { ...second, ok, problems, answer: data, recomputed, consistency, reconciled: first.reconciled, model: route.model, reviewerAsked: true, missingKept: kept.length, reviewerOk: second.ok };
}

export async function questionVerify(ctx: AppContext, t: TaskContext) {
  const r = ctx.db.get('SELECT * FROM questions WHERE id = ?', t.task.input.questionId as string);
  if (!r) return { skipped: true };
  const q = rowToQuestion(r);
  if (!q.statement.trim() || !q.solution.trim()) return { skipped: 'missing statement or solution' };
  // A check of the text the import kept says nothing about the pages, and it would delete the issue that asks the author to look at them.
  // Text the author typed in since then is checked.
  if (!r.edited_at && (t.deps[`import:${q.id}`] as { readable?: boolean } | null | undefined)?.readable === false) return { skipped: 'the question could not be read from its pages' };
  // The check queued after a fix has nothing new to look at when the fix wrote no words or numbers and nobody edited the
  // question since: a skipped fix records the rev it left (the formatter may have changed the layout, which keeps the checks).
  if (Object.entries(t.deps).some(([key, r]) => key.startsWith('qfix:') && !!r && typeof r === 'object' && 'skipped' in r && (r as { rev?: number }).rev === q.rev)) return { skipped: 'the fix changed no words or numbers' };
  const project = loadProject(ctx, q.projectId);
  const call: CheckCall = async (role, prompt, schema) => runRole(ctx, { role, ...prompt, schema, projectId: q.projectId, runId: t.task.runId, taskId: t.task.id, signal: t.signal });
  const { ok, resultsAgree, data: badData, problems, answer: data, recomputed, consistency, reconciled, model } = await checkExercise(
    { statement: q.statement, solution: q.solution, language: project.language, profile: subjectProfileOf(project) }, call,
    { reviewer: ctx.settings().routes.checker.primary.model !== ctx.settings().routes.reviewer.primary.model, progress: t.progress });
  const mismatches = recomputed?.mismatches ?? [];
  const cleared = reconciled.filter((r) => r.cleared);
  // A verified question gets no issue: its minor notes stay in the check's detail.
  const notes = ok && problems.length ? ` Minor notes: ${truncate(problems.map((p) => p.message.trim()).join(' '), 1000)}` : '';
  const checks = [
    ...q.checks.filter((c) => c.method !== 'independent-solve' && c.method !== 'numeric' && c.method !== 'consistency'),
    { method: 'independent-solve' as const, ok, detail: `Independent result: ${truncate(data.independentAnswer, 400)}${notes}`, model },
    ...(recomputed ? [{ method: 'numeric' as const, ok: !mismatches.length, detail: `Recomputed in Python: ${recomputed.compared.map((c) => `${c.name} ${c.computed} (solution: ${c.stated})`).join('; ')}${cleared.length ? `. Differences explained and recomputed: ${cleared.map((r) => `${r.name} (${r.cause}: ${truncate(r.why, 200)})`).join('; ')}` : ''}` }] : []),
    { method: 'consistency' as const, ok: !badData, detail: badData ?? consistency?.detail ?? 'No numeric data to check; the statement was judged well posed.' },
  ];
  if (!ok) {
    const undone = undoFix(ctx, t, q, failureSummary(data, problems, mismatches, resultsAgree, badData));
    if (undone) return undone;
  }
  return ctx.db.tx(() => {
    // The check was made on the text as of q.rev; if the author edited since, it says nothing about the new text.
    const changed = ctx.db.run('UPDATE questions SET status = ?, checks = ?, rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ?', ok ? 'verified' : 'issue', JSON.stringify(checks), now(), q.id, q.rev).changes;
    if (!changed) return { stale: true };
    questionsChanged(ctx, q.projectId, [q.id]);
    const stale = ctx.db.all<{ id: string }>(`SELECT id FROM review_issues WHERE question_id = ? AND source = 'verification' AND status = 'open'`, q.id).map((r) => r.id);
    ctx.db.run(`DELETE FROM review_issues WHERE question_id = ? AND source = 'verification' AND status = 'open'`, q.id);
    issuesChanged(ctx, q.projectId, stale);
    if (!ok) for (const p of problems) addIssue(ctx, q, p.severity, 'solution', p.message, p.suggestion);
    // A known disagreement with the independent answer blocks export. Only a different result blocks approval; the listed
    // problems are major at most.
    if (differentResultBlocker(resultsAgree, mismatches, (data as { items?: CheckedItem[] }).items, problems, q.solution)) {
      const found = mismatches.length
        ? mismatchMessage(mismatches)
        : `The independent solution reaches a different result: ${data.independentAnswer}`;
      addIssue(ctx, q, 'blocker', 'solution', found, 'Compare both results and correct the solution, or accept the issue if the independent answer is wrong.');
    }
    // Data that are inconsistent, impossible or not shown consistent always block, whatever the solutions say.
    if (badData) {
      addIssue(ctx, q, 'blocker', 'data', badData, q.origin === 'generated'
        ? 'Correct the data of the statement so that they are consistent and determine one answer, and the solution with them. Accept the issue only if the check is wrong.'
        : 'The statement comes from a source or from the author, so the AI fix leaves it alone: check it against the source and correct it by hand, or accept the issue if the check is wrong.');
    }
    return { ok, problems: problems.length, ...(recomputed ? { recomputed: recomputed.compared.length, mismatches: mismatches.length } : {}), ...(badData ? { data: badData } : {}) };
  });
}

/** What made a check fail, in one line, for the issues an undone fix reopens. */
function failureSummary(d: VerifyAnswer, problems: ReturnType<typeof verifyVerdict>['problems'], mismatches: Comparison[], resultsAgree: boolean, badData: string | null): string {
  const parts = problems.filter((p) => p.severity !== 'minor').map((p) => p.message.trim().replace(/\.$/, ''));
  if (mismatches.length) parts.push(mismatchMessage(mismatches).replace(/\.$/, ''));
  else if (!resultsAgree) parts.push(`the independent solution reaches a different result: ${d.independentAnswer.trim().replace(/\.$/, '')}`);
  if (badData) parts.push(badData.replace(/\.$/, ''));
  return truncate(parts.length ? parts.join('; ') : 'the independent check does not agree with the solution', 800);
}

/** How an undone fix begins the resolution of the issues it reopens. `questionRevise` reads it to make the next attempt stronger. */
const UNDONE_FIX = 'The AI fix was undone because the check after it failed: ';

/** What `questionRevise` returns when it saved a rewrite: the issues it closed, the question's origin and status before, and its rev after. */
interface FixResult { revised: true; fixed: string[]; origin: Question['origin']; status: Question['status']; rev: number }

/**
 * Undoes the AI fix this check was queued after, when the check fails: the text goes back to what it was before the fix
 * (from `question_revisions`), and the issues the fix closed open again with the reason. Only the fix's own rewrite is undone:
 * when the question changed after it (any edit bumps its rev), the check was not queued after a fix, or the fix's result is
 * of an older shape, this returns null and the failed check files its issues as usual. The reopened issues wait for the
 * author, so a failed fix is never retried on its own. When the author asks for the fix again, `questionRevise` sees the
 * reason on the issues and writes the next attempt with the exercise writer's route.
 */
function undoFix(ctx: AppContext, t: TaskContext, q: Question, reason: string) {
  const fix = Object.entries(t.deps).find(([key]) => key.startsWith('qfix:'))?.[1] as Partial<FixResult> | null | undefined;
  if (!fix?.revised || !Array.isArray(fix.fixed) || typeof fix.origin !== 'string' || typeof fix.status !== 'string' || fix.rev !== q.rev) return null;
  const { fixed, origin, status } = fix;
  const rev = ctx.db.get<{ old_statement: string | null; old_hint: string | null; old_solution: string | null; statement: string; hint: string; solution: string; task_id: string }>(
    `SELECT r.* FROM question_revisions r JOIN task_deps d ON d.dep_id = r.task_id WHERE d.task_id = ? AND r.question_id = ? AND r.origin = 'revised' ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1`,
    t.task.id, q.id);
  if (!rev || rev.old_statement === null || rev.statement !== q.statement || rev.hint !== q.hint || rev.solution !== q.solution) return null;
  const before = { statement: rev.old_statement, hint: rev.old_hint ?? '', solution: rev.old_solution ?? '' };
  return ctx.db.tx(() => {
    const changed = ctx.db.run('UPDATE questions SET statement = ?, hint = ?, solution = ?, origin = ?, status = ?, rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ?',
      before.statement, before.hint, before.solution, origin, status, now(), q.id, q.rev).changes;
    if (!changed) return { stale: true };
    recordQuestionRevision(ctx, q.id, q, before, { origin: 'restored', taskId: t.task.id });
    withdrawChanges(ctx, q.id, rev.task_id);
    const reopened = fixed.length ? ctx.db.all<{ id: string }>(`SELECT id FROM review_issues WHERE status = 'fixed' AND id IN (${fixed.map(() => '?').join(',')})`, ...fixed).map((r) => r.id) : [];
    if (reopened.length) ctx.db.run(`UPDATE review_issues SET status = 'open', resolution = ? WHERE id IN (${reopened.map(() => '?').join(',')})`, `${UNDONE_FIX}${reason}`, ...reopened);
    questionsChanged(ctx, q.projectId, [q.id]);
    issuesChanged(ctx, q.projectId, reopened);
    return { ok: false, restored: true, reopened: reopened.length };
  });
}

function addIssue(ctx: AppContext, q: Question, severity: string, category: string, message: string, suggestion: string) {
  ctx.db.insert('review_issues', {
    id: newId(), project_id: q.projectId, node_id: q.chapterId, question_id: q.id, rev_id: null, source: 'verification', severity, category,
    quote: truncate(q.statement, 200), message, suggestion, status: 'open', resolution: '', created_at: now(),
  });
  ctx.events.emit('issue.created', { questionId: q.id, severity }, { projectId: q.projectId });
}

export const questionReviseSchema = z.object({
  statement: z.string(), hint: z.string(), solution: z.string(),
  // Optional so that an answer without it reads as "every problem was fixed", as before.
  problems: z.array(z.object({
    number: z.number().int().describe('the number of the problem in the list'),
    inText: z.boolean().describe('the text really has this problem; false when it is already right on that point'),
    why: z.string().describe('when inText is false, one sentence saying why the text is right; otherwise empty'),
  })).optional(),
});

/** The rules the editor of an exercise follows, beyond fixing the listed problems. */
const REVISE_RULES = `- The corrected text reads as if it had always been right: never mention the correction, the check, the problem, or the earlier value (no "the correct value is 3,5 L, not 0,0035 L").
- Some problems come from an automatic check that can be wrong (a program that printed a value in another unit, or used another tabulated constant). Before you change anything for a problem, verify it against the text. When a problem says a number differs from a recomputation, redo that calculation yourself from the statement and the constants the solution uses: if you get the solution's value, the text is right. When the text is already right on that point, change nothing for that problem, and say so in problems with inText false.
- Keep every formula reference ({{formula:@key}} or {{formula:key}}) and every ref: link as it is, unless a problem is about that reference.
- Return problems: one entry per listed problem, with its number, inText and why.`;

/**
 * The editor's prompt for one exercise and its problems. `keyList` lists the book's formula keys when a problem needs them.
 * `undone` holds the reasons an earlier rewrite for these problems was undone by the check after it.
 */
export function revisePrompt(language: string, issues: { message: string; suggestion: string }[], q: QuestionText, keyList = '', undone: string[] = []) {
  const earlier = undone.length
    ? `\n\nEARLIER ATTEMPT:\nAn earlier rewrite for these problems was discarded because the check after it failed: ${undone.join(' Also: ')}\nThe text below is the text before that rewrite. Fix the listed problems without that fault.`
    : '';
  return {
    system: `You correct a textbook exercise in ${language === 'it' ? 'Italian' : language}. Fix exactly the reported problems; keep everything else.\n\n${REVISE_RULES}\n\n${formatRules(language, 'exercise')}`,
    prompt: `PROBLEMS:\n${issues.map((i, n) => `${n + 1}. ${i.message} Suggested fix: ${i.suggestion}`).join('\n')}${keyList}${earlier}\n\nSTATEMENT:\n${q.statement}\n\nHINT:\n${q.hint}\n\nSOLUTION:\n${q.solution}\n\nReturn JSON with the corrected statement, hint and solution, and problems.`,
  };
}

/** The {{formula:…}} references of a text. */
const formulaRefs = (text: string) => text.match(/\{\{formula:[^}]*\}\}/g) ?? [];

/** Rewrites an exercise for its open issues. Authentic questions keep their statement unless an issue says it is wrong. */
export async function questionRevise(ctx: AppContext, t: TaskContext) {
  const r = ctx.db.get('SELECT * FROM questions WHERE id = ?', t.task.input.questionId as string);
  if (!r) return { skipped: true };
  let q = rowToQuestion(r);
  const ids = (t.task.input.issueIds as string[]) ?? [];
  const selected = ids.length ? ctx.db.all<{ id: string; message: string; suggestion: string; source: string; category: string; severity: string; status: string; quote: string; resolution: string }>(`SELECT id, message, suggestion, source, category, severity, status, quote, resolution FROM review_issues WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at, rowid`, ...ids) : [];
  // The issues may be gone (a relint of the chapter deletes open lint rows): with nothing left to fix the editor must not run and save its answer as a draft.
  if (ids.length && !selected.length) return { skipped: 'the requested issues are gone', rev: q.rev };
  const project = loadProject(ctx, q.projectId);
  // Formatting findings are settled by code and never listed in a prompt. A fix made of them alone makes no model call.
  const formatIssues = selected.filter((i) => isFormatIssue(i, 'question'));
  // A statement that was not generated comes from an exam paper, a collection or the author: a data issue on it stays with the author.
  const authorOnly = q.origin === 'generated' ? [] : selected.filter((i) => i.category === 'data' && !isFormatIssue(i, 'question'));
  const issues = selected.filter((i) => !isFormatIssue(i, 'question') && !authorOnly.includes(i));
  if (authorOnly.length) {
    ctx.db.tx(() => {
      const open = stillOpen(ctx, authorOnly.map((i) => i.id));
      if (open.length) ctx.db.run(`UPDATE review_issues SET resolution = ? WHERE id IN (${open.map(() => '?').join(',')})`, 'The AI fix does not change the data of a statement that was not generated: correct it by hand, or accept the issue.', ...open);
      issuesChanged(ctx, q.projectId, open);
    });
    if (!issues.length && !formatIssues.length) return { skipped: 'a data issue on this statement stays with the author', rev: q.rev };
  }
  const settled = settleQuestionFormatting(ctx, { projectId: q.projectId, questionId: q.id, language: project.language, issues: formatIssues });
  if (formatIssues.length && !issues.length) return settled.changed ? { revised: true } : { skipped: 'the formatter changed nothing', rev: q.rev };
  // The model works on the text the formatter left.
  if (settled.changed) q = getQuestion(ctx, q.id);
  // The editor cannot tell which formula keys exist, so a note about an unknown reference comes with the book's keys and labels.
  const keyList = issues.some((i) => ruleOf(i.category) === 'formula-ref-unknown')
    ? `\n\nNUMBERED FORMULAS OF THE BOOK (key: label):\n${bookFormulaKeys(ctx, q.projectId).map((k) => `${k.key}: ${k.label}`).join('\n') || '(none)'}\nFor an unknown formula reference, point {{formula:@key}} at one of these keys only when that formula states the same result. Otherwise replace the reference with plain words.`
    : '';
  // A fix the check undid failed on the editor's route once already: the next attempt is written by the route that writes
  // exercises, with the reason it was undone. The issues keep that resolution until a fix closes them, so every further
  // attempt the author asks for goes the same way.
  const undone = [...new Set(issues.filter((i) => i.resolution.startsWith(UNDONE_FIX)).map((i) => i.resolution.slice(UNDONE_FIX.length).trim()))];
  const { data, route } = await runRole(ctx, {
    role: undone.length ? 'exercises' : 'editor',
    ...revisePrompt(project.language, issues, q, keyList, undone),
    schema: questionReviseSchema, projectId: q.projectId, runId: t.task.runId, taskId: t.task.id, signal: t.signal,
  });
  // A fix of formatting findings may change line breaks, spacing and markup, never a word or a number.
  const formatting = issues.length > 0 && issues.every((i) => i.source === 'lint' && !WORD_RULES.has(ruleOf(i.category)));
  const why = formatting ? wordsChanged(q, data) : null;
  if (why) {
    // The reason goes only on issues that are still open: a decision the author made while the editor ran stays.
    ctx.db.tx(() => {
      const open = stillOpen(ctx, issues.map((i) => i.id));
      if (open.length) ctx.db.run(`UPDATE review_issues SET resolution = ? WHERE id IN (${open.map(() => '?').join(',')})`, `The AI fix was not applied: ${why}`, ...open);
      issuesChanged(ctx, q.projectId, open);
    });
    return { skipped: 'the repair changed words or numbers', rev: q.rev };
  }
  // A problem the editor found is not in the text stays open with its reason, and is never marked fixed: a check that
  // passes after the fix deletes it, one that fails files it again. When the editor changed nothing at all, nothing is
  // saved and the check queued after the fix does not run (it would see the same text), so the question keeps its issues.
  const notInText = new Map((data.problems ?? []).filter((p) => !p.inText && issues[p.number - 1]).map((p) => [issues[p.number - 1]!.id, p.why.trim()]));
  // The text that would be saved: the data of a statement that stays with the author are not changed by a fix made for the
  // other issues, also when the data issue is not in this task because another run holds it.
  const keepStatement = authorOnly.length > 0 || (q.origin !== 'generated' && !!ctx.db.get(`SELECT 1 FROM review_issues WHERE question_id = ? AND category = 'data' AND status = 'open' AND source <> 'lint'`, q.id));
  const after = { statement: keepStatement ? q.statement : layout(data.statement), hint: layout(data.hint), solution: layout(data.solution) };
  const same = after.statement === (keepStatement ? q.statement : layout(q.statement)) && after.hint === layout(q.hint) && after.solution === layout(q.solution);
  // A reference may go only when a problem names it (an unknown key the lint reported, in its message or its quote).
  const dropped = formulaRefs(`${q.statement}\n${q.hint}\n${q.solution}`).filter((r) => !`${after.statement}\n${after.hint}\n${after.solution}`.includes(r))
    .filter((r) => !issues.some((i) => `${i.message} ${i.quote}`.includes(r.replace(/^\{\{formula:@?|\}\}$/g, ''))));
  const refused = issues.length && same ? 'The AI fix changed nothing'
    : dropped.length ? `The AI fix was not applied: it removed the formula reference ${dropped[0]}, which no problem is about`
      : null;
  if (refused || (issues.length && notInText.size === issues.length)) {
    ctx.db.tx(() => {
      const open = stillOpen(ctx, issues.map((i) => i.id));
      for (const id of open) {
        const why = notInText.get(id);
        const resolution = why && (same || !refused) ? `The AI fix found the text already right on this point and changed nothing for it: ${why}` : refused ?? 'The AI fix changed nothing for this problem.';
        ctx.db.run('UPDATE review_issues SET resolution = ? WHERE id = ?', resolution, id);
      }
      issuesChanged(ctx, q.projectId, open);
    });
    // A rewrite that says every problem was already right is not applied, whatever it changed.
    return { skipped: refused ?? 'the editor found every problem already right', rev: q.rev };
  }
  // The author must be able to see that the paper's printed solution was changed, and how. The question turns "adapted" (below), which the Practice screen shows.
  const corrected = q.origin === 'authentic' && changedWords(q.solution, data.solution) !== null;
  const was = issues.flatMap((i) => readMismatches(i.message));
  const resolution = !corrected ? `Rewritten by ${route.model}`
    : was.length ? `The printed solution was corrected by ${route.model}: ${was.map((m) => `${m.name} was ${m.stated} and the numeric check gives ${m.computed}`).join(', ')}.`
      : `The printed solution was rewritten by ${route.model}.`;
  return ctx.db.tx(() => {
    // The author may have closed the issues while the editor ran. A rewrite made for issues that are all closed now is not applied over that decision.
    const open = stillOpen(ctx, issues.map((i) => i.id));
    // A rewrite is saved only for an issue it addressed that is still open: one the editor found already right does not count.
    const fixed = open.filter((id) => !notInText.has(id));
    if (issues.length && !fixed.length) return { stale: true };
    const changed = ctx.db.run('UPDATE questions SET statement = ?, hint = ?, solution = ?, origin = ?, status = ?, rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ?',
      after.statement, after.hint, after.solution, q.origin === 'authentic' ? 'adapted' : q.origin, 'draft', now(), q.id, q.rev).changes;
    if (!changed) {
      keepStaleOutput(ctx, q, data.statement, data.solution, data.hint);
      return { stale: true };
    }
    recordQuestionRevision(ctx, q.id, q, after, { origin: 'revised', model: route.model, taskId: t.task.id, changes: { reason: issues.length ? 'fix' : 'rewrite', runId: t.task.runId, issues: fixed.map((id) => ({ id })) } });
    if (fixed.length) ctx.db.run(`UPDATE review_issues SET status = 'fixed', resolution = ? WHERE id IN (${fixed.map(() => '?').join(',')})`, resolution, ...fixed);
    for (const id of open.filter((x) => notInText.has(x))) ctx.db.run('UPDATE review_issues SET resolution = ? WHERE id = ?', `The AI fix found the text already right on this point and changed nothing for it: ${notInText.get(id)}`, id);
    questionsChanged(ctx, q.projectId, [q.id]);
    issuesChanged(ctx, q.projectId, open);
    const result: FixResult = { revised: true, fixed, origin: q.origin, status: q.status, rev: q.rev + 1 };
    return result;
  });
}
