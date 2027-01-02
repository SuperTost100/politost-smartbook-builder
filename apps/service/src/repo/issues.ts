import { GRAPH_NOTE_CATEGORIES, type IssueSeverity, type IssueStatus, type ReviewIssue, type ReviewState, type RunStatus } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { json, newId, now } from '../db/db.ts';
import { notFound } from './errors.ts';
import type { Rec } from './util.ts';

/** The resolution of a finding that an undo opened again. */
export const UNDONE_BY_AUTHOR = 'The AI fix was undone, and the text is back as it was before it.';

export function mapIssue(r: Rec): ReviewIssue {
  return {
    id: r.id, projectId: r.project_id, nodeId: r.node_id ?? null, questionId: r.question_id ?? null, revId: r.rev_id ?? null, source: r.source,
    severity: r.severity, category: r.category, quote: r.quote, figure: r.figure ?? null, message: r.message, suggestion: r.suggestion, status: r.status,
    resolution: r.resolution, createdAt: r.created_at,
  };
}

/** Each issue that a task of an unfinished run still has to fix, with that run. A cancelling run counts, because its running task can still finish and change the text. */
export function issuesBeingFixed(ctx: AppContext, projectId: string): Map<string, string> {
  // The task that corrects one plot names its issue as `issueId`.
  const rows = ctx.db.all<{ issueId: string; runId: string }>(
    `SELECT j.value AS issueId, t.run_id AS runId FROM runs r JOIN tasks t ON t.run_id = r.id, json_each(t.input) k, json_each(CASE k.type WHEN 'array' THEN k.value ELSE json_array(k.value) END) j
     WHERE r.project_id = ? AND r.status IN ('running', 'pausing', 'paused', 'waiting', 'cancelling') AND t.state NOT IN ('succeeded', 'failed', 'cancelled', 'skipped') AND k.key IN ('issueIds', 'issueId')`, projectId);
  return new Map(rows.map((r) => [r.issueId, r.runId]));
}

/** The job that fixes findings and has not ended, the latest one. A rewrite of a selection is not one. A new fix joins it, unless it is being cancelled. */
export function currentFixJob(ctx: AppContext, projectId: string): { id: string; status: RunStatus } | null {
  return ctx.db.get<{ id: string; status: RunStatus }>(
    `SELECT id, status FROM runs r WHERE project_id = ? AND kind = 'regenerate' AND status IN ('running', 'pausing', 'paused', 'waiting', 'cancelling')
       AND EXISTS (SELECT 1 FROM tasks WHERE run_id = r.id AND json_extract(input, '$.issueIds') IS NOT NULL) ORDER BY status = 'cancelling', rowid DESC LIMIT 1`, projectId) ?? null;
}

const mapIssues = (ctx: AppContext, projectId: string, rows: Rec[]): ReviewIssue[] => {
  const fixing = issuesBeingFixed(ctx, projectId);
  return rows.map((r) => (fixing.has(r.id) ? { ...mapIssue(r), fixing: true } : mapIssue(r)));
};

/** The columns that say what a finding is and where, without its texts. A book has hundreds of findings. */
export interface LightIssue { id: string; node_id: string | null; question_id: string | null; source: ReviewIssue['source']; category: string; severity: IssueSeverity; status: IssueStatus; seq: number }
export const LIGHT_ISSUE = 'id, node_id, question_id, source, category, severity, status, rowid AS seq';

/** The chapters of the approved outline. Empty while none is approved. */
function approvedChapters(ctx: AppContext, projectId: string): { id: string; sections?: { id: string }[] }[] {
  const row = ctx.db.get<Rec>('SELECT o.outline FROM outline_revisions o JOIN projects p ON p.outline_rev_id = o.id WHERE p.id = ?', projectId);
  return json<{ chapters?: { id: string; sections?: { id: string }[] }[] }>(row?.outline, {}).chapters ?? [];
}

/**
 * The findings without an answer whose section or chapter is not in the approved outline. A question goes with its chapter.
 * They stay stored as they are and count nowhere, so they are back as soon as an outline with their section is approved.
 * A finding about the whole book names no place and is never one of them.
 */
export function findingsLeftOut(ctx: AppContext, projectId: string): Set<string> {
  const nodes = approvedChapters(ctx, projectId).flatMap((c) => [c.id, ...(c.sections ?? []).map((s) => s.id)]);
  if (!nodes.length) return new Set();
  return new Set(ctx.db.all<{ id: string }>(
    `SELECT i.id FROM review_issues i LEFT JOIN questions q ON q.id = i.question_id WHERE i.project_id = ? AND i.status IN ('open', 'proposed')
       AND CASE WHEN i.question_id IS NULL THEN i.node_id ELSE q.chapter_id END NOT IN (SELECT value FROM json_each(?))`, projectId, JSON.stringify(nodes)).map((r) => r.id));
}

/** The findings of the book without an answer: open, or waiting on a proposed fix. Every count, list and gate of open findings starts here. */
export function unansweredIssues(ctx: AppContext, projectId: string): LightIssue[] {
  const out = findingsLeftOut(ctx, projectId);
  return ctx.db.all<LightIssue>(`SELECT ${LIGHT_ISSUE} FROM review_issues WHERE project_id = ? AND status IN ('open', 'proposed')`, projectId).filter((r) => !out.has(r.id));
}

export function listIssues(ctx: AppContext, projectId: string, filter: { status?: ReviewIssue['status']; nodeId?: string } = {}): ReviewIssue[] {
  const where = ['project_id = ?'];
  const params: string[] = [projectId];
  if (filter.status) { where.push('status = ?'); params.push(filter.status); }
  if (filter.nodeId) { where.push('node_id = ?'); params.push(filter.nodeId); }
  const out = findingsLeftOut(ctx, projectId);
  return mapIssues(ctx, projectId, ctx.db.all<Rec>(`SELECT * FROM review_issues WHERE ${where.join(' AND ')} ORDER BY rowid`, ...params).filter((r) => !out.has(r.id)));
}

/** Open and proposed issues grouped by node, for the manuscript view. */
export function activeIssuesByNode(ctx: AppContext, projectId: string): Map<string, ReviewIssue[]> {
  const out = new Map<string, ReviewIssue[]>();
  for (const issue of mapIssues(ctx, projectId, ctx.db.all<Rec>(`SELECT * FROM review_issues WHERE project_id = ? AND node_id IS NOT NULL AND status IN ('open', 'proposed') ORDER BY rowid`, projectId))) {
    const list = out.get(issue.nodeId!) ?? [];
    list.push(issue);
    out.set(issue.nodeId!, list);
  }
  return out;
}

export function getIssue(ctx: AppContext, id: string): ReviewIssue {
  const r = ctx.db.get<Rec>('SELECT * FROM review_issues WHERE id = ?', id);
  if (!r) throw notFound('This issue');
  return mapIssue(r);
}

export type NewIssue = Omit<ReviewIssue, 'id' | 'createdAt' | 'status' | 'resolution' | 'quote' | 'suggestion' | 'nodeId' | 'questionId' | 'revId'>
  & Partial<Pick<ReviewIssue, 'status' | 'resolution' | 'quote' | 'suggestion' | 'nodeId' | 'questionId' | 'revId'>>;

export function insertIssue(ctx: AppContext, i: NewIssue): ReviewIssue {
  const id = newId();
  ctx.db.insert('review_issues', {
    id, project_id: i.projectId, node_id: i.nodeId ?? null, question_id: i.questionId ?? null, rev_id: i.revId ?? null, source: i.source,
    severity: i.severity, category: i.category, quote: i.quote ?? '', message: i.message, suggestion: i.suggestion ?? '', status: i.status ?? 'open',
    resolution: i.resolution ?? '', created_at: now(),
  });
  return getIssue(ctx, id);
}

/** The ids among these issues that are still open: the author has not dismissed, accepted or fixed them since the task was queued. */
export function stillOpen(ctx: AppContext, ids: string[]): string[] {
  return ids.length ? ctx.db.all<{ id: string }>(`SELECT id FROM review_issues WHERE status = 'open' AND id IN (${ids.map(() => '?').join(',')})`, ...ids).map((r) => r.id) : [];
}

/** Tells clients that issues changed status (the Review list, the manuscript badges and the export gate depend on it). */
export function issuesChanged(ctx: AppContext, projectId: string, issueIds: string[]): void {
  if (issueIds.length) ctx.events.emit('issue.updated', { issueIds }, { projectId });
}

export function updateIssue(ctx: AppContext, id: string, patch: { status: ReviewIssue['status']; resolution?: string }): ReviewIssue {
  const cur = getIssue(ctx, id);
  ctx.db.update('review_issues', id, { status: patch.status, ...(patch.resolution !== undefined ? { resolution: patch.resolution } : {}) });
  if (patch.status !== cur.status) issuesChanged(ctx, cur.projectId, [id]);
  return getIssue(ctx, id);
}

/** Sets the status and resolution of several issues at once and announces them. */
export function setIssuesStatus(ctx: AppContext, projectId: string, issueIds: string[], status: ReviewIssue['status'], resolution: string): void {
  if (!issueIds.length) return;
  ctx.db.tx(() => { for (const id of issueIds) ctx.db.run('UPDATE review_issues SET status = ?, resolution = ? WHERE id = ? AND project_id = ?', status, resolution, id, projectId); });
  issuesChanged(ctx, projectId, issueIds);
}

/**
 * Moves the issues that point at a proposal ('proposed' with resolution "Proposal <revId>") to a new status.
 * Returns the ids it changed and announces them.
 */
export function resolveProposalIssues(ctx: AppContext, projectId: string, revId: string, to: { status: ReviewIssue['status']; resolution: string }): string[] {
  const ids = ctx.db.all<Rec>(`SELECT id FROM review_issues WHERE project_id = ? AND status = 'proposed' AND resolution = ?`, projectId, `Proposal ${revId}`).map((r) => r.id as string);
  if (ids.length) {
    ctx.db.run(`UPDATE review_issues SET status = ?, resolution = ? WHERE project_id = ? AND status = 'proposed' AND resolution = ?`, to.status, to.resolution, projectId, `Proposal ${revId}`);
    issuesChanged(ctx, projectId, ids);
  }
  return ids;
}

/**
 * Takes back the author's answer. A finding whose fix still waits as a proposal in its section is proposed again, so applying
 * that proposal closes it. Any other is open, and no longer names a proposal that was never applied.
 */
export function takeBackAnswers(ctx: AppContext, projectId: string, issueIds: string[]): void {
  ctx.db.tx(() => {
    for (const id of issueIds) {
      const proposal = ctx.db.get<{ status: string; applied_at: string | null }>(
        `SELECT c.status, c.applied_at FROM review_issues i JOIN content_revisions c ON c.id = substr(i.resolution, 10) AND c.project_id = i.project_id WHERE i.id = ? AND i.resolution LIKE 'Proposal %'`, id);
      if (proposal?.status === 'proposal') ctx.db.run(`UPDATE review_issues SET status = 'proposed' WHERE id = ? AND project_id = ?`, id, projectId);
      else ctx.db.run(`UPDATE review_issues SET status = 'open'${proposal && !proposal.applied_at ? `, resolution = ''` : ''} WHERE id = ? AND project_id = ?`, id, projectId);
    }
  });
}

/**
 * Replaces the open lint issues of a node with fresh findings. Resolved and dismissed history stays. An open issue listed in
 * `keepIds` that a fresh finding still matches (same rule, message and quote; or the quote as the formatter rewrote it; or the
 * only one of its rule and message when the quote changed some other way) keeps its row and id, because a running fix refers to it; its revision and quote move to the fresh finding's.
 * A `compile:` finding that an undo opened again stays too: the text linter cannot find it, so only the package check closes it.
 */
export function replaceLintIssues(
  ctx: AppContext, projectId: string, nodeId: string, revId: string | null,
  findings: { rule: string; severity: IssueSeverity; message: string; quote?: string }[],
  keepIds: string[] = [],
  /** What a kept row's quote reads after the text was formatted, so the row is found again by its own line. */
  moved: (quote: string) => string = (quote) => quote,
): ReviewIssue[] {
  return ctx.db.tx(() => {
    // The notes of graph findings are not the text linter's: Validate opens and closes them (syncGraphNotes).
    const notGraph = `category NOT IN (${GRAPH_NOTE_CATEGORIES.map(() => '?').join(',')})`;
    const kept = ctx.db.all<Rec>(`SELECT id, category, message, quote FROM review_issues WHERE project_id = ? AND node_id = ? AND source = 'lint' AND status = 'open' AND ${notGraph}`, projectId, nodeId, ...GRAPH_NOTE_CATEGORIES).filter((r) => keepIds.includes(r.id as string));
    const used = new Set<string>();
    const rows = findings.map((f) => {
      const same = kept.find((r) => !used.has(r.id as string) && r.category === f.rule && r.message === f.message && r.quote === (f.quote ?? ''));
      if (same) used.add(same.id as string);
      return same;
    });
    // The formatter may have rewritten the line an issue quotes (a heading that changed level), so its fresh finding has
    // another quote. A kept row then goes with the finding that quotes its line as the formatter wrote it, or the one
    // finding that quotes a part of it, and failing that with the one unmatched finding of its rule and message, when there
    // is exactly one of each. A row that none of these finds again is replaced by a fresh one.
    for (const r of kept) {
      if (used.has(r.id as string)) continue;
      const now = moved(r.quote as string);
      const free = (f: { rule: string; message: string }, n: number) => !rows[n] && f.rule === r.category && f.message === r.message;
      let at = findings.findIndex((f, n) => free(f, n) && (f.quote ?? '') === now);
      if (at < 0) {
        // The formatter split the line (a formula moved to lines of its own): the finding now quotes one part of it.
        const parts = findings.map((f, n) => (free(f, n) && f.quote && now.includes(f.quote) ? n : -1)).filter((n) => n >= 0);
        if (parts.length === 1) at = parts[0];
      }
      if (at < 0) continue;
      rows[at] = r;
      used.add(r.id as string);
    }
    for (const r of kept) {
      if (used.has(r.id as string)) continue;
      const alike = (x: { rule: string; message: string }) => x.rule === r.category && x.message === r.message;
      const open = findings.map((f, n) => (rows[n] || !alike(f) ? -1 : n)).filter((n) => n >= 0);
      const rivals = kept.filter((k) => !used.has(k.id as string) && k.category === r.category && k.message === r.message);
      if (open.length !== 1 || rivals.length !== 1) continue;
      rows[open[0]] = r;
      used.add(r.id as string);
    }
    ctx.db.run(`DELETE FROM review_issues WHERE project_id = ? AND node_id = ? AND source = 'lint' AND status = 'open' AND ${notGraph} AND NOT (category LIKE 'compile:%' AND resolution = ?)${used.size ? ` AND id NOT IN (${[...used].map(() => '?').join(',')})` : ''}`, projectId, nodeId, ...GRAPH_NOTE_CATEGORIES, UNDONE_BY_AUTHOR, ...used);
    return findings.map((f, n) => {
      const same = rows[n];
      if (!same) return insertIssue(ctx, { projectId, nodeId, revId, source: 'lint', severity: f.severity, category: f.rule, message: f.message, quote: f.quote ?? '' });
      ctx.db.run('UPDATE review_issues SET rev_id = ?, quote = ? WHERE id = ?', revId, f.quote ?? '', same.id as string);
      return getIssue(ctx, same.id as string);
    });
  });
}

/** Issues that block an approved export: blockers still open or waiting on a proposed fix. */
export function countUnresolvedBlockers(ctx: AppContext, projectId: string): number {
  return unansweredIssues(ctx, projectId).filter((i) => i.severity === 'blocker').length;
}

/** A final export waits until this is 0. */
export function countUnanswered(ctx: AppContext, projectId: string): number {
  return unansweredIssues(ctx, projectId).length;
}

/** Blockers and majors still open or waiting as a proposal, in the given nodes or in the whole book. */
export function countOpenSerious(ctx: AppContext, projectId: string, nodeIds?: string[]): number {
  return unansweredIssues(ctx, projectId).filter((i) => i.severity !== 'minor' && (!nodeIds || (i.node_id !== null && nodeIds.includes(i.node_id)))).length;
}

/**
 * A chapter is due for a sweep (a new whole-chapter read by `reviewSamples` reviewer calls) when it was reviewed before, its
 * text (`current`: the sorted ids of its section heads) changed since its last whole-chapter read, or it never had one, and no
 * blocker or major from review is open or proposed in it. A read counts only when it recorded `chapterRead`: the reads before
 * #133 were one call, and a read with a sample on the reviewer's fallback model is not the read the sweep stands for.
 */
export function sweepDue(ctx: AppContext, projectId: string, chapterId: string, nodeIds: string[], current: string): boolean {
  const inNodes = nodeIds.map(() => '?').join(',');
  const review = `project_id = ? AND kind = 'chapter.review' AND state = 'succeeded' AND json_extract(input, '$.chapterId') = ? AND json_extract(result, '$.reviewed') IS NOT NULL`;
  if (!current || !ctx.db.get(`SELECT 1 FROM tasks WHERE ${review} LIMIT 1`, projectId, chapterId)) return false;
  if (ctx.db.get(`SELECT 1 FROM review_issues WHERE project_id = ? AND source = 'review' AND severity IN ('blocker', 'major') AND status IN ('open', 'proposed') AND node_id IN (${inNodes}) LIMIT 1`, projectId, ...nodeIds)) return false;
  const read = ctx.db.get<Rec>(`SELECT json_extract(result, '$.reviewed') AS reviewed FROM tasks WHERE ${review} AND json_extract(result, '$.chapterRead') = 1 ORDER BY finished_at DESC, rowid DESC LIMIT 1`, projectId, chapterId);
  return read?.reviewed !== current;
}

/**
 * The state of the review loop for the book (see ReviewState). A chapter counts as reviewed when its latest review read
 * exactly the section revisions that are current now, so text changed after a review makes the book unreviewed again. A plot
 * not compared with its text yet, because no model could or because the review is from before plots were compared, also leaves
 * the chapter unreviewed, and the next review compares it.
 * Null when no chapter was ever reviewed.
 */
export function reviewState(ctx: AppContext, projectId: string): ReviewState | null {
  const latest = new Map<string, { reviewed: string; plots: { failed?: number } | null; finishedAt: string }>();
  for (const t of ctx.db.all<{ chapter: string; reviewed: string; plots: string | null; finished_at: string }>(
    `SELECT json_extract(input, '$.chapterId') AS chapter, json_extract(result, '$.reviewed') AS reviewed, json_extract(result, '$.plots') AS plots, finished_at FROM tasks
     WHERE project_id = ? AND kind = 'chapter.review' AND state = 'succeeded' AND json_extract(result, '$.reviewed') IS NOT NULL ORDER BY finished_at DESC, rowid DESC`, projectId)) {
    if (!latest.has(t.chapter)) latest.set(t.chapter, { reviewed: t.reviewed, plots: json(t.plots, null), finishedAt: t.finished_at });
  }
  if (!latest.size) return null;
  const chapters = approvedChapters(ctx, projectId);
  const heads = new Map(ctx.db.all<Rec>(`SELECT node_id, id FROM content_revisions WHERE project_id = ? AND status = 'current' AND kind = 'section'`, projectId).map((r) => [r.node_id as string, r.id as string]));
  const current = (c: (typeof chapters)[number]) => (c.sections ?? []).map((s) => heads.get(s.id)).filter((id): id is string => !!id).sort().join(',');
  const showsPlot = (ids: string[]) => !!ctx.db.get(`SELECT 1 FROM assets a JOIN content_revisions c ON c.node_id = a.node_id AND c.project_id = a.project_id AND c.status = 'current' AND c.kind = 'section'
    WHERE a.project_id = ? AND a.origin = 'plot' AND a.node_id IN (${ids.map(() => '?').join(',')}) AND instr(c.markdown, 'assets/' || a.filename || '"') LIMIT 1`, projectId, ...ids);
  const compared = (c: (typeof chapters)[number]) => { const plots = latest.get(c.id)?.plots; return plots ? !plots.failed : !showsPlot((c.sections ?? []).map((s) => s.id)); };
  const reviewedNow = chapters.every((c) => !current(c) || (latest.get(c.id)?.reviewed === current(c) && compared(c)));
  const sweepsDue = chapters.filter((c) => sweepDue(ctx, projectId, c.id, [c.id, ...(c.sections ?? []).map((s) => s.id)], current(c))).length;
  const openSerious = countOpenSerious(ctx, projectId);
  const reviewedAt = [...latest.values()].map((l) => l.finishedAt).sort().at(-1)!;
  return { clean: reviewedNow && openSerious === 0, openSerious, reviewedAt, sweepsDue };
}
