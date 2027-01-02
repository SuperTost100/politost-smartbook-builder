import { outlineSchema, type Outline, type OutlineChapter, type OutlineGoneNode, type OutlineLoss, type OutlineRevision, type OutlineSection, type RemovedOutlineNode } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { json, newId, now } from '../db/db.ts';
import { badInput, conflict, notFound } from './errors.ts';
import { getProject, setStage } from './projects.ts';
import type { Rec } from './util.ts';

const TYPING = 'typing';
/** Saves made while the author types share one revision until they pause this long. */
const SITTING_MS = 30 * 60_000;

export function mapOutlineRevision(r: Rec): OutlineRevision {
  return {
    id: r.id, projectId: r.project_id, outline: outlineSchema.parse(json(r.outline, { chapters: [] })), origin: r.origin,
    createdAt: r.created_at, approvedAt: r.approved_at ?? null, note: r.note,
  };
}

export function latestOutlineRevision(ctx: AppContext, projectId: string): OutlineRevision | null {
  const r = ctx.db.get<Rec>('SELECT * FROM outline_revisions WHERE project_id = ? ORDER BY rowid DESC LIMIT 1', projectId);
  return r ? mapOutlineRevision(r) : null;
}

export function getOutlineRevision(ctx: AppContext, projectId: string, revId: string): OutlineRevision {
  const r = ctx.db.get<Rec>('SELECT * FROM outline_revisions WHERE id = ? AND project_id = ?', revId, projectId);
  if (!r) throw notFound('This outline version');
  return mapOutlineRevision(r);
}

/** The approved revision when there is one, otherwise the latest. */
export function effectiveOutline(ctx: AppContext, projectId: string): { revision: OutlineRevision; approved: boolean } | null {
  const p = getProject(ctx, projectId);
  if (p.outlineRevId) {
    const r = ctx.db.get<Rec>('SELECT * FROM outline_revisions WHERE id = ? AND project_id = ?', p.outlineRevId, projectId);
    if (r) return { revision: mapOutlineRevision(r), approved: true };
  }
  const latest = latestOutlineRevision(ctx, projectId);
  return latest ? { revision: latest, approved: false } : null;
}

export function listOutlineHistory(ctx: AppContext, projectId: string): Pick<OutlineRevision, 'id' | 'createdAt' | 'origin' | 'approvedAt'>[] {
  return ctx.db.all<Rec>('SELECT id, created_at, origin, approved_at FROM outline_revisions WHERE project_id = ? ORDER BY rowid DESC', projectId)
    .map((r) => ({ id: r.id, createdAt: r.created_at, origin: r.origin, approvedAt: r.approved_at ?? null }));
}

/** Ids of chapters and sections must be unique: they are the node ids of the content. */
export function checkOutlineIds(outline: Outline): void {
  const seen = new Set<string>();
  const slugs = new Set<string>();
  for (const c of outline.chapters) {
    if (slugs.has(c.slug)) throw badInput(`Two chapters use the short name "${c.slug}".`, 'Give each chapter its own short name.', c.id);
    slugs.add(c.slug);
    for (const id of [c.id, ...c.sections.map((s) => s.id)]) {
      if (seen.has(id)) throw badInput(`The outline uses the id "${id}" twice.`, 'Reload the outline and try again.', id);
      seen.add(id);
    }
  }
}

/**
 * Saves a new outline revision. Human saves pass the revision they edited as baseRevId; the save fails with 409
 * when a newer revision exists. Pipeline code passes `check: false` for AI outlines.
 * A save made while typing takes the place of the typing save before it, under a new id so that a second window still gets
 * its 409. The history then keeps one revision per sitting. A save that removes a chapter or a section never replaces one.
 */
export function saveOutline(
  ctx: AppContext, projectId: string,
  input: { outline: Outline; baseRevId: string | null; origin?: 'ai' | 'human'; note?: string; check?: boolean; typing?: boolean },
): OutlineRevision {
  return ctx.db.tx(() => {
    getProject(ctx, projectId);
    checkOutlineIds(input.outline);
    const head = latestOutlineRevision(ctx, projectId);
    if (input.check !== false) {
      if ((head?.id ?? null) !== input.baseRevId) {
        throw conflict('The outline was changed somewhere else since you opened it.', 'Your changes are not saved. Load the other version, or save yours over it.');
      }
    }
    const id = newId();
    ctx.db.insert('outline_revisions', { id, project_id: projectId, outline: input.outline, origin: input.origin ?? 'human', note: input.note ?? (input.typing ? TYPING : ''), created_at: now() });
    if (input.typing && head && replaceable(ctx, head, input.outline)) ctx.db.run('DELETE FROM outline_revisions WHERE id = ?', head.id);
    ctx.db.update('projects', projectId, { updated_at: now() });
    return getOutlineRevision(ctx, projectId, id);
  });
}

/** A recent typing save that nothing points to, and whose chapters and sections are all still in the new outline. */
function replaceable(ctx: AppContext, head: OutlineRevision, next: Outline): boolean {
  if (head.note !== TYPING || head.approvedAt || Date.now() - Date.parse(head.createdAt) > SITTING_MS) return false;
  if (ctx.db.get('SELECT 1 FROM alignment_reports WHERE outline_rev_id = ? UNION SELECT 1 FROM chapter_plans WHERE outline_rev_id = ? UNION SELECT 1 FROM projects WHERE outline_rev_id = ?', head.id, head.id, head.id)) return false;
  const ids = new Set(next.chapters.flatMap((c) => [c.id, ...c.sections.map((s) => s.id)]));
  return head.outline.chapters.every((c) => ids.has(c.id) && c.sections.every((s) => ids.has(s.id)));
}

/** Marks a revision approved, makes it the project's outline and moves the project to drafting. */
export function approveOutline(ctx: AppContext, projectId: string, revId: string): OutlineRevision {
  return ctx.db.tx(() => {
    const p = getProject(ctx, projectId);
    const rev = getOutlineRevision(ctx, projectId, revId);
    if (!rev.outline.chapters.length || !rev.outline.chapters.some((c) => c.sections.length)) {
      throw badInput('The outline has no sections yet.', 'Add at least one chapter with one section before approving.');
    }
    ctx.db.update('outline_revisions', revId, { approved_at: rev.approvedAt ?? now() });
    ctx.db.update('projects', projectId, { outline_rev_id: revId, updated_at: now() });
    if (['sources', 'mapping', 'outline'].includes(p.stage)) setStage(ctx, projectId, 'drafting');
    return getOutlineRevision(ctx, projectId, revId);
  });
}

// ---------- what an outline leaves out ----------

const idsOf = (o: Outline) => new Set(o.chapters.flatMap((c) => [c.id, ...c.sections.map((s) => s.id)]));

/** The nodes of the book that hold something: text, or for a chapter the questions placed in it. */
function nodesWithContent(ctx: AppContext, projectId: string): Map<string, Pick<OutlineGoneNode, 'versions' | 'questions'>> {
  const out = new Map<string, Pick<OutlineGoneNode, 'versions' | 'questions'>>();
  for (const r of ctx.db.all<Rec>(
    `SELECT node_id, COUNT(*) AS versions FROM content_revisions WHERE project_id = ? GROUP BY node_id
     HAVING MAX(status = 'current' AND trim(markdown, char(9, 10, 13, 32)) != '')`, projectId)) out.set(r.node_id, { versions: Number(r.versions), questions: 0 });
  for (const r of ctx.db.all<Rec>('SELECT chapter_id, COUNT(*) AS n FROM questions WHERE project_id = ? AND chapter_id IS NOT NULL GROUP BY chapter_id', projectId)) {
    out.set(r.chapter_id, { versions: out.get(r.chapter_id)?.versions ?? 0, questions: Number(r.n) });
  }
  return out;
}

/** Every chapter and section of an outline, in the order of the book, with its number. */
function placesOf(outline: Outline): { nodeId: string; title: string; number: string; section: OutlineSection | null; chapter: OutlineChapter; chapterIndex: number }[] {
  return outline.chapters.flatMap((chapter, i) => [
    { nodeId: chapter.id, title: chapter.title, number: `${i + 1}`, section: null, chapter, chapterIndex: i },
    ...chapter.sections.map((section, k) => ({ nodeId: section.id, title: section.title, number: `${i + 1}.${k + 1}`, section, chapter, chapterIndex: i })),
  ]);
}

/** What the book loses when this outline takes the place of the approved one, and the chapters it would have without sections. */
export function approvalLoss(ctx: AppContext, projectId: string, rev: Pick<OutlineRevision, 'approvedAt' | 'outline'>): OutlineLoss {
  const { outlineRevId } = getProject(ctx, projectId);
  const stays = idsOf(rev.outline);
  const left = outlineRevId ? placesOf(getOutlineRevision(ctx, projectId, outlineRevId).outline).filter((n) => !stays.has(n.nodeId)) : [];
  const content = left.length ? nodesWithContent(ctx, projectId) : new Map();
  return {
    leavesOut: left.filter((n) => content.has(n.nodeId)).map(({ nodeId, title, number, section }) => ({ nodeId, kind: section ? 'section' : 'chapter-intro', title, number, ...content.get(nodeId)! })),
    // An outline approved before was approved with them.
    emptyChapters: rev.approvedAt ? [] : rev.outline.chapters.flatMap((c, i) => (c.sections.length ? [] : [{ id: c.id, number: `${i + 1}`, title: c.title }])),
  };
}

/** The loss in a sentence, for a refusal and for the job that stops before approving. Null when there is nothing to confirm. */
export function lossText(loss: OutlineLoss): { message: string; action: string } | null {
  const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
  const sections = loss.leavesOut.filter((x) => x.kind === 'section').length;
  const chapters = loss.leavesOut.length - sections;
  const gone = [sections && `${n(sections, 'section')} with text`, chapters && `${n(chapters, 'chapter')} with an introduction or questions`].filter(Boolean).join(' and ');
  const empty = loss.emptyChapters.length;
  if (!gone && !empty) return null;
  return {
    message: `This outline ${[gone && `leaves out ${gone}`, empty && `has ${n(empty, 'chapter')} without sections`].filter(Boolean).join(', and it ')}.`,
    action: 'Open Outline, press Approve outline to see which, and decide there.',
  };
}

/**
 * What has content and is not in the latest outline, each as the newest outline that had it describes it. Removing a section
 * from the outline deletes nothing, so putting it back under its old id brings back its text, history and questions.
 */
export function removedNodes(ctx: AppContext, projectId: string): RemovedOutlineNode[] {
  const latest = latestOutlineRevision(ctx, projectId);
  if (!latest) return [];
  const content = nodesWithContent(ctx, projectId);
  for (const id of idsOf(latest.outline)) content.delete(id);
  const found: RemovedOutlineNode[] = [];
  // One outline at a time: a book has many, and the newest ones nearly always have everything.
  const revs = ctx.db.all<Rec>('SELECT id FROM outline_revisions WHERE project_id = ? ORDER BY rowid DESC', projectId);
  for (const r of revs) {
    if (!content.size) break;
    for (const n of placesOf(getOutlineRevision(ctx, projectId, r.id).outline)) {
      const held = content.get(n.nodeId);
      if (!held) continue;
      content.delete(n.nodeId);
      const before = n.section ? n.chapter.sections.slice(0, n.chapter.sections.indexOf(n.section)) : [];
      found.push({ ...n, ...held, kind: n.section ? 'section' : 'chapter-intro', chapter: { ...n.chapter, sections: [] }, earlier: before.map((s) => s.id).reverse() });
    }
  }
  return found.sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true }));
}

/** Where a node lives in an outline. Chapters hold the intro node, sections hold the text. */
export interface OutlineNode { kind: 'section' | 'chapter-intro'; chapterId: string; chapterIndex: number; nodeId: string; title: string }

export function findNode(outline: Outline, nodeId: string): OutlineNode | null {
  for (const [i, c] of outline.chapters.entries()) {
    if (c.id === nodeId) return { kind: 'chapter-intro', chapterId: c.id, chapterIndex: i, nodeId, title: c.title };
    const s = c.sections.find((x) => x.id === nodeId);
    if (s) return { kind: 'section', chapterId: c.id, chapterIndex: i, nodeId, title: s.title };
  }
  return null;
}
