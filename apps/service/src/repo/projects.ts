import { rmSync } from 'node:fs';
import { bookOptionsSchema, type BookOptionsPatch, type Project, type ProjectInput, type ProjectStage, type ProjectSummary } from '@smartbuilder/domain';
import { paths } from '../config.ts';
import type { AppContext } from '../context.ts';
import { json, newId, now } from '../db/db.ts';
import { conflict, notFound, runActive } from './errors.ts';
import { reviewState } from './issues.ts';
import { bookPoints } from './points.ts';
import { inBookSql, placeholders, type Rec } from './util.ts';

const ACTIVE_RUN = ['running', 'pausing', 'paused', 'waiting', 'cancelling'];

export function mapProject(r: Rec): Project {
  return {
    id: r.id, slug: r.slug, title: r.title, subject: r.subject, authors: json(r.authors, []), language: r.language,
    audience: r.audience, goals: r.goals, options: bookOptionsSchema.parse(json(r.options, {})), stage: r.stage as ProjectStage,
    outlineRevId: r.outline_rev_id ?? null, createdAt: r.created_at, updatedAt: r.updated_at, archivedAt: r.archived_at ?? null,
  };
}

export function findProject(ctx: AppContext, id: string): Project | null {
  const r = ctx.db.get<Rec>('SELECT * FROM projects WHERE id = ?', id);
  return r ? mapProject(r) : null;
}

export function getProject(ctx: AppContext, id: string): Project {
  const p = findProject(ctx, id);
  if (!p) throw notFound('This book');
  return p;
}

function assertSlugFree(ctx: AppContext, slug: string, exceptId?: string) {
  const clash = ctx.db.get<Rec>('SELECT id FROM projects WHERE slug = ? AND id != ?', slug, exceptId ?? '');
  if (clash) throw conflict(`Another project already uses the short name "${slug}".`, 'Choose a different short name.', 'slug');
}

export function createProject(ctx: AppContext, input: ProjectInput): Project {
  return ctx.db.tx(() => {
    assertSlugFree(ctx, input.slug);
    const id = newId();
    const t = now();
    ctx.db.insert('projects', {
      id, slug: input.slug, title: input.title, subject: input.subject, authors: input.authors, language: input.language,
      audience: input.audience, goals: input.goals, options: input.options, stage: 'sources', created_at: t, updated_at: t,
    });
    return getProject(ctx, id);
  });
}

export function listProjects(ctx: AppContext): ProjectSummary[] {
  return ctx.db.all<Rec>('SELECT * FROM projects ORDER BY (archived_at IS NOT NULL), updated_at DESC').map((r) => summarize(ctx, mapProject(r)));
}

export function getProjectSummary(ctx: AppContext, id: string): ProjectSummary {
  return summarize(ctx, getProject(ctx, id));
}

type OutlineIds = { id: string; sections?: { id: string }[] }[];

function outlineChapters(ctx: AppContext, p: Project): OutlineIds {
  const row = p.outlineRevId
    ? ctx.db.get<Rec>('SELECT outline FROM outline_revisions WHERE id = ?', p.outlineRevId)
    : ctx.db.get<Rec>('SELECT outline FROM outline_revisions WHERE project_id = ? ORDER BY rowid DESC LIMIT 1', p.id);
  return json<{ chapters?: OutlineIds }>(row?.outline, {}).chapters ?? [];
}

/**
 * The sources a topic map is made from, as one string to compare: every source the book uses that was read, with its role.
 * Map topics stores it with the map, and the book's summary compares it with the sources of now.
 */
export function topicSourceSet(ctx: AppContext, projectId: string, only?: Set<string>): string {
  const rows = ctx.db.all<{ id: string; role: string }>(`SELECT r.id, r.role FROM resources r WHERE r.project_id = ? AND r.status = 'ready' AND ${inBookSql('r')} ORDER BY r.id`, projectId);
  return JSON.stringify(rows.filter((r) => !only || only.has(r.id)).map((r) => `${r.id}:${r.role}`));
}

/**
 * The book has topics, and its sources changed since the map was made. A map made before its sources were recorded can
 * only be compared by date: a source added after its run started is not in it. Left out or given another role since then,
 * such a map does not say.
 */
function topicsOutdated(ctx: AppContext, projectId: string): boolean {
  const stored = ctx.db.get<{ topic_sources: string | null }>('SELECT topic_sources FROM projects WHERE id = ?', projectId)?.topic_sources ?? null;
  if (!ctx.db.get('SELECT 1 FROM topics WHERE project_id = ?', projectId)) return false;
  if (stored !== null) return stored !== topicSourceSet(ctx, projectId);
  return !!ctx.db.get(`SELECT 1 FROM resources r WHERE r.project_id = ? AND r.status = 'ready' AND ${inBookSql('r')}
    AND r.created_at > (SELECT MAX(u.created_at) FROM tasks t JOIN runs u ON u.id = t.run_id WHERE t.project_id = r.project_id AND t.kind = 'topics.map' AND t.state = 'succeeded')`, projectId);
}

function summarize(ctx: AppContext, p: Project): ProjectSummary {
  const n = (sql: string) => Number(ctx.db.get<Rec>(sql, p.id)?.n ?? 0);
  const run = ctx.db.get<Rec>(`SELECT id FROM runs WHERE project_id = ? AND status IN (${placeholders(ACTIVE_RUN.length)}) ORDER BY rowid DESC LIMIT 1`, p.id, ...ACTIVE_RUN);
  const chapters = outlineChapters(ctx, p);
  const sectionIds = chapters.flatMap((c) => (c.sections ?? []).map((s) => s.id));
  // Sections removed from the outline keep their drafts, so only the ones still in it count as drafted.
  const drafted = sectionIds.length
    ? Number(ctx.db.get<Rec>(`SELECT COUNT(DISTINCT node_id) AS n FROM content_revisions WHERE project_id = ? AND status = 'current' AND kind = 'section' AND node_id IN (${placeholders(sectionIds.length)})`, p.id, ...sectionIds)?.n ?? 0)
    : 0;
  const counts = {
    resources: n('SELECT COUNT(*) AS n FROM resources WHERE project_id = ?'),
    sections: sectionIds.length,
    drafted,
    questions: n('SELECT COUNT(*) AS n FROM questions WHERE project_id = ?'),
    openIssues: n(`SELECT COUNT(*) AS n FROM review_issues WHERE project_id = ? AND status IN ('open', 'proposed')`),
  };
  const activeRun = run ? ctx.queue.runSummary(run.id) : null;
  const hasOutline = () => n('SELECT COUNT(*) AS n FROM outline_revisions WHERE project_id = ?') > 0;
  return {
    ...p, stage: currentStage(p, counts, hasOutline), counts, activeRun, review: reviewState(ctx, p.id),
    // Only a map that succeeded writes these two. The stage of the summary does not say it: without an outline it goes back to the sources.
    topicsOutdated: topicsOutdated(ctx, p.id), topicsMapped: p.stage === 'outline' || n('SELECT COUNT(topic_sources) AS n FROM projects WHERE id = ?') > 0, points: bookPoints(ctx, p, chapters, activeRun),
  };
}

/**
 * Where the book is. Only approving the outline and an approved export are stored; the rest follows from the book:
 * an outline waiting for approval, or every section drafted (review).
 */
function currentStage(p: Project, counts: ProjectSummary['counts'], hasOutline: () => boolean): ProjectStage {
  if (p.stage === 'export') return 'export';
  if (!p.outlineRevId) return hasOutline() ? 'outline' : p.stage === 'mapping' ? 'mapping' : 'sources';
  return counts.sections > 0 && counts.drafted >= counts.sections ? 'review' : 'drafting';
}

export type ProjectPatch = Partial<Omit<ProjectInput, 'options'>> & { options?: BookOptionsPatch };

/** Options are merged key by key so a patch never resets the toggles it does not mention. */
export function updateProject(ctx: AppContext, id: string, patch: ProjectPatch): Project {
  return ctx.db.tx(() => {
    const cur = getProject(ctx, id);
    if (patch.slug && patch.slug !== cur.slug) assertSlugFree(ctx, patch.slug, id);
    const { options, ...rest } = patch;
    const values: Record<string, unknown> = { updated_at: now() };
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) values[k] = v;
    if (options) {
      const { subjectArea, ...others } = options;
      const merged = { ...cur.options, ...others, ...(subjectArea === undefined ? {} : { subjectArea: subjectArea ?? undefined }) };
      values.options = bookOptionsSchema.parse(merged);
    }
    ctx.db.update('projects', id, values);
    return getProject(ctx, id);
  });
}

export function setStage(ctx: AppContext, id: string, stage: ProjectStage) {
  ctx.db.update('projects', id, { stage, updated_at: now() });
}

export function touchProject(ctx: AppContext, id: string) {
  ctx.db.update('projects', id, { updated_at: now() });
}

export function archiveProject(ctx: AppContext, id: string): Project {
  getProject(ctx, id);
  ctx.db.update('projects', id, { archived_at: now(), updated_at: now() });
  return getProject(ctx, id);
}

export function unarchiveProject(ctx: AppContext, id: string): Project {
  getProject(ctx, id);
  ctx.db.update('projects', id, { archived_at: null, updated_at: now() });
  return getProject(ctx, id);
}

/** Deletes rows and the project folder. The NotebookLM notebook, if any, stays: it lives on Google's side. */
export function deleteProject(ctx: AppContext, id: string): { remoteNotebookKept: boolean } {
  getProject(ctx, id);
  if (ctx.db.get(`SELECT 1 FROM tasks WHERE project_id = ? AND state = 'running'`, id)) throw runActive('book');
  const remoteNotebookKept = !!ctx.db.get('SELECT 1 FROM notebooks WHERE project_id = ?', id);
  for (const run of ctx.db.all<Rec>(`SELECT id FROM runs WHERE project_id = ? AND status NOT IN ('completed', 'failed', 'cancelled')`, id)) ctx.queue.cancel(run.id);
  ctx.db.tx(() => {
    // pages_fts is a standalone FTS table, so its rows are not removed by the cascade.
    ctx.db.run('DELETE FROM pages_fts WHERE rowid IN (SELECT p.rowid FROM pages p JOIN resources r ON r.id = p.resource_id WHERE r.project_id = ?)', id);
    ctx.db.run('DELETE FROM usage WHERE project_id = ?', id);
    ctx.db.run('DELETE FROM events WHERE project_id = ?', id);
    ctx.db.run('DELETE FROM projects WHERE id = ?', id);
  });
  rmSync(paths.project(ctx.config, id), { recursive: true, force: true });
  return { remoteNotebookKept };
}
