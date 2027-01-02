// What changed in a book after its latest final export, and the counts the Export screen shows.
import type { BookInput } from '@smartbuilder/content';
import { splitBlocks } from '@smartbuilder/content/blocks';
import type { ExportChange, ExportChangeText, ExportOverview, OutlineChapter } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { json, now } from '../db/db.ts';
import { notFound } from './errors.ts';
import { cutText } from './findings.ts';
import { countUnanswered } from './issues.ts';
import { effectiveOutline, mapOutlineRevision } from './outline.ts';
import { bool, type Rec } from './util.ts';

/**
 * What a final export held: the revision of each introduction and section (null when it had no text) and the questions of
 * each chapter. It is stored in the export's report, without texts, because the revisions keep those. A deleted question
 * keeps none, so its first words are here.
 */
export interface ExportContents {
  /** When the book was read. publish-book stores the export some time after that. */
  at: string;
  chapters: { id: string; title: string; rev: string | null; sections: { id: string; title: string; rev: string | null }[] }[];
  questions: { id: string; kind: string; number: string; chapterId: string; excerpt: string }[];
}

/** The contents of the book `input` was just read from. */
export function exportContents(ctx: AppContext, projectId: string, input: BookInput): ExportContents {
  const revs = new Map(ctx.db.all<{ id: string; node_id: string }>(`SELECT id, node_id FROM content_revisions WHERE project_id = ? AND status = 'current' ORDER BY rowid`, projectId).map((r) => [r.node_id, r.id]));
  return {
    at: now(),
    chapters: input.chapters.map((c) => ({ id: c.id, title: c.title, rev: revs.get(c.id) ?? null, sections: c.sections.map((s) => ({ id: s.id, title: s.title, rev: revs.get(s.id) ?? null })) })),
    questions: input.questions.map((q) => ({ id: q.id, kind: q.kind, number: q.number ?? '', chapterId: q.chapterId!, excerpt: excerpt(q.statement) })),
  };
}

interface LastFinal { id: string; createdAt: string; /** Null for an export made before contents were recorded. */ contents: ExportContents | null }

function lastFinal(ctx: AppContext, projectId: string): LastFinal | null {
  const r = ctx.db.get<Rec>(`SELECT id, created_at, json_extract(report, '$.contents') AS contents FROM exports WHERE project_id = ? AND approved = 1 ORDER BY rowid DESC LIMIT 1`, projectId);
  return r ? { id: r.id, createdAt: r.created_at, contents: json<ExportContents | null>(r.contents, null) } : null;
}

/** The chapters that have text, which are the ones the export holds (see loadBookInput). */
function writtenChapters(ctx: AppContext, projectId: string, chapters: OutlineChapter[]): OutlineChapter[] {
  const written = new Set(ctx.db.all<{ node_id: string }>(
    `SELECT node_id FROM content_revisions WHERE project_id = ? AND status = 'current' AND trim(markdown, char(9, 10, 13, 32)) != ''`, projectId).map((r) => r.node_id));
  return chapters.filter((c) => written.has(c.id) || c.sections.some((s) => written.has(s.id)));
}

interface Write { at: string; model: string | null; origin: string }
interface Writer { at: string; model: string | null; byAuthor: boolean }

/** One line of the list, with its text before and after. `writer` is null when nobody wrote to it since the export: it only entered, left or moved. */
interface Item extends Pick<ExportChange, 'id' | 'kind' | 'number' | 'title' | 'excerpt' | 'added' | 'removed' | 'moved'> { writer: Writer | null; parts: ExportChangeText['parts'] }

/** The latest write that says who changed a text: a repair made by the builder's own code yields to the model or author under it. */
function writerOf(writes: Write[], authorOrigins: string[]): Writer | null {
  const w = writes.find((x) => x.model || authorOrigins.includes(x.origin)) ?? writes[0];
  return w ? { at: w.at, model: w.model, byAuthor: authorOrigins.includes(w.origin) } : null;
}

// ---------- sections and introductions ----------

/** When a revision came into the book. */
const APPLIED = 'COALESCE(applied_at, created_at)';
const REVISION = `id, node_id, parent_rev_id, applied_at, origin, model, ${APPLIED} AS at`;

/**
 * The text that `rev` replaced when it came into the book. An accepted proposal keeps as its parent the text the model
 * started from, which the author may have edited since, so what it replaced is the newest text from before the acceptance.
 * A proposal that was never accepted has a reason why it waited, which tells it apart from a text that was in the book.
 */
function replacedBy(ctx: AppContext, projectId: string, rev: Rec): Rec | undefined {
  if (!rev.applied_at) return rev.parent_rev_id ? ctx.db.get<Rec>(`SELECT ${REVISION} FROM content_revisions WHERE id = ?`, rev.parent_rev_id) : undefined;
  return ctx.db.get<Rec>(
    `SELECT ${REVISION} FROM content_revisions WHERE project_id = ? AND node_id = ? AND id != ? AND status = 'superseded' AND (applied_at IS NOT NULL OR wait_reason IS NULL) AND ${APPLIED} < ?
     ORDER BY at DESC, rowid DESC LIMIT 1`, projectId, rev.node_id, rev.id, rev.applied_at);
}

/** The writes that led from the exported text to `head`, newest first, and the revision they started from. `exported` is that revision when the export recorded it. */
function writesSince(ctx: AppContext, projectId: string, head: Rec | undefined, since: string, exported: string | null): { writes: Write[]; from: Rec | undefined } {
  const writes: Write[] = [];
  let rev = head;
  while (rev && rev.id !== exported && (rev.at > since || (exported && !writes.length))) {
    writes.push({ at: rev.at, model: rev.model ?? null, origin: rev.origin });
    rev = replacedBy(ctx, projectId, rev);
  }
  return { writes, from: rev };
}

function changedNodes(ctx: AppContext, projectId: string, chapters: OutlineChapter[], inBook: Set<string>, since: string, contents: ExportContents | null): { here: Item[]; gone: Item[] } {
  const heads = new Map(ctx.db.all<Rec>(`SELECT ${REVISION} FROM content_revisions WHERE project_id = ? AND status = 'current' ORDER BY rowid`, projectId).map((r) => [r.node_id as string, r]));
  const textOf = (rev: string | null | undefined): string => (rev ? ctx.db.get<{ markdown: string }>('SELECT markdown FROM content_revisions WHERE id = ?', rev)?.markdown ?? '' : '');
  const nodesOf = (c: { id: string; title: string; sections: { id: string; title: string }[] }) => [
    { id: c.id, kind: 'intro' as const, title: `Introduction · ${c.title}` }, ...c.sections.map((s) => ({ id: s.id, kind: 'section' as const, title: s.title })),
  ];
  const held = contents && new Map(contents.chapters.flatMap((c) => [[c.id, c.rev] as const, ...c.sections.map((s) => [s.id, s.rev] as const)]));
  const here: Item[] = [];
  chapters.forEach((c, i) => {
    if (held && !inBook.has(c.id)) return;
    nodesOf(c).forEach((n, j) => {
      const head = heads.get(n.id);
      const { writes, from } = writesSince(ctx, projectId, head, since, held?.get(n.id) ?? null);
      const exported: string | null = held ? held.get(n.id) ?? null : from?.id ?? null;
      // A section with no text is in the book file too, as a heading.
      const entered = !!held && !held.has(n.id) && n.kind === 'section';
      if ((head?.id ?? null) === exported && !entered) return;
      const [before, after] = [textOf(exported), textOf(head?.id)];
      if (before === after && !entered) return;
      here.push({
        ...n, number: j ? `${i + 1}.${j}` : `${i + 1}`, excerpt: '', added: !exported, removed: false, moved: false, writer: writerOf(writes, ['human']), parts: before === after ? [] : [{ field: null, before, after }],
      });
    });
  });
  const now = new Set(chapters.filter((c) => inBook.has(c.id)).flatMap((c) => [c.id, ...c.sections.map((s) => s.id)]));
  const gone = (contents?.chapters ?? []).flatMap(nodesOf).filter((n) => !now.has(n.id)).flatMap((n): Item[] => {
    const before = textOf(held!.get(n.id));
    if (n.kind === 'intro' && !before.trim()) return [];
    return [{ ...n, number: '', excerpt: '', added: false, removed: true, moved: false, writer: null, parts: before ? [{ field: null, before, after: '' }] : [] }];
  });
  return { here, gone };
}

// ---------- questions ----------

const FIELDS = ['statement', 'hint', 'solution'] as const;

/** A question's text now and at `since`, from its revisions, and the writes in between, newest first. */
function questionHistory(ctx: AppContext, id: string, since: string): { before: Rec; after: Rec; writes: Write[] } {
  const after = ctx.db.get<Rec>('SELECT statement, hint, solution, origin, created_at FROM questions WHERE id = ?', id)!;
  const revisions = ctx.db.all<Rec>(
    'SELECT old_statement, old_hint, old_solution, origin, model, created_at FROM question_revisions WHERE question_id = ? AND created_at > ? ORDER BY created_at, rowid', id, since);
  const writes = revisions.map((r) => ({ at: r.created_at as string, model: (r.model ?? null) as string | null, origin: r.origin as string })).reverse();
  if (after.created_at > since) return { before: {}, after, writes: writes.length ? writes : [{ at: after.created_at, model: null, origin: after.origin }] };
  // The text of the first write after the export, as it was before that write, is the exported one.
  const first = revisions[0];
  return { before: first ? { statement: first.old_statement, hint: first.old_hint, solution: first.old_solution } : after, after, writes };
}

const partsOf = (before: Rec, after: Rec): ExportChangeText['parts'] =>
  FIELDS.map((field) => ({ field, before: before[field] ?? '', after: after[field] ?? '' })).filter((p) => p.before !== p.after);

function changedQuestions(ctx: AppContext, projectId: string, chapters: OutlineChapter[], inBook: Set<string>, since: string, contents: ExportContents | null): { here: Item[]; gone: Item[] } {
  const rows = ctx.db.all<Rec>(
    `SELECT id, kind, number, chapter_id, created_at, updated_at, trim(statement, char(9, 10, 13, 32)) != '' AS written FROM questions WHERE project_id = ? ORDER BY rowid`, projectId);
  const order = new Map(chapters.map((c, i) => [c.id, i]));
  const held = contents && new Map(contents.questions.map((q) => [q.id, q]));
  const placed = rows.filter((q) => q.written && inBook.has(q.chapter_id)).sort((a, b) => order.get(a.chapter_id)! - order.get(b.chapter_id)!);
  const title = (kind: string, chapter: string | undefined) => [kind === 'exam' ? 'Exam question' : 'Exercise', chapter].filter(Boolean).join(' · ');
  const here = placed.flatMap((q): Item[] => {
    const was = held?.get(q.id);
    const added = held ? !was : q.created_at > since;
    const moved = !!was && was.chapterId !== q.chapter_id;
    if (!added && !moved && !(q.updated_at > since)) return [];
    const { before, after, writes } = questionHistory(ctx, q.id, since);
    const parts = partsOf(added ? {} : before, after);
    if (!parts.length && !moved) return [];
    // A move alone leaves the text to whoever wrote it before the export.
    return [{ id: q.id, kind: 'question', number: q.number ?? '', title: title(q.kind, chapters[order.get(q.chapter_id)!].title), excerpt: excerpt(after.statement), added, removed: false, moved, writer: parts.length ? writerOf(writes, ['author', 'backport']) : null, parts }];
  });
  const now = new Set(placed.map((q) => q.id));
  const stored = new Set(rows.map((q) => q.id));
  const gone = (contents?.questions ?? []).filter((q) => !now.has(q.id)).map((q): Item => ({
    id: q.id, kind: 'question', number: q.number, title: title(q.kind, contents!.chapters.find((c) => c.id === q.chapterId)?.title), excerpt: q.excerpt, added: false, removed: true, moved: false, writer: null,
    parts: stored.has(q.id) ? partsOf(questionHistory(ctx, q.id, since).before, {}) : [],
  }));
  return { here, gone };
}

// ---------- the outline ----------

type Shape = { id: string; title: string; sections: { id: string; title: string }[] }[];

/**
 * One line for an outline that is not the exported one: a title, the order, or the chapter of a section. What entered or left
 * the book has lines of its own when the export recorded its contents. An older export is compared with the outline that was
 * approved when it was made, and then this line also stands for the sections that entered or left.
 */
function changedOutline(ctx: AppContext, projectId: string, found: ReturnType<typeof effectiveOutline>, inBook: Set<string>, since: string, contents: ExportContents | null): Item[] {
  if (!found) return [];
  let before: Shape;
  let after: Shape = found.revision.outline.chapters;
  if (contents) {
    before = contents.chapters;
    after = after.filter((c) => inBook.has(c.id));
  } else {
    const r = ctx.db.get<Rec>('SELECT * FROM outline_revisions WHERE project_id = ? AND approved_at <= ? ORDER BY approved_at DESC, rowid DESC LIMIT 1', projectId, since);
    if (!r || r.id === found.revision.id) return [];
    before = mapOutlineRevision(r).outline.chapters;
  }
  const ids = (s: Shape) => new Set(s.flatMap((c) => [c.id, ...c.sections.map((x) => x.id)]));
  const [was, is] = [ids(before), ids(after)];
  const kept = (id: string) => !contents || (was.has(id) && is.has(id));
  const order = (s: Shape) => JSON.stringify(s.flatMap((c) => [[c.id, c.title], ...c.sections.map((x) => [x.id, x.title, c.id])]).filter(([id]) => kept(id!)));
  if (order(before) === order(after)) return [];
  const titles = (s: Shape) => s.flatMap((c) => [`**${c.title}**`, ...c.sections.map((x) => x.title)]).join('\n\n');
  return [{ id: 'outline', kind: 'outline', number: '', title: 'Outline', excerpt: '', added: false, removed: false, moved: false, writer: null, parts: [{ field: null, before: titles(before), after: titles(after) }] }];
}

// ---------- the list ----------

/** Everything that differs from the final export `last`: the book as it is now, in its order, then what left it. An export that recorded no contents is compared by the time it was made, and then nothing is said to have left or moved. */
function itemsSince(ctx: AppContext, projectId: string, last: LastFinal): Item[] {
  const since = last.contents?.at ?? last.createdAt;
  const found = effectiveOutline(ctx, projectId);
  const chapters = found?.revision.outline.chapters ?? [];
  const inBook = new Set(writtenChapters(ctx, projectId, chapters).map((c) => c.id));
  const nodes = changedNodes(ctx, projectId, chapters, inBook, since, last.contents);
  const questions = changedQuestions(ctx, projectId, chapters, inBook, since, last.contents);
  return [...changedOutline(ctx, projectId, found, inBook, since, last.contents), ...nodes.here, ...questions.here, ...nodes.gone, ...questions.gone];
}

/** How many items the Export screen lists as changed since the latest final export. 0 when there is none. */
export function changedSinceExport(ctx: AppContext, projectId: string): number {
  const last = lastFinal(ctx, projectId);
  return last ? itemsSince(ctx, projectId, last).length : 0;
}

/** The first words of a statement, cut like the text of a finding. */
export const excerpt = (text: string, max = 90): string => cutText(text, max);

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

/** Why the AI changed each section or question after `since`, as far as it was recorded. */
function aiReasons(ctx: AppContext, projectId: string, since: string): Map<string, ExportChange['reason']> {
  const rows = ctx.db.all<Rec>(
    `SELECT node_id, question_id, reason, issue_ids FROM ai_changes WHERE project_id = ? AND created_at > ? AND state != 'undone' ORDER BY created_at, rowid`, projectId, since);
  const filed = new Set(ctx.db.all<{ id: string }>(`SELECT id FROM review_issues WHERE project_id = ? AND source = 'filed'`, projectId).map((r) => r.id));
  return new Map(rows.map((r) => [(r.question_id ?? r.node_id) as string,
    (r.reason === 'fix' && json<string[]>(r.issue_ids, []).some((id) => filed.has(id)) ? 'report' : r.reason) as ExportChange['reason']]));
}

function changedSince(ctx: AppContext, projectId: string, last: LastFinal): ExportChange[] {
  const reasons = aiReasons(ctx, projectId, last.contents?.at ?? last.createdAt);
  return itemsSince(ctx, projectId, last).map(({ writer: w, parts, ...item }) => {
    const by = !w ? null : w.model ? 'ai' : w.byAuthor ? 'author' : 'builder';
    return {
      ...item, by, at: w?.at ?? null, model: w?.model ?? null, reason: by === 'ai' ? reasons.get(item.id) ?? null : null,
      passages: item.kind === 'question' ? parts.length : parts.reduce((n, p) => n + passagesChanged(p.before, p.after), 0),
    };
  });
}

/** Before and after of one item of the list. No parts when only its place changed, or when its text was deleted. */
export function changeText(ctx: AppContext, projectId: string, itemId: string): ExportChangeText {
  const last = lastFinal(ctx, projectId);
  const item = last && itemsSince(ctx, projectId, last).find((i) => i.id === itemId);
  if (!item) throw notFound('This change');
  return { parts: item.parts };
}

/** The first answer of the Export screen: counts and titles, no text and no report. */
export function exportOverview(ctx: AppContext, projectId: string): ExportOverview {
  const found = effectiveOutline(ctx, projectId);
  const chapters = writtenChapters(ctx, projectId, found?.revision.outline.chapters ?? []);
  const inBook = new Set(chapters.map((c) => c.id));
  const all = ctx.db.all<{ kind: string; chapter_id: string | null; n: number }>(
    `SELECT kind, chapter_id, COUNT(*) AS n FROM questions WHERE project_id = ? AND trim(statement, char(9, 10, 13, 32)) != '' GROUP BY kind, chapter_id`, projectId);
  const questions = all.filter((r) => r.chapter_id && inBook.has(r.chapter_id));
  const sum = (rows: typeof all) => rows.reduce((a, r) => a + Number(r.n), 0);
  const count = (kind: string) => sum(questions.filter((r) => r.kind === kind));
  const findings = { fixed: 0, dismissed: 0, accepted: 0, unanswered: countUnanswered(ctx, projectId) };
  for (const r of ctx.db.all<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM review_issues WHERE project_id = ? GROUP BY status', projectId)) {
    if (r.status !== 'open' && r.status !== 'proposed') findings[r.status as 'fixed' | 'dismissed' | 'accepted'] += Number(r.n);
  }
  const latest = ctx.db.get<Rec>('SELECT id, created_at, filename, size, approved FROM exports WHERE project_id = ? ORDER BY rowid DESC LIMIT 1', projectId);
  const final = lastFinal(ctx, projectId);
  // A book is approved when any of its outlines was: saving the outline again keeps the approved one in use.
  return {
    chapters: chapters.length, sections: chapters.reduce((a, c) => a + c.sections.length, 0), exercises: count('exercise'), examQuestions: count('exam'), questionsLeftOut: sum(all) - sum(questions),
    findings, outlineApproved: !!found?.approved, exports: Number(ctx.db.get<Rec>('SELECT COUNT(*) AS n FROM exports WHERE project_id = ?', projectId)?.n ?? 0),
    latest: latest ? { id: latest.id, createdAt: latest.created_at, filename: latest.filename, size: Number(latest.size), approved: bool(latest.approved) } : null,
    lastFinal: final && { id: final.id, createdAt: final.createdAt },
    changed: final ? changedSince(ctx, projectId, final) : [],
  };
}
