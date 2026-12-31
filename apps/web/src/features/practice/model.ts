// What the Questions view reads from its address, and the words it puts on questions and filters.
import type { QuestionFilter, QuestionKind, QuestionNeed, QuestionOrigin, QuestionPart, QuestionPlace, QuestionStatus, QuestionTab } from '@smartbuilder/domain';
import { QUESTION_NEEDS } from '@smartbuilder/domain';
import { plural } from '../../lib/format';

export const PAGE_SIZE = 25;
export const ORIGINS: QuestionOrigin[] = ['authentic', 'adapted', 'generated'];
export const STATUSES: QuestionStatus[] = ['draft', 'verified', 'issue'];
export const STATUS_LABEL: Record<QuestionStatus, string> = { draft: 'draft', verified: 'verified', issue: 'has a finding' };
export const STATUS_TONE: Record<QuestionStatus, string> = { draft: '', verified: ' ui-badge--success', issue: ' ui-badge--danger' };
export const NEED_LABEL: Record<QuestionNeed, string> = { garbled: 'Text looks garbled', 'no-solution': 'No solution', 'no-topic': 'No topic', 'removed-topic': 'Topic removed from the book' };
export const NEED_BADGE: Record<QuestionNeed, string> = { garbled: 'text garbled', 'no-solution': 'no solution', 'no-topic': 'no topic', 'removed-topic': 'topic removed' };
export const PART_LABEL: Record<QuestionPart, string> = { statement: 'Statement', hint: 'Hint', solution: 'Solution' };

export const noun = (kind: QuestionKind, n: number) => (kind === 'exam' ? plural(n, 'exam question') : plural(n, 'exercise'));
export const needCount = (t: QuestionTab, need: QuestionNeed) => ({ garbled: t.needs.garbled, 'no-solution': t.needs.noSolution, 'no-topic': t.needs.noTopic, 'removed-topic': t.needs.removedTopic })[need];

/** The keys of the address that filter the list. `tab` and `q` (the open question) do not. */
export const FILTER_KEYS = ['need', 'chapter', 'topic', 'origin', 'status', 'search'] as const;

const oneOf = <T extends string>(list: readonly T[], v: string | null): T | undefined => list.find((x) => x === v);

/** The filter in the address, or null when it names none: then the list is folded by chapter and topic. A value nobody knows is dropped. */
export function filterOf(params: URLSearchParams): Omit<QuestionFilter, 'kind' | 'place'> | null {
  const f = {
    need: oneOf(QUESTION_NEEDS, params.get('need')), chapter: params.get('chapter') || undefined, topic: params.get('topic') || undefined,
    origin: oneOf(ORIGINS, params.get('origin')), status: oneOf(STATUSES, params.get('status')), search: params.get('search')?.trim() || undefined,
  };
  return Object.values(f).some(Boolean) ? f : null;
}

const NEED_TITLE: Record<QuestionNeed, (n: number, kind: QuestionKind) => string> = {
  garbled: (n, k) => `${noun(k, n)} ${n === 1 ? 'looks' : 'look'} garbled`,
  'no-solution': (n, k) => `${noun(k, n)} without a solution`,
  'no-topic': (n, k) => `${noun(k, n)} without a topic`,
  'removed-topic': (n, k) => `${noun(k, n)} on a topic removed from the book`,
};

/** The heading of a filtered list. A need alone has its own sentence. */
export function filterTitle(f: Omit<QuestionFilter, 'kind' | 'place'>, kind: QuestionKind, total: number): string {
  const others = Object.entries(f).some(([k, v]) => k !== 'need' && v);
  return f.need && !others ? NEED_TITLE[f.need](total, kind) : `${noun(kind, total)} ${total === 1 ? 'matches' : 'match'} the filters`;
}

/** The label of a question in a list: its number in the book, or the one its file gives it. */
export function questionLabel(q: { bookId: string | null; number: string | null; examGroup: string | null }): string {
  return q.bookId ?? ([q.examGroup, q.number && `${/^\d/.test(q.number) ? 'no. ' : ''}${q.number}`].filter(Boolean).join(', ') || 'No number yet');
}

/** "22 questions in 4 topics, 10 drafts" without the parts that are zero. */
export function countLine(questions: number, drafts: number, topics?: number): string {
  if (!questions) return 'no questions';
  const where = topics === undefined ? '' : ` in ${plural(topics, 'topic')}`;
  return `${plural(questions, 'question')}${where}${drafts === 0 ? '' : drafts === questions ? ', all drafts' : `, ${plural(drafts, 'draft')}`}`;
}

/** Where a topic stands against its target. The target counts the exercises of the book, so a draft without a chapter does not help to meet it. */
export function targetLine(p: Pick<QuestionPlace, 'target'>): string | null {
  if (!p.target) return null;
  const missing = p.target.wanted - p.target.inBook;
  return missing <= 0 ? `target ${p.target.wanted}, met` : `target ${p.target.wanted}, ${missing} missing`;
}

/** "108 verified, 720 drafts taken from your files as they were". */
export function tabLine(t: QuestionTab): string {
  const written = t.drafts - t.draftsAsFound;
  return [
    t.verified && `${t.verified} verified`,
    t.draftsAsFound && `${plural(t.draftsAsFound, 'draft')} taken from your files as they were`,
    written && (t.draftsAsFound ? `${plural(written, 'other draft')}` : plural(written, 'draft')),
    t.withIssue && `${t.withIssue} with a finding`,
  ].filter(Boolean).join(', ');
}

/** "Claude and Codex": the models a job sends something to, each named once. Null while the settings load. */
export function joinNames(names: (string | null)[]): string | null {
  const list = [...new Set(names.filter((n): n is string => !!n))];
  return list.length ? list.join(list.length > 2 ? ', ' : ' and ').replace(/, ([^,]*)$/, ' and $1') : null;
}
