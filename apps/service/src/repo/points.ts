import type { BookPoints, Outline, Project } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { json } from '../db/db.ts';
import { sectionsWithoutSource } from './coverage.ts';
import { findingGroups } from './findings.ts';
import { issuesBeingFixed } from './issues.ts';
import { questionNeeds } from './questionNeeds.ts';
import { changedSinceExport } from './sinceExport.ts';
import { bool, inBookSql } from './util.ts';

/**
 * What is open in a book. The books list asks for it for every book and the shell at every event, so each query here reads
 * an index or a few rows. `chapters` is the outline the summary already parsed.
 */
export function bookPoints(ctx: AppContext, p: Project, chapters: Pick<Outline['chapters'][number], 'id'>[]): BookPoints {
  const fixing = issuesBeingFixed(ctx, p.id);
  const open = ctx.db.all<{ id: string }>(`SELECT id FROM review_issues WHERE project_id = ? AND status = 'open'`, p.id);
  const beingFixed = open.filter((i) => fixing.has(i.id)).length;
  const exported = ctx.db.get<{ id: string; created_at: string; approved: number }>('SELECT id, created_at, approved FROM exports WHERE project_id = ? ORDER BY rowid DESC LIMIT 1', p.id);
  const final = ctx.db.get<{ created_at: string }>('SELECT created_at FROM exports WHERE project_id = ? AND approved = 1 ORDER BY rowid DESC LIMIT 1', p.id);
  return {
    gate: gateOf(ctx, p.id, chapters),
    toAnswer: open.length - beingFixed,
    beingFixed,
    groups: findingGroups(ctx, p.id),
    rewrites: Number(ctx.db.get<{ n: number }>(`SELECT COUNT(DISTINCT node_id) AS n FROM content_revisions WHERE project_id = ? AND status = 'proposal'`, p.id)?.n ?? 0),
    sources: sourcesToSettle(ctx, p.id),
    sectionsWithoutSource: sectionsWithoutSource(ctx, p.id),
    garbledQuestions: questionNeeds(ctx, p.id).garbled,
    textChanged: textChanged(ctx, p.id),
    lastExport: exported ? { id: exported.id, createdAt: exported.created_at, approved: bool(exported.approved) } : null,
    lastFinalExport: final?.created_at ?? null,
    changedSinceExport: changedSinceExport(ctx, p.id),
  };
}

/** The task the book waits on. An approval comes before any other wait, such as a sign-in. */
function gateOf(ctx: AppContext, projectId: string, chapters: { id: string }[]): BookPoints['gate'] {
  // A task that parks itself does so within moments of its start, so its start is when the book stopped.
  const t = ctx.db.get<{ id: string; run_id: string; kind: string; input: string; reason: string | null; since: string }>(
    `SELECT t.id, t.run_id, t.kind, t.input, t.wait_reason AS reason, COALESCE(t.started_at, t.created_at) AS since FROM tasks t JOIN runs r ON r.id = t.run_id
     WHERE t.project_id = ? AND t.state = 'waiting_for_user' AND r.status IN ('running', 'pausing', 'paused', 'waiting') ORDER BY t.kind = 'gate' DESC, t.created_at LIMIT 1`, projectId);
  if (!t) return null;
  const base = { runId: t.run_id, taskId: t.id, chapterId: null, chapterNumber: null, reason: t.reason ?? '', since: t.since };
  if (t.kind !== 'gate') return { ...base, kind: 'other' };
  if (json<{ check?: string }>(t.input, {}).check === 'outline') return { ...base, kind: 'outline' };
  // The gate waits for the review of the chapter the author reads.
  const chapterId = ctx.db.get<{ id: string | null }>(`SELECT json_extract(dt.input, '$.chapterId') AS id FROM task_deps d JOIN tasks dt ON dt.id = d.dep_id WHERE d.task_id = ? AND dt.kind = 'chapter.review' LIMIT 1`, t.id)?.id ?? null;
  const at = chapters.findIndex((c) => c.id === chapterId);
  return { ...base, kind: chapterId ? 'chapter' : 'other', chapterId, chapterNumber: at < 0 ? null : at + 1 };
}

/** Sources of the book with something only the author can settle. Each source counts once. */
function sourcesToSettle(ctx: AppContext, projectId: string): number {
  return Number(ctx.db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM resources r WHERE r.project_id = ? AND ${inBookSql('r')} AND (
       r.status = 'failed'
       OR EXISTS (SELECT 1 FROM resource_links l WHERE l.resource_id = r.id AND l.ticked = 1 AND (l.state = 'offered' OR (l.state = 'dead' AND json_extract(l.details, '$.archive') IS NOT NULL)))
       OR EXISTS (SELECT 1 FROM pages p WHERE p.resource_id = r.id AND (p.vision_state = 'failed' OR (p.vision_state IS NULL AND p.quality IN ('garbled', 'empty') AND p.transcript IS NULL))))`, projectId)?.n ?? 0);
}

const QUESTION_WRITER: Record<string, 'author' | 'ai'> = { author: 'author', generated: 'ai', imported: 'ai', revised: 'ai' };

/** The latest change of a section or a question. The rowid finds the newest section without reading the texts, which are long. */
function textChanged(ctx: AppContext, projectId: string): BookPoints['textChanged'] {
  const s = ctx.db.get<{ at: string; origin: string; task_id: string | null }>(
    `SELECT created_at AS at, origin, task_id FROM content_revisions WHERE rowid = (SELECT MAX(rowid) FROM content_revisions WHERE project_id = ? AND status = 'current')`, projectId);
  const q = ctx.db.get<{ at: string; origin: string }>(
    `SELECT created_at AS at, origin FROM question_revisions WHERE rowid = (
       SELECT r.rowid FROM questions q CROSS JOIN question_revisions r ON r.question_id = q.id WHERE q.project_id = ? ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1)`, projectId);
  const section = s && { at: s.at, by: s.origin === 'human' ? 'author' as const : s.origin === 'ai' || s.task_id ? 'ai' as const : 'builder' as const };
  const question = q && { at: q.at, by: QUESTION_WRITER[q.origin] ?? 'builder' as const };
  if (!section || !question) return section ?? question ?? null;
  return question.at > section.at ? question : section;
}
