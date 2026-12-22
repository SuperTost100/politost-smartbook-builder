import type { Outline, OutlineChapter, OutlineSection, Project, Topic } from '@smartbuilder/domain';
import { bookOptionsSchema, outlineSchema } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { boxOpening } from '@smartbuilder/content/blocks';
import { json } from '../db/db.ts';
import { TaskError } from '../queue/queue.ts';
import { effectiveOutline } from '../repo/outline.ts';
import { inBookSql } from '../repo/util.ts';

export function loadProject(ctx: AppContext, projectId: string): Project {
  const r = ctx.db.get('SELECT * FROM projects WHERE id = ?', projectId);
  if (!r) throw new TaskError('The book no longer exists.', 'fatal');
  return {
    id: r.id as string, slug: r.slug as string, title: r.title as string, subject: r.subject as string,
    authors: json(r.authors, []), language: r.language as string, audience: r.audience as string, goals: r.goals as string,
    options: bookOptionsSchema.parse(json(r.options, {})), stage: r.stage as Project['stage'], outlineRevId: (r.outline_rev_id as string) ?? null,
    createdAt: r.created_at as string, updatedAt: r.updated_at as string, archivedAt: (r.archived_at as string) ?? null,
  };
}

/** The approved outline (or the newest one when allowUnapproved). */
export function loadOutline(ctx: AppContext, projectId: string, allowUnapproved = false): { revId: string; outline: Outline } | null {
  const p = ctx.db.get<{ outline_rev_id: string | null }>('SELECT outline_rev_id FROM projects WHERE id = ?', projectId);
  let row = p?.outline_rev_id ? ctx.db.get<{ id: string; outline: string }>('SELECT id, outline FROM outline_revisions WHERE id = ?', p.outline_rev_id) : undefined;
  // The latest by insertion order, as latestOutlineRevision and the Manuscript pick it: two revisions can share a timestamp.
  if (!row && allowUnapproved) row = ctx.db.get('SELECT id, outline FROM outline_revisions WHERE project_id = ? ORDER BY rowid DESC LIMIT 1', projectId);
  return row ? { revId: row.id, outline: outlineSchema.parse(json(row.outline, { chapters: [] })) } : null;
}

/**
 * Ids of the chapters and sections of the project's outline (the approved one, else the latest), or null without one. The
 * outline is chosen as the compiler chooses it (effectiveOutline), so the formula keys it lets through are the ones it compiles.
 */
export function outlineNodeIds(ctx: AppContext, projectId: string): Set<string> | null {
  const outline = effectiveOutline(ctx, projectId)?.revision.outline;
  return outline ? new Set(outline.chapters.flatMap((c) => [c.id, ...c.sections.map((s) => s.id)])) : null;
}

export function findSection(outline: Outline, nodeId: string): { chapter: OutlineChapter; section: OutlineSection; chapterIndex: number; sectionIndex: number } | null {
  for (const [ci, chapter] of outline.chapters.entries()) {
    for (const [si, section] of chapter.sections.entries()) if (section.id === nodeId) return { chapter, section, chapterIndex: ci, sectionIndex: si };
  }
  return null;
}

/** The role of a node in the outline (the approved one, else the latest): 'content' for a chapter introduction or a node it lacks. */
export function sectionRole(ctx: AppContext, projectId: string, nodeId: string): 'content' | 'exam-guide' {
  const outline = loadOutline(ctx, projectId, true)?.outline;
  return (outline && findSection(outline, nodeId)?.section.role) || 'content';
}

export function loadTopics(ctx: AppContext, projectId: string): Topic[] {
  return ctx.db.all('SELECT * FROM topics WHERE project_id = ? ORDER BY rowid', projectId).map((t) => ({
    id: t.id as string, projectId, name: t.name as string, aliases: json(t.aliases, []), description: t.description as string,
    prerequisites: json(t.prerequisites, []), sources: json(t.sources, []), examSessions: Number(t.exam_sessions), priority: t.priority as Topic['priority'],
  }));
}

/** Current text of a content node, or null. */
export function headRevision(ctx: AppContext, projectId: string, nodeId: string): { id: string; markdown: string; origin: string } | null {
  return ctx.db.get<{ id: string; markdown: string; origin: string }>(
    `SELECT id, markdown, origin FROM content_revisions WHERE project_id = ? AND node_id = ? AND status = 'current' ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    projectId, nodeId) ?? null;
}

/** The revision a task committed in an earlier attempt, if any (checkpoint for retries). */
export function revisionForTask(ctx: AppContext, projectId: string, nodeId: string, taskId: string): { id: string; markdown: string; status: string } | null {
  return ctx.db.get<{ id: string; markdown: string; status: string }>(
    'SELECT id, markdown, status FROM content_revisions WHERE project_id = ? AND node_id = ? AND task_id = ? ORDER BY rowid DESC LIMIT 1', projectId, nodeId, taskId) ?? null;
}

/** Formula keys defined in a source-dialect text. */
export function formulaKeys(markdown: string): string[] {
  return [...markdown.matchAll(/:::formula\{[^}]*key="([^"]+)"[^}]*label="([^"]*)"/g)].map((m) => m[1]);
}

export function formulaKeyLabels(markdown: string): { key: string; label: string }[] {
  return [...markdown.matchAll(/:::formula\{([^}]*)\}/g)].map((m) => ({
    key: /key="([^"]+)"/.exec(m[1])?.[1] ?? '', label: /label="([^"]*)"/.exec(m[1])?.[1] ?? '',
  })).filter((x) => x.key);
}

/** A closing ":::" with citation markers after it: "::: [[n1]]". */
const MARKED_CLOSE = /^:::[ \t]*((?:\[\[[^\]]+\]\][ \t]*)+)$/;
/** The last line before `end` that can carry a marker: not blank and not a ::: fence, which must stay alone on its line. */
function markableLine(lines: string[], end: number): number {
  let k = end - 1;
  while (k >= 0 && (!lines[k].trim() || /^\s*:::/.test(lines[k]))) k--;
  return k;
}

/**
 * Strips [[n1,n2]] citation markers and returns citations keyed by block index
 * (indices match splitBlocks on the returned markdown). A marker written after a closing ":::" would keep that fence open
 * for splitBlocks, which would then read the rest of the section as one block, so the fence is split as a bare ":::" and its
 * marker goes to the block that fence closes.
 */
export function extractCitations(markdown: string, splitBlocks: (md: string) => { text: string }[]): { markdown: string; citations: Record<string, string[]> } {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const onFence = new Map<number, string>();
  for (const [i, line] of lines.entries()) {
    const m = MARKED_CLOSE.exec(line);
    if (!m) continue;
    onFence.set(i, m[1]);
    lines[i] = ':::';
  }
  const citations: Record<string, string[]> = {};
  const clean: string[] = [];
  // Each block is a run of the lines, in order, so the line a fence marker sat on tells its block.
  let at = 0;
  for (const b of splitBlocks(lines.join('\n'))) {
    const own = b.text.split('\n');
    while (at < lines.length && lines[at] !== own[0]) at++;
    const fence = [...onFence].filter(([i]) => i >= at && i < at + own.length).map(([, ids]) => ids).join(' ');
    at += own.length;
    const ids = [...`${b.text} ${fence}`.matchAll(/\[\[([^\]]+)\]\]/g)].flatMap((m) => m[1].split(/[,\s]+/).filter(Boolean));
    const text = b.text.replace(/\s*\[\[[^\]]+\]\]/g, '').replace(/[ \t]+$/gm, '');
    if (!text.trim()) continue;
    if (ids.length) citations[String(clean.length)] = [...new Set(ids)];
    clean.push(text);
  }
  return { markdown: clean.join('\n\n'), citations };
}

/**
 * A block's text with its citation markers after it, for a model to read and keep. A box gets them before its closing ":::",
 * which must stay alone on its line.
 */
export function markBlock(text: string, ids: string[] | undefined): string {
  if (!ids?.length) return text;
  const marker = ` [[${ids.join(',')}]]`;
  const lines = text.split('\n');
  const k = boxOpening(lines[0]) ? markableLine(lines, lines.length) : -1;
  if (k <= 0) return `${text}${marker}`;
  lines[k] += marker;
  return lines.join('\n');
}

export function chapterPlanText(chapter: OutlineChapter, current?: string) {
  return chapter.sections.map((s) => `${s.id === current ? '►' : '-'} ${s.title} [${s.id}]: ${s.objectives.join('; ')}`).join('\n');
}

export function truncate(text: string, max: number) {
  return text.length <= max ? text : `${text.slice(0, max)}\n[…]`;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'x';

/**
 * SQL condition on `questions` (unaliased): the question belongs to a source that is still part of the book and can hold
 * questions. Generated questions have no source and always pass. Excluded or re-labelled sources stop counting for
 * classification, exam frequency and practice selection.
 */
export const COUNTED_QUESTION_SQL = `(resource_id IS NULL OR resource_id IN (SELECT cq.id FROM resources cq WHERE ${inBookSql('cq')} AND cq.role IN ('exams', 'exercises', 'mixed')))`;
