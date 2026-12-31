// What the unfinished jobs of a book do to its sections, for the chapter list and for the passages a job holds.
import type { RewriteWithoutText, SectionJob } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';

/**
 * The tasks of unfinished runs that write a section or a chapter's introduction, by node, the one in work first. The tasks
 * behind the author's approval of chapter 1 are left out: nothing works on those sections until the author answers.
 */
export function jobsByNode(ctx: AppContext, projectId: string): Map<string, SectionJob[]> {
  const rows = ctx.db.all<{ node: string; runId: string; state: string; selection: string | null; issueIds: string | null }>(
    `SELECT COALESCE(json_extract(t.input, '$.nodeId'), json_extract(t.input, '$.chapterId')) AS node, t.run_id AS runId, t.state AS state,
            json_extract(t.input, '$.selection') AS selection, json_extract(t.input, '$.issueIds') AS issueIds
     FROM runs r JOIN tasks t ON t.run_id = r.id
     WHERE r.project_id = ? AND r.status IN ('running', 'pausing', 'paused', 'waiting', 'cancelling')
       AND t.state NOT IN ('succeeded', 'failed', 'cancelled', 'skipped')
       AND (t.kind LIKE 'section.%' OR t.kind IN ('chapter.intro', 'figure.redraw'))
       AND (t.state = 'running' OR NOT EXISTS (SELECT 1 FROM tasks g WHERE g.run_id = r.id AND g.kind = 'gate' AND g.state = 'waiting_for_user'))
     ORDER BY t.state = 'running' DESC, t.rowid`, projectId);
  const out = new Map<string, SectionJob[]>();
  for (const r of rows) {
    if (!r.node) continue;
    const job: SectionJob = { runId: r.runId, state: r.state === 'running' ? 'now' : 'queued', issueIds: r.issueIds ? JSON.parse(r.issueIds) as string[] : [], selection: r.selection || null };
    out.set(r.node, [...(out.get(r.node) ?? []), job]);
  }
  return out;
}

/** How many passages the AI changed and the author has not kept or undone, by section or introduction. */
export function newChangesByNode(ctx: AppContext, projectId: string): Map<string, number> {
  const rows = ctx.db.all<{ node: string; n: number }>(
    `SELECT node_id AS node, COUNT(*) AS n FROM ai_changes WHERE project_id = ? AND state = 'new' AND node_id IS NOT NULL AND question_id IS NULL GROUP BY node_id`, projectId);
  return new Map(rows.map((r) => [r.node, r.n]));
}

/**
 * Rewrites the author asked for here that ended with no new text, the last one of each passage. One goes away when the
 * author asks again, when its passage changes, or, for the whole section, when the section does.
 */
export function rewritesWithoutText(ctx: AppContext, projectId: string, nodeId: string, current: { markdown: string; createdAt: string } | null): RewriteWithoutText[] {
  const rows = ctx.db.all<{ taskId: string; runId: string; instruction: string | null; selection: string | null; warning: string | null; revId: string | null; at: string | null }>(
    `SELECT id AS taskId, run_id AS runId, json_extract(input, '$.instruction') AS instruction, json_extract(input, '$.selection') AS selection,
            json_extract(result, '$.warning') AS warning, json_extract(result, '$.revId') AS revId, finished_at AS at
     FROM tasks WHERE project_id = ? AND kind = 'section.revise' AND json_extract(input, '$.nodeId') = ? AND json_extract(input, '$.issueIds') IS NULL
     ORDER BY created_at DESC, rowid DESC`, projectId, nodeId);
  const seen = new Set<string>();
  return rows.flatMap((r) => {
    const selection = r.selection || null;
    if (seen.has(selection ?? '')) return [];
    seen.add(selection ?? '');
    if (!current || !r.warning || r.revId || !r.at) return [];
    if (selection ? !current.markdown.includes(selection) : current.createdAt > r.at) return [];
    return [{ taskId: r.taskId, runId: r.runId, instruction: r.instruction ?? '', selection, message: r.warning }];
  });
}
