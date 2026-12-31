import { bookQuestionIds } from '@smartbuilder/content/questionIds';
import type { BookPlace, Question } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { effectiveOutline } from './outline.ts';

export interface BookPlaces {
  /** A section, or a chapter for its introduction. Null when the outline does not have it. */
  node(nodeId: string): BookPlace | null;
  /** Null when the question no longer exists. */
  question(questionId: string): BookPlace | null;
  /** Sorts by place: each chapter with its introduction, its sections, its exercises and its exam questions. What has no place comes last. */
  order(nodeId: string | null, questionId: string | null): number;
}

/** The characters JavaScript's trim() removes, so that SQL and the export agree on which texts are empty. */
const BLANK = `char(9,10,11,12,13,32,160,5760,${Array.from({ length: 11 }, (_, i) => 8192 + i).join(',')},8232,8233,8239,8287,12288,65279)`;
const hasText = (column: string) => `trim(${column}, ${BLANK}) <> ''`;

const CHAPTER = 1_000_000;
const QUESTIONS = 100_000;
const NOWHERE = Number.MAX_SAFE_INTEGER;

/**
 * Where the sections and the questions of a book are, with the numbers the book shows. No text is loaded. The numbers of the
 * questions are worked out at the first question asked for, because most callers need only sections.
 */
export function bookPlaces(ctx: AppContext, projectId: string): BookPlaces {
  const chapters = effectiveOutline(ctx, projectId)?.revision.outline.chapters ?? [];
  const nodes = new Map<string, { place: BookPlace; order: number }>();
  chapters.forEach((c, i) => {
    nodes.set(c.id, { place: { kind: 'intro', number: `${i + 1}`, title: c.title, nodeId: c.id, questionId: null }, order: i * CHAPTER });
    c.sections.forEach((s, j) => nodes.set(s.id, { place: { kind: 'section', number: `${i + 1}.${j + 1}`, title: s.title, nodeId: s.id, questionId: null }, order: i * CHAPTER + j + 1 }));
  });

  let numbered: Map<string, { place: BookPlace; order: number }> | null = null;
  const questions = () => (numbered ??= readQuestions());
  const readQuestions = () => {
    // The newest current revision of a node is its text, as currentHeads reads it.
    const written = new Map(ctx.db.all<{ node_id: string; written: number }>(`SELECT node_id, ${hasText('markdown')} AS written FROM content_revisions WHERE project_id = ? AND status = 'current' ORDER BY rowid`, projectId)
      .map((r) => [r.node_id, !!r.written]));
    const rows = ctx.db.all<Pick<Question, 'id' | 'kind' | 'chapterId' | 'examDate' | 'number'> & { stated: number }>(
      `SELECT id, kind, chapter_id AS chapterId, exam_date AS examDate, number, ${hasText('statement')} AS stated FROM questions WHERE project_id = ? ORDER BY rowid`, projectId);
    const numbers = bookQuestionIds(
      chapters.map((c, i) => ({ chapterId: c.id, number: i + 1, hasText: [c.id, ...c.sections.map((s) => s.id)].some((id) => written.get(id)) })),
      // The numbering asks only whether there is a statement.
      rows.map((r) => ({ ...r, statement: r.stated ? '-' : '' })));
    // `numbers` lists the questions as the book does. The ones with no number follow them.
    const rank = new Map([...numbers.keys()].map((id, i) => [id, i]));
    return new Map(rows.map((r, i) => {
      const chapter = r.chapterId ? nodes.get(r.chapterId) : undefined;
      const place: BookPlace = { kind: r.kind === 'exam' ? 'exam' : 'exercise', number: numbers.get(r.id) ?? null, title: chapter?.place.title ?? '', nodeId: r.chapterId, questionId: r.id };
      return [r.id, { place, order: chapter ? chapter.order + QUESTIONS + (rank.get(r.id) ?? rows.length + i) : NOWHERE }];
    }));
  };

  return {
    node: (nodeId) => nodes.get(nodeId)?.place ?? null,
    question: (questionId) => questions().get(questionId)?.place ?? null,
    order: (nodeId, questionId) => (questionId ? questions().get(questionId)?.order : undefined) ?? (nodeId ? nodes.get(nodeId)?.order : undefined) ?? NOWHERE,
  };
}
