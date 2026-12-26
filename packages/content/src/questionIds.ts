// The numbers of the book's questions (E1.2, X2023-1), shared by the compiler, which writes them, and Practice, which shows them.
import type { Question } from '@smartbuilder/domain';

const natural = new Intl.Collator('en', { numeric: true });
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The questions of one kind in the order of the book, each with its number. `questions` are the ones in the book, and
 * `chapterNumberById` its chapters. Exercises are numbered per chapter, exam questions per year.
 */
export function numberQuestions<Q extends Pick<Question, 'id' | 'kind' | 'chapterId' | 'examDate' | 'number'>>(
  kind: Question['kind'],
  questions: Q[],
  chapterNumberById: Map<string, number>,
): { q: Q; id: string; chapter: number | null }[] {
  const chapterOf = (q: Q) => (q.chapterId ? chapterNumberById.get(q.chapterId) ?? null : null);
  const chap = (q: Q) => chapterOf(q) ?? Number.POSITIVE_INFINITY;
  const items = questions.filter((q) => q.kind === kind);
  if (kind === 'exercise') {
    items.sort((a, b) => chap(a) - chap(b) || natural.compare(a.id, b.id));
  } else {
    items.sort((a, b) => cmp(a.examDate ?? '9999', b.examDate ?? '9999') || chap(a) - chap(b) || natural.compare(a.number ?? '', b.number ?? '') || natural.compare(a.id, b.id));
  }
  const counters = new Map<string, number>();
  const nextN = (k: string) => {
    const n = (counters.get(k) ?? 0) + 1;
    counters.set(k, n);
    return n;
  };
  return items.map((q) => {
    const chapter = chapterOf(q);
    if (kind === 'exercise') return { q, chapter, id: `E${chapter ?? 0}.${nextN(`E${chapter ?? 0}`)}` };
    const year = /^(\d{4})/.exec(q.examDate ?? '')?.[1];
    return { q, chapter, id: year ? `X${year}-${nextN(`X${year}`)}` : `X${nextN('X')}` };
  });
}

/**
 * The number of each question in the exported book, by question id. As in the export, the book holds the questions with a
 * statement whose chapter has text; any other question has no number yet.
 */
export function bookQuestionIds(
  chapters: { chapterId: string; number: number; hasText: boolean }[],
  questions: Pick<Question, 'id' | 'kind' | 'chapterId' | 'examDate' | 'number' | 'statement'>[],
): Map<string, string> {
  const numbers = new Map(chapters.filter((c) => c.hasText).map((c) => [c.chapterId, c.number]));
  const inBook = questions.filter((q) => q.chapterId && numbers.has(q.chapterId) && q.statement.trim());
  return new Map((['exercise', 'exam'] as const).flatMap((kind) => numberQuestions(kind, inBook, numbers)).map((x) => [x.q.id, x.id]));
}
