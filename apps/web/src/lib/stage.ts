// Where a book stands on its path of six steps, in the words every screen uses. Pure: everything comes from the book's summary.
import { STEPS, STEP_LABEL, type BookPoints, type ProjectSummary, type RunSummary, type StepId } from '@smartbuilder/domain';
import { TERMINAL_RUN, dayTime, plural, runTitle as jobTitle, shortDay } from './format.ts';

/** The screen of each step, after /books/:id/. */
export const STEP_SCREEN: Record<StepId, string> = { setup: 'settings', sources: 'sources', outline: 'outline', write: 'manuscript', review: 'review', export: 'export' };
const SCREEN_STEP: Record<string, StepId> = { settings: 'setup', sources: 'sources', outline: 'outline', manuscript: 'write', preview: 'write', practice: 'write', extras: 'write', review: 'review', export: 'export' };

/** The step whose screen is open. Null on the page of a job, which belongs to no step. */
export const stepOfPath = (pathname: string): StepId | null => SCREEN_STEP[/^\/books\/[^/]+\/([^/]+)/.exec(pathname)?.[1] ?? ''] ?? null;
export const stepNumber = (step: StepId) => STEPS.indexOf(step) + 1;

export interface PathStep { id: StepId; number: number; label: string; done: boolean; /** The book stands here. */ current: boolean; text: string }
export interface PathLink { label: string; to: string }
/** A bold beginning and the rest of the sentence. */
export interface PathLine { lead: string; text: string }
export interface OpenPoint { step: StepId; text: string; action: PathLink }

export interface BookPath {
  steps: PathStep[];
  /** The step where the book stands. Null when all six are done. */
  at: StepId | null;
  /** The job that is not over yet, and the step it belongs to. */
  job: { run: RunSummary; step: StepId } | null;
  /** The book stopped until the author does something: when, and where he does it. */
  waits: { since: string; approval: boolean; action: PathLink } | null;
  /** The sentence under the path. */
  line: PathLine;
  /** The same for the card of the book, which already shows the running job. */
  card: PathLine;
  /** What is open besides that sentence, the most important first. */
  points: OpenPoint[];
  /** The one next thing to do. It never offers what the running job is already doing. */
  next: PathLink;
  /** you: something waits for the author. work: a job runs and nothing waits. nothing: all done. */
  need: 'you' | 'work' | 'nothing';
}

const JOB_STEP: Record<RunSummary['kind'], StepId> = {
  program: 'setup', prepare: 'sources', plan: 'outline', generate: 'write', research: 'write', figures: 'write', figure: 'write', regenerate: 'write', review: 'review', align: 'review', export: 'export',
};
function stepOfJob(run: RunSummary): StepId {
  if (run.kind === 'regenerate' && run.fixesIssues) return 'review';
  // A question that is read or checked again is asked for among the questions of the book.
  if (run.kind === 'review' && run.reviewScope && 'exercises' in run.reviewScope) return 'write';
  return JOB_STEP[run.kind];
}

/** A summary without points (a fixture, or a service older than them) says what its counts say. */
const NO_POINTS: BookPoints = {
  gate: null, toAnswer: 0, beingFixed: 0, groups: [], rewrites: 0, sources: 0, sectionsWithoutSource: null, garbledQuestions: 0, textChanged: null, lastExport: null, changedSinceExport: 0,
};

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const waitFor = (n: number, one: string, what: string) => `${plural(n, one)} ${n === 1 ? 'waits' : 'wait'} for ${what}`;
/** "a", "a and b", "a, b and c". */
const listed = (parts: string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);

export function bookPath(p: ProjectSummary, now = new Date()): BookPath {
  const base = `/books/${p.id}`;
  const c = p.counts;
  const points = p.points ?? { ...NO_POINTS, toAnswer: c.openIssues };
  const run = p.activeRun && !TERMINAL_RUN.has(p.activeRun.status) ? p.activeRun : null;
  const job = run && { run, step: stepOfJob(run) };
  const title = run ? jobTitle(run) : '';
  const seeJob: PathLink = { label: 'See the job', to: run ? `${base}/run/${run.id}` : `${base}/run` };
  const goTo = (step: StepId): PathLink => ({ label: `Go to ${STEP_LABEL[step]}`, to: `${base}/${STEP_SCREEN[step]}` });

  const approved = !!p.outlineRevId;
  const planned = approved || p.stage === 'outline';
  const written = approved && c.sections > 0 && c.drafted >= c.sections;
  const finalExport = points.lastFinalExport ?? (points.lastExport?.approved ? points.lastExport.createdAt : null);
  const exported = !!finalExport || p.stage === 'export';
  const { gate, toAnswer, beingFixed } = points;

  let at: StepId | null;
  if (gate?.kind === 'outline') at = 'outline';
  else if (gate?.kind === 'chapter') at = 'write';
  // Map topics leaves the stage at mapping. Once it is over, the outline comes next.
  else if (!approved) at = planned || run?.kind === 'plan' || (p.stage === 'mapping' && run?.kind !== 'prepare') ? 'outline' : 'sources';
  else if (!written || run?.kind === 'generate') at = 'write';
  else if (toAnswer || beingFixed || job?.step === 'review' || (p.review === null && !exported)) at = 'review';
  else at = exported && !points.changedSinceExport ? null : 'export';
  const reached = at ? STEPS.indexOf(at) : STEPS.length;

  // ---------- the short text of each step ----------

  const approvalOf = gate?.kind === 'chapter' ? (gate.chapterNumber ? `Chapter ${gate.chapterNumber}` : 'The chapter') : '';
  const own: Record<StepId, string> = {
    setup: 'Done',
    sources: c.resources ? plural(c.resources, 'source') : 'No sources yet',
    outline: approved ? 'Approved' : planned ? 'Waits for your approval' : at === 'outline' ? 'Not planned yet' : 'After sources',
    write: !approved ? 'After the outline'
      : gate?.kind === 'chapter' ? `${approvalOf} waits for your approval`
        : written ? listed([plural(c.sections, 'section'), ...(c.questions ? [plural(c.questions, 'question')] : [])]).replace(' and ', ', ')
          : `${c.drafted} of ${plural(c.sections, 'section')} written`,
    review: toAnswer ? (written ? waitFor(toAnswer, 'finding', 'your answer') : `${plural(toAnswer, 'finding')} so far`)
      : !written ? 'After writing' : beingFixed ? `${plural(beingFixed, 'finding')} being fixed` : p.review === null && !exported ? 'Not checked yet' : 'Every finding answered',
    export: at === 'export' && !exported ? 'Ready for the final export'
      : at === 'export' ? `${plural(points.changedSinceExport, 'section')} changed since ${finalExport ? shortDay(finalExport, now) : 'the last export'}`
        : at === null ? (finalExport ? `Exported ${shortDay(finalExport, now)}` : 'Exported')
          : at === 'review' ? 'Waits for Review' : 'After review',
  };
  const steps = STEPS.map((id, i): PathStep => ({
    // A job shows on its own step under its name, except over an approval that waits, which matters more.
    id, number: i + 1, label: STEP_LABEL[id], done: i < reached, current: id === at, text: job?.step === id && !gate ? title : own[id],
  }));

  // ---------- open points ----------

  const open: OpenPoint[] = [];
  if (!approved) {
    if (points.sectionsWithoutSource) open.push({ step: 'outline', text: `${plural(points.sectionsWithoutSource, 'section')} ${points.sectionsWithoutSource === 1 ? 'has' : 'have'} no source material and ${points.sectionsWithoutSource === 1 ? 'needs' : 'need'} a choice`, action: goTo('outline') });
    // Once the book is written from the pages that were read, a page that was not read no longer asks for anything.
    if (points.sources) open.push({ step: 'sources', text: `${plural(points.sources, 'source')} ${points.sources === 1 ? 'needs' : 'need'} you`, action: goTo('sources') });
  }
  if (written) {
    for (const g of points.groups) open.push({ step: 'review', text: `${plural(g.count, 'finding')}: ${g.label}`, action: { label: 'Answer', to: `${base}/review?kind=${encodeURIComponent(g.key)}` } });
  }
  if (points.rewrites) open.push({ step: 'write', text: `${plural(points.rewrites, 'AI rewrite')} ${points.rewrites === 1 ? 'waits' : 'wait'} for you`, action: { label: points.rewrites === 1 ? 'See the rewrite' : 'See the rewrites', to: `${base}/manuscript` } });
  if (points.garbledQuestions) open.push({ step: 'write', text: `${plural(points.garbledQuestions, 'question')} from past exams ${points.garbledQuestions === 1 ? 'looks' : 'look'} garbled`, action: { label: points.garbledQuestions === 1 ? 'See the garbled question' : 'See the garbled questions', to: `${base}/practice?need=garbled` } });

  // ---------- the sentences and the next action ----------

  const place = at && `step ${stepNumber(at)} of ${STEPS.length}, ${STEP_LABEL[at]}`;
  const working = !!job && job.step === at;
  let status: string;
  let card: string | null = null;
  let next: PathLink;
  switch (at) {
    case null: status = ''; next = open[0]?.action ?? { label: 'Open', to: base }; break;
    case 'sources':
      status = working ? title : c.resources ? `${plural(c.resources, 'source')} added, and the topics are not mapped yet` : 'No sources yet';
      if (working) card = 'The outline comes after this job';
      next = working ? seeJob : c.resources ? goTo('sources') : { label: 'Add sources', to: `${base}/sources` };
      break;
    case 'outline':
      status = working ? title : planned ? 'The outline waits for your approval' : 'The topics are mapped, and the outline is not planned yet';
      if (working) card = 'You approve the outline when this job is done';
      next = working ? seeJob : goTo('outline');
      break;
    case 'write':
      status = working ? `${title}, ${c.drafted} of ${plural(c.sections, 'section')} written` : `${c.drafted} of ${plural(c.sections, 'section')} ${c.drafted === 1 ? 'is' : 'are'} written`;
      if (working) card = `${c.drafted} of ${plural(c.sections, 'section')} ${c.drafted === 1 ? 'is' : 'are'} written so far`;
      next = working ? seeJob : goTo('write');
      break;
    case 'review': {
      const wait = toAnswer ? waitFor(toAnswer, 'finding', 'your answer') : '';
      status = working ? (wait ? `${title}, and ${wait}` : title) : wait || own.review;
      if (working) card = [wait, beingFixed ? (wait ? `The other ${plural(beingFixed, 'open finding')} ${beingFixed === 1 ? 'is' : 'are'} in the fix job` : 'No finding waits for you') : ''].filter(Boolean).join('. ') || 'No finding waits for you';
      else if (wait) card = `${wait}, and the final export waits for ${toAnswer === 1 ? 'it' : 'them'}`;
      next = toAnswer ? { label: toAnswer === 1 ? 'Answer the finding' : working ? `Answer the ${toAnswer} findings` : 'Answer the findings', to: `${base}/review` } : working ? seeJob : goTo('review');
      break;
    }
    case 'export': status = own.export; next = goTo('export'); break;
  }

  let line: PathLine;
  let onCard: PathLine;
  let waits: BookPath['waits'] = null;
  if (gate) {
    const since = dayTime(gate.since, now);
    const step = at ?? job?.step ?? 'write';
    const lead = `topped at step ${stepNumber(step)} of ${STEPS.length}, ${STEP_LABEL[step]}.`;
    const left = c.sections - c.drafted;
    const [text, short, action]: [string, string, PathLink] = gate.kind === 'chapter' ? [
      `${approvalOf} has waited for your approval since ${since}, and nothing else is written until you approve it.`,
      `${approvalOf} is written. ${left > 0 ? `The other ${plural(left, 'section')} ${left === 1 ? 'is' : 'are'} not written until you approve it.` : 'It waits for your approval.'}`,
      { label: `Read and approve ${lower(approvalOf)}`, to: `${base}/manuscript${gate.chapterId ? `/${gate.chapterId}` : ''}` },
    ] : gate.kind === 'outline' ? [
      `The outline has waited for your approval since ${since}, and nothing is written until you approve it.`, 'The outline is planned. Nothing is written until you approve it.', goTo('outline'),
    ] : [`${title || 'The job'} has waited for you since ${since}. ${gate.reason}`.trim(), gate.reason || `${title || 'The job'} waits for you.`, seeJob.to.endsWith('/run') ? { label: 'See the job', to: `${base}/run/${gate.runId}` } : seeJob];
    waits = { since: gate.since, approval: gate.kind !== 'other', action };
    line = { lead: `This book s${lead}`, text };
    onCard = { lead: `S${lead}`, text: short };
    next = action;
  } else if (!at) {
    const where = [...new Set(open.map((o) => STEP_LABEL[o.step]))];
    const still = open.length ? `${open.length === 1 ? 'One point is' : `${open.length} points are`} still open in ${listed(where)}` : '';
    line = { lead: 'All six steps of this book are done.', text: still && `${still}: ${listed(open.map((o) => o.text))}.` };
    onCard = { lead: 'All six steps are done.', text: still && `${still}.` };
  } else {
    line = { lead: `This book is at ${place}:`, text: `${lower(status)}.` };
    onCard = { lead: `${upper(place!)}.`, text: `${upper(card ?? status)}.` };
  }

  const asks = !!gate || !!toAnswer || open.length > 0 || (at !== null && !job);
  return { steps, at, job, waits, line, card: onCard, points: open, next, need: asks ? 'you' : job ? 'work' : 'nothing' };
}

// ---------- the job in words ----------

export { runTitle as jobTitle } from './format.ts';

const DONE_WORD: Record<NonNullable<RunSummary['progress']>['unit'], string> = { finding: 'fixed', section: 'done', chapter: 'checked', question: 'checked', file: 'read', step: 'steps done' };

/** "27 of 39 fixed". Empty for a job of one piece, which has nothing to count. */
export function jobCount(run: Pick<RunSummary, 'kind' | 'progress'>): string {
  const g = run.progress;
  if (!g || g.total < 2) return '';
  return `${g.done} of ${g.total} ${run.kind === 'generate' && g.unit === 'section' ? 'written' : DONE_WORD[g.unit]}`;
}

export type JobTone = 'running' | 'waiting' | 'paused';
/** The state of an unfinished job when it is not simply working: what holds it, in a few words. */
export function jobHold(run: Pick<RunSummary, 'status' | 'waiting'>, now = new Date()): { tone: JobTone; text: string } {
  if (run.status === 'paused') return { tone: 'paused', text: 'paused' };
  if (run.status === 'pausing') return { tone: 'paused', text: 'pausing' };
  if (run.status === 'cancelling') return { tone: 'paused', text: 'stopping' };
  if (run.waiting?.kind === 'author') return { tone: 'waiting', text: 'waits for you' };
  if (run.waiting) return { tone: 'waiting', text: run.waiting.retryAt ? `waits for the usage limit until ${dayTime(run.waiting.retryAt, now)}` : 'waits for the usage limit' };
  return run.status === 'waiting' ? { tone: 'waiting', text: 'waits for you' } : { tone: 'running', text: '' };
}

/** The line of the job in the top bar: "Fixing 39 findings, 27 of 39". Null when nothing runs. */
export function jobLine(run: RunSummary | null | undefined, now = new Date()): { title: string; count: string; hold: string; tone: JobTone } | null {
  if (!run || TERMINAL_RUN.has(run.status)) return null;
  const hold = jobHold(run, now);
  const g = run.progress;
  return { title: jobTitle(run), count: g && g.total > 1 ? `${g.done} of ${g.total}` : '', hold: hold.text, tone: hold.tone };
}

