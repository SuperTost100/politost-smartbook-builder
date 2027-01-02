import type { Question } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { json, newId, now } from '../db/db.ts';
import { type NewChanges, trackQuestion } from './changeTracking.ts';
import { badInput, conflict, notFound } from './errors.ts';
import { issuesChanged } from './issues.ts';
import type { Rec } from './util.ts';

export function mapQuestion(r: Rec): Question {
  return {
    id: r.id, projectId: r.project_id, kind: r.kind, origin: r.origin, resourceId: r.resource_id ?? null, pageFrom: r.page_from ?? null,
    pageTo: r.page_to ?? null, examGroup: r.exam_group ?? null, examDate: r.exam_date ?? null, number: r.number ?? null,
    statement: r.statement, hint: r.hint, solution: r.solution, difficulty: r.difficulty, topicIds: json(r.topic_ids, []),
    chapterId: r.chapter_id ?? null, status: r.status, checks: json(r.checks, []), rev: Number(r.rev), createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

/** Tells clients that question rows changed (import, checks, edits, classification, generation). */
export function questionsChanged(ctx: AppContext, projectId: string, questionIds: string[]): void {
  if (questionIds.length) ctx.events.emit('question.updated', { questionIds }, { projectId });
}

export function listQuestions(ctx: AppContext, projectId: string, filter: { kind?: Question['kind'] } = {}): Question[] {
  const rows = filter.kind
    ? ctx.db.all<Rec>('SELECT * FROM questions WHERE project_id = ? AND kind = ? ORDER BY rowid', projectId, filter.kind)
    : ctx.db.all<Rec>('SELECT * FROM questions WHERE project_id = ? ORDER BY rowid', projectId);
  return rows.map(mapQuestion);
}

export function getQuestion(ctx: AppContext, id: string): Question {
  const r = ctx.db.get<Rec>('SELECT * FROM questions WHERE id = ?', id);
  if (!r) throw notFound('This question');
  return mapQuestion(r);
}

/** The text of a question that a revision records. */
export type QuestionText = { statement: string; hint: string; solution: string };

/** What wrote a question's text: the step, and the model when one did. See migration 8; `restored` is an AI change undone, by the check that failed after it or by the author. `changes` marks the fields it changed as changed by the AI, recorded at `at`. */
export interface QuestionWriter { origin: 'generated' | 'imported' | 'revised' | 'author' | 'backport' | 'format' | 'reference-dropped' | 'restored'; model?: string | null; taskId?: string | null; changes?: NewChanges; at?: string }

/**
 * Records one write of a question's text in `question_revisions`, inside the caller's transaction. `before` is null for the
 * question's first text. A write that leaves the text as it was records nothing. Returns whether a row was written. Every
 * write of a question's text goes through here, so the fields the AI changed are followed to the new text; an undone change
 * (`restored`) is followed by the code that undoes it.
 */
export function recordQuestionRevision(ctx: AppContext, questionId: string, before: QuestionText | null, after: QuestionText, by: QuestionWriter): boolean {
  if (before && before.statement === after.statement && before.hint === after.hint && before.solution === after.solution) return false;
  ctx.db.insert('question_revisions', {
    id: newId(), question_id: questionId, old_statement: before?.statement ?? null, old_hint: before?.hint ?? null, old_solution: before?.solution ?? null,
    statement: after.statement, hint: after.hint, solution: after.solution, origin: by.origin, model: by.model ?? null, task_id: by.taskId ?? null, created_at: now(),
  });
  if (before && by.origin !== 'restored') trackQuestion(ctx, questionId, before, after, by.changes ? 'ai' : by.origin === 'author' || by.origin === 'backport' ? 'author' : 'builder', { record: by.changes, model: by.model, taskId: by.taskId, at: by.at });
  return true;
}

export type QuestionFields = Partial<Omit<Question, 'id' | 'projectId' | 'rev' | 'createdAt' | 'updatedAt'>>;

const COLUMNS: Record<keyof QuestionFields, string> = {
  kind: 'kind', origin: 'origin', resourceId: 'resource_id', pageFrom: 'page_from', pageTo: 'page_to', examGroup: 'exam_group', examDate: 'exam_date',
  number: 'number', statement: 'statement', hint: 'hint', solution: 'solution', difficulty: 'difficulty', topicIds: 'topic_ids',
  chapterId: 'chapter_id', status: 'status', checks: 'checks',
};

function toColumns(fields: QuestionFields): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields) as [keyof QuestionFields, unknown][]) if (v !== undefined && COLUMNS[k]) out[COLUMNS[k]] = v;
  return out;
}

/** A question without a statement is not a question yet: it is neither verified nor put in a chapter. */
const noStatement = () => badInput('This question has no statement, so it cannot be marked as verified or put in the book.', 'Write the statement and save it first.');

export function createQuestion(ctx: AppContext, projectId: string, fields: QuestionFields): Question {
  if (!fields.statement?.trim() && (fields.status === 'verified' || fields.chapterId)) throw noStatement();
  const id = newId();
  const t = now();
  const created = ctx.db.tx(() => {
    ctx.db.insert('questions', {
      kind: 'exercise', origin: 'adapted', ...toColumns(fields), id, project_id: projectId, rev: 1, created_at: t, updated_at: t,
    });
    const q = getQuestion(ctx, id);
    recordQuestionRevision(ctx, id, null, q, { origin: 'author' });
    return q;
  });
  questionsChanged(ctx, projectId, [id]);
  return created;
}

/**
 * Rev-checked update: 409 when `rev` is not the stored one. Bumps rev. Editing the text of a question that was
 * verified puts it back to 'draft' (its checks no longer apply) unless the patch sets the status itself. Any change of
 * statement, hint or solution marks the question as author-edited (`edited_at`): it is verified as written and never
 * re-imported from its source pages. The import marker (`imported_at`) is not touched. A change of text is recorded in
 * `question_revisions` as written by `by` (the author unless the caller says otherwise). The edit of an agent needs the same
 * protection while it stands: the mark is then the time of its change, by which Undo knows it can go (`clearAgentMark`).
 */
export function updateQuestion(ctx: AppContext, id: string, rev: number, patch: QuestionFields, by: QuestionWriter = { origin: 'author' }): Question {
  return ctx.db.tx(() => {
    const cur = getQuestion(ctx, id);
    if (cur.rev !== rev) throw conflict('This question was changed somewhere else since you opened it.', undefined, id);
    const values = toColumns(patch);
    const marked = ctx.db.get<{ edited_at: string | null }>('SELECT edited_at FROM questions WHERE id = ?', id)!.edited_at;
    // A chapter the question is in already is not a move into it: the form sends it with every save.
    if (!(patch.statement ?? cur.statement).trim() && (patch.status === 'verified' || (patch.chapterId && patch.chapterId !== cur.chapterId))) throw noStatement();
    const textChanged = ['statement', 'hint', 'solution'].some((k) => k in values && values[k] !== cur[k as 'statement']);
    if (textChanged && !('status' in values) && cur.status !== 'draft') {
      values.status = 'draft';
      values.checks = [];
    }
    const t = now();
    if (textChanged) values.edited_at = by.changes ? marked ?? t : t;
    ctx.db.run(
      `UPDATE questions SET ${[...Object.keys(values), 'rev', 'updated_at'].map((k) => (k === 'rev' ? 'rev = rev + 1' : `${k} = ?`)).join(', ')} WHERE id = ? AND rev = ?`,
      ...Object.values(values).map((v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : (v as string | number | null))), t, id, rev);
    const next = getQuestion(ctx, id);
    if (textChanged) recordQuestionRevision(ctx, id, cur, next, { ...by, at: t });
    questionsChanged(ctx, cur.projectId, [id]);
    return next;
  });
}

/** Takes away the edit mark that an agent's edit set, once every agent's edit of the question is undone. The author's own mark stays. */
export function clearAgentMark(ctx: AppContext, id: string): void {
  ctx.db.run(`UPDATE questions SET edited_at = NULL WHERE id = ? AND edited_at IN (SELECT created_at FROM ai_changes WHERE question_id = questions.id AND reason = 'agent')
    AND NOT EXISTS (SELECT 1 FROM ai_changes WHERE question_id = questions.id AND reason = 'agent' AND state != 'undone')`, id);
}

/**
 * Applies a layout-only repair to a question's text. Unlike an edit it keeps the status and the checks, because the
 * mathematics does not change. Returns whether the text changed.
 */
export function repairQuestionText(ctx: AppContext, id: string, fix: (text: string) => string): boolean {
  return ctx.db.tx(() => {
    const cur = getQuestion(ctx, id);
    const next = { statement: fix(cur.statement), hint: fix(cur.hint), solution: fix(cur.solution) };
    if (!recordQuestionRevision(ctx, id, cur, next, { origin: 'format' })) return false;
    ctx.db.run('UPDATE questions SET statement = ?, hint = ?, solution = ?, rev = rev + 1, updated_at = ? WHERE id = ?', next.statement, next.hint, next.solution, now(), id);
    questionsChanged(ctx, cur.projectId, [id]);
    return true;
  });
}

export function deleteQuestion(ctx: AppContext, id: string): void {
  const q = getQuestion(ctx, id);
  // review_issues.question_id has no foreign key, so the issues about this question go by hand, as in deleteResource.
  const issues = ctx.db.tx(() => {
    const ids = ctx.db.all<{ id: string }>('SELECT id FROM review_issues WHERE question_id = ?', id).map((r) => r.id);
    ctx.db.run('DELETE FROM review_issues WHERE question_id = ?', id);
    ctx.db.run('DELETE FROM questions WHERE id = ?', id);
    // The file is not split again by itself, which would bring the question back (`splitReadCollections`).
    if (q.origin === 'authentic' && q.resourceId) ctx.db.run(`UPDATE resources SET meta = json_set(meta, '$.itemDeleted', json('true')) WHERE id = ?`, q.resourceId);
    return ids;
  });
  issuesChanged(ctx, q.projectId, issues);
  questionsChanged(ctx, q.projectId, [id]);
}
