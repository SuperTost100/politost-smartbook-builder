// The Questions view of Write: counts, lists of 25 and one question in full. No answer here holds the text of every question.
import { bookQuestionIds } from '@smartbuilder/content/questionIds';
import type { QuestionDetail, QuestionFilter, QuestionList, QuestionOverview, QuestionPlace, QuestionRow, QuestionTab, ReadAgainScope } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { json } from '../db/db.ts';
import { getProject } from './projects.ts';
import { getQuestion } from './questions.ts';
import { bookTopics, countNeeds, homeFinder, needsOf, questionLights, type BookTopics, type Home, type QuestionLight } from './questionNeeds.ts';
import { inBookSql, placeholders, type Rec } from './util.ts';

/** At most this many pages are read for one question, from its first one. */
export const MAX_PAGES_PER_QUESTION = 4;

/** The pages a question is read from: its own range, at most MAX_PAGES_PER_QUESTION from its first page. */
export function questionPages(q: { pageFrom: number | null; pageTo: number | null }): number[] {
  if (q.pageFrom === null) return [];
  const last = Math.min(q.pageTo ?? q.pageFrom, q.pageFrom + MAX_PAGES_PER_QUESTION - 1);
  return Array.from({ length: last - q.pageFrom + 1 }, (_, i) => q.pageFrom! + i);
}

export interface QuestionWork { state: 'now' | 'queued'; doing: 'read' | 'check' | 'fix'; runId: string }

/** What an unfinished job still does to each question. The task in work now comes before one that waits. */
export function questionsInWork(ctx: AppContext, projectId: string): Map<string, QuestionWork> {
  const rows = ctx.db.all<{ kind: string; state: string; input: string; runId: string }>(
    `SELECT t.kind, t.state, t.input, t.run_id AS runId FROM runs r JOIN tasks t ON t.run_id = r.id
     WHERE r.project_id = ? AND r.status IN ('running', 'pausing', 'paused', 'waiting', 'cancelling')
       AND t.kind IN ('question.session', 'question.import', 'question.verify', 'question.revise') AND t.state NOT IN ('succeeded', 'failed', 'cancelled', 'skipped')
     ORDER BY t.created_at, t.rowid`, projectId);
  const out = new Map<string, QuestionWork>();
  for (const r of rows) {
    const input = json<{ questionId?: string; questionIds?: string[] }>(r.input, {});
    const state = r.state === 'running' ? 'now' : 'queued';
    // A reading of a whole session counts for its questions only while it runs: each of them also has an import that waits for it.
    const ids = r.kind === 'question.session' ? (state === 'now' ? input.questionIds ?? [] : []) : input.questionId ? [input.questionId] : [];
    for (const id of ids) {
      if (!out.has(id) || (state === 'now' && out.get(id)!.state !== 'now')) out.set(id, { state, doing: r.kind === 'question.verify' ? 'check' : r.kind === 'question.revise' ? 'fix' : 'read', runId: r.runId });
    }
  }
  return out;
}

interface Book {
  lights: QuestionLight[];
  topics: BookTopics;
  home: Map<string, Home>;
  /** The numbers of the exported book. A question without one is not in it. */
  ids: Map<string, string>;
}

function readBook(ctx: AppContext, projectId: string): Book {
  const lights = questionLights(ctx, projectId);
  const topics = bookTopics(ctx, projectId);
  const homeOf = homeFinder(topics);
  const written = new Set(ctx.db.all<{ node_id: string }>(`SELECT node_id FROM content_revisions WHERE project_id = ? AND status = 'current' AND trim(markdown) <> ''`, projectId).map((r) => r.node_id));
  const chapters = (topics.chapters ?? []).map((c, i) => ({ chapterId: c.id, number: i + 1, hasText: written.has(c.id) || c.sectionIds.some((s) => written.has(s)) }));
  return {
    lights, topics, home: new Map(lights.map((q) => [q.id, homeOf(q)])),
    ids: bookQuestionIds(chapters, lights.map((q) => ({ id: q.id, kind: q.kind, chapterId: q.chapterId, examDate: q.examDate, number: q.number, statement: q.text.hasStatement ? 'x' : '' }))),
  };
}

const placeOf = (h: Home) => (h.group === 'topic' ? `topic:${h.chapterId}:${h.topicId}` : h.group === 'removed' ? `removed:${h.topicId}` : 'none');

export function questionOverview(ctx: AppContext, projectId: string): QuestionOverview {
  const { options } = getProject(ctx, projectId);
  const book = readBook(ctx, projectId);
  const work = questionsInWork(ctx, projectId);
  const tab = (kind: QuestionLight['kind']): QuestionTab => {
    const all = book.lights.filter((q) => q.kind === kind);
    const byPlace = new Map<string, QuestionLight[]>();
    for (const q of all) {
      const at = placeOf(book.home.get(q.id)!);
      byPlace.set(at, [...(byPlace.get(at) ?? []), q]);
    }
    const inBook = all.filter((q) => book.ids.has(q.id));
    const drafts = (list: QuestionLight[]) => list.filter((q) => q.status === 'draft').length;
    const row = (home: Home): QuestionPlace => {
      const list = byPlace.get(placeOf(home)) ?? [];
      const topic = home.group === 'none' ? undefined : book.topics.names.get(home.topicId);
      const wanted = home.group === 'topic' && kind === 'exercise' ? (topic?.priority === 'high' ? options.exercisesPerHotTopic : options.exercisesPerTopic) : 0;
      return {
        place: placeOf(home), topicId: home.group === 'none' ? null : home.topicId, name: topic?.name ?? 'No topic', questions: list.length, drafts: drafts(list),
        target: wanted > 0 && home.group === 'topic' ? { wanted, inBook: inBook.filter((q) => q.topicIds.includes(home.topicId)).length } : null,
      };
    };
    const needs = all.map((q) => needsOf(q, book.home.get(q.id)!, !!book.topics.chapters));
    const garbled = all.filter((q) => q.text.garbled.length);
    const busy = all.flatMap((q) => work.get(q.id) ?? []);
    return {
      total: all.length, verified: all.filter((q) => q.status === 'verified').length, drafts: drafts(all), withIssue: all.filter((q) => q.status === 'issue').length,
      draftsAsFound: all.filter((q) => q.status === 'draft' && q.origin === 'authentic' && !q.imported && !q.edited).length, inBook: inBook.length,
      needs: countNeeds(needs), garbledInBook: garbled.filter((q) => book.ids.has(q.id)).length, garbledFromFiles: garbled.filter((q) => q.origin !== 'generated').length,
      chapters: (book.topics.chapters ?? []).map((c, i) => {
        // A topic that left the map since the outline was approved has no name and no question.
        const topics = c.topicIds.filter((t) => book.topics.names.has(t)).map((topicId) => row({ group: 'topic', chapterId: c.id, topicId }));
        return { chapterId: c.id, number: i + 1, title: c.title, questions: topics.reduce((n, t) => n + t.questions, 0), drafts: topics.reduce((n, t) => n + t.drafts, 0), topics };
      }),
      noTopic: row({ group: 'none' }),
      removed: [...book.topics.names.keys()].map((topicId) => row({ group: 'removed', topicId })).filter((r) => r.questions),
      busy: { now: busy.filter((b) => b.state === 'now').length, queued: busy.filter((b) => b.state === 'queued').length },
    };
  };
  return { exercise: tab('exercise'), exam: tab('exam') };
}

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ');

/** The questions a filter matches, in the order they are stored; a number searched for puts its own question first. */
function matching(ctx: AppContext, projectId: string, book: Book, f: QuestionFilter): QuestionLight[] {
  const wanted = f.search?.trim() ? plain(f.search.trim()) : '';
  const rows = wanted ? ctx.db.all<Rec>('SELECT id, statement, number, exam_group FROM questions WHERE project_id = ?', projectId) : [];
  const found = wanted && new Set(rows.filter((r) => plain(`${book.ids.get(r.id) ?? ''} ${r.statement} ${r.exam_group ?? ''} ${r.number ?? ''}`).includes(wanted)).map((r) => r.id as string));
  // The question with exactly the number asked for comes first: "E3.2" is also part of E3.20.
  const exact = new Set(rows.filter((r) => plain(book.ids.get(r.id) ?? '') === wanted || plain(r.number ?? '') === wanted).map((r) => r.id as string));
  const list = book.lights.filter((q) => {
    const home = book.home.get(q.id)!;
    return (!f.kind || q.kind === f.kind) && (!f.origin || q.origin === f.origin) && (!f.status || q.status === f.status)
      && (!f.topic || q.topicIds.includes(f.topic)) && (!f.chapter || q.chapterId === f.chapter || (home.group === 'topic' && home.chapterId === f.chapter))
      && (!f.place || placeOf(home) === f.place) && (!f.need || needsOf(q, home, !!book.topics.chapters).includes(f.need)) && (!found || found.has(q.id));
  });
  return list.sort((a, b) => Number(exact.has(b.id)) - Number(exact.has(a.id)));
}

/** The sources a page can be read from: the ones the book uses, as `transcribePage` asks for. */
const usableSources = (ctx: AppContext, projectId: string) => new Set(ctx.db.all<{ id: string }>(`SELECT r.id FROM resources r WHERE r.project_id = ? AND ${inBookSql('r')}`, projectId).map((r) => r.id));

/** Why a question cannot be read again from its page, or null when it can. The text the author edited is theirs. */
function readAgainBlock(q: QuestionLight, sources: Set<string>): QuestionDetail['readAgain']['why'] {
  return q.edited ? 'edited' : q.origin === 'generated' || q.resourceId === null || q.pageFrom === null ? 'no-page' : sources.has(q.resourceId) ? null : 'left-out';
}

/**
 * The questions of a filter, or of a list, that can be read again now. Under "Text looks garbled" a question whose hint is the
 * only garbled part is left out: the files print the hints on pages of their own, which the reading of a question does not see.
 */
export function questionsToReadAgain(ctx: AppContext, projectId: string, what: { questionIds?: string[]; filter?: QuestionFilter }): (QuestionLight & { inBook: boolean })[] {
  const book = readBook(ctx, projectId);
  const asked = what.questionIds && new Set(what.questionIds);
  return readable(ctx, projectId, asked ? book.lights.filter((q) => asked.has(q.id)) : matching(ctx, projectId, book, what.filter ?? {}), what.filter)
    .map((q) => ({ ...q, inBook: book.ids.has(q.id) }));
}

function readable(ctx: AppContext, projectId: string, list: QuestionLight[], filter?: QuestionFilter): QuestionLight[] {
  const sources = usableSources(ctx, projectId);
  const work = questionsInWork(ctx, projectId);
  return list.filter((q) => !work.has(q.id) && readAgainBlock(q, sources) === null && (filter?.need !== 'garbled' || q.text.garbled.some((p) => p !== 'hint')));
}

function scopeOf(list: QuestionLight[], book: Book): ReadAgainScope {
  return { questions: list.length, pages: new Set(list.flatMap((q) => questionPages(q).map((p) => `${q.resourceId}:${p}`))).size, files: new Set(list.map((q) => q.resourceId)).size, inBook: list.filter((q) => book.ids.has(q.id)).length };
}

/** Enough of a statement for one line of the list: the screen cuts it at 150 characters without breaking a formula. */
const PREVIEW_CHARS = 900;

export function questionList(ctx: AppContext, projectId: string, filter: QuestionFilter, page: { offset?: number; limit?: number } = {}): QuestionList {
  const book = readBook(ctx, projectId);
  const list = matching(ctx, projectId, book, filter);
  const offset = page.offset ?? 0;
  const shown = list.slice(offset, offset + (page.limit ?? 25));
  const marks = placeholders(shown.length);
  const ids = shown.map((q) => q.id);
  const text = new Map(ids.length ? ctx.db.all<{ id: string; s: string }>(`SELECT id, substr(statement, 1, ${PREVIEW_CHARS}) AS s FROM questions WHERE id IN (${marks})`, ...ids).map((r) => [r.id, r.s]) : []);
  const changed = new Set(ids.length ? ctx.db.all<{ id: string }>(`SELECT DISTINCT question_id AS id FROM ai_changes WHERE project_id = ? AND state = 'new' AND question_id IN (${marks})`, projectId, ...ids).map((r) => r.id) : []);
  const work = questionsInWork(ctx, projectId);
  const inOutline = new Set(book.topics.chapters?.map((c) => c.id));
  return {
    total: list.length, offset,
    items: shown.map((q): QuestionRow => ({
      id: q.id, kind: q.kind, bookId: book.ids.get(q.id) ?? null, number: q.number, examGroup: q.examGroup, statement: text.get(q.id) ?? '', status: q.status, origin: q.origin,
      difficulty: q.difficulty, hasChapter: !!q.chapterId && inOutline.has(q.chapterId), needs: needsOf(q, book.home.get(q.id)!, !!book.topics.chapters), busy: work.get(q.id)?.state ?? null, changedByAi: changed.has(q.id),
    })),
    readAgain: scopeOf(readable(ctx, projectId, list, filter), book),
  };
}

export function questionDetail(ctx: AppContext, id: string, filter: QuestionFilter): QuestionDetail {
  const question = getQuestion(ctx, id);
  const book = readBook(ctx, question.projectId);
  const q = book.lights.find((x) => x.id === id)!;
  const home = book.home.get(id)!;
  const place = placeOf(home);
  const filtered = Object.entries(filter).some(([k, v]) => k !== 'kind' && v);
  const list = matching(ctx, question.projectId, book, filtered ? { ...filter, kind: filter.kind ?? question.kind } : { kind: question.kind, place });
  const index = list.findIndex((x) => x.id === id);
  // A question that left the filter (its text was corrected) keeps its neighbours, so the author can go on from it.
  const order = new Map(book.lights.map((x, i) => [x.id, i]));
  const after = index >= 0 ? index + 1 : list.findIndex((x) => order.get(x.id)! > order.get(id)!);
  const before = index >= 0 ? index - 1 : after < 0 ? list.length - 1 : after - 1;
  const file = question.resourceId ? ctx.db.get<{ filename: string }>('SELECT filename FROM resources WHERE id = ?', question.resourceId) : undefined;
  const pages = file ? questionPages(question) : [];
  const labels = pages.length ? ctx.db.all<{ idx: number; label: string }>(`SELECT idx, label FROM pages WHERE resource_id = ? AND idx IN (${placeholders(pages.length)}) ORDER BY idx`, question.resourceId!, ...pages) : [];
  const why = readAgainBlock(q, usableSources(ctx, question.projectId));
  return {
    question, bookId: book.ids.get(id) ?? null, inBook: book.ids.has(id), needs: needsOf(q, home, !!book.topics.chapters), garbled: q.text.garbled, place,
    source: file ? { resourceId: question.resourceId!, filename: file.filename, pages: labels } : null,
    readAgain: { possible: why === null, why, pages: pages.length },
    busy: questionsInWork(ctx, question.projectId).get(id) ?? null,
    lastReading: lastReading(ctx, question.projectId, id),
    at: { index: index >= 0 ? index : null, total: list.length, previous: list[before]?.id ?? null, next: after < 0 ? null : list[after]?.id ?? null },
  };
}

/** The last "Read again with AI" of a question when it changed nothing. A new text written since makes it old news. */
function lastReading(ctx: AppContext, projectId: string, id: string): QuestionDetail['lastReading'] {
  const t = ctx.db.get<{ state: string; result: string | null; error: string | null; finished_at: string | null }>(
    `SELECT state, result, error, finished_at FROM tasks WHERE project_id = ? AND kind = 'question.import' AND json_extract(input, '$.questionId') = ? AND json_extract(input, '$.again') = 1
     ORDER BY rowid DESC LIMIT 1`, projectId, id);
  if (!t?.finished_at || ctx.db.get('SELECT 1 FROM question_revisions WHERE question_id = ? AND created_at > ?', id, t.finished_at)) return null;
  const result = json<{ readable?: boolean; unchanged?: boolean; stale?: boolean }>(t.result, {});
  const at = t.finished_at;
  if (t.state === 'failed') return { at, outcome: 'failed', message: json<{ message?: string }>(t.error, {}).message ?? '' };
  if (t.state !== 'succeeded') return null;
  if (result.readable === false) return { at, outcome: 'unreadable', message: '' };
  if (result.stale) return { at, outcome: 'edited', message: '' };
  return result.unchanged ? { at, outcome: 'unchanged', message: '' } : null;
}
