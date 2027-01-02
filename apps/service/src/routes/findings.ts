// The Review screen: counts and groups first, then one page of a list, then one finding in full.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { mapSection, quoteState } from '@smartbuilder/content/sectionBlocks';
import { splitBlocks } from '@smartbuilder/content';
import { findingKind, fixLine, foundBy, plainMessage, type AnswerResult, type FindingDetail, type IssueStatus, type ReviewIssue, type SectionView } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { HttpError } from '../server.ts';
import { currentFixJob, cutText, findingList, findingsOfKind, findingsOverview, getIssue, issuesBeingFixed, issuesChanged, outcomeText, bookPlaces, row, wasCut, takeBackAnswers } from '../repo/index.ts';
import { deps } from './deps.ts';
import { idParam, parse, projectOf } from './util.ts';
import { buildSectionView } from './views.ts';

const severity = z.enum(['blocker', 'major', 'minor']);
const listQuery = z.object({
  tab: z.enum(['answer', 'fixing', 'answered', 'all']).optional(), kind: z.string().optional(), severity: severity.optional(),
  source: z.enum(['lint', 'review', 'verification', 'program', 'filed']).optional(), status: z.enum(['open', 'proposed', 'fixed', 'accepted', 'dismissed']).optional(),
  offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(100).default(25),
});

export function registerFindingRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/projects/:id/findings', async (req) => findingsOverview(ctx, projectOf(ctx, req)));

  app.get('/api/projects/:id/findings/list', async (req) => findingList(ctx, projectOf(ctx, req), parse(listQuery, req.query)));

  app.get('/api/findings/:iid', async (req) => findingDetail(ctx, idParam(req, 'iid')));

  app.get('/api/projects/:id/question-places', async (req) => {
    const projectId = projectOf(ctx, req);
    const { ids } = parse(z.object({ ids: z.string().transform((s) => s.split(',').filter(Boolean)).pipe(z.array(z.string()).max(100)) }), req.query);
    const places = bookPlaces(ctx, projectId);
    return Object.fromEntries(ids.flatMap((id) => { const place = places.question(id); return place ? [[id, place]] : []; }));
  });

  app.post('/api/projects/:id/findings/answer', async (req): Promise<AnswerResult> => {
    const projectId = projectOf(ctx, req);
    const body = parse(z.object({ answer: z.enum(['fix', 'accepted', 'dismissed', 'fixed', 'open']), ids: z.array(z.string().min(1)).min(1).max(5000).optional(), kind: z.string().min(1).optional() })
      .refine((b) => !b.ids !== !b.kind, 'Name the findings or their kind, one of the two.'), req.body);
    const issues = (body.ids ?? findingsOfKind(ctx, projectId, body.kind!)).map((id) => getIssue(ctx, id));
    const foreign = issues.find((i) => i.projectId !== projectId);
    if (foreign) throw new HttpError(404, 'not_found', 'One of these findings does not belong to this book.', 'Reload the page.', foreign.id);
    if (!issues.length) throw new HttpError(409, 'nothing_to_answer', 'No finding of this kind waits for an answer any more.', 'The list shows what is left.');

    // Another tab can answer first. The author did not see that answer, so it stays until the finding is opened again.
    const waits = (i: ReviewIssue) => i.status === 'open' || i.status === 'proposed';
    if (body.answer !== 'open' && !issues.some(waits)) {
      const one = issues.length === 1;
      throw new HttpError(409, 'already_answered', `${one ? 'This finding already has' : 'These findings already have'} an answer, so nothing changed.`, `To give another answer, open ${one ? 'it' : 'them'} again first.`);
    }

    if (body.answer === 'fix') {
      const ids = issues.filter((i) => i.status === 'open' && findingKind(i).fix).map((i) => i.id);
      if (!ids.length) throw new HttpError(409, 'nothing_to_fix', 'Fix cannot help with this finding.', findingKind(issues[0]!).hand ?? 'It already has an answer. Open it again first.');
      const before = currentFixJob(ctx, projectId);
      const run = deps.startRun(ctx, projectId, 'regenerate', { issueIds: ids });
      issuesChanged(ctx, projectId, ids);
      return { ids, run, joined: before?.id === run.id };
    }
    const held = issuesBeingFixed(ctx, projectId);
    const status: IssueStatus = body.answer;
    // A finding in a job is answered by the job. One that has an answer already keeps it.
    const ids = issues.filter((i) => !held.has(i.id) && (body.answer === 'open' ? !waits(i) : waits(i))).map((i) => i.id);
    if (!ids.length && issues.some((i) => held.has(i.id))) throw new HttpError(409, 'being_fixed', 'A job is fixing this finding, so it takes no other answer now.', 'Wait for the job, or stop it first.');
    if (status === 'open') takeBackAnswers(ctx, projectId, ids);
    else ctx.db.tx(() => { for (const id of ids) ctx.db.run('UPDATE review_issues SET status = ? WHERE id = ?', status, id); });
    issuesChanged(ctx, projectId, ids);
    return { ids, run: null, joined: false };
  });
}

function findingDetail(ctx: AppContext, id: string): FindingDetail {
  const issue = getIssue(ctx, id);
  const kind = findingKind(issue);
  const runId = issue.status === 'open' ? issuesBeingFixed(ctx, issue.projectId).get(id) ?? null : null;
  const view = issue.nodeId && !issue.questionId ? sectionOf(ctx, issue) : null;
  const active = issue.status === 'open' || issue.status === 'proposed';
  return {
    ...row(bookPlaces(ctx, issue.projectId), { id, node_id: issue.nodeId, question_id: issue.questionId, source: issue.source, category: issue.category, severity: issue.severity, status: issue.status }, { quote: issue.quote, message: issue.message, created_at: issue.createdAt }, !!runId),
    issue: runId ? { ...issue, fixing: true } : issue,
    what: kind.what, fix: fixLine(kind, !!issue.questionId), hand: kind.hand ?? null, foundBy: foundBy(issue), message: plainMessage(issue.category, issue.message),
    quote: fullQuote(ctx, issue, view?.current?.markdown ?? ''),
    quoteState: view && active ? quoteState(issue, mapSection(view).blocks) : null,
    outcome: waitReason(ctx, issue) ?? outcomeText(issue), runId,
  };
}

/** Why the fix of this finding was not applied by itself. Texts written before this was stored have no reason. */
function waitReason(ctx: AppContext, issue: ReviewIssue): string | null {
  const revId = issue.status === 'proposed' ? /^Proposal (\S+)$/.exec(issue.resolution)?.[1] : undefined;
  return revId ? ctx.db.get<{ wait_reason: string | null }>('SELECT wait_reason FROM content_revisions WHERE id = ? AND project_id = ?', revId, issue.projectId)?.wait_reason ?? null : null;
}

/** The section of a finding, or null when the outline no longer has it. */
function sectionOf(ctx: AppContext, issue: ReviewIssue): SectionView | null {
  try { return buildSectionView(ctx, issue.projectId, issue.nodeId!); } catch (err) { if (err instanceof HttpError && err.status === 404) return null; throw err; }
}

const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
const halfFormula = (s: string) => (s.replace(/\\\$/g, '').match(/\$/g) ?? []).length % 2 === 1;

/**
 * The quote a finding points at, whole. A long one is stored cut, maybe in the middle of a formula, which the screen could
 * then only show as source. The text it was taken from still has it: the statement of the exercise, or the block of the
 * section or of the solution that begins the same way. When the text changed since, the quote ends before the cut formula.
 */
export function fullQuote(ctx: AppContext, issue: ReviewIssue, markdown: string): string {
  const quote = issue.quote.trim();
  if (!wasCut(quote) && !halfFormula(quote)) return quote;
  const start = flat(quote.replace(/\s*(?:\[…\]|…)$/, ''));
  if (!start) return '';
  const q = issue.questionId ? ctx.db.get<{ statement: string; hint: string; solution: string }>('SELECT statement, hint, solution FROM questions WHERE id = ?', issue.questionId) : undefined;
  if (q && flat(q.statement).startsWith(start)) return q.statement.trim();
  const blocks = (q ? [q.statement, q.solution, q.hint] : [markdown]).flatMap((t) => splitBlocks(t).map((b) => b.text));
  return blocks.find((b) => flat(b).includes(start))?.trim() ?? cutText(start, start.length - 1);
}
