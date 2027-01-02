// The words and the choices of the page of a job, with no React in them.
import { STEP_LABEL, type BookPlace, type JobFinding, type JobPiece, type JobProgress, type JobView, type PieceKinds, type RunSummary } from '@smartbuilder/domain';
import { plural, runTitle, TERMINAL_RUN } from '../../lib/format';
import { waitsForAuthor } from '../../lib/stage';

/** The job a book shows when the address names none: the one that has not ended, else the latest one. */
export function whichRun(runs: Pick<RunSummary, 'id' | 'status' | 'createdAt'>[]): string | undefined {
  const newest = [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (newest.find((r) => !TERMINAL_RUN.has(r.status)) ?? newest[0])?.id;
}

export const jobName = (r: RunSummary): string => r.title ?? runTitle(r);

export interface JobState { label: string; tone: 'working' | 'warning' | 'success' | 'danger' | 'neutral' }

/** `busy`: something of the job is in work, so a provider limit does not stop the whole of it. */
export function jobState(run: Pick<RunSummary, 'status' | 'warnings' | 'waiting'>, busy = false): JobState {
  const quota = run.waiting?.kind === 'quota';
  if (quota && (run.status === 'waiting' || (run.status === 'running' && !busy))) return { label: 'Waits for a provider limit', tone: 'warning' };
  switch (run.status) {
    case 'running': return { label: 'AI working', tone: 'working' };
    case 'pausing': return { label: 'Pausing', tone: 'warning' };
    case 'paused': return { label: 'Paused', tone: 'warning' };
    case 'cancelling': return { label: 'Stopping', tone: 'warning' };
    case 'waiting': return { label: 'Waits for you', tone: 'warning' };
    case 'cancelled': return { label: 'Stopped', tone: 'neutral' };
    case 'failed': return { label: 'Failed', tone: 'danger' };
    case 'completed': return run.warnings.length ? { label: 'Done with warnings', tone: 'warning' } : { label: 'Done', tone: 'success' };
  }
}

const NOUN: Record<JobProgress['unit'], string> = { finding: 'finding', section: 'section', chapter: 'chapter', question: 'question', file: 'file', step: 'step' };

/** "27 of 39 findings fixed". */
export function headline(progress: JobProgress, kind: RunSummary['kind']): string {
  const { unit, done, total } = progress;
  if (!total) return 'Nothing to count yet';
  const verb = unit === 'finding' ? 'fixed' : unit === 'section' && kind === 'generate' ? 'written' : 'done';
  return `${done} of ${plural(total, NOUN[unit])} ${verb}`;
}

/** What is left or went wrong, under the bar. Empty when there is nothing to add to the headline. */
export function countsLine(job: Pick<JobView, 'progress' | 'run'>): string {
  const { unit, total, done, now, queued, failed } = job.progress;
  const ended = TERMINAL_RUN.has(job.run.status);
  const parts: string[] = [];
  if (!ended) {
    const doing = unit === 'finding' ? 'being fixed now' : unit === 'section' && job.run.kind === 'generate' ? 'being written now' : 'in work now';
    if (now) parts.push(`${now} ${doing}`);
    // A job that waits for the author has nothing else it can do, so what is left waits with it.
    if (queued) parts.push(waitsForAuthor(job.run) ? `${queued} ${queued === 1 ? 'waits' : 'wait'} for you` : `${queued} in the queue`);
  }
  if (failed) parts.push(unit === 'finding' ? `${failed} could not be fixed` : `${failed} did not work`);
  const left = total - done - failed;
  if (ended && job.run.status !== 'completed' && left > 0) parts.push(unit === 'finding' ? `${left} not fixed` : `${left} not done`);
  return parts.length ? `${parts.join(', ')}.` : '';
}

/** "today at 14:20", "yesterday at 09:05", "on 12 Dec at 18:00". */
export function whenText(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  // Rounded: the day of a clock change has 23 or 25 hours.
  const ago = Math.round((day(now) - day(d)) / 86_400_000);
  if (ago === 0) return `today at ${time}`;
  if (ago === 1) return `yesterday at ${time}`;
  if (ago === -1) return `tomorrow at ${time}`;
  const date = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
  return `on ${date} at ${time}`;
}

export function startedLine(job: Pick<JobView, 'run' | 'from'>, now = new Date()): string {
  return `Started ${whenText(job.run.createdAt, now)}${job.from ? ` from ${STEP_LABEL[job.from]}` : ''}.`;
}

export function minutesText(n: number): string {
  const m = Math.max(1, Math.round(n));
  if (m < 90) return plural(m, 'minute');
  return `${plural(Math.floor(m / 60), 'hour')}${m % 60 ? ` and ${plural(m % 60, 'minute')}` : ''}`;
}

/** How long it took so far and how long is left, or empty while there is too little to judge by. */
export function paceLine(job: Pick<JobView, 'pace' | 'progress' | 'run'>): string {
  const { worked, left } = job.pace;
  const { unit, done } = job.progress;
  if (left === null || !done) return '';
  const verb = unit === 'finding' ? 'fixed' : unit === 'section' && job.run.kind === 'generate' ? 'written' : 'done';
  const first = Math.round(worked) <= 1 ? 'the first minute' : `the first ${minutesText(worked)}`;
  return `${plural(done, NOUN[unit])} ${done === 1 ? 'was' : 'were'} ${verb} in ${first}, so about ${minutesText(left)} ${Math.round(left) <= 1 ? 'is' : 'are'} left at this pace.`;
}

/** What Pause and Stop do, under their buttons. Stop also stops what is in work. */
export function controlsLine(job: Pick<JobView, 'progress' | 'held' | 'run'>): string {
  const stop = job.held
    ? `Stop ends the job, including what is in work now, and gives the ${job.held === 1 ? '1 finding that is left' : `${job.held} findings that are left`} back to Review. What is fixed stays fixed, and each fix keeps its Undo.`
    : 'Stop ends the job, including what is in work now. Finished work is kept.';
  return job.run.status === 'running' ? `Pause finishes what is in work now and starts nothing new. ${stop}` : stop;
}

export function stopQuestion(held: number): string {
  const back = held ? `, and the ${held === 1 ? '1 finding that is left goes' : `${held} findings that are left go`} back to Review` : '';
  return `Queued work is dropped, what is in work now is stopped too, finished work is kept${back}.`;
}

export const failedTitle = (unit: JobProgress['unit']): string => (unit === 'finding' ? 'Could not be fixed' : 'Did not work');

/** "2 findings: Formula written partly as text; Missing hypothesis". */
export function findingsLine(findings: JobFinding[]): string {
  if (!findings.length) return '';
  const labels = new Map<string, number>();
  for (const f of findings) labels.set(f.label, (labels.get(f.label) ?? 0) + 1);
  return `${plural(findings.length, 'finding')}: ${[...labels].map(([l, n]) => (n > 1 ? `${l} (${n})` : l)).join('; ')}`;
}

/** The name of a piece, and where it is when the name does not say it. */
export function pieceName(piece: Pick<JobPiece, 'place' | 'title'>): { name: string; where: string } {
  const p: BookPlace | null = piece.place;
  if (!p) return { name: piece.title, where: '' };
  if (p.kind === 'section') return { name: [p.number, p.title].filter(Boolean).join(' ') || piece.title, where: '' };
  if (p.kind === 'intro') return { name: [`Introduction of chapter ${p.number ?? ''}`.trim(), p.title].filter(Boolean).join(', '), where: '' };
  if (p.kind === 'book') return { name: 'The whole book', where: '' };
  const what = p.kind === 'exam' ? 'Exam question' : 'Exercise';
  return { name: p.number ? `${what} ${p.number}` : piece.title || what, where: p.title ? `In ${p.title}.` : '' };
}

/** The steps that wait. Those with the same reason and the same thing to do come together, in the order of the first. */
export function waitingGroups(pieces: JobPiece[]): JobPiece[][] {
  const groups = new Map<string, JobPiece[]>();
  for (const p of pieces) {
    const key = p.waitingTaskId && (p.reason || p.action) ? JSON.stringify([p.reason, p.action]) : p.id;
    const group = groups.get(key);
    if (group) group.push(p);
    else groups.set(key, [p]);
  }
  return [...groups.values()];
}

/** What to say after Continue or Skip was sent for several steps, one by one. `why`: the error of one that was refused. */
export function resolvedText(decision: 'continue' | 'skip', sent: number, refused: number, why = ''): string {
  const done = sent - refused;
  if (!refused) {
    const word = decision === 'continue' ? 'Continuing' : 'Skipped';
    return sent === 1 ? word : `${word} ${done} steps`;
  }
  if (sent === 1) return why;
  const what = done ? `${plural(done, 'step')} ${decision === 'continue' ? (done === 1 ? 'continues' : 'continue') : (done === 1 ? 'is skipped' : 'are skipped')}. ` : '';
  return `${what}${refused} of ${sent} did not: ${why}`;
}

/** Where "Open in the text" goes. Null when the piece has no place to open. */
export function textLink(projectId: string, piece: Pick<JobPiece, 'place' | 'findings'>): string | null {
  const p = piece.place;
  if (!p) return null;
  const book = `/books/${projectId}`;
  if ((p.kind === 'section' || p.kind === 'intro') && p.nodeId) {
    const one = piece.findings.length === 1 ? `?issue=${encodeURIComponent(piece.findings[0]!.id)}` : '';
    return `${book}/manuscript/${encodeURIComponent(p.nodeId)}${one}`;
  }
  if ((p.kind === 'exercise' || p.kind === 'exam') && p.questionId) return `${book}/practice?tab=${p.kind}&q=${encodeURIComponent(p.questionId)}`;
  return null;
}

/** The count at the right of the "Next" and "Done" lines. */
export function partLine(job: Pick<JobView, 'progress' | 'run'>, part: 'next' | 'done', { total, findings, kinds }: { total: number; findings: number; kinds?: PieceKinds }): string {
  const { unit } = job.progress;
  if (unit === 'finding') {
    const places = total === 1 ? '1 section or exercise' : `${total} sections and exercises`;
    if (!findings) return places;
    return `${plural(findings, 'finding')}${part === 'done' ? ' fixed' : ''} in ${places}`;
  }
  // Outside a fix, the pieces are sections, exercises, chapters, files and other steps together, and one piece can take several steps of the job.
  if (!kinds) return plural(total, 'step');
  const { step = 0, ...rest } = kinds;
  const parts = (['file', 'chapter', 'section', 'question'] as const).filter((k) => rest[k]).map((k) => plural(rest[k]!, k));
  if (step) parts.push(parts.length ? plural(step, 'other step') : plural(step, 'step'));
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** Texts of the service and of a model come with or without their full stop. */
export const sentence = (text: string) => (/[.!?…:][)"»]?$/.test(text.trim()) || !text.trim() ? text.trim() : `${text.trim()}.`);

export interface NextStep {
  /** The first sentence, shown strong. */
  title: string;
  text: string;
  /** A second paragraph. */
  more: string;
  /** Where the button of the block goes. */
  go: { to: 'review' | 'outline' | 'manuscript' | 'settings' | 'export' | 'sources'; label: string };
}

const go = {
  review: { to: 'review', label: 'Go to Review' }, outline: { to: 'outline', label: 'Go to Outline' }, write: { to: 'manuscript', label: 'Go to Write' },
  setup: { to: 'settings', label: 'Go to Setup' }, export: { to: 'export', label: 'Go to Export' }, sources: { to: 'sources', label: 'Go to Sources' },
} satisfies Record<string, NextStep['go']>;

/** The step of the book where the result of a job is read. */
const RESULT: Record<RunSummary['kind'], NextStep['go']> = {
  prepare: go.outline, plan: go.outline, generate: go.write, regenerate: go.write, research: go.write, figures: go.write, figure: go.write,
  review: go.review, align: go.review, program: go.setup, export: go.export,
};
const DONE: Record<RunSummary['kind'], string> = {
  prepare: 'The topics of your sources are mapped. Next, the outline is planned from them.',
  plan: 'The outline is planned. Read it and approve it.',
  generate: 'The text is written. Read it in Write.',
  regenerate: 'The new text is ready to read in Write.',
  research: 'What it found outside your sources waits in Write as a proposal.',
  figures: 'Look at the figures in Write.',
  figure: 'Look at the figure in Write.',
  program: 'The course program is read. Check its list in Setup.',
  review: 'The check has finished, and what it found is in Review.',
  align: 'The book was compared with the course program. The result is in Review.',
  export: 'The export is ready.',
};

/** Where things stand and what comes next, for the block at the end of the page. */
/** `marked`: the job has changes the author did not decide about yet. Undo is offered for those, and not for older jobs. */
export function nextStep(job: Pick<JobView, 'run' | 'progress' | 'toAnswer'>, marked = false): NextStep {
  const { run, progress, toAnswer } = job;
  const fix = progress.unit === 'finding';
  const waits = toAnswer ? `${plural(toAnswer, 'finding')} ${toAnswer === 1 ? 'waits' : 'wait'} for your answer` : '';
  const meanwhile = waits ? `Meanwhile ${waits} in Review.` : '';
  const target = waits ? go.review : RESULT[run.kind];
  const live = (title: string, text = meanwhile): NextStep => ({ title, text, more: '', go: target });

  if (!TERMINAL_RUN.has(run.status)) {
    if (run.status === 'paused') return live('The job is paused.', `Resume goes on with it. ${meanwhile}`.trim());
    if (run.status === 'pausing') return live('The job is pausing.');
    if (run.status === 'cancelling') return live('The job is stopping.');
    if (run.waiting?.kind === 'author') return live('The job waits for your answer above.');
    if (run.waiting?.kind === 'quota') return live('The job waits for a provider limit and then goes on by itself.');
    return live('The job goes on by itself.', meanwhile || 'You do not have to stay on this page.');
  }

  const left = Math.max(0, progress.total - progress.done);
  if (run.status === 'completed') {
    if (!fix) return { title: 'The job is done.', text: DONE[run.kind], more: run.kind === 'review' && waits ? `${waits}.` : '', go: RESULT[run.kind] };
    const fixed = progress.done ? `${plural(progress.done, 'finding')} fixed` : 'no finding was fixed';
    const not = progress.failed ? `, ${progress.failed} could not be fixed` : '';
    return { title: `The job is done: ${fixed}${not}.`, text: marked ? 'The fixes you have not looked at yet are marked "Changed by AI" in Review and in the text, with Undo.' : '', more: waits ? `${waits}.` : '', go: go.review };
  }

  const title = run.status === 'failed' ? 'The job failed.' : 'The job was stopped.';
  let text = 'Finished work is kept.';
  if (fix) {
    const kept = progress.done ? ` ${plural(progress.done, 'finding')} ${progress.done === 1 ? 'stays' : 'stay'} fixed${marked ? ', with Undo' : ''}.` : '';
    text = left ? `${plural(left, 'finding')} ${left === 1 ? 'is' : 'are'} not fixed and ${left === 1 ? 'waits' : 'wait'} in Review.${kept}` : `${kept}`.trim();
  } else if (left && progress.total) {
    text = `${left} of ${plural(progress.total, NOUN[progress.unit])} ${left === 1 ? 'is' : 'are'} not done. Finished work is kept.`;
  }
  return { title, text, more: '', go: fix ? go.review : RESULT[run.kind] };
}

const PROVIDER: Record<string, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', agent: 'Cursor Agent' };
export const providerName = (id: string): string => PROVIDER[id] ?? id;
