// What changed in a book after its latest final export, and the counts the Export screen shows.
import { splitBlocks } from '@smartbuilder/content/blocks';
import type { ExportChange, ExportChangeText, ExportOverview, OutlineChapter } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { json } from '../db/db.ts';
import { notFound } from './errors.ts';
import { effectiveOutline } from './outline.ts';
import { bool, type Rec } from './util.ts';

const lastFinal = (ctx: AppContext, projectId: string) =>
  ctx.db.get<{ id: string; created_at: string }>('SELECT id, created_at FROM exports WHERE project_id = ? AND approved = 1 ORDER BY rowid DESC LIMIT 1', projectId);

const chaptersOf = (ctx: AppContext, projectId: string): OutlineChapter[] => effectiveOutline(ctx, projectId)?.revision.outline.chapters ?? [];

/** The chapters that have text, which are the ones the export holds (see loadBookInput). */
function writtenChapters(ctx: AppContext, projectId: string, chapters: OutlineChapter[]): OutlineChapter[] {
  const written = new Set(ctx.db.all<{ node_id: string }>(
    `SELECT node_id FROM content_revisions WHERE project_id = ? AND status = 'current' AND trim(markdown, char(9, 10, 13, 32)) != ''`, projectId).map((r) => r.node_id));
  return chapters.filter((c) => written.has(c.id) || c.sections.some((s) => written.has(s.id)));
}

/** When a revision came into the book. */
const APPLIED = 'COALESCE(applied_at, created_at)';

interface Writer { at: string; model: string | null; byAuthor: boolean }
interface Changed<T> { before: T; after: T; writer: Writer; added: boolean }

/** The latest write that says who changed a text: a repair made by the builder's own code yields to the model or author under it. */
function writerOf(writes: { at: string; model: string | null; origin: string }[], authorOrigin: string): Writer {
  const w = writes.find((x) => x.model || x.origin === authorOrigin) ?? writes[0];
  return { at: w.at, model: w.model, byAuthor: w.origin === authorOrigin };
}

/**
 * The sections and introductions whose current text is not the text that was current at `since`. It walks each newer head
 * back through its parents to the first revision that was in the book before `since`. A rewrite that waited counts from the
 * moment the author accepted it.
 */
function changedTexts(ctx: AppContext, projectId: string, since: string): Map<string, Changed<string>> {
  const out = new Map<string, Changed<string>>();
  const heads = ctx.db.all<Rec>(
    `SELECT node_id, parent_rev_id, markdown, origin, model, ${APPLIED} AS at FROM content_revisions WHERE project_id = ? AND status = 'current' AND ${APPLIED} > ?`, projectId, since);
  for (const head of heads) {
    const writes: { at: string; model: string | null; origin: string }[] = [];
    let rev: Rec | undefined = head;
    while (rev && rev.at > since) {
      writes.push({ at: rev.at, model: rev.model ?? null, origin: rev.origin });
      rev = rev.parent_rev_id ? ctx.db.get<Rec>(`SELECT parent_rev_id, markdown, origin, model, ${APPLIED} AS at FROM content_revisions WHERE id = ?`, rev.parent_rev_id) : undefined;
    }
    const before: string = rev?.markdown ?? '';
    if (before === head.markdown) continue;
    out.set(head.node_id, { before, after: head.markdown, writer: writerOf(writes, 'human'), added: !rev });
  }
  return out;
}

/** How many sections, introductions and questions of the book changed after its latest final export, as changedSince lists them. 0 when there is none. */
export function changedSinceExport(ctx: AppContext, projectId: string): number {
  const last = lastFinal(ctx, projectId);
  if (!last) return 0;
  const since = last.created_at;
  const chapters = chaptersOf(ctx, projectId);
  const texts = changedTexts(ctx, projectId, since);
  const inBook = new Set(writtenChapters(ctx, projectId, chapters).map((c) => c.id));
  return chapters.flatMap((c) => [c.id, ...c.sections.map((s) => s.id)]).filter((id) => texts.has(id)).length
    + writtenQuestions(ctx, projectId, since, inBook).filter((q) => questionChange(ctx, q, since)).length;
}

type QuestionParts = { statement: string; hint: string; solution: string };
const PARTS = ['statement', 'hint', 'solution'] as const;

/** A question's text before and after `since`, from its revisions. Null when it reads the same. */
function questionChange(ctx: AppContext, q: Rec, since: string): (Changed<QuestionParts> & { parts: (typeof PARTS)[number][] }) | null {
  const revisions = ctx.db.all<Rec>(
    'SELECT old_statement, old_hint, old_solution, origin, model, created_at FROM question_revisions WHERE question_id = ? AND created_at > ? ORDER BY created_at, rowid', q.id, since);
  const added = q.created_at > since;
  if (!added && !revisions.length) return null;
  // The text of the first write after the export, as it was before that write, is the exported one.
  const first = added ? undefined : revisions[0];
  const before = { statement: first?.old_statement ?? '', hint: first?.old_hint ?? '', solution: first?.old_solution ?? '' };
  const after = { statement: q.statement, hint: q.hint, solution: q.solution };
  const parts = PARTS.filter((k) => before[k] !== after[k]);
  if (!parts.length) return null;
  const writes = revisions.length ? revisions.map((r) => ({ at: r.created_at as string, model: (r.model ?? null) as string | null, origin: r.origin as string })).reverse() : [{ at: q.created_at, model: null, origin: q.origin }];
  return { before, after, parts, added, writer: writerOf(writes, 'author') };
}

/** The first words of a statement, cut at a space and never inside a formula. */
export function excerpt(text: string, max = 90): string {
  const t = text.trim().replace(/\s+/g, ' ');
  if (t.length <= max) return t;
  let cut = t.slice(0, Math.max(t.lastIndexOf(' ', max), 1));
  // An odd number of dollar signs means the cut is inside a formula, which is then left out whole.
  if ((cut.match(/(?<!\\)\$/g)?.length ?? 0) % 2) cut = cut.slice(0, cut.lastIndexOf('$')).replace(/\$$/, '');
  return cut.trim() ? `${cut.trim()} …` : '';
}

/** Passages of a text that are not in the other one: edited, added or removed. */
function passagesChanged(before: string, after: string): number {
  const count = (md: string) => {
    const m = new Map<string, number>();
    for (const b of splitBlocks(md)) m.set(b.text.trim(), (m.get(b.text.trim()) ?? 0) + 1);
    return m;
  };
  const a = count(before);
  const b = count(after);
  const missing = (x: Map<string, number>, y: Map<string, number>) => [...x].reduce((n, [k, v]) => n + Math.max(0, v - (y.get(k) ?? 0)), 0);
  return Math.max(missing(a, b), missing(b, a), 1);
}

/** The questions of the book (placed in a chapter it holds, with a statement) that were written to after `since`. */
function writtenQuestions(ctx: AppContext, projectId: string, since: string, chapterIds: Set<string>): Rec[] {
  return ctx.db.all<Rec>(
    `SELECT id, kind, origin, number, chapter_id, statement, hint, solution, created_at FROM questions WHERE project_id = ? AND (updated_at > ? OR created_at > ?) ORDER BY rowid`, projectId, since, since)
    .filter((q) => q.chapter_id && chapterIds.has(q.chapter_id) && String(q.statement).trim());
}

/** Why the AI changed each section or question after `since`, as far as it was recorded. */
function aiReasons(ctx: AppContext, projectId: string, since: string): Map<string, ExportChange['reason']> {
  const rows = ctx.db.all<Rec>(
    `SELECT node_id, question_id, reason, issue_ids FROM ai_changes WHERE project_id = ? AND created_at > ? AND state != 'undone' ORDER BY created_at, rowid`, projectId, since);
  const filed = new Set(ctx.db.all<{ id: string }>(`SELECT id FROM review_issues WHERE project_id = ? AND source = 'filed'`, projectId).map((r) => r.id));
  return new Map(rows.map((r) => [(r.question_id ?? r.node_id) as string,
    (r.reason === 'fix' && json<string[]>(r.issue_ids, []).some((id) => filed.has(id)) ? 'report' : r.reason) as ExportChange['reason']]));
}

/** Every section, introduction and question of the book that changed after `since`, in book order. */
export function changedSince(ctx: AppContext, projectId: string, since: string): ExportChange[] {
  const chapters = chaptersOf(ctx, projectId);
  const texts = changedTexts(ctx, projectId, since);
  const reasons = aiReasons(ctx, projectId, since);
  const by = (w: Writer): ExportChange['by'] => (w.model ? 'ai' : w.byAuthor ? 'author' : 'builder');
  const item = (id: string, w: Writer, rest: Pick<ExportChange, 'kind' | 'number' | 'title' | 'passages' | 'added' | 'excerpt'>): ExportChange =>
    ({ id, ...rest, by: by(w), at: w.at, model: w.model, reason: by(w) === 'ai' ? reasons.get(id) ?? null : null });
  const out: ExportChange[] = [];
  chapters.forEach((c, i) => {
    for (const [id, kind, number, title] of [
      [c.id, 'intro', `${i + 1}`, `Introduction · ${c.title}`] as const,
      ...c.sections.map((s, j) => [s.id, 'section', `${i + 1}.${j + 1}`, s.title] as const),
    ]) {
      const t = texts.get(id);
      if (t) out.push(item(id, t.writer, { kind, number, title, passages: passagesChanged(t.before, t.after), added: t.added, excerpt: '' }));
    }
  });
  const order = new Map(chapters.map((c, i) => [c.id, i]));
  const questions = writtenQuestions(ctx, projectId, since, new Set(writtenChapters(ctx, projectId, chapters).map((c) => c.id)))
    .sort((a, b) => order.get(a.chapter_id)! - order.get(b.chapter_id)!);
  for (const q of questions) {
    const change = questionChange(ctx, q, since);
    if (!change) continue;
    out.push(item(q.id, change.writer, {
      kind: 'question', number: q.number ?? '', title: `${q.kind === 'exam' ? 'Exam question' : 'Exercise'} · ${chapters[order.get(q.chapter_id)!].title}`,
      passages: change.parts.length, added: change.added, excerpt: excerpt(q.statement),
    }));
  }
  return out;
}

/** Before and after of one changed section, introduction or question. */
export function changeText(ctx: AppContext, projectId: string, itemId: string): ExportChangeText {
  const last = lastFinal(ctx, projectId);
  if (last) {
    const text = changedTexts(ctx, projectId, last.created_at).get(itemId);
    if (text) return { parts: [{ field: null, before: text.before, after: text.after }] };
    const q = ctx.db.get<Rec>('SELECT id, origin, statement, hint, solution, created_at FROM questions WHERE id = ? AND project_id = ?', itemId, projectId);
    const change = q && questionChange(ctx, q, last.created_at);
    if (change) return { parts: change.parts.map((field) => ({ field, before: change.before[field], after: change.after[field] })) };
  }
  throw notFound('This change');
}

/** The first answer of the Export screen: counts and titles, no text and no report. */
export function exportOverview(ctx: AppContext, projectId: string): ExportOverview {
  const found = effectiveOutline(ctx, projectId);
  const chapters = writtenChapters(ctx, projectId, found?.revision.outline.chapters ?? []);
  const inBook = new Set(chapters.map((c) => c.id));
  const questions = ctx.db.all<{ kind: string; chapter_id: string | null; n: number }>(
    `SELECT kind, chapter_id, COUNT(*) AS n FROM questions WHERE project_id = ? AND trim(statement, char(9, 10, 13, 32)) != '' GROUP BY kind, chapter_id`, projectId)
    .filter((r) => r.chapter_id && inBook.has(r.chapter_id));
  const count = (kind: string) => questions.filter((r) => r.kind === kind).reduce((a, r) => a + Number(r.n), 0);
  const findings = { fixed: 0, dismissed: 0, accepted: 0, unanswered: 0 };
  for (const r of ctx.db.all<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM review_issues WHERE project_id = ? GROUP BY status', projectId)) {
    findings[r.status === 'open' || r.status === 'proposed' ? 'unanswered' : r.status as 'fixed' | 'dismissed' | 'accepted'] += Number(r.n);
  }
  const latest = ctx.db.get<Rec>('SELECT id, created_at, filename, size, approved FROM exports WHERE project_id = ? ORDER BY rowid DESC LIMIT 1', projectId);
  const final = lastFinal(ctx, projectId);
  // A book is approved when any of its outlines was: saving the outline again keeps the approved one in use.
  return {
    chapters: chapters.length, sections: chapters.reduce((a, c) => a + c.sections.length, 0), exercises: count('exercise'), examQuestions: count('exam'),
    findings, outlineApproved: !!found?.approved, exports: Number(ctx.db.get<Rec>('SELECT COUNT(*) AS n FROM exports WHERE project_id = ?', projectId)?.n ?? 0),
    latest: latest ? { id: latest.id, createdAt: latest.created_at, filename: latest.filename, size: Number(latest.size), approved: bool(latest.approved) } : null,
    lastFinal: final ? { id: final.id, createdAt: final.created_at } : null,
    changed: final ? changedSince(ctx, projectId, final.created_at) : [],
  };
}
