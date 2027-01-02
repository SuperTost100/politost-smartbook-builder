/** The answers of the Review screen (findings, AI changes, places of questions), worked out from a list of stored findings. */
import type { Page, Route } from '@playwright/test';
import { findingKind, fixLine, foundBy, type AiChange, type BookPlace, type FindingAnswer, type FindingDetail, type FindingGroupInfo, type FindingRow, type FindingsOverview, type IssueSeverity, type ReviewIssue, type RunSummary } from '@smartbuilder/domain';

const PLACES: Record<string, BookPlace> = {
  c1: { kind: 'intro', number: '1', title: 'Limiti e continuità', nodeId: 'c1', questionId: null },
  s1: { kind: 'section', number: '1.1', title: 'Definizione di limite', nodeId: 's1', questionId: null },
  s2: { kind: 'section', number: '1.2', title: 'Limiti notevoli', nodeId: 's2', questionId: null },
  q1: { kind: 'exam', number: 'X2023-1', title: 'Limiti e continuità', nodeId: 'c1', questionId: 'q1' },
  q2: { kind: 'exercise', number: 'E1.2', title: 'Limiti e continuità', nodeId: 'c1', questionId: 'q2' },
};
const RANK: Record<IssueSeverity, number> = { blocker: 0, major: 1, minor: 2 };
const placeOf = (i: ReviewIssue): BookPlace => PLACES[i.questionId ?? i.nodeId ?? ''] ?? { kind: 'book', number: null, title: '', nodeId: null, questionId: null };
const waits = (i: ReviewIssue) => i.status === 'open' && !i.fixing;

export const row = (i: ReviewIssue): FindingRow => ({
  id: i.id, kind: findingKind(i).key, label: findingKind(i).label, severity: i.severity, status: i.status, fixing: !!i.fixing, place: placeOf(i), text: i.quote || i.message, createdAt: i.createdAt,
});

export function overviewOf(issues: ReviewIssue[], over: Partial<FindingsOverview> = {}): FindingsOverview {
  const open = issues.filter(waits);
  const count = (list: ReviewIssue[], s: IssueSeverity) => list.filter((i) => i.severity === s).length;
  const kinds = new Map<string, ReviewIssue[]>();
  for (const i of open) kinds.set(findingKind(i).key, [...(kinds.get(findingKind(i).key) ?? []), i]);
  const groups = [...kinds.values()].map((list): FindingGroupInfo => {
    const k = findingKind(list[0]!);
    const sections = [...new Set(list.map(placeOf).filter((p) => p.kind === 'section').map((p) => p.number!))];
    return {
      key: k.key, label: k.label, count: list.length, severity: [...list].sort((a, b) => RANK[a.severity] - RANK[b.severity])[0]!.severity, what: k.what, fix: fixLine(k, list.every((i) => i.questionId)), hand: k.hand ?? null,
      severities: Object.fromEntries((['blocker', 'major', 'minor'] as const).map((s) => [s, count(list, s)] as const).filter(([, n]) => n)), sections, sectionCount: sections.length, questionCount: new Set(list.flatMap((i) => i.questionId ?? [])).size,
    };
  }).sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.count - a.count);
  const with_ = (s: string) => issues.filter((i) => i.status === s).length;
  const fixing = issues.filter((i) => i.fixing).length;
  return {
    counts: { answer: open.length, fixing, answered: issues.filter((i) => i.status !== 'open').length, all: issues.length },
    answers: { fixed: with_('fixed'), accepted: with_('accepted'), dismissed: with_('dismissed'), proposed: with_('proposed') },
    severities: { blocker: count(open, 'blocker'), major: count(open, 'major'), minor: count(open, 'minor') },
    groups, fixJob: null, job: null,
    checks: { last: { at: new Date(Date.now() - 3 * 60_000).toISOString(), scope: { mode: 'changed' }, chapters: 1 }, review: { clean: !open.length, openSerious: 0, reviewedAt: new Date().toISOString(), sweepsDue: 0 }, callsPerChapter: 4, program: null },
    ...over,
  };
}

export const detailOf = (i: ReviewIssue, over: Partial<FindingDetail> = {}): FindingDetail => {
  const k = findingKind(i);
  return { ...row(i), issue: i, what: k.what, fix: fixLine(k, !!i.questionId), hand: k.hand ?? null, foundBy: foundBy(i), message: i.message, quote: i.quote, quoteState: null, outcome: i.resolution, runId: i.fixing ? 'r9' : null, ...over };
};

/** The answer to a GET of the Review screen, or undefined when the path is not one of its own. */
export function reviewAnswer(url: URL, issues: ReviewIssue[], overview: Partial<FindingsOverview> = {}, details: Record<string, Partial<FindingDetail>> = {}, changes: AiChange[] = []): unknown {
  const q = url.searchParams;
  const page = <T,>(list: T[]) => ({ total: list.length, items: list.slice(Number(q.get('offset') ?? 0), Number(q.get('offset') ?? 0) + Number(q.get('limit') ?? 25)) });
  if (/\/findings$/.test(url.pathname)) return overviewOf(issues, overview);
  if (/\/findings\/list$/.test(url.pathname)) {
    const tab = q.get('tab') ?? 'answer';
    const has = (name: string, value: string) => !q.get(name) || q.get(name) === value;
    return page(issues.filter((i) => (tab === 'answer' ? waits(i) : tab === 'fixing' ? i.fixing : tab === 'answered' ? i.status !== 'open' : true)
      && has('kind', findingKind(i).key) && has('severity', i.severity) && has('source', i.source) && has('status', i.status)).map(row));
  }
  const one = /\/api\/findings\/([^/]+)$/.exec(url.pathname);
  if (one) { const i = issues.find((x) => x.id === one[1]); return i ? detailOf(i, details[i.id]) : undefined; }
  if (/\/changes$/.test(url.pathname)) return page(changes.filter((c) => c.state === 'new' && (!q.get('runId') || c.runId === q.get('runId'))));
  if (/\/question-places$/.test(url.pathname)) return Object.fromEntries((q.get('ids') ?? '').split(',').filter((id) => PLACES[id]).map((id) => [id, PLACES[id]]));
  return undefined;
}

export interface ReviewState {
  issues: ReviewIssue[];
  overview?: Partial<FindingsOverview>;
  details?: Record<string, Partial<FindingDetail>>;
  changes?: AiChange[];
  /** The job a fix starts or joins. */
  run?: RunSummary;
  /** Changes that Undo refuses, with the reason. */
  refuse?: Record<string, string>;
}

/**
 * Call after `mockApi`. Answers and decisions change `state`, as the service would. Returns what was sent.
 */
export async function reviewRoutes(page: Page, state: ReviewState) {
  const sent: { answers: { answer: FindingAnswer; ids?: string[]; kind?: string }[]; decisions: { action: 'undo' | 'keep'; ids?: string[]; runId?: string; until?: string }[]; gets: string[] } = { answers: [], decisions: [], gets: [] };
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, json: body });
  await page.route(/\/api\/(projects\/\w+\/(findings|changes|question-places)|findings\/)/, (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'GET') {
      sent.gets.push(url.pathname + url.search);
      const body = reviewAnswer(url, state.issues, state.overview, state.details, state.changes);
      return body === undefined ? json(route, { error: { code: 'not_found', message: 'This finding does not exist.', action: '' } }, 404) : json(route, body);
    }
    if (/\/findings\/answer$/.test(url.pathname)) {
      const body = req.postDataJSON() as (typeof sent.answers)[number];
      sent.answers.push(body);
      const hit = state.issues.filter((i) => (body.ids ? body.ids.includes(i.id) : findingKind(i).key === body.kind && waits(i)) && (body.answer !== 'fix' || findingKind(i).fix));
      const joined = !!state.overview?.fixJob;
      for (const i of hit) if (body.answer === 'fix') i.fixing = true; else i.status = body.answer;
      return json(route, { ids: hit.map((i) => i.id), run: body.answer === 'fix' ? state.run ?? null : null, joined: body.answer === 'fix' && joined });
    }
    const body = req.postDataJSON() as (typeof sent.decisions)[number];
    sent.decisions.push(body);
    const hit = (state.changes ?? []).filter((c) => c.state === 'new' && (body.ids ? body.ids.includes(c.id) : (!body.runId || c.runId === body.runId) && (!body.until || c.createdAt <= body.until)));
    const refused = hit.filter((c) => body.action === 'undo' && state.refuse?.[c.id]);
    const done = hit.filter((c) => !refused.includes(c));
    for (const c of done) {
      c.state = body.action === 'undo' ? 'undone' : 'kept';
      if (body.action === 'undo') for (const i of state.issues) if (c.issueIds.includes(i.id)) i.status = 'open';
    }
    return json(route, { done: done.map((c) => c.id), refused: refused.map((c) => ({ id: c.id, reason: state.refuse![c.id]! })) });
  });
  return sent;
}
