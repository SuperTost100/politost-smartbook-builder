// What the Questions view of Write reads: the counts first, then 25 questions at a time, then one question in full.
import type { Difficulty, Question, QuestionKind, QuestionOrigin, QuestionStatus } from './index.ts';
import type { QuestionNeeds } from './path.ts';

export const QUESTION_NEEDS = ['garbled', 'no-solution', 'no-topic', 'removed-topic'] as const;
export type QuestionNeed = (typeof QUESTION_NEEDS)[number];
export type QuestionPart = 'statement' | 'hint' | 'solution';

/** One line of the list by chapter and topic. `place` names it in a filter; its form is the service's own. */
export interface QuestionPlace {
  place: string;
  topicId: string | null;
  name: string;
  questions: number;
  drafts: number;
  /** How many exercises the book should have on this topic, and how many it has (drafts outside the book do not count). Null where there is no target. */
  target: { wanted: number; inBook: number } | null;
}

export interface QuestionChapter { chapterId: string; number: number; title: string; questions: number; drafts: number; topics: QuestionPlace[] }

/** The counts of one tab, Exercises or Exam practice. Every question is in exactly one place. */
export interface QuestionTab {
  total: number;
  verified: number;
  drafts: number;
  /** Questions whose check found a problem, or that could not be read. */
  withIssue: number;
  /** Drafts taken from a file as its text layer has them: no model has read them from the page yet. */
  draftsAsFound: number;
  /** Questions the exported book holds. */
  inBook: number;
  needs: QuestionNeeds;
  /** Of `needs.garbled`, how many the exported book holds, and how many come from the author's files. */
  garbledInBook: number;
  garbledFromFiles: number;
  chapters: QuestionChapter[];
  noTopic: QuestionPlace;
  /** Topics that no section of the outline treats any more. */
  removed: QuestionPlace[];
  /** Questions an unfinished job reads or checks: in work now, and waiting for their turn. */
  busy: { now: number; queued: number };
}

export type QuestionOverview = Record<QuestionKind, QuestionTab>;

/** Query of the list and of a question opened from it. */
export interface QuestionFilter {
  kind?: QuestionKind;
  place?: string;
  need?: QuestionNeed;
  chapter?: string;
  topic?: string;
  origin?: QuestionOrigin;
  status?: QuestionStatus;
  search?: string;
}

export interface QuestionRow {
  id: string;
  kind: QuestionKind;
  /** The number in the exported book ("E3.2"). Null for a question the book does not hold. */
  bookId: string | null;
  number: string | null;
  examGroup: string | null;
  /** The start of the statement, long enough for the line that shows it. */
  statement: string;
  status: QuestionStatus;
  origin: QuestionOrigin;
  difficulty: Difficulty;
  /** Whether the question has a chapter of the book. */
  hasChapter: boolean;
  needs: QuestionNeed[];
  busy: 'now' | 'queued' | null;
  /** The AI changed it and the author has not pressed Keep or Undo yet. */
  changedByAi: boolean;
}

/** What reading a set of questions again would send. `inBook` of them are in the exported book, and those are also checked again. */
export interface ReadAgainScope { questions: number; pages: number; files: number; inBook: number }

export interface QuestionList { total: number; offset: number; items: QuestionRow[]; readAgain: ReadAgainScope }

export interface QuestionDetail {
  question: Question;
  bookId: string | null;
  inBook: boolean;
  needs: QuestionNeed[];
  /** The parts whose text looks garbled. */
  garbled: QuestionPart[];
  place: string;
  /** Where the question was found. Null for one written by the AI or by hand. `pages` are indexes from 0 with the label printed in the file. */
  source: { resourceId: string; filename: string; pages: { idx: number; label: string }[] } | null;
  /** Why the page cannot be read again, or null when it can. */
  readAgain: { possible: boolean; why: 'edited' | 'no-page' | 'left-out' | null; pages: number };
  busy: { state: 'now' | 'queued'; doing: 'read' | 'check' | 'fix'; runId: string } | null;
  /** The last reading asked for with "Read again with AI", when it left the text as it was. */
  lastReading: { at: string; outcome: 'unreadable' | 'failed' | 'unchanged' | 'edited'; message: string } | null;
  /** Where the question stands in the filter it was opened from. Without a filter that is its own place. `index` is null when it no longer matches. */
  at: { index: number | null; total: number; previous: string | null; next: string | null };
}
