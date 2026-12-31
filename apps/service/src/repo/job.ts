// The page of a job: what is in work, what failed and why, what is next and what is done, by section, exercise, chapter or file.
import { findingKind, type BookPlace, type IssueStatus, type JobFinding, type JobPart, type JobPiece, type JobProgress, type JobView, type ReviewIssue, type RunSummary, type TaskState } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { json } from '../db/db.ts';
import { issuesBeingFixed } from './issues.ts';
import { bookPlaces, type BookPlaces } from './places.ts';
import { getRunSummary } from './runs.ts';

// ---------- how a finding ended, in words for the author ----------

/** How a resolution begins when the AI fix, or one of the tasks it hands work to, left the finding open. A new one in the pipeline goes here too. */
const FAILED = new RegExp(`^(?:${[
  'The AI fix was undone because the check after it failed: ', 'The AI fix was not applied: ', 'The AI fix did not resolve it: ', 'The AI fix found the text already right on this point',
  'The AI fix changed nothing', 'The AI fix does not change the data of a statement', 'The AI said the text already fixes this, but the check disagreed: ',
  'The section changed while the ', 'The formatter could not fix this', 'The graph was not redrawn\\.', 'The graph was redrawn but failed its check again: ', 'The redrawn graph was not applied: ',
  '\\d+ graphs of this section fail their check', 'No figure answered this issue: ', 'No figure was added: ', 'An earlier attempt of this task stored its result', 'No corrected plot matched the text\\.',
].join('|')})`);

/** Whether the resolution of an open finding says that a fix was tried and failed. Undo by the author does not say that. */
export const saysFailed = (resolution: string): boolean => FAILED.test(resolution);

/** What the pipeline writes on a finding it closed, and what the author reads instead of model names and revision ids. */
const CLOSED: [RegExp, string][] = [
  [/^Fixed by AI in revision .*$/s, 'Fixed by the AI.'],
  [/^Fixed by accepting proposal .*$/s, 'Fixed by the AI, and you approved the change.'],
  [/^Rewritten by (?!hand\b)\S+$/, 'Fixed by the AI.'],
  [/^The printed solution was (corrected|rewritten) by \S+?(?=[:.](?:\s|$))/, 'The printed solution was $1 by the AI'],
  [/^Fixed by the formatter.*$/s, 'Fixed by the formatter, which changes only the layout.'],
  [/^Figure added by the figures pass in revision .*$/s, 'The AI added a figure.'],
  [/^Plot corrected in revision .*$/s, 'The AI corrected the plot.'],
  [/^Already resolved in the current text: /, 'The current text already fixes it: '],
  [/^Validate no longer finds this, so it was closed\.$/, 'A later check no longer finds it, so it was closed.'],
  [/^Proposal \S+$/, ''],
];

const inOurWords = (text: string): string => text
  .replace(/^An earlier attempt of this task stored its result.*$/s, 'The AI added figures, but which finding each one answers was not recorded.')
  .replace(/\b(the|this|other|these) issue(s?)\b/gi, '$1 finding$2')
  .replace(/\bthe figures pass\b/g, 'the AI').replace(/\bthe model suggested\b/g, 'the AI suggested')
  .replace(/\bthe Manuscript(?: tab)?\b/g, 'Write').replace(/\bthe Outline tab\b/g, 'Outline');

/** What became of a finding, in one or two sentences with no ids. Empty when it is open and nobody tried it. What the author wrote stays as written. */
export function outcomeText(f: Pick<ReviewIssue, 'status' | 'resolution'>): string {
  const text = f.resolution.trim();
  const closed = CLOSED.find(([pattern]) => pattern.test(text));
  const failed = saysFailed(text) ? inOurWords(text) : '';
  // A text from before the finding got the status it has now.
  const old = !!closed || !!failed;
  switch (f.status) {
    case 'proposed': return 'The fix waits for your approval in Write.';
    case 'fixed': return failed ? 'You marked it as fixed.' : closed ? text.replace(closed[0], closed[1]) || 'Fixed.' : text || 'Fixed.';
    case 'accepted': return old || !text ? `You accepted it as it is. ${failed}`.trim() : text;
    case 'dismissed': return old || !text ? `You dismissed it. ${failed}`.trim() : text.replace(/^Second opinion: not a real problem\./, 'A second opinion found that this is not a real problem.');
    case 'open': return failed || (closed ? 'It was fixed, and then opened again.' : text);
  }
}

// ---------- the steps ----------

/** What a task does, in three forms: in work now, still to do, done. */
const STEPS: Record<string, [string, string, string]> = {
  'resource.extract': ['Reading the file', 'Read the file', 'File read'],
  'resource.index': ['Finding the topics of the file', 'Find the topics of the file', 'Topics found'],
  'resource.questions': ['Splitting the file into questions', 'Split the file into questions', 'Questions split'],
  'resource.split': ['Splitting the file into questions with AI', 'Split the file into questions with AI', 'Questions split with AI'],
  'notebook.sync': ['Uploading the sources to NotebookLM', 'Upload the sources to NotebookLM', 'Sources uploaded to NotebookLM'],
  'topics.map': ['Mapping topics and exam frequency', 'Map topics and exam frequency', 'Topics mapped'],
  'outline.plan': ['Planning the outline', 'Plan the outline', 'Outline planned'],
  'outline.autoapprove': ['Approving the outline', 'Approve the outline and start writing', 'Outline approved'],
  gate: ['Waiting for you', 'Wait for your approval', 'Approved'],
  'chapter.plan': ['Planning how to teach the chapter', 'Plan how to teach the chapter', 'Teaching planned'],
  'section.evidence': ['Reading the sources', 'Read the sources', 'Sources read'],
  'section.draft': ['Writing the section', 'Write the section', 'Section written'],
  'chapter.intro': ['Writing the introduction', 'Write the introduction', 'Introduction written'],
  'chapter.practice': ['Planning the questions', 'Plan the questions', 'Questions planned'],
  'question.session': ['Reading the questions of an exam session', 'Read the questions of an exam session', 'Exam session read'],
  'question.import': ['Reading the question from its page', 'Read the question from its page', 'Question read'],
  'practice.generate': ['Writing exercises', 'Write exercises', 'Exercises written'],
  'practice.done': ['Waiting for the questions to be ready', 'Wait for the questions to be ready', 'Questions ready'],
  'question.verify': ['Solving the exercise to check it', 'Solve the exercise to check it', 'Exercise checked'],
  'question.revise': ['Correcting the exercise', 'Correct the exercise', 'Exercise corrected'],
  'chapter.enrich': ['Choosing graphs and examples', 'Choose graphs and examples', 'Graphs and examples chosen'],
  'enrich.graph': ['Drawing a graph', 'Draw a graph', 'Graph drawn'],
  'enrich.ide': ['Writing a code example', 'Write a code example', 'Code example written'],
  'chapter.review': ['Checking the chapter', 'Check the chapter', 'Chapter checked'],
  'section.revise': ['Rewriting the passage', 'Rewrite the passage', 'Passage rewritten'],
  'section.research': ['Looking for outside material', 'Look for outside material', 'Outside material looked for'],
  'section.figures': ['Adding figures', 'Add figures', 'Figures added'],
  'figure.redraw': ['Drawing the figure again', 'Draw the figure again', 'Figure drawn again'],
  'figure.draw': ['Drawing the figure', 'Draw the figure', 'Figure drawn'],
  'figure.plot': ['Correcting the plot', 'Correct the plot', 'Plot corrected'],
  'program.parse': ['Reading the course program', 'Read the course program', 'Course program read'],
  'program.check': ['Checking the book against the course program', 'Check the book against the course program', 'Book checked against the course program'],
  'program.apply': ['Matching the book to the course program', 'Match the book to the course program', 'Book matched to the course program'],
};
/** The same tasks inside a job that fixes findings. */
const FIX_STEPS: typeof STEPS = {
  'question.verify': ['Solving the exercise again', 'Solve the exercise again', 'Exercise solved again'],
  'enrich.graph': ['Drawing the graph again', 'Draw the graph again', 'Graph drawn again'],
  'section.figures': ['Adding the missing figure', 'Add the missing figure', 'Figure added'],
};

function stepOf(job: Job, t: Task, failed: boolean): string {
  const words = (job.fixes ? FIX_STEPS[t.kind] : undefined) ?? STEPS[t.kind] ?? [t.label, t.label, t.label];
  if (failed) return words[0];
  switch (t.state) {
    case 'succeeded': return words[2];
    case 'skipped': return 'Skipped';
    // The job was stopped before this, and the finding was fixed or answered since.
    case 'cancelled': return 'Settled outside this job';
    case 'retry_wait': return t.waitReason ? 'Waiting for a usage limit to lift' : t.error ? 'Trying again soon' : words[1];
    case 'queued': case 'interrupted': return words[1];
    default: return job.checking.has(t.id) ? 'Checking the fix' : words[0];
  }
}

// ---------- the job ----------

interface Task {
  id: string; kind: string; label: string; state: TaskState; nodeId: string | null; questionId: string | null; chapterId: string | null; resourceId: string | null;
  /** The findings it has to fix. */
  ids: string[];
  error: { message?: string; action?: string } | null; waitReason: string | null; startedAt: string | null; finishedAt: string | null;
  /** From its result: the text changed while it worked, why it did nothing, and its warning. */
  stale: boolean; skipped: string | null; warning: string | null;
}

interface Job {
  run: RunSummary; fixes: boolean; tasks: Task[]; findings: Map<string, { status: IssueStatus; resolution: string; label: string }>;
  /** Running fixes whose new text is written, so the check of it is what runs. */
  checking: Set<string>;
  places: BookPlaces; files: Map<string, string>;
}

const PENDING = new Set<TaskState>(['queued', 'retry_wait', 'interrupted']);
const unfinished = (t: Task) => t.state === 'running' || t.state === 'waiting_for_user' || PENDING.has(t.state);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function readJob(ctx: AppContext, runId: string): Job {
  const run = getRunSummary(ctx, runId);
  // A job can have over a thousand tasks with long results, so only what is needed is read, in the order they run.
  const tasks = ctx.db.all<Record<string, string | number | null>>(
    `SELECT id, kind, label, state, error, wait_reason, started_at, finished_at, json_extract(input, '$.nodeId') AS nodeId, json_extract(input, '$.questionId') AS questionId,
       json_extract(input, '$.chapterId') AS chapterId, json_extract(input, '$.resourceId') AS resourceId, json_extract(input, '$.issueIds') AS issueIds, json_extract(input, '$.issueId') AS issueId,
       json_extract(result, '$.stale') AS stale, json_extract(result, '$.skipped') AS skipped, json_extract(result, '$.warning') AS warning
     FROM tasks WHERE run_id = ? ORDER BY created_at, rowid`, runId).map((r): Task => ({
    id: r.id as string, kind: r.kind as string, label: r.label as string, state: r.state as TaskState, nodeId: r.nodeId as string | null, questionId: r.questionId as string | null,
    chapterId: r.chapterId as string | null, resourceId: r.resourceId as string | null, ids: [...json<string[]>(r.issueIds, []), ...(typeof r.issueId === 'string' ? [r.issueId] : [])],
    error: json(r.error, null), waitReason: r.wait_reason as string | null, startedAt: r.started_at as string | null, finishedAt: r.finished_at as string | null,
    stale: r.stale === 1, skipped: typeof r.skipped === 'string' ? r.skipped : null, warning: typeof r.warning === 'string' ? r.warning : null,
  }));
  const ids = [...new Set(tasks.flatMap((t) => t.ids))];
  const findings = new Map(ids.length ? ctx.db.all<{ id: string; status: IssueStatus; resolution: string; source: ReviewIssue['source']; category: string }>(
    'SELECT id, status, resolution, source, category FROM review_issues WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(ids))
    .map((r) => [r.id, { status: r.status, resolution: r.resolution, label: findingKind(r).label }]) : []);
  const rewriting = tasks.filter((t) => t.state === 'running' && t.kind === 'section.revise' && t.ids.length);
  const checking = rewriting.length ? ctx.db.all<{ id: string }>(
    `SELECT DISTINCT u.task_id AS id FROM usage u JOIN tasks t ON t.id = u.task_id WHERE u.ok = 1 AND u.role IN ('editor', 'writer') AND u.created_at >= t.started_at AND u.task_id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(rewriting.map((t) => t.id))).map((r) => r.id) : [];
  const files = tasks.some((t) => t.resourceId) ? ctx.db.all<{ id: string; filename: string }>('SELECT id, filename FROM resources WHERE project_id = ?', run.projectId).map((r) => [r.id, r.filename] as const) : [];
  return { run, fixes: !!run.fixesIssues, tasks, findings, checking: new Set(checking), places: bookPlaces(ctx, run.projectId), files: new Map(files) };
}

/** The section, exercise, chapter or file a task works on. Null when it works on none. */
const subjectOf = (t: Task) => t.questionId ?? t.nodeId ?? t.chapterId ?? t.resourceId;

/** Where the tasks of one subject work. A whole chapter has no place of its own kind, so it is named by its title. */
function whereOf(job: Job, tasks: Task[]): { place: BookPlace | null; title: string } {
  const by = (field: 'questionId' | 'nodeId' | 'chapterId' | 'resourceId') => tasks.find((t) => t[field])?.[field];
  const questionId = by('questionId');
  if (questionId) {
    const place = job.places.question(questionId);
    return { place, title: place ? '' : 'A question that is no longer in the book' };
  }
  const nodeId = by('nodeId') ?? by('chapterId');
  if (nodeId) {
    const place = job.places.node(nodeId);
    if (!place) return { place, title: by('nodeId') ? 'A section that is no longer in the outline' : 'A chapter that is no longer in the outline' };
    const chapter = place.kind === 'intro' && tasks.some((t) => t.chapterId && t.kind !== 'chapter.intro');
    return chapter ? { place: null, title: `Chapter ${place.number}: ${place.title}` } : { place, title: place.title };
  }
  const resourceId = by('resourceId');
  if (resourceId) return { place: null, title: job.files.get(resourceId) ?? 'A source that was removed' };
  const t = tasks[0]!;
  return { place: null, title: t.kind === 'gate' ? t.label : STEPS[t.kind]?.[1] ?? t.label };
}

const latest = (tasks: Task[]) => tasks.reduce((a, b) => ((b.finishedAt ?? '') >= (a.finishedAt ?? '') ? b : a));

/** `tasks` work on one subject, and `findings` are the ones of the piece. */
function pieceOf(job: Job, state: JobPiece['state'], tasks: Task[], findings: string[] = [], more: Partial<JobPiece> = {}): JobPiece {
  const head = (state === 'waiting' ? tasks.find((t) => t.state === 'waiting_for_user') : state === 'failed' ? tasks.findLast((t) => t.state === 'failed')
    : state === 'done' ? undefined : tasks.find((t) => t.state === 'running') ?? tasks.find(unfinished)) ?? latest(tasks);
  const waits = state === 'waiting' || (state === 'next' && head.state === 'retry_wait' && !!head.waitReason);
  return {
    id: `${state}:${subjectOf(tasks[0]!) ?? tasks[0]!.id}`, state, ...whereOf(job, tasks), step: stepOf(job, head, state === 'failed'),
    findings: findings.map((id): JobFinding => {
      const f = job.findings.get(id);
      // A later check that no longer finds the problem deletes its row.
      return f ? { id, label: f.label, status: f.status } : { id, label: 'A finding that a later check no longer has', status: 'fixed' };
    }),
    reason: waits ? inOurWords(head.waitReason ?? '') || null : state === 'failed' ? head.error?.message ?? null : null,
    action: waits || state === 'failed' ? inOurWords(head.error?.action ?? '') || null : null,
    retryTaskIds: state === 'failed' ? tasks.filter((t) => t.state === 'failed').map((t) => t.id) : [],
    waitingTaskId: state === 'waiting' ? head.id : null,
    at: state === 'next' ? null : state === 'now' || state === 'waiting' ? head.startedAt : head.finishedAt,
    ...more,
  };
}

/** What a stopped or failed job never got to is in no list. */
type Pieces = Record<JobPiece['state'], JobPiece[]>;

function sorted(all: { piece: JobPiece; seq: number }[]): Pieces {
  const out: Pieces = { now: [], waiting: [], failed: [], next: [], done: [] };
  for (const { piece } of all.sort((a, b) => a.seq - b.seq)) out[piece.state].push(piece);
  out.done.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
  return out;
}

function group<T>(items: T[], key: (item: T) => string): T[][] {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return [...out.values()];
}

/** The state of the work on one subject. Null when the job ended before all of it was done, and nothing in it failed. */
function stateOf(tasks: Task[]): JobPiece['state'] | null {
  const has = (test: (t: Task) => boolean) => tasks.some(test);
  if (has((t) => t.state === 'running')) return 'now';
  if (has((t) => t.state === 'waiting_for_user')) return 'waiting';
  if (has((t) => t.state === 'failed')) return 'failed';
  if (has((t) => PENDING.has(t.state))) return 'next';
  return has((t) => t.state === 'cancelled') ? null : 'done';
}

const count = (unit: JobProgress['unit'], states: (JobPiece['state'] | null)[]): JobProgress => {
  const n = (...of: (JobPiece['state'] | null)[]) => states.filter((s) => of.includes(s)).length;
  return { unit, total: states.length, done: n('done'), now: n('now'), queued: n('next', 'waiting'), failed: n('failed') };
};

/** The tasks that stand for one section, chapter, question or file each, by kind of job. The first pattern that some task matches counts. */
const UNITS: Partial<Record<RunSummary['kind'], [JobProgress['unit'], RegExp][]>> = {
  generate: [['section', /^section\.draft$/]], figures: [['section', /^section\.figures$/]], research: [['section', /^section\.research$/]],
  review: [['chapter', /^chapter\.review$/], ['question', /^question\.verify$/]], prepare: [['file', /^resource\./]],
};

function plainJob(job: Job): { pieces: Pieces; progress: JobProgress } {
  const seq = new Map(job.tasks.map((t, i) => [t, i]));
  const subject = (t: Task) => subjectOf(t) ?? t.id;
  const all = group(job.tasks, subject).flatMap((tasks) => {
    const findings = [...new Set(tasks.flatMap((t) => t.ids))];
    // Each task that waits is answered on its own, whatever else goes on in the same section.
    const waiting = tasks.filter((t) => t.state === 'waiting_for_user').map((t) => ({ piece: pieceOf(job, 'waiting', [t], t.ids, { id: `waiting:${t.id}` }), seq: seq.get(t)! }));
    const state = stateOf(tasks);
    if (!state || state === 'waiting') return waiting;
    return [...waiting, { piece: pieceOf(job, state, tasks, findings), seq: seq.get(tasks.find(unfinished) ?? tasks[0]!)! }];
  });
  const unit = UNITS[job.run.kind]?.find(([, kind]) => job.tasks.some((t) => kind.test(t.kind)));
  const progress = unit ? count(unit[0], group(job.tasks.filter((t) => unit[1].test(t.kind)), subject).map(stateOf)) : count('step', job.tasks.map((t) => stateOf([t])));
  return { pieces: sorted(all), progress };
}

/**
 * Why a finding whose tasks have all ended is still open, or null when nothing says that a fix of this job failed: the author
 * opened it again after a good fix, with Undo or by hand, and it counts as done. `tasks` are the ones that tried to fix it.
 */
function failure(f: { status: IssueStatus; resolution: string } | undefined, tasks: Task[]): Partial<JobPiece> | null {
  if (f?.status !== 'open') return null;
  const last = tasks.findLast((t) => t.state !== 'cancelled')!;
  // A task that failed wrote nothing on the finding: what stands there is from an earlier job.
  if (last.state === 'failed') return {};
  const reason = saysFailed(f.resolution) ? outcomeText(f)
    : f.resolution ? null
      : last.stale ? 'The text changed while the AI worked on it, so the fix was not used.'
        : last.kind === 'figure.plot' && last.warning ? inOurWords(last.warning)
          : last.skipped === 'no text yet' ? 'The section has no text yet.'
            : last.state === 'skipped' ? 'You skipped this step while it waited for you.' : null;
  return reason ? { reason, action: null, retryTaskIds: [] } : null;
}

/**
 * A job that fixes findings counts findings. One finding can go through several tasks (the fix, a second try, a new figure,
 * and for an exercise the check after the fix, which can undo it), and it is settled when the last of them has ended. A
 * finding whose tasks were all stopped before their turn was never tried: it is in the total and in no list.
 */
function fixJob(job: Job): { pieces: Pieces; progress: JobProgress } {
  const seq = new Map(job.tasks.map((t, i) => [t, i]));
  const checks = new Map(group(job.tasks.filter((t) => t.kind === 'question.verify' && t.questionId), (t) => t.questionId!).map((l) => [l[0]!.questionId!, l]));
  const held = new Map<string, Task[]>();
  for (const t of job.tasks) for (const id of t.ids) held.set(id, [...(held.get(id) ?? []), t]);

  const found = [...held].map(([id, fixes]) => {
    const tasks = [...fixes, ...(fixes[0]!.questionId ? checks.get(fixes[0]!.questionId) ?? [] : [])];
    const state = stateOf(tasks.filter(unfinished));
    // Between a fix and the check after it nothing runs for a moment, but the finding is in work.
    if (tasks.some(unfinished)) return { id, tasks, state: state === 'next' && !fixes.some(unfinished) ? 'now' as const : state, why: null };
    if (job.findings.get(id)?.status === 'open' && fixes.every((t) => t.state === 'cancelled')) return { id, tasks, state: null, why: null };
    const why = failure(job.findings.get(id), fixes);
    return { id, tasks, state: why ? 'failed' as const : 'done' as const, why };
  });

  const all: { piece: JobPiece; seq: number }[] = [];
  const at = (tasks: Task[]) => seq.get(tasks.find(unfinished) ?? tasks[0]!)!;
  for (const f of found) if (f.state === 'failed') all.push({ piece: pieceOf(job, 'failed', f.tasks, [f.id], { id: `failed:${f.id}`, ...f.why }), seq: at(f.tasks) });
  for (const t of job.tasks) if (t.state === 'waiting_for_user') all.push({ piece: pieceOf(job, 'waiting', [t], found.filter((f) => f.state === 'waiting' && f.tasks.includes(t)).map((f) => f.id), { id: `waiting:${t.id}` }), seq: seq.get(t)! });
  for (const list of group(found.filter((f) => f.state === 'now' || f.state === 'next' || f.state === 'done'), (f) => `${f.state}:${subjectOf(f.tasks[0]!)}`)) {
    const tasks = [...new Set(list.flatMap((f) => f.tasks))].sort((a, b) => seq.get(a)! - seq.get(b)!);
    all.push({ piece: pieceOf(job, list[0]!.state!, tasks, list.map((f) => f.id)), seq: at(tasks) });
  }
  // The fix is in the book, but the check after it never gave an answer. The finding counts as fixed, and the author can run the check again.
  for (const [questionId, tasks] of checks) {
    const failed = tasks.filter((t) => t.state === 'failed');
    if (!failed.length || tasks.some(unfinished) || found.some((f) => f.state === 'failed' && f.tasks[0]!.questionId === questionId)) continue;
    all.push({ piece: pieceOf(job, 'failed', failed, [], { reason: `The exercise was corrected, but the check after it did not run: ${failed.at(-1)!.error?.message ?? 'it failed.'}` }), seq: at(failed) });
  }
  return { pieces: sorted(all), progress: count('finding', found.map((f) => f.state)) };
}

/** Minutes in which at least one task was in work, so pauses and waits do not count. */
function minutesWorked(tasks: Task[], now: number): number {
  const spans = tasks.flatMap((t): [number, number][] => {
    // What waited for the author ended with their answer, and a cancelled task may have ended long after it stopped.
    if (!t.startedAt || t.kind === 'gate' || t.state === 'skipped' || t.state === 'cancelled') return [];
    const end = t.state === 'running' ? now : t.finishedAt && Date.parse(t.finishedAt);
    return end ? [[Date.parse(t.startedAt), end]] : [];
  }).sort((a, b) => a[0] - b[0]);
  let total = 0;
  let until = 0;
  for (const [from, to] of spans) {
    total += Math.max(0, to - Math.max(from, until));
    until = Math.max(until, to);
  }
  return total / 60_000;
}

const TITLE: Record<RunSummary['kind'], string> = {
  prepare: 'Map topics', plan: 'Planning the outline', generate: 'Writing the book', review: 'Checking the book', export: 'Exporting the book', regenerate: 'Rewriting with AI',
  research: 'Looking for outside material', figures: 'Adding figures', figure: 'Drawing a figure', program: 'Reading the course program', align: 'Matching the book to the course program',
};
const FROM: Partial<Record<RunSummary['kind'], JobView['from']>> = {
  review: 'review', align: 'review', prepare: 'sources', plan: 'outline', generate: 'write', research: 'write', figures: 'write', figure: 'write', regenerate: 'write',
};

const NEXT = 10;
const some = (pieces: JobPiece[]) => ({ total: pieces.length, findings: pieces.reduce((n, p) => n + p.findings.length, 0), items: pieces.slice(0, NEXT) });

export function jobView(ctx: AppContext, runId: string, now = Date.now()): JobView {
  const job = readJob(ctx, runId);
  const { run, tasks, findings } = job;
  const own = job.fixes ? fixJob(job) : plainJob(job);
  const progress = run.progress ?? own.progress;
  const worked = minutesWorked(tasks, now);
  const left = progress.now + progress.queued;
  const byState = run.counts;
  const open = ctx.db.all<{ id: string }>(`SELECT id FROM review_issues WHERE project_id = ? AND status = 'open'`, run.projectId);
  const fixing = issuesBeingFixed(ctx, run.projectId);
  return {
    run, title: run.title ?? (job.fixes ? `Fixing ${plural(own.progress.total, 'finding')}` : TITLE[run.kind]), progress,
    from: job.fixes ? 'review' : FROM[run.kind] ?? null,
    pace: { worked: Math.round(worked), left: run.status === 'running' && left > 0 && progress.done >= 3 && worked >= 1 ? Math.round((worked / progress.done) * left) : null },
    held: new Set(tasks.filter(unfinished).flatMap((t) => t.ids).filter((id) => findings.get(id)?.status === 'open')).size,
    waiting: own.pieces.waiting, now: own.pieces.now, failed: own.pieces.failed, next: some(own.pieces.next), done: some(own.pieces.done),
    steps: { done: (byState.succeeded ?? 0) + (byState.skipped ?? 0), total: tasks.length, byState },
    earlier: Number(ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM runs WHERE project_id = ? AND id <> ?', run.projectId, runId)!.n),
    toAnswer: open.filter((f) => !fixing.has(f.id)).length,
  };
}

export function jobPieces(ctx: AppContext, runId: string, part: JobPart, offset: number, limit: number): { total: number; items: JobPiece[] } {
  const job = readJob(ctx, runId);
  const list = (job.fixes ? fixJob(job) : plainJob(job)).pieces[part];
  return { total: list.length, items: list.slice(offset, offset + limit) };
}
