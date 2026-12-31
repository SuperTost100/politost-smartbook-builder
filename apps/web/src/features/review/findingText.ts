// The words and the choices of the Review screen, with no React in them.
import type { BookPlace, FindingAnswer, FindingGroupInfo, FindingRow, FindingsOverview, IssueSeverity, JobView } from '@smartbuilder/domain';
import { SEVERITY_LABEL } from '@smartbuilder/domain';
import { formulaLabel } from '@smartbuilder/content/plaintext';
import { diffSeq } from '../../lib/diff';
import { plural } from '../../lib/format';
import { readable } from '../../lib/readable';
import { countsLine, jobName, whenText } from '../run/jobText';

const SEVERITIES: IssueSeverity[] = ['blocker', 'major', 'minor'];

const and = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? '');

// ---------- text of the book ----------

const attr = (attrs: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1] ?? '';
/** An image block is shown as its caption: the drawing itself is beside the finding, or in the section. */
const captionOf = (attrs: string) => attr(attrs, 'caption') || attr(attrs, 'alt');

/** Environments that only a formula on its own line can hold, as their form for a line of text. */
const INLINE_ENV: Record<string, string> = { align: 'aligned', 'align*': 'aligned', gather: 'gathered', 'gather*': 'gathered', equation: 'aligned', 'equation*': 'aligned' };

/** Markdown source as one line: a formula on its own line joins the text, and headings, boxes and lists lose their marks. */
export function lineText(source: string, numbers?: Record<string, string>): string {
  const text = source
    .replace(/:{3,}image\{([^}\n]*)\}?/g, (_, attrs: string) => captionOf(attrs))
    .replace(/:{3,}\w[\w-]*(?:\{[^}\n]*\}?)?/g, '')
    .replace(/:{3,}/g, '')
    .replace(/^[ \t]*(?:#{1,6}|[-*+]|>)[ \t]+/gm, '')
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, tex: string) => ` $${tex.trim()
      .replace(/\\(begin|end)\{([a-z]+\*?)\}/g, (all, mark: string, env: string) => (INLINE_ENV[env] ? `\\${mark}{${INLINE_ENV[env]}}` : all))
      .replace(/\\(?:tag\*?\{[^}]*\}|nonumber|notag)/g, '')}$ `);
  return readable(text, numbers).replace(/\s+/g, ' ').trim();
}

/**
 * Markdown source of a passage, ready for the reader's parser: formula references and numbered formulas get the numbers of
 * the book. A passage can start or end inside a box, and then the marks of the box go and its text stays.
 */
export function passageSource(source: string, numbers?: Record<string, string>): string {
  const lines = source.replace(/^:{3,}image\{(.*)\}[ \t]*$/gm, (_, attrs: string) => captionOf(attrs)).split('\n');
  const opens = lines.filter((l) => /^\s*:{3,}\w/.test(l)).length;
  const closes = lines.filter((l) => /^\s*:{3,}\s*$/.test(l)).length;
  const whole = (opens === closes ? lines : lines.filter((l) => !/^\s*:{3,}/.test(l))).join('\n');
  const numbered = whole.replace(/:::formula\{(.*)\}[ \t]*$/gm, (all, attrs: string) => {
    const key = attr(attrs, 'key');
    return numbers && Object.hasOwn(numbers, key) ? `:::formula{id="${numbers[key]}" label="${formulaLabel(attr(attrs, 'label'))}"}` : all;
  });
  return readable(numbered, numbers);
}

export interface WordPart { type: 'eq' | 'del' | 'add'; text: string }

/** What changed between two passages, in whole words. A formula counts as one word, so it is never marked in the middle. */
export function wordChanges(before: string, after: string): WordPart[] {
  const words = (s: string) => s.match(/\$\$[\s\S]*?\$\$|[^\s$]*\$[^$\n]*\$[^\s$]*|\s+|[^\s$]+|\$/g) ?? [];
  const parts: WordPart[] = [];
  let del = '';
  let add = '';
  let space = '';
  const flush = () => {
    if (del.trim()) parts.push({ type: 'del', text: del });
    if (add) parts.push({ type: 'add', text: add });
    del = add = '';
  };
  for (const op of diffSeq(words(before), words(after))) {
    if (op.type === 'eq') {
      // A space between two changed words belongs to the change: one mark over "two words" reads better than two marks.
      if ((del || add) && !op.a!.trim()) { space += op.a!; continue; }
      flush();
      const last = parts.at(-1);
      if (last?.type === 'eq') last.text += space + op.a!;
      else parts.push({ type: 'eq', text: space + op.a! });
      space = '';
      continue;
    }
    del += space;
    add += space;
    space = '';
    if (op.type === 'del') del += op.a!;
    else add += op.b!;
  }
  flush();
  if (space) parts.push({ type: 'eq', text: space });
  return parts;
}

// ---------- places and groups ----------

/** The short name of a place, at the start of a row. */
export function placeMark(p: BookPlace): string {
  if (p.kind === 'book') return 'Book';
  if (p.kind === 'intro') return `Ch. ${p.number ?? ''}`.trim();
  return p.number ?? (p.kind === 'exam' ? 'Exam' : p.kind === 'exercise' ? 'Exercise' : 'Section');
}

export function severityLine(n: Partial<Record<IssueSeverity, number>>): string {
  return SEVERITIES.filter((s) => n[s]).map((s) => `${n[s]} ${SEVERITY_LABEL[s].toLowerCase()}`).join(', ');
}

const SECTIONS_SHOWN = 4;
/** "17 findings, major, in sections 1.2, 2.1, 2.5, 4.3". */
export function groupLine(g: FindingGroupInfo): string {
  const levels = SEVERITIES.filter((s) => g.severities[s]);
  const level = levels.length > 1 ? severityLine(g.severities) : SEVERITY_LABEL[levels[0] ?? g.severity].toLowerCase();
  const shown = g.sections.slice(0, SECTIONS_SHOWN);
  const more = Math.max(g.sectionCount, g.sections.length) - shown.length;
  const where = !shown.length ? '' : `, in ${shown.length === 1 && more <= 0 ? 'section' : 'sections'} ${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
  return `${plural(g.count, 'finding')}, ${level}${where}`;
}

/** "4 sections and 2 exercises": what a fix of the group gives to the AI. */
export function sends(g: Pick<FindingGroupInfo, 'sectionCount' | 'questionCount'>): string {
  return and([g.sectionCount ? plural(g.sectionCount, 'section') : '', g.questionCount ? plural(g.questionCount, 'exercise') : ''].filter(Boolean)) || 'the text';
}

/** The groups that the AI can fix. */
export const largestFixable = (groups: FindingGroupInfo[]): FindingGroupInfo | null =>
  groups.filter((g) => g.fix).reduce<FindingGroupInfo | null>((best, g) => (!best || g.count > best.count ? g : best), null);

// ---------- answers ----------

export const STATE_WORD: Record<FindingRow['status'], string> = { open: 'Waits for your answer', proposed: 'Waits for your approval', fixed: 'Fixed', accepted: 'Accepted as it is', dismissed: 'Dismissed' };

/** What the message says after an answer. */
export function answered(answer: FindingAnswer, n: number, joined: boolean): string {
  const it = plural(n, 'finding');
  switch (answer) {
    case 'fix': return joined ? `${it} added to the fix job.` : `The AI is fixing ${it}.`;
    case 'accepted': return `${it} accepted as ${n === 1 ? 'it is' : 'they are'}.`;
    case 'dismissed': return `${it} dismissed.`;
    case 'fixed': return `${it} marked as fixed by hand.`;
    case 'open': return `${it} ${n === 1 ? 'waits' : 'wait'} for your answer again.`;
  }
}

export function answersLine(a: FindingsOverview['answers']): string {
  const n = a.fixed + a.dismissed + a.accepted;
  const parts = [a.fixed && `${a.fixed} fixed`, a.dismissed && `${a.dismissed} dismissed`, a.accepted && `${a.accepted} accepted as ${a.accepted === 1 ? 'it is' : 'they are'}`].filter(Boolean);
  return n ? `${n} answered: ${parts.join(', ')}.` : '';
}

/** "claude-sonnet-5-6" as "Claude Sonnet 5.6". */
export function modelText(model: string): string {
  return model.replace(/^.*\//, '').replace(/(\d)-(?=\d+(?:-|$))/g, '$1.').split('-').map((w) => (/^(gpt|ai)$/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}

// ---------- the checks ----------

/** "Last check: today at 11:05, what changed in 2 chapters". */
export function lastCheckLine(last: FindingsOverview['checks']['last'], now = new Date()): string {
  if (!last) return 'No check has read the book yet.';
  const s = last.scope;
  const what = 'exercises' in s ? plural(s.exercises, 'exercise') : s.mode === 'full' ? 'the whole book' : s.mode === 'sweep' ? `every section of ${plural(last.chapters, 'chapter')}` : s.mode === 'recheck' ? `the findings of ${plural(last.chapters, 'chapter')} once more` : `what changed in ${plural(last.chapters, 'chapter')}`;
  return `Last check: ${whenText(last.at, now).replace(/^on /, '')}, ${what}`;
}

/** Why no check can start now, or null. */
export function checksWait(o: Pick<FindingsOverview, 'fixJob' | 'job'>): { title: string; text: string } | null {
  if (o.fixJob) return { title: 'The checks wait until the fix job ends,', text: 'because the text is changing.' };
  if (o.job && (o.job.kind === 'review' || o.job.kind === 'align')) return { title: `${jobName(o.job)}:`, text: 'another check can start when this job ends.' };
  return null;
}

// ---------- the next action ----------

export interface NextAction {
  title: string;
  text: string;
  more: string;
  main: { do: 'fix-group'; kind: string; label: string } | { do: 'next-finding' | 'see-job' | 'export' | 'write' | 'check'; label: string };
  also: { do: 'see-job' | 'next-finding'; label: string } | null;
}

const seeJob = { do: 'see-job', label: 'See the job' } as const;
const nextFinding = { do: 'next-finding', label: 'Open the next finding' } as const;

/** Where the book stands in Review and the one thing to do next. `job`: the fix job, once it is loaded. */
export function nextAction(o: FindingsOverview, job: Pick<JobView, 'title' | 'progress' | 'run'> | null, hasText: boolean): NextAction {
  const wait = o.counts.answer;
  const waits = `${plural(wait, 'finding')} ${wait === 1 ? 'waits' : 'wait'} for your answer`;
  if (o.fixJob) {
    const name = job ? job.title.charAt(0).toLowerCase() + job.title.slice(1) : 'fixing findings';
    const done = job?.progress.done ?? 0;
    const title = o.fixJob.status === 'running' ? `The AI is working: ${name}.` : `The fix job is not finished: ${name}.`;
    return {
      title, text: done ? `${done} ${done === 1 ? 'is' : 'are'} fixed so far, and each fix shows what changed.` : '',
      more: wait ? `Meanwhile ${waits}.` : 'No other finding waits for your answer.',
      main: wait ? nextFinding : seeJob, also: wait ? seeJob : null,
    };
  }
  if (wait) {
    const g = largestFixable(o.groups);
    const title = `${waits}.`;
    const text = `The final export waits for ${wait === 1 ? 'it' : 'them'}, and a draft export is possible now.`;
    if (!g) return { title, text, more: 'Fix cannot help with what is left, so each finding needs your answer.', main: nextFinding, also: null };
    return {
      title, text,
      more: `Next: ${o.groups.length > 1 ? 'the largest group, ' : ''}"${g.label}". Fixing it sends ${sends(g)} to the AI.`,
      main: { do: 'fix-group', kind: g.key, label: g.count === 1 ? 'Fix 1 finding' : `Fix all ${g.count}` }, also: nextFinding,
    };
  }
  if (o.job && (o.job.kind === 'review' || o.job.kind === 'align')) {
    return { title: `${jobName(o.job)}.`, text: 'What it finds appears here.', more: '', main: seeJob, also: null };
  }
  if (o.answers.proposed) {
    const n = o.answers.proposed;
    return { title: `${plural(n, 'fix', 'fixes')} ${n === 1 ? 'waits' : 'wait'} for your approval in Write.`, text: 'Apply or discard each one there, next to the text it changes.', more: '', main: { do: 'write', label: 'Go to Write' }, also: null };
  }
  if (!hasText) return { title: 'There is no text to check yet.', text: 'Write the sections first. The checks read them and list here every problem they find.', more: '', main: { do: 'write', label: 'Go to Write' }, also: null };
  if (!o.checks.last) return { title: 'No check has read the book yet.', text: 'A check reads every section and lists here each problem it finds.', more: '', main: { do: 'check', label: 'Check the book' }, also: null };
  return {
    title: o.counts.all ? 'Every finding has an answer.' : 'The last check found nothing to answer.', text: answersLine(o.answers), more: 'Next: step 6, Export.',
    main: { do: 'export', label: 'Go to Export' }, also: null,
  };
}

/** The counts of the fix job in one sentence: "27 fixed, 3 being fixed now, 8 in the queue, 1 could not be fixed." */
export const fixCounts = (job: Pick<JobView, 'progress' | 'run'>): string => [job.progress.done ? `${job.progress.done} fixed` : '', countsLine(job).replace(/\.$/, '')].filter(Boolean).join(', ').concat('.');

/**
 * A passage as running text, for the marks inside it: a box is its title and its text, a heading its words, and a formula of
 * its own has no empty lines around it. The boxes themselves are in "Before and after".
 */
export function flowText(source: string, numbers?: Record<string, string>): string {
  return passageSource(source, numbers)
    .replace(/^\s*:{3,}\w+(?:\{(.*)\})?[ \t]*$/gm, (_, attrs: string | undefined) => attr(attrs ?? '', 'title'))
    .replace(/^\s*:{3,}[ \t]*$/gm, '')
    .replace(/^#{1,6} +/gm, '')
    .replace(/\s*(\$\$[\s\S]*?\$\$)\s*/g, '\n$1\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Before and after in one text. A change that running text does not show, such as another kind of box, is marked in the source. */
export function markedParts(before: string, after: string, numbers?: Record<string, string>): WordPart[] {
  const [a, b] = [flowText(before, numbers), flowText(after, numbers)];
  return a === b ? wordChanges(passageSource(before, numbers), passageSource(after, numbers)) : wordChanges(a, b);
}

/** The refused changes: the ones on the screen each with its reason, and the others counted by reason, because their place is not loaded. */
export function refusedLines<C extends { id: string }>(refused: { id: string; reason: string }[], loaded: C[]): [{ change: C; reason: string }[], [reason: string, n: number][]] {
  const known: { change: C; reason: string }[] = [];
  const others = new Map<string, number>();
  for (const { id, reason } of refused) {
    const change = loaded.find((c) => c.id === id);
    if (change) known.push({ change, reason });
    else others.set(reason, (others.get(reason) ?? 0) + 1);
  }
  return [known, [...others]];
}
