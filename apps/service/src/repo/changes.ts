// What the AI changed in the book, and the author's answer to each change: Undo or Keep.
import type { AiChange, ContentRevision, DecideChangesResult } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { json, now } from '../db/db.ts';
import { relint } from '../routes/views.ts';
import { type ChangeRow, inPlace, keepChange, reopenFindings, rowOf, undoRow, UNDONE_BY_AUTHOR } from './changeTracking.ts';
import { currentHead, getRevision, rewriteHead } from './content.ts';
import { blockKeys, placesOf, replaceBlocks, revertAll, sameKeys } from './passages.ts';
import { getQuestion, questionsChanged, recordQuestionRevision } from './questions.ts';
import type { Rec } from './util.ts';

export interface ChangeFilter { state?: AiChange['state']; runId?: string; nodeId?: string; questionId?: string; issueId?: string; offset?: number; limit?: number }

const PAGE = 25;
const MAX_PAGE = 100;

/** `nodeId` lists the passages of that section or introduction. The questions of a chapter are not in it: they are found by `questionId`, or in the whole list. */
export function listChanges(ctx: AppContext, projectId: string, filter: ChangeFilter = {}): { total: number; items: AiChange[] } {
  const where = ['c.project_id = ?', 'c.state = ?'];
  const params: string[] = [projectId, filter.state ?? 'new'];
  if (filter.runId) { where.push('c.run_id = ?'); params.push(filter.runId); }
  if (filter.nodeId) { where.push('c.node_id = ? AND c.question_id IS NULL'); params.push(filter.nodeId); }
  if (filter.questionId) { where.push('c.question_id = ?'); params.push(filter.questionId); }
  if (filter.issueId) { where.push('EXISTS (SELECT 1 FROM json_each(c.issue_ids) j WHERE j.value = ?)'); params.push(filter.issueId); }
  const from = `FROM ai_changes c WHERE ${where.join(' AND ')}`;
  const total = Number(ctx.db.get<Rec>(`SELECT COUNT(*) AS n ${from}`, ...params)!.n);
  const limit = Math.min(Math.max(filter.limit ?? PAGE, 1), MAX_PAGE);
  // A question can move to another chapter after the change, so its chapter is read now.
  const rows = ctx.db.all<Rec>(
    `SELECT c.rowid AS seq, c.*, CASE WHEN c.question_id IS NULL THEN c.node_id ELSE (SELECT q.chapter_id FROM questions q WHERE q.id = c.question_id) END AS place ${from} ORDER BY c.rowid DESC LIMIT ? OFFSET ?`,
    ...params, limit, Math.max(filter.offset ?? 0, 0));
  return { total, items: rows.map((r) => ({ ...mapChange(r), ...(r.state === 'kept' ? { block: placeOfKept(ctx, rowOf(r)) } : {}) })) };
}

const mapChange = (r: Rec): AiChange => ({
  id: r.id, projectId: r.project_id, nodeId: r.place ?? null, questionId: r.question_id ?? null, reason: r.reason, runId: r.run_id ?? null, issueIds: json(r.issue_ids, []),
  model: r.model ?? null, before: r.before, after: r.after, field: r.field ?? null, block: r.covered_by ? null : r.block ?? null, state: r.state, createdAt: r.created_at,
});

/** A kept change is not followed any more: its place is where its text stands, when it stands in one place. */
function placeOfKept(ctx: AppContext, row: ChangeRow): number | null {
  if (row.questionId) return ctx.db.get<Rec>(`SELECT ${row.field} AS text FROM questions WHERE id = ?`, row.questionId)?.text === row.after ? 0 : null;
  const places = placesOf(blockKeys(currentHead(ctx, row.projectId, row.nodeId!)?.markdown ?? ''), blockKeys(row.after));
  return places.length === 1 ? places[0] : null;
}

const GONE = 'This change is not in this book any more. Reload the page.';
const KEPT = 'You already kept this change, or edited the passage since. The earlier versions are in History.';
const ALREADY_UNDONE = 'This change was already undone.';
const COVERED = 'The AI changed this passage again later. Undo the later change first.';
const LOST = 'After the edits made since, it is not certain any more where this change is: the same text may stand in the section more than once. Edit the passage by hand, or restore an earlier version from History.';
const EDITED = 'This passage was edited since the AI changed it, so the old text cannot take its place. The earlier versions are in History.';
const RUNS_INTO = 'The old text would run into the passage next to it, so it was not put back. Edit the passage by hand, or restore an earlier version from History.';
const BUSY_SECTION = 'The AI is working on this section now. Undo the change when it has finished.';
const BUSY_QUESTION = 'The AI is working on this question now. Undo the change when it has finished.';

/** A task that read this section and will write it, or a job that rewrites the book. A task still in the queue reads the text when it starts, so it is not in the way. */
const sectionBusy = (ctx: AppContext, projectId: string, nodeId: string) => !!ctx.db.get(
  `SELECT 1 FROM tasks WHERE project_id = ? AND state = 'running' AND (kind = 'program.apply'
     OR (kind IN ('section.revise', 'section.draft', 'section.research', 'section.figures') AND json_extract(input, '$.nodeId') = ?)
     OR (kind = 'chapter.intro' AND json_extract(input, '$.chapterId') = ?)) LIMIT 1`, projectId, nodeId, nodeId);
const questionBusy = (ctx: AppContext, projectId: string, questionId: string) => !!ctx.db.get(
  `SELECT 1 FROM tasks WHERE project_id = ? AND state = 'running' AND kind IN ('question.revise', 'question.import', 'question.verify') AND json_extract(input, '$.questionId') = ? LIMIT 1`, projectId, questionId);

const rowById = (ctx: AppContext, id: string): ChangeRow => rowOf(ctx.db.get<Rec>('SELECT rowid AS seq, * FROM ai_changes WHERE id = ?', id)!);

/**
 * Keep only takes the mark away. Undo puts the old text back at that passage, or refuses it with the reason and changes
 * nothing for it. The newest changes are undone first, so changes made on top of each other come off in one request.
 * `runId` and `until` name many at once: those of a job, those recorded up to a date, or both. The date is the one of the
 * newest change the author saw, so a change a job records while they answer is not decided with the others.
 */
export function decideChanges(ctx: AppContext, projectId: string, what: { action: 'undo' | 'keep'; ids?: string[]; runId?: string; until?: string }): DecideChangesResult {
  return ctx.db.tx(() => {
    const result: DecideChangesResult = { done: [], refused: [] };
    const found = new Map<string, { row: ChangeRow; state: AiChange['state'] }>();
    const add = (r: Rec) => found.set(r.id, { row: rowOf(r), state: r.state });
    for (const id of new Set(what.ids ?? [])) {
      const r = ctx.db.get<Rec>('SELECT rowid AS seq, * FROM ai_changes WHERE id = ? AND project_id = ?', id, projectId);
      if (r) add(r);
      else result.refused.push({ id, reason: GONE });
    }
    if (what.runId || what.until) {
      const where = ['project_id = ?', `state = 'new'`];
      const params = [projectId];
      if (what.runId) { where.push('run_id = ?'); params.push(what.runId); }
      if (what.until) { where.push('created_at <= ?'); params.push(what.until); }
      ctx.db.all<Rec>(`SELECT rowid AS seq, * FROM ai_changes WHERE ${where.join(' AND ')}`, ...params).forEach(add);
    }

    const open: ChangeRow[] = [];
    for (const { row, state } of found.values()) {
      if (state === 'new') open.push(row);
      // The answer it already has: a second click changes nothing.
      else if ((state === 'kept') === (what.action === 'keep')) result.done.push(row.id);
      else result.refused.push({ id: row.id, reason: state === 'kept' ? KEPT : ALREADY_UNDONE });
    }
    open.sort((a, b) => b.seq - a.seq);
    if (what.action === 'keep') {
      for (const row of open) keepChange(ctx, row.id);
      result.done.push(...open.map((r) => r.id));
    } else {
      for (const nodeId of new Set(open.filter((r) => !r.questionId).map((r) => r.nodeId!))) undoInSection(ctx, projectId, nodeId, open.filter((r) => !r.questionId && r.nodeId === nodeId), result);
      for (const questionId of new Set(open.flatMap((r) => r.questionId ?? []))) undoInQuestion(ctx, projectId, questionId, open.filter((r) => r.questionId === questionId), result);
    }
    if (result.done.length) ctx.events.emit('change.decided', { changeIds: result.done, action: what.action }, { projectId });
    return result;
  });
}

/**
 * The changes that can come off now, one by one: newest first, and one that was under another as soon as that one is off. The
 * rest are refused at the end. The caller undoes or refuses each before it takes the next.
 */
function* inUndoOrder(ctx: AppContext, rows: ChangeRow[], refuse: (id: string, reason: string) => void): Generator<string> {
  const left = rows.map((r) => r.id);
  for (;;) {
    const i = left.findIndex((id) => inPlace(rowById(ctx, id)));
    if (i < 0) break;
    yield left.splice(i, 1)[0];
  }
  for (const id of left) refuse(id, rowById(ctx, id).covers.length ? COVERED : LOST);
}

function undoInSection(ctx: AppContext, projectId: string, nodeId: string, rows: ChangeRow[], result: DecideChangesResult): void {
  const refuse = (id: string, reason: string) => result.refused.push({ id, reason });
  const head = currentHead(ctx, projectId, nodeId);
  if (!head || sectionBusy(ctx, projectId, nodeId)) { for (const r of rows) refuse(r.id, head ? BUSY_SECTION : EDITED); return; }
  let { markdown, citations } = head;
  const undone: ChangeRow[] = [];
  for (const id of inUndoOrder(ctx, rows, refuse)) {
    const row = rowById(ctx, id);
    const at = row.start!;
    const keys = blockKeys(markdown);
    const after = blockKeys(row.after);
    if (!sameKeys(keys.slice(at, row.end), after)) { refuse(id, EDITED); continue; }
    const text = replaceBlocks(markdown, at, row.end, row.before);
    if (text === null) { refuse(id, RUNS_INTO); continue; }
    const moved = blockKeys(row.before).length - after.length;
    citations = {
      ...Object.fromEntries(Object.entries(citations).flatMap(([k, v]) => (Number(k) < at ? [[k, v]] : Number(k) >= row.end ? [[String(Number(k) + moved), v]] : []))),
      ...Object.fromEntries(Object.entries(row.citations).map(([k, v]) => [String(Number(k) + at), v])),
    };
    markdown = text;
    const parent = revertedTo(ctx, projectId, row, text);
    if (parent) ({ markdown, citations } = parent);
    undoRow(ctx, id);
    undone.push(row);
  }
  if (!undone.length) return;
  result.done.push(...undone.map((r) => r.id));
  const rev = rewriteHead(ctx, projectId, nodeId, () => markdown, { origin: 'human', expectedHeadId: head.id, citations: () => citations, changes: false });
  const issueIds = [...new Set(undone.flatMap((r) => r.issueIds))];
  // The lint makes its open notes again from the text, except those it is told to keep. A note of the compile is not one of
  // its own, and it would delete it, so those open after it.
  const compiled = new Set(issueIds.length ? ctx.db.all<{ id: string }>(`SELECT id FROM review_issues WHERE source = 'lint' AND category LIKE 'compile:%' AND id IN (${issueIds.map(() => '?').join(',')})`, ...issueIds).map((r) => r.id) : []);
  const opened = reopenFindings(ctx, projectId, issueIds.filter((i) => !compiled.has(i)), UNDONE_BY_AUTHOR);
  if (rev) relint(ctx, projectId, nodeId, opened);
  reopenFindings(ctx, projectId, [...compiled], UNDONE_BY_AUTHOR);
  if (rev) ctx.events.emit('content.saved', { nodeId, revId: rev.id, origin: rev.origin, status: rev.status }, { projectId });
}

/**
 * The version the AI worked on, when `text` is what the AI wrote with all its passages put back and nothing else. Storing
 * model text also evens out the blank lines and line ends of the passages it did not change, which no mark shows: the
 * author gets the old version back to the character.
 */
function revertedTo(ctx: AppContext, projectId: string, row: ChangeRow, text: string): ContentRevision | null {
  const rev = row.revId ? getRevision(ctx, projectId, row.revId) : null;
  if (!rev?.parentRevId) return null;
  const parent = getRevision(ctx, projectId, rev.parentRevId);
  return revertAll(parent.markdown, rev.markdown) === text && sameKeys(blockKeys(parent.markdown), blockKeys(text)) ? parent : null;
}

function undoInQuestion(ctx: AppContext, projectId: string, questionId: string, rows: ChangeRow[], result: DecideChangesResult): void {
  const q = getQuestion(ctx, questionId);
  if (questionBusy(ctx, projectId, questionId)) { result.refused.push(...rows.map((r) => ({ id: r.id, reason: BUSY_QUESTION }))); return; }
  const text = { statement: q.statement, hint: q.hint, solution: q.solution };
  const undone: ChangeRow[] = [];
  const refuse = (id: string, reason: string) => result.refused.push({ id, reason });
  for (const id of inUndoOrder(ctx, rows, refuse)) {
    const row = rowById(ctx, id);
    if (text[row.field!] !== row.after) { refuse(id, EDITED); continue; }
    text[row.field!] = row.before;
    undoRow(ctx, id);
    undone.push(row);
  }
  if (!undone.length) return;
  result.done.push(...undone.map((r) => r.id));
  // As for an edit: the checks were made on another text. `edited_at` stays as it is, because this is not the author's own
  // wording, and a question whose reading was undone can be read again.
  const checked = q.status !== 'draft';
  const n = ctx.db.run('UPDATE questions SET statement = ?, hint = ?, solution = ?, origin = ?, status = ?, checks = ?, rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ?',
    text.statement, text.hint, text.solution, originBefore(ctx, questionId, undone, text) ?? q.origin, 'draft', JSON.stringify(checked ? [] : q.checks), now(), questionId, q.rev).changes;
  if (!n) throw new Error('The question changed inside the transaction that undoes a change.');
  recordQuestionRevision(ctx, questionId, q, text, { origin: 'restored' });
  reopenFindings(ctx, projectId, [...new Set(undone.flatMap((r) => r.issueIds))], UNDONE_BY_AUTHOR);
  questionsChanged(ctx, projectId, [questionId]);
}

/** A fix of a question taken from an exam paper makes it "adapted". With its whole text back it is again what it was. */
function originBefore(ctx: AppContext, questionId: string, undone: ChangeRow[], text: { statement: string; hint: string; solution: string }): string | null {
  for (const taskId of new Set(undone.flatMap((r) => r.taskId ?? []))) {
    const r = ctx.db.get<Rec>(
      `SELECT v.old_statement, v.old_hint, v.old_solution, json_extract(t.result, '$.origin') AS origin FROM question_revisions v JOIN tasks t ON t.id = v.task_id
       WHERE v.question_id = ? AND v.task_id = ? AND v.origin = 'revised' LIMIT 1`, questionId, taskId);
    if (r?.origin && r.old_statement === text.statement && (r.old_hint ?? '') === text.hint && (r.old_solution ?? '') === text.solution) return r.origin;
  }
  return null;
}
