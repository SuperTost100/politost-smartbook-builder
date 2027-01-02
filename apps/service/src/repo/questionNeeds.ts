import type { Outline, QuestionNeed, QuestionNeeds, QuestionPart } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { json } from '../db/db.ts';
import { garbledParts } from '../extract/garbled.ts';
import type { Rec } from './util.ts';

/** What is read off a question's text once per revision, because the books list asks for it at every load. */
interface TextFacts { rev: number; garbled: QuestionPart[]; hasStatement: boolean; hasSolution: boolean }

// Per data folder, by question id. A question whose text changes gets a new rev, so an old entry is never used again.
const known = new WeakMap<AppContext['db'], Map<string, TextFacts>>();

/** A question of a book without its text, with what its text says about it. */
export interface QuestionLight {
  id: string;
  rev: number;
  kind: 'exercise' | 'exam';
  origin: 'authentic' | 'adapted' | 'generated';
  status: 'draft' | 'verified' | 'issue';
  difficulty: 'facile' | 'medio' | 'difficile';
  resourceId: string | null;
  pageFrom: number | null;
  pageTo: number | null;
  examGroup: string | null;
  examDate: string | null;
  number: string | null;
  chapterId: string | null;
  topicIds: string[];
  imported: boolean;
  edited: boolean;
  text: TextFacts;
}

/** Every question of a book in the order it was stored. Only the texts that changed since the last call are read. */
export function questionLights(ctx: AppContext, projectId: string): QuestionLight[] {
  let cache = known.get(ctx.db);
  if (!cache) known.set(ctx.db, cache = new Map());
  const rows = ctx.db.all<Rec>(
    `SELECT id, rev, kind, origin, status, difficulty, resource_id, page_from, page_to, exam_group, exam_date, number, chapter_id, topic_ids,
       imported_at IS NOT NULL AS imported, edited_at IS NOT NULL AS edited FROM questions WHERE project_id = ? ORDER BY rowid`, projectId);
  return rows.map((r) => {
    const rev = Number(r.rev);
    let text = cache.get(r.id);
    if (text?.rev !== rev) {
      const t = ctx.db.get<Record<QuestionPart, string>>('SELECT statement, hint, solution FROM questions WHERE id = ?', r.id)!;
      text = { rev, garbled: garbledParts(t), hasStatement: !!t.statement.trim(), hasSolution: !!t.solution.trim() };
      cache.set(r.id, text);
    }
    return {
      id: r.id, rev, kind: r.kind, origin: r.origin, status: r.status, difficulty: r.difficulty, resourceId: r.resource_id ?? null, pageFrom: r.page_from ?? null,
      pageTo: r.page_to ?? null, examGroup: r.exam_group ?? null, examDate: r.exam_date ?? null, number: r.number ?? null, chapterId: r.chapter_id ?? null,
      topicIds: json<string[]>(r.topic_ids, []), imported: !!r.imported, edited: !!r.edited, text,
    };
  });
}

/** The topics of the map, and the chapters of the outline the book uses with the topics each one treats. */
export interface BookTopics {
  names: Map<string, { name: string; priority: string }>;
  /** Null before there is an outline: then no topic counts as removed. */
  chapters: { id: string; title: string; sectionIds: string[]; topicIds: string[] }[] | null;
}

export function bookTopics(ctx: AppContext, projectId: string): BookTopics {
  // The approved outline, or the latest when none is approved, as `effectiveOutline` picks it. Read without its schema: this runs for every book of the books list.
  const row = ctx.db.get<{ outline: string }>(
    `SELECT outline FROM outline_revisions WHERE project_id = ?1 ORDER BY id = (SELECT outline_rev_id FROM projects WHERE id = ?1) DESC, rowid DESC LIMIT 1`, projectId);
  const outline = row ? json<Pick<Outline, 'chapters'>>(row.outline, { chapters: [] }) : null;
  return {
    names: new Map(ctx.db.all<{ id: string; name: string; priority: string }>('SELECT id, name, priority FROM topics WHERE project_id = ? ORDER BY rowid', projectId).map((t) => [t.id, t])),
    chapters: outline && outline.chapters.map((c) => ({ id: c.id, title: c.title, sectionIds: (c.sections ?? []).map((s) => s.id), topicIds: [...new Set((c.sections ?? []).flatMap((s) => s.topicIds ?? []))] })),
  };
}

/** The one place a question has in the list: a topic of a chapter, a topic no section treats any more, or none. */
export type Home = { group: 'topic'; chapterId: string; topicId: string } | { group: 'removed'; topicId: string } | { group: 'none' };

/**
 * Finds the home of each question. A question filed in a chapter goes under its first topic that this chapter treats, any
 * other one under its first topic that any chapter treats. A topic that is only in the map is a removed one. An id that is
 * not in the map either (Map topics was run again since) names nothing, so the question has no topic.
 */
export function homeFinder(topics: BookTopics): (q: Pick<QuestionLight, 'chapterId' | 'topicIds'>) => Home {
  const treats = new Map((topics.chapters ?? []).map((c) => [c.id, new Set(c.topicIds)]));
  const chapterOf = new Map<string, string>();
  for (const c of topics.chapters ?? []) for (const t of c.topicIds) if (!chapterOf.has(t)) chapterOf.set(t, c.id);
  return (q) => {
    const ids = q.topicIds.filter((t) => topics.names.has(t));
    const own = q.chapterId ? treats.get(q.chapterId) : undefined;
    const here = own && ids.find((t) => own.has(t));
    if (here) return { group: 'topic', chapterId: q.chapterId!, topicId: here };
    const treated = ids.find((t) => chapterOf.has(t));
    if (treated) return { group: 'topic', chapterId: chapterOf.get(treated)!, topicId: treated };
    return ids.length ? { group: 'removed', topicId: ids[0]! } : { group: 'none' };
  };
}

export const needsOf = (q: QuestionLight, home: Home, hasOutline: boolean): QuestionNeed[] => [
  ...(q.text.garbled.length ? ['garbled' as const] : []),
  ...(q.text.hasSolution ? [] : ['no-solution' as const]),
  ...(home.group === 'none' ? ['no-topic' as const] : []),
  ...(home.group === 'removed' && hasOutline ? ['removed-topic' as const] : []),
];

export function countNeeds(needs: Iterable<QuestionNeed[]>): QuestionNeeds {
  const n: QuestionNeeds = { garbled: 0, noSolution: 0, noTopic: 0, removedTopic: 0 };
  for (const list of needs) for (const need of list) n[({ garbled: 'garbled', 'no-solution': 'noSolution', 'no-topic': 'noTopic', 'removed-topic': 'removedTopic' } as const)[need]]++;
  return n;
}

/** How many questions of the book need a look, by reason. */
export function questionNeeds(ctx: AppContext, projectId: string): QuestionNeeds {
  const lights = questionLights(ctx, projectId);
  if (!lights.length) return countNeeds([]);
  const topics = bookTopics(ctx, projectId);
  const home = homeFinder(topics);
  return countNeeds(lights.map((q) => needsOf(q, home(q), !!topics.chapters)));
}
