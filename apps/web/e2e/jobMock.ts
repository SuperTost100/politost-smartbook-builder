/** Builders and routes for the page of a job (GET /api/runs/:id/job and /pieces), on top of the API mock. */
import type { Page, Route } from '@playwright/test';
import type { BookPlace, JobPart, JobPiece, JobView, RunSummary, TaskRow, UsageRow } from '@smartbuilder/domain';

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

export const runOf = (over: Partial<RunSummary> = {}): RunSummary => ({ id: 'r9', projectId: 'p1', kind: 'regenerate', status: 'running', createdAt: ago(41), finishedAt: null, counts: { running: 1 }, waiting: null, warnings: [], ...over });

export const sectionPlace = (number: string, title: string, nodeId = `s${number}`): BookPlace => ({ kind: 'section', number, title, nodeId, questionId: null });
export const exercisePlace = (number: string, title: string, questionId = `q${number}`): BookPlace => ({ kind: 'exercise', number, title, nodeId: null, questionId });

export const findingsOf = (piece: string, labels: string[]): JobPiece['findings'] => labels.map((label, i) => ({ id: `${piece}-f${i + 1}`, label, status: 'open' }));

export const pieceOf = (id: string, place: BookPlace | null, over: Partial<JobPiece> = {}): JobPiece => ({
  id, state: 'next', place, title: '', step: '', findings: [], reason: null, action: null, retryTaskIds: [], waitingTaskId: null, at: null, ...over,
});

/** A job with nothing in its lists. The counts of steps and the name come from the run. */
export function jobView(run: RunSummary, over: Partial<Omit<JobView, 'run'>> = {}): JobView {
  const c = run.counts;
  const total = Object.values(c).reduce((a, n) => a + (n ?? 0), 0);
  const done = (c.succeeded ?? 0) + (c.skipped ?? 0);
  return {
    run,
    title: run.title ?? (run.fixesIssues ? 'Fixing findings' : { generate: 'Writing the book', prepare: 'Map topics', review: 'Check the whole book' }[run.kind as string] ?? 'Job'),
    progress: { unit: 'step', total, done, now: c.running ?? 0, queued: c.queued ?? 0, failed: c.failed ?? 0 },
    from: null,
    pace: { worked: 0, left: null },
    held: 0,
    waiting: [], now: [], failed: [],
    next: { total: 0, findings: 0, items: [] },
    done: { total: 0, findings: 0, items: [] },
    steps: { done, total, byState: c },
    earlier: 0,
    toAnswer: 0,
    ...over,
  };
}

/** A part of a job with all its pieces: the view carries the first ten, `jobRoutes` pages through the rest. */
export const partOf = (items: JobPiece[]) => ({ total: items.length, findings: items.reduce((n, p) => n + p.findings.length, 0), items: items.slice(0, 10) });

export interface JobMock {
  /** The full lists behind `GET /pieces`, when they are longer than what the view carries. */
  pieces?: Partial<Record<JobPart, JobPiece[]>>;
  /** For "Steps and model usage". */
  tasks?: TaskRow[];
  usage?: UsageRow[];
  /** The jobs of the book, for `GET /api/projects/p1/runs`. */
  runs?: RunSummary[];
}

/** Call after `mockApi`. `view` can be a function, for a job that changes. Every request lands in the list that is returned. */
export async function jobRoutes(page: Page, view: JobView | (() => JobView), opts: JobMock = {}): Promise<string[]> {
  const seen: string[] = [];
  const get = typeof view === 'function' ? view : () => view;
  const { id, projectId } = get().run;
  const json = (route: Route, body: unknown) => { seen.push(new URL(route.request().url()).pathname); return route.fulfill({ json: body }); };
  await page.route(new RegExp(`/api/runs/${id}/job$`), (route) => json(route, get()));
  await page.route(new RegExp(`/api/runs/${id}/pieces(\\?.*)?$`), (route) => {
    const q = new URL(route.request().url()).searchParams;
    const all = opts.pieces?.[q.get('part') as JobPart] ?? [];
    const from = Number(q.get('offset') ?? 0);
    return json(route, { total: all.length, items: all.slice(from, from + Number(q.get('limit') ?? 25)) });
  });
  await page.route(new RegExp(`/api/runs/${id}$`), (route) => json(route, { ...get().run, tasks: opts.tasks ?? [], usage: opts.usage ?? [] }));
  if (opts.runs) await page.route(new RegExp(`/api/projects/${projectId}/runs$`), (route) => (route.request().method() === 'GET' ? json(route, opts.runs) : route.fallback()));
  return seen;
}
