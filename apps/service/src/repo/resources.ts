import { existsSync, rmSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { Page, PageLight, PageQuality, PageReading, Resource, ResourceKind, ResourceRole, ResourceStatus, SourceIndex, SourceIndexEntry, SplitWarning, Topic } from '@smartbuilder/domain';
import { paths, resolveDataPath } from '../config.ts';
import type { AppContext } from '../context.ts';
import { json } from '../db/db.ts';
import { notFound } from './errors.ts';
import { issuesChanged } from './issues.ts';
import { linkFilesDir, updateLink } from './links.ts';
import { questionsChanged } from './questions.ts';
import { bool, inBookSql, type Rec } from './util.ts';

// ---------- resources ----------

/** pagesNeedingVision counts garbled and empty pages; pagesTranscribed counts pages that already have a transcript. */
const RESOURCE_SQL = `
  SELECT r.*,
    (SELECT COUNT(*) FROM pages p WHERE p.resource_id = r.id AND p.quality IN ('garbled', 'empty')) AS vision_pages,
    (SELECT COUNT(*) FROM pages p WHERE p.resource_id = r.id AND p.transcript IS NOT NULL) AS transcribed_pages,
    (SELECT json_object('linkId', l.id, 'resourceId', l.resource_id, 'page', l.page) FROM resource_links l WHERE l.child_id = r.id ORDER BY l.created_at LIMIT 1) AS linked_from,
    ${inBookSql('r')} AS in_book
  FROM resources r`;

/** What the last split of an exam file found, kept in the resource's meta by the pipeline. */
interface StoredSplit { role: string; sessions: number; questions: number; warning: SplitWarning | null }

export function mapResource(r: Rec): Resource {
  // A split made under another role (the author changed it since) says nothing about this one.
  const split = json<{ split?: StoredSplit }>(r.meta, {}).split;
  const own = split && split.role === r.role && r.role === 'exams' ? split : null;
  return {
    id: r.id, projectId: r.project_id, kind: r.kind as ResourceKind, role: r.role as ResourceRole, filename: r.filename, url: r.url ?? null,
    sha256: r.sha256, size: Number(r.size), included: bool(r.included), status: r.status as ResourceStatus, error: r.error ?? null,
    pageCount: Number(r.page_count), pagesNeedingVision: Number(r.vision_pages ?? 0), pagesTranscribed: Number(r.transcribed_pages ?? 0),
    splitSessions: own ? own.sessions : null, splitQuestions: own ? own.questions : null, splitWarning: own && bool(r.included) ? own.warning : null,
    linkedFrom: json<Resource['linkedFrom']>(r.linked_from, null), fromLink: bool(r.from_link), inBook: bool(r.in_book),
    // A PowerPoint file is slides even when it was read before the meta recorded it.
    slides: r.kind === 'pptx' || json<{ slides?: boolean }>(r.meta, {}).slides === true, createdAt: r.created_at,
  };
}

export function listResources(ctx: AppContext, projectId: string): Resource[] {
  return ctx.db.all<Rec>(`${RESOURCE_SQL} WHERE r.project_id = ? ORDER BY r.created_at, r.rowid`, projectId).map(mapResource);
}

export function findResource(ctx: AppContext, id: string): Resource | null {
  const r = ctx.db.get<Rec>(`${RESOURCE_SQL} WHERE r.id = ?`, id);
  return r ? mapResource(r) : null;
}

export function getResource(ctx: AppContext, id: string): Resource {
  const r = findResource(ctx, id);
  if (!r) throw notFound('This source');
  return r;
}

export function updateResource(ctx: AppContext, id: string, patch: { role?: ResourceRole; included?: boolean }): Resource {
  getResource(ctx, id);
  const values: Record<string, unknown> = {};
  if (patch.role !== undefined) values.role = patch.role;
  if (patch.included !== undefined) values.included = patch.included;
  ctx.db.update('resources', id, values);
  return getResource(ctx, id);
}

/**
 * Deletes the resource with its pages and removes the stored file when no other resource uses it. The questions read from it
 * go too, with the review problems about them, because nothing else would take them out of the book and a corrected upload of the
 * same paper would be counted as their duplicate. A question the author edited, or one a chapter uses that was already read from the
 * pages, stays: a chapter's question that was not read yet could not be read any more once the pages are gone. A kept question loses
 * its source (and its page range, which pointed into the deleted pages) and is the author's own from then on.
 */
export function deleteResource(ctx: AppContext, id: string): { removedQuestions: number; keptQuestions: number } {
  const row = ctx.db.get<Rec>('SELECT * FROM resources WHERE id = ?', id);
  if (!row) throw notFound('This source');
  const links = ctx.db.all<{ id: string; child_id: string | null }>('SELECT id, child_id FROM resource_links WHERE resource_id = ?', id);
  for (const l of links) rmSync(join(linkFilesDir(ctx, row.project_id), l.id), { recursive: true, force: true });
  // A source read from a link that is removed by itself leaves the link not ticked, so it is not read again by default.
  for (const l of ctx.db.all<{ id: string }>('SELECT id FROM resource_links WHERE child_id = ?', id)) {
    updateLink(ctx, l.id, { childId: null, state: 'found', reason: null, ticked: false, readFrom: null });
  }
  const gone: string[] = [];
  const kept: string[] = [];
  ctx.db.tx(() => {
    for (const q of ctx.db.all<{ id: string; edited_at: string | null; chapter_id: string | null; imported_at: string | null }>('SELECT id, edited_at, chapter_id, imported_at FROM questions WHERE resource_id = ?', id)) {
      (q.edited_at !== null || (q.chapter_id !== null && q.imported_at !== null) ? kept : gone).push(q.id);
    }
    for (const qid of kept) ctx.db.run('UPDATE questions SET resource_id = NULL, page_from = NULL, page_to = NULL WHERE id = ?', qid);
    const issues = gone.flatMap((qid) => ctx.db.all<{ id: string }>('SELECT id FROM review_issues WHERE question_id = ?', qid).map((r) => r.id));
    for (const qid of gone) {
      ctx.db.run('DELETE FROM review_issues WHERE question_id = ?', qid);
      ctx.db.run('DELETE FROM questions WHERE id = ?', qid);
    }
    ctx.db.run('DELETE FROM pages_fts WHERE rowid IN (SELECT rowid FROM pages WHERE resource_id = ?)', id);
    ctx.db.run('DELETE FROM resources WHERE id = ?', id);
    issuesChanged(ctx, row.project_id, issues);
  });
  questionsChanged(ctx, row.project_id, [...gone, ...kept]);
  const shared = ctx.db.get(
    'SELECT 1 FROM resources WHERE (sha256 = ? AND project_id = ?) OR path = ?', row.sha256, row.project_id, row.path ?? '');
  const projectDir = resolve(paths.project(ctx.config, row.project_id)) + sep;
  const file = typeof row.path === 'string' && row.path ? resolve(resolveDataPath(ctx.config, row.path)) : null;
  if (!shared && file && file.startsWith(projectDir) && existsSync(file)) rmSync(file, { force: true });
  rmSync(paths.pageCache(ctx.config, row.project_id, id), { recursive: true, force: true });
  // The file's links went with its row, so the sources read from them go too, unless another link still uses them or the
  // owner added the same content himself.
  for (const child of new Set(links.map((l) => l.child_id).filter((c): c is string => !!c))) releaseLinkSource(ctx, child);
  return { removedQuestions: gone.length, keptQuestions: kept.length };
}

/** Sources that a NotebookLM upload or an evidence search is still working through, counted per holder, since several can overlap. */
const heldSources = new Map<string, number>();

/** Marks the sources a piece of work reads, until the returned function is called. */
export function holdSources(ids: string[]): () => void {
  for (const id of ids) heldSources.set(id, (heldSources.get(id) ?? 0) + 1);
  return () => {
    for (const id of ids) {
      const n = (heldSources.get(id) ?? 1) - 1;
      if (n > 0) heldSources.set(id, n);
      else heldSources.delete(id);
    }
  };
}

/**
 * True while work in progress uses what deleting this source would remove: the source itself, or a source read from one of
 * its links that goes with it (one a link created and no other link uses). A running task counts when it names one of them
 * or a question read from one; a NotebookLM upload or an evidence search counts when it reads one of them.
 */
export function sourceBusy(ctx: AppContext, id: string): boolean {
  const row = ctx.db.get<{ project_id: string }>('SELECT project_id FROM resources WHERE id = ?', id);
  if (!row) return false;
  const children = ctx.db.all<{ id: string }>(
    `SELECT DISTINCT c.id FROM resource_links l JOIN resources c ON c.id = l.child_id
     WHERE l.resource_id = ? AND c.from_link = 1 AND NOT EXISTS (SELECT 1 FROM resource_links o WHERE o.child_id = c.id AND o.resource_id != ?)`,
    id, id).map((r) => r.id);
  const ids = [id, ...children];
  if (ids.some((x) => heldSources.has(x))) return true;
  const marks = ids.map(() => '?').join(',');
  return !!ctx.db.get(
    `SELECT 1 FROM tasks WHERE state = 'running' AND project_id = ? AND (json_extract(input, '$.resourceId') IN (${marks})
       OR json_extract(input, '$.questionId') IN (SELECT id FROM questions WHERE resource_id IN (${marks})))`,
    row.project_id, ...ids, ...ids);
}

/**
 * Removes a source that exists only because a link created it, once no link uses it. A source the owner added himself,
 * or added again after a link created it, stays. Returns true when the source was removed.
 */
export function releaseLinkSource(ctx: AppContext, id: string): boolean {
  if (!ctx.db.get('SELECT 1 FROM resources WHERE id = ? AND from_link = 1', id)) return false;
  if (ctx.db.get('SELECT 1 FROM resource_links WHERE child_id = ?', id)) return false;
  deleteResource(ctx, id);
  return true;
}

/** The owner added this content himself (an upload or an address), so the source stays when the links that read it go. */
export function claimResource(ctx: AppContext, id: string): void {
  ctx.db.run('UPDATE resources SET from_link = 0 WHERE id = ?', id);
}

// ---------- pages ----------

function pageReading(r: Rec): PageReading | null {
  return r.vision_state ? { state: r.vision_state as PageReading['state'], error: r.vision_error ?? null, retryAt: r.vision_retry_at ?? null } : null;
}

export function listPages(ctx: AppContext, resourceId: string): PageLight[] {
  return ctx.db.all<Rec>(`SELECT id, idx, label, quality, transcript IS NOT NULL AS transcribed, vision_state, vision_error, vision_retry_at FROM pages WHERE resource_id = ? ORDER BY idx`, resourceId)
    .map((r) => ({ id: r.id, idx: Number(r.idx), label: r.label, quality: r.quality as PageQuality, transcribed: bool(r.transcribed), reading: pageReading(r) }));
}

export function mapPage(r: Rec): Page {
  return {
    id: r.id, resourceId: r.resource_id, idx: Number(r.idx), label: r.label, text: r.text, quality: r.quality as PageQuality,
    transcript: r.transcript ?? null, transcriptModel: r.transcript_model ?? null, reading: pageReading(r),
  };
}

export function getPage(ctx: AppContext, resourceId: string, idx: number): Page {
  const r = ctx.db.get<Rec>('SELECT * FROM pages WHERE resource_id = ? AND idx = ?', resourceId, idx);
  if (!r) throw notFound('This page');
  return mapPage(r);
}

// ---------- source index ----------

export function getSourceIndex(ctx: AppContext, resourceId: string): SourceIndex | null {
  const r = ctx.db.get<Rec>('SELECT * FROM source_indexes WHERE resource_id = ?', resourceId);
  if (!r) return null;
  return { resourceId, origin: r.origin, entries: json<SourceIndexEntry[]>(r.entries, []) };
}

export function saveSourceIndex(ctx: AppContext, index: SourceIndex): void {
  ctx.db.run(
    'INSERT INTO source_indexes (resource_id, origin, entries) VALUES (?, ?, ?) ON CONFLICT(resource_id) DO UPDATE SET origin = excluded.origin, entries = excluded.entries',
    index.resourceId, index.origin, JSON.stringify(index.entries));
}

// ---------- topics ----------

export function mapTopic(r: Rec): Topic {
  return {
    id: r.id, projectId: r.project_id, name: r.name, aliases: json(r.aliases, []), description: r.description,
    prerequisites: json(r.prerequisites, []), sources: json(r.sources, []), examSessions: Number(r.exam_sessions), priority: r.priority,
  };
}

export function listTopics(ctx: AppContext, projectId: string): Topic[] {
  return ctx.db.all<Rec>('SELECT * FROM topics WHERE project_id = ? ORDER BY rowid', projectId).map(mapTopic);
}

export function getTopic(ctx: AppContext, id: string): Topic {
  const r = ctx.db.get<Rec>('SELECT * FROM topics WHERE id = ?', id);
  if (!r) throw notFound('This topic');
  return mapTopic(r);
}

export function updateTopic(ctx: AppContext, id: string, patch: Partial<Pick<Topic, 'name' | 'priority' | 'description'>>): Topic {
  getTopic(ctx, id);
  const values: Record<string, unknown> = {};
  for (const k of ['name', 'priority', 'description'] as const) if (patch[k] !== undefined) values[k] = patch[k];
  if (patch.priority !== undefined) values.priority_locked = 1;
  ctx.db.update('topics', id, values);
  return getTopic(ctx, id);
}

/** Replaces all topics of a project (used by the mapping step). */
export function replaceTopics(ctx: AppContext, projectId: string, topics: Omit<Topic, 'projectId'>[]): void {
  ctx.db.tx(() => {
    ctx.db.run('DELETE FROM topics WHERE project_id = ?', projectId);
    for (const t of topics) {
      ctx.db.insert('topics', {
        id: t.id, project_id: projectId, name: t.name, aliases: t.aliases, description: t.description, prerequisites: t.prerequisites,
        sources: t.sources, exam_sessions: t.examSessions, priority: t.priority,
      });
    }
  });
}

