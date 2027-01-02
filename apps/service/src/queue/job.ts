// The name of a job and how far it is, as every screen shows them. Read from its tasks each time, because a job can grow.
import type { JobProgress, ReviewScope, RunSummary, TaskState } from '@smartbuilder/domain';
import { type Db, json } from '../db/db.ts';

interface JobRun { id: string; projectId: string; kind: RunSummary['kind']; ended: boolean; snapshot: { nodeIds?: string[]; reviewScope?: ReviewScope; outcome?: JobProgress }; fixesIssues: boolean }

/** How many tasks of a kind are in a state. */
export interface KindCount { kind: string; state: TaskState; n: number }

const UNFINISHED: TaskState[] = ['queued', 'running', 'retry_wait', 'waiting_for_user', 'interrupted'];
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function describeJob(db: Db, run: JobRun, kinds: KindCount[]): { title: string; progress: JobProgress } {
  if (run.fixesIssues) return fixJob(db, run);
  return { title: titleOf(db, run, kinds), progress: progressOf(run, kinds) };
}

// ---------- progress ----------

/** Counts the tasks of the kinds that stand for one section, chapter or question each. Every task is a step when the job has none. */
function progressOf(run: JobRun, kinds: KindCount[]): JobProgress {
  const pick = (unit: JobProgress['unit'], kind: string): JobProgress | null => {
    const rows = kinds.filter((k) => k.kind === kind);
    return rows.length ? countUp(unit, rows) : null;
  };
  const counted = run.kind === 'generate' ? pick('section', 'section.draft')
    : run.kind === 'review' ? pick('chapter', 'chapter.review') ?? pick('question', 'question.verify')
      : run.kind === 'figures' ? pick('section', 'section.figures')
        : run.kind === 'research' ? pick('section', 'section.research') : null;
  return counted ?? countUp('step', kinds);
}

function countUp(unit: JobProgress['unit'], rows: KindCount[]): JobProgress {
  const sum = (...states: TaskState[]) => rows.reduce((a, r) => a + (states.includes(r.state) ? r.n : 0), 0);
  return {
    unit, total: rows.reduce((a, r) => a + r.n, 0), done: sum('succeeded', 'skipped'), now: sum('running'),
    queued: sum('queued', 'retry_wait', 'waiting_for_user', 'interrupted'), failed: sum('failed'),
  };
}

// ---------- fix jobs ----------

interface FixTask { kind: string; state: TaskState; label: string; nodeId: string | null; questionId: string | null; ids: string | null; reopened: number | null }

/**
 * A fix job counts findings, not tasks. One finding can go through several tasks (the fix, a second try, the check of the
 * exercise after it), and it is settled when the last of them ends. Then its status says how it went: a finding that is still
 * open could not be fixed. One the author opened again with Undo was fixed by the job, and still counts as done.
 * A job that ended has the outcome the queue recorded then. Jobs from before that was recorded are counted from today's findings.
 */
function fixJob(db: Db, run: JobRun): { title: string; progress: JobProgress } {
  const tasks = db.all<FixTask>(
    `SELECT kind, state, label, json_extract(input, '$.nodeId') AS nodeId, json_extract(input, '$.questionId') AS questionId, json_extract(input, '$.issueIds') AS ids,
       CASE WHEN kind = 'question.verify' THEN json_extract(result, '$.reopened') END AS reopened
     FROM tasks WHERE run_id = ? ORDER BY created_at, rowid`, run.id);
  const checks = new Map<string, FixTask[]>();
  for (const t of tasks) if (t.kind === 'question.verify' && t.questionId) checks.set(t.questionId, [...(checks.get(t.questionId) ?? []), t]);
  const held = new Map<string, FixTask[]>();
  for (const t of tasks) for (const id of json<string[]>(t.ids, [])) held.set(id, [...(held.get(id) ?? []), t]);

  const progress: JobProgress = { unit: 'finding', total: held.size, done: 0, now: 0, queued: 0, failed: 0 };
  const settled: { id: string; tasks: FixTask[] }[] = [];
  for (const [id, fixes] of held) {
    const all = [...fixes, ...new Set(fixes.flatMap((t) => (t.questionId ? checks.get(t.questionId) ?? [] : [])))];
    if (!all.some((t) => UNFINISHED.includes(t.state))) settled.push({ id, tasks: all });
    // Between the fix and its check nothing runs for a moment, but the finding is in work.
    else if (all.some((t) => t.state === 'running') || fixes.every((t) => !UNFINISHED.includes(t.state))) progress.now++;
    else progress.queued++;
  }
  const outcome = run.ended ? run.snapshot.outcome : undefined;
  if (settled.length && !outcome) {
    const open = new Set(db.all<{ id: string }>(`SELECT id FROM review_issues WHERE status = 'open' AND id IN (SELECT value FROM json_each(?))`, JSON.stringify(settled.map((s) => s.id))).map((r) => r.id));
    const changed = open.size
      ? new Set(db.all<{ id: string }>(`SELECT j.value AS id FROM ai_changes c, json_each(c.issue_ids) j WHERE c.run_id = ? AND c.state = 'undone'`, run.id).map((r) => r.id))
      : new Set<string>();
    for (const s of settled) {
      if (!open.has(s.id) || (changed.has(s.id) && !s.tasks.some((t) => t.reopened))) progress.done++;
      // A finding whose task was stopped before its turn goes back to Review: it was neither fixed nor tried.
      else if (s.tasks.some((t) => t.state !== 'cancelled')) progress.failed++;
    }
  }

  const only = held.size === 1 ? [...held.values()][0]![0]! : null;
  const place = only && (exerciseName(only.label) ?? nodeName(db, run.projectId, only.nodeId));
  return { title: `Fixing ${plural(held.size, 'finding')}${place ? ` in ${place}` : ''}`, progress: outcome ?? progress };
}

/** "exercise E3.2" from the name of the task, which was given the number of the exercise in the book when the job started. */
const exerciseName = (label: string) => /^Fix ((?:exercise|exam question) \S+)$/.exec(label)?.[1] ?? null;

// ---------- names ----------

function titleOf(db: Db, run: JobRun, kinds: KindCount[]): string {
  const total = (kind: string) => kinds.reduce((a, k) => a + (k.kind === kind ? k.n : 0), 0);
  /** Where the only task of a kind works, when the job has just one. */
  const place = (kind: string, field: 'nodeId' | 'chapterId') => {
    if (total(kind) !== 1) return null;
    const id = db.get<{ id: string | null }>(`SELECT json_extract(input, '$.${field}') AS id FROM tasks WHERE run_id = ? AND kind = ?`, run.id, kind)?.id ?? null;
    return nodeName(db, run.projectId, id, true);
  };
  switch (run.kind) {
    case 'prepare': return 'Map topics';
    case 'plan': return 'Planning the outline';
    case 'program': return 'Reading the course program';
    case 'export': return 'Exporting the book';
    case 'align': return total('program.apply') ? 'Matching the book to the course program' : 'Checking against the course program';
    case 'figure': return total('figure.draw') ? 'Drawing a figure' : 'Redrawing a figure';
    case 'figures': return named('Adding figures', 'to', place('section.figures', 'nodeId'), total('section.figures'));
    case 'research': return named('Looking for outside material', 'for', place('section.research', 'nodeId'), total('section.research'));
    case 'generate': {
      const nodes = run.snapshot.nodeIds;
      if (nodes?.length === 1) return `Writing ${nodeName(db, run.projectId, nodes[0]!) ?? '1 section'}`;
      // A chapter's introduction can be among the nodes, so the sections are counted from the tasks.
      if (nodes?.length) return `Writing ${plural(total('section.draft') || nodes.length, 'section')}`;
      const chapter = place('chapter.intro', 'chapterId');
      return chapter ? `Writing ${chapter}` : 'Writing the book';
    }
    case 'review': {
      const scope = run.snapshot.reviewScope;
      if (total('question.import') || total('question.verify')) {
        const n = scope && 'exercises' in scope ? scope.exercises : total('question.verify');
        // An exam question is read from its page first, and then checked.
        return total('question.import') === n ? `Reading ${plural(n, 'question')} with AI` : `Checking ${plural(n, 'question')}`;
      }
      const chapter = place('chapter.review', 'chapterId');
      const mode = scope && 'mode' in scope ? scope.mode : null;
      if (mode === 'changed') return chapter ? `Checking what changed in ${chapter}` : 'Checking what changed';
      if (mode === 'recheck') return chapter ? `Checking the findings of ${chapter} again` : 'Checking the findings again';
      return chapter ? `Checking ${chapter}` : 'Checking the whole book';
    }
    case 'regenerate': {
      if (total('section.revise') + total('question.revise') !== 1) return `Rewriting ${plural(total('section.revise') + total('question.revise'), 'passage')}`;
      const t = db.get<{ id: string | null; selection: string | null }>(`SELECT json_extract(input, '$.nodeId') AS id, json_extract(input, '$.selection') AS selection FROM tasks WHERE run_id = ? AND kind IN ('section.revise', 'question.revise')`, run.id);
      const where = nodeName(db, run.projectId, t?.id ?? null);
      if (t?.selection?.trim()) return where ? `Rewriting a passage in ${where}` : 'Rewriting a passage';
      return `Rewriting ${where ?? (total('question.revise') ? 'an exercise' : 'a section')}`;
    }
  }
}

const named = (what: string, link: string, place: string | null, n: number) => (place ? `${what} ${link} ${place}` : n > 1 ? `${what} ${link} ${n} sections` : what);

/**
 * "1.1" for a section and "the introduction of chapter 1" for a chapter, or "chapter 1" with `whole`. Null when the outline
 * no longer has it, and for the only chapter of a book with `whole`, where the job is about the whole book.
 */
function nodeName(db: Db, projectId: string, nodeId: string | null, whole = false): string | null {
  if (!nodeId) return null;
  const row = db.get<{ chapter: number; section: number | null; chapters: number }>(
    `WITH o AS (SELECT outline FROM outline_revisions WHERE id = COALESCE((SELECT outline_rev_id FROM projects WHERE id = ?1), (SELECT id FROM outline_revisions WHERE project_id = ?1 ORDER BY rowid DESC LIMIT 1))),
       c AS (SELECT key AS i, json_extract(value, '$.id') AS id, json_extract(value, '$.sections') AS sections FROM o, json_each(o.outline, '$.chapters'))
     SELECT c.i AS chapter, NULL AS section, (SELECT COUNT(*) FROM c) AS chapters FROM c WHERE c.id = ?2
     UNION ALL SELECT c.i, s.key, (SELECT COUNT(*) FROM c) FROM c, json_each(c.sections) s WHERE json_extract(s.value, '$.id') = ?2 LIMIT 1`, projectId, nodeId);
  if (!row) return null;
  if (row.section !== null) return `${row.chapter + 1}.${row.section + 1}`;
  if (!whole) return `the introduction of chapter ${row.chapter + 1}`;
  return row.chapters > 1 ? `chapter ${row.chapter + 1}` : null;
}
