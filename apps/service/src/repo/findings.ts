import {
  SEVERITY_LABEL, findingKind, fixLine, type FindingGroup, type FindingGroupInfo, type FindingKind, type FindingRow, type FindingTab, type FindingsOverview,
  type IssueSeverity, type IssueStatus, type ReviewIssue, type ReviewScope,
} from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { json } from '../db/db.ts';
import { currentFixJob, issuesBeingFixed, reviewState } from './issues.ts';
import { bookPlaces, type BookPlaces } from './places.ts';
import { getProject } from './projects.ts';

/** The columns that say what a finding is and where, without its texts. A book has hundreds of findings. */
interface Light { id: string; node_id: string | null; question_id: string | null; source: ReviewIssue['source']; category: string; severity: IssueSeverity; status: IssueStatus; seq: number }
const LIGHT = 'id, node_id, question_id, source, category, severity, status, rowid AS seq';

const RANK: Record<IssueSeverity, number> = { blocker: 0, major: 1, minor: 2 };
const SEVERITIES = Object.keys(SEVERITY_LABEL) as IssueSeverity[];

/** The open findings no job holds. */
function toAnswer(ctx: AppContext, projectId: string): Light[] {
  const held = issuesBeingFixed(ctx, projectId);
  return ctx.db.all<Light>(`SELECT ${LIGHT} FROM review_issues WHERE project_id = ? AND status = 'open'`, projectId).filter((r) => !held.has(r.id));
}

function byKind(rows: Light[]): { kind: FindingKind; severity: IssueSeverity; rows: Light[] }[] {
  const groups = new Map<string, { kind: FindingKind; severity: IssueSeverity; rows: Light[] }>();
  for (const r of rows) {
    const kind = findingKind(r);
    const g = groups.get(kind.key) ?? { kind, severity: r.severity, rows: [] };
    g.rows.push(r);
    if (RANK[r.severity] < RANK[g.severity]) g.severity = r.severity;
    groups.set(kind.key, g);
  }
  return [...groups.values()].sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.rows.length - a.rows.length || a.kind.label.localeCompare(b.kind.label));
}

/** The open findings no job holds, by kind of problem: the most serious first, then the largest group. */
export function findingGroups(ctx: AppContext, projectId: string): FindingGroup[] {
  return byKind(toAnswer(ctx, projectId)).map((g) => ({ key: g.kind.key, label: g.kind.label, count: g.rows.length, severity: g.severity }));
}

const inOrder = (places: BookPlaces, rows: Light[]): Light[] => {
  const at = new Map(rows.map((r) => [r.id, places.order(r.node_id, r.question_id)]));
  return [...rows].sort((a, b) => at.get(a.id)! - at.get(b.id)! || a.seq - b.seq);
};

/** What the Review screen shows before any list is open. */
export function findingsOverview(ctx: AppContext, projectId: string): FindingsOverview {
  const project = getProject(ctx, projectId);
  const waiting = toAnswer(ctx, projectId);
  const status = new Map(ctx.db.all<{ status: IssueStatus; n: number }>('SELECT status, COUNT(*) AS n FROM review_issues WHERE project_id = ? GROUP BY status', projectId).map((r) => [r.status, r.n]));
  const n = (s: IssueStatus) => status.get(s) ?? 0;
  const answers = { fixed: n('fixed'), accepted: n('accepted'), dismissed: n('dismissed'), proposed: n('proposed') };
  const answered = answers.fixed + answers.accepted + answers.dismissed + answers.proposed;
  const places = bookPlaces(ctx, projectId);
  const groups = byKind(waiting).map(({ kind, severity, rows }): FindingGroupInfo => {
    const nodes = new Set(rows.filter((r) => !r.question_id && r.node_id).map((r) => r.node_id!));
    const questions = new Set(rows.flatMap((r) => r.question_id ?? []));
    const sections = [...nodes].sort((a, b) => places.order(a, null) - places.order(b, null)).flatMap((id) => { const p = places.node(id); return p?.kind === 'section' && p.number ? [p.number] : []; });
    return {
      key: kind.key, label: kind.label, count: rows.length, severity, what: kind.what, fix: fixLine(kind, !nodes.size && questions.size > 0), hand: kind.hand ?? null,
      severities: Object.fromEntries(SEVERITIES.map((s) => [s, rows.filter((r) => r.severity === s).length]).filter(([, c]) => c)),
      sections: sections.slice(0, 10), sectionCount: nodes.size, questionCount: questions.size,
    };
  });
  const fixJob = currentFixJob(ctx, projectId);
  const job = ctx.db.get<{ id: string }>(`SELECT id FROM runs WHERE project_id = ? AND status NOT IN ('completed', 'failed', 'cancelled') ORDER BY rowid DESC LIMIT 1`, projectId);
  const program = ctx.db.get<{ n: number }>(`SELECT json_array_length(items) AS n FROM course_programs WHERE project_id = ? AND status = 'ready'`, projectId);
  const report = program?.n ? ctx.db.get<{ created_at: string; applied_at: string | null; n: number }>('SELECT created_at, applied_at, json_array_length(findings) AS n FROM alignment_reports WHERE project_id = ? ORDER BY rowid DESC LIMIT 1', projectId) : undefined;
  return {
    counts: { answer: waiting.length, fixing: n('open') - waiting.length, answered, all: n('open') + answered },
    answers,
    severities: Object.fromEntries(SEVERITIES.map((s) => [s, waiting.filter((r) => r.severity === s).length])) as Record<IssueSeverity, number>,
    groups,
    fixJob: fixJob && { runId: fixJob.id, status: fixJob.status },
    job: job ? ctx.queue.runSummary(job.id) : null,
    checks: {
      last: lastCheck(ctx, projectId), review: reviewState(ctx, projectId), callsPerChapter: project.options.reviewSamples + 2,
      program: program?.n ? { items: program.n, checkedAt: report?.created_at ?? null, toDecide: report && !report.applied_at ? report.n : 0 } : null,
    },
  };
}

/** The latest time chapters were read for problems, and by which check. A chapter whose text had not changed was not read again, so it does not count. */
function lastCheck(ctx: AppContext, projectId: string): FindingsOverview['checks']['last'] {
  const last = ctx.db.get<{ run_id: string; finished_at: string; mode: string | null; snapshot: string }>(
    `SELECT t.run_id, t.finished_at, json_extract(t.input, '$.mode') AS mode, r.snapshot FROM tasks t JOIN runs r ON r.id = t.run_id
     WHERE t.project_id = ? AND t.kind = 'chapter.review' AND t.state = 'succeeded' AND json_extract(t.result, '$.reviewed') IS NOT NULL ORDER BY t.finished_at DESC, t.rowid DESC LIMIT 1`, projectId);
  if (!last) return null;
  // Runs from before the scope was recorded say it in their tasks. A review that is part of writing the book reads what was written.
  const scope = json<{ reviewScope?: ReviewScope }>(last.snapshot, {}).reviewScope ?? { mode: last.mode === 'full' || last.mode === 'recheck' ? last.mode : 'changed' as const };
  const chapters = ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM tasks WHERE run_id = ? AND kind = 'chapter.review' AND state = 'succeeded' AND json_extract(result, '$.reused') IS NOT 1`, last.run_id)!.n;
  return { at: last.finished_at, scope, chapters };
}

export interface FindingFilter { tab?: FindingTab; kind?: string; severity?: IssueSeverity; source?: ReviewIssue['source']; status?: IssueStatus; offset?: number; limit?: number }

/** Findings of a tab in the order of the book, one line each. */
export function findingList(ctx: AppContext, projectId: string, f: FindingFilter): { total: number; items: FindingRow[] } {
  const held = issuesBeingFixed(ctx, projectId);
  const tab = f.tab ?? 'answer';
  const rows = ctx.db.all<Light>(`SELECT ${LIGHT} FROM review_issues WHERE project_id = ?${tab === 'answered' ? ` AND status != 'open'` : tab === 'all' ? '' : ` AND status = 'open'`}`, projectId)
    .filter((r) => (tab === 'answer' ? !held.has(r.id) : tab === 'fixing' ? held.has(r.id) : true)
      && (!f.severity || r.severity === f.severity) && (!f.source || r.source === f.source) && (!f.status || r.status === f.status) && (!f.kind || findingKind(r).key === f.kind));
  const places = bookPlaces(ctx, projectId);
  const offset = f.offset ?? 0;
  const page = inOrder(places, rows).slice(offset, offset + (f.limit ?? 25));
  const texts = new Map(page.length ? ctx.db.all<{ id: string; quote: string; message: string; created_at: string }>(
    `SELECT id, quote, message, created_at FROM review_issues WHERE id IN (${page.map(() => '?').join(',')})`, ...page.map((r) => r.id)).map((t) => [t.id, t]) : []);
  return { total: rows.length, items: page.map((r) => row(places, r, texts.get(r.id)!, held.has(r.id) && r.status === 'open')) };
}

export function row(places: BookPlaces, r: Pick<Light, 'id' | 'node_id' | 'question_id' | 'source' | 'category' | 'severity' | 'status'>, t: { quote: string; message: string; created_at: string }, fixing: boolean): FindingRow {
  const kind = findingKind(r);
  const text = t.quote.trim() ? unmarked(t.quote) : plainMessage(r.category, t.message);
  return {
    id: r.id, kind: kind.key, label: kind.label, severity: r.severity, status: r.status, fixing,
    place: (r.question_id ? places.question(r.question_id) : r.node_id ? places.node(r.node_id) : null) ?? { kind: 'book', number: null, title: '', nodeId: r.node_id, questionId: r.question_id },
    text: cutText(text, 180), createdAt: t.created_at,
  };
}

/** The findings of a kind that wait for an answer. */
export const findingsOfKind = (ctx: AppContext, projectId: string, key: string): string[] => toAnswer(ctx, projectId).filter((r) => findingKind(r).key === key).map((r) => r.id);

/** Long quotes are stored cut, with this at the end. */
const CUT = /\s*(?:\[…\]|…)$/;
export const wasCut = (quote: string): boolean => CUT.test(quote);
/** A stored quote without the mark of the cut. */
const unmarked = (quote: string): string => (wasCut(quote) ? `${quote.replace(CUT, '')} …` : quote);

/** Where the formula that opens `text` closes, or -1. An escaped dollar sign is part of the formula. */
function closing(text: string, mark: string): number {
  for (let i = mark.length; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text.startsWith(mark, i)) return i;
  }
  return -1;
}

/** One line of at most `max` characters, cut between two words and never inside a formula. */
export function cutText(source: string, max: number): string {
  const s = source.replace(/\s+/g, ' ').trim();
  const marked = s.endsWith(' …');
  const body = marked ? s.slice(0, -2) : s;
  let safe = 0;
  let open = '';
  for (let i = 0; i < body.length && i <= max; i++) {
    if (body[i] === '\\') { i++; continue; }
    if (body[i] === '$') {
      const mark = body[i + 1] === '$' ? '$$' : '$';
      if (!open) { safe = i; open = mark; i += mark.length - 1; } else if (mark.startsWith(open)) { i += open.length - 1; open = ''; safe = i + 1; }
      continue;
    }
    if (!open && body[i] === ' ') safe = i;
  }
  if (body.length <= max && !open) return s;
  // A single formula longer than the line stays whole: half of it would show as source.
  if (!safe) { const end = open ? closing(body, open) : -1; return end > 0 ? `${body.slice(0, end + open.length)}${end + open.length < body.length ? ' …' : ''}` : `${body.slice(0, max).replace(/\$/g, '')} …`; }
  return `${body.slice(0, safe).trimEnd()} …`;
}

/** A message in the author's words: a check writes which field it read, a line number or a command, and none of them is on screen. */
export function plainMessage(category: string, message: string): string {
  const m = message.replace(/\s*\(line \d+\)\s*$/, '').replace(/^\[(statement|hint|solution)\]\s*/, (_, field: string) => `In the ${field === 'statement' ? 'text of the exercise' : field}: `);
  return category === 'compile:graph-stale' ? m.replace(/\s*Check it again with check-graphs.*$/s, '') : m;
}
