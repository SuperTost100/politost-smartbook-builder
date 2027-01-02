import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { Api, JobPart } from '@smartbuilder/domain';
import { api } from './api';

type Res<K extends keyof Api> = Api[K]['res'];

export const qk = {
  projects: ['projects'] as const,
  project: (id: string) => ['project', id] as const,
  settings: ['settings'] as const,
  connections: ['connections'] as const,
  usage: ['usage'] as const,
  resources: (pid: string) => ['resources', pid] as const,
  pages: (rid: string) => ['pages', rid] as const,
  links: (pid: string) => ['links', pid] as const,
  sourcesState: (pid: string) => ['sources-state', pid] as const,
  page: (rid: string, idx: number) => ['page', rid, idx] as const,
  sourceIndex: (rid: string) => ['source-index', rid] as const,
  topics: (pid: string) => ['topics', pid] as const,
  outline: (pid: string) => ['outline', pid] as const,
  outlineRemoved: (pid: string) => ['outline-removed', pid] as const,
  runs: (pid: string) => ['runs', pid] as const,
  run: (rid: string) => ['run', rid] as const,
  contents: (pid: string) => ['contents', pid] as const,
  placedFigures: (pid: string) => ['placed-figures', pid] as const,
  issueQuotes: (pid: string) => ['issue-quotes', pid] as const,
  section: (pid: string, nodeId: string) => ['section', pid, nodeId] as const,
  history: (pid: string, nodeId: string) => ['history', pid, nodeId] as const,
  preview: (pid: string, chapterId: string) => ['preview', pid, chapterId] as const,
  questions: (pid: string) => ['questions', pid] as const,
  /** The Questions view: its counts, its lists of 25 (filter and offset follow the book in the key), and one question in full. */
  questionCounts: (pid: string) => ['question-counts', pid] as const,
  questionList: (pid: string) => ['question-list', pid] as const,
  question: (id: string) => ['question', id] as const,
  assets: (pid: string) => ['assets', pid] as const,
  enrichments: (pid: string) => ['enrichments', pid] as const,
  issues: (pid: string) => ['issues', pid] as const,
  exports: (pid: string) => ['exports', pid] as const,
  program: (pid: string) => ['program', pid] as const,
  alignment: (pid: string) => ['alignment', pid] as const,
  /** Every list of AI changes of the book. A screen adds its own filter as the last part of the key. */
  changes: (pid: string) => ['changes', pid] as const,
};

export const useProjects = () => useQuery({ queryKey: qk.projects, queryFn: () => api('GET /api/projects') });
export const useProject = (id: string | undefined) =>
  useQuery({ queryKey: qk.project(id ?? ''), queryFn: () => api('GET /api/projects/:id', { params: { id: id! } }), enabled: !!id });
export const useResources = (pid: string | undefined) =>
  useQuery({ queryKey: qk.resources(pid ?? ''), queryFn: () => api('GET /api/projects/:id/resources', { params: { id: pid! } }), enabled: !!pid });
export const useLinks = (pid: string | undefined) =>
  useQuery({ queryKey: qk.links(pid ?? ''), queryFn: () => api('GET /api/projects/:id/links', { params: { id: pid! } }), enabled: !!pid });
/** Counts of every source: pages read and waiting, links, and which files need the author. */
export const useSourcesState = (pid: string | undefined) =>
  useQuery({ queryKey: qk.sourcesState(pid ?? ''), queryFn: () => api('GET /api/projects/:id/sources/state', { params: { id: pid! } }), enabled: !!pid });
export const useTopics = (pid: string | undefined) =>
  useQuery({ queryKey: qk.topics(pid ?? ''), queryFn: () => api('GET /api/projects/:id/topics', { params: { id: pid! } }), enabled: !!pid });
export const useOutline = (pid: string | undefined) =>
  useQuery({ queryKey: qk.outline(pid ?? ''), queryFn: () => api('GET /api/projects/:id/outline', { params: { id: pid! } }), enabled: !!pid });
export const useRuns = (pid: string | undefined) =>
  useQuery({ queryKey: qk.runs(pid ?? ''), queryFn: () => api('GET /api/projects/:id/runs', { params: { id: pid! } }), enabled: !!pid });
/** `poll` is a safety net for a live run in case the event stream is down. */
export const useRun = (runId: string | undefined, poll = false) =>
  useQuery({ queryKey: qk.run(runId ?? ''), queryFn: () => api('GET /api/runs/:runId', { params: { runId: runId! } }), enabled: !!runId, refetchInterval: poll ? 6000 : false });
/** The chapters and sections without their text, and the formula numbers. */
export const useContents = (pid: string | undefined) =>
  useQuery({ queryKey: qk.contents(pid ?? ''), queryFn: () => api('GET /api/projects/:id/contents', { params: { id: pid! } }), enabled: !!pid });
/** What became of the quotes of the open issues: the ones that changed or left the text. */
export const useIssueQuotes = (pid: string) =>
  useQuery({ queryKey: qk.issueQuotes(pid), queryFn: () => api('GET /api/projects/:id/issues/quotes', { params: { id: pid } }) });
// The three long lists pass their signal on, so leaving the screen stops a download nobody waits for.
export const useIssues = (pid: string | undefined) =>
  useQuery({ queryKey: qk.issues(pid ?? ''), queryFn: ({ signal }) => api('GET /api/projects/:id/issues', { params: { id: pid! }, signal }), enabled: !!pid });
export const useEnrichments = (pid: string | undefined, enabled = true) =>
  useQuery({ queryKey: qk.enrichments(pid ?? ''), queryFn: () => api('GET /api/projects/:id/enrichments', { params: { id: pid! } }), enabled: !!pid && enabled });
export const useAssets = (pid: string | undefined) =>
  useQuery({ queryKey: qk.assets(pid ?? ''), queryFn: ({ signal }) => api('GET /api/projects/:id/assets', { params: { id: pid! }, signal }), enabled: !!pid });
export const useQuestions = (pid: string | undefined) =>
  useQuery({ queryKey: qk.questions(pid ?? ''), queryFn: ({ signal }) => api('GET /api/projects/:id/questions', { params: { id: pid! }, signal }), enabled: !!pid });
export const useExports = (pid: string | undefined) =>
  useQuery({ queryKey: qk.exports(pid ?? ''), queryFn: () => api('GET /api/projects/:id/exports', { params: { id: pid! } }), enabled: !!pid });
/** `poll` is a safety net while a run that writes the program or the report is active. */
export const useProgram = (pid: string | undefined) =>
  useQuery({
    queryKey: qk.program(pid ?? ''),
    queryFn: () => api('GET /api/projects/:id/program', { params: { id: pid! } }),
    enabled: !!pid,
    refetchInterval: (q) => (q.state.data?.status === 'parsing' ? 3000 : false),
  });
export const useAlignment = (pid: string | undefined, poll = false) =>
  useQuery({ queryKey: qk.alignment(pid ?? ''), queryFn: () => api('GET /api/projects/:id/alignment', { params: { id: pid! } }), enabled: !!pid, refetchInterval: poll ? 4000 : false });
export const useConnections = () => useQuery({ queryKey: qk.connections, queryFn: () => api('GET /api/connections'), staleTime: 15_000, refetchInterval: (q) => (q.state.data?.refreshing ? 1500 : false) });
export const useUsage = () => useQuery({ queryKey: qk.usage, queryFn: () => api('GET /api/usage'), staleTime: 15_000 });
export const useSettings = () => useQuery({ queryKey: qk.settings, queryFn: () => api('GET /api/settings') });

export function useInvalidate() {
  const qc = useQueryClient();
  return (...keys: (readonly unknown[])[]) => keys.forEach((k) => void qc.invalidateQueries({ queryKey: k as unknown[] }));
}

// ---------- the Review screen and the page of a job ----------

export const reviewKeys = {
  overview: (pid: string) => ['findings', pid] as const,
  lists: (pid: string) => ['finding-list', pid] as const,
  detail: (iid: string) => ['finding', iid] as const,
  job: (runId: string) => ['job', runId] as const,
  pieces: (runId: string, part: JobPart) => ['job-pieces', runId, part] as const,
};
/** `poll` is a safety net while a job runs, in case the event stream is down. */
export const useFindings = (pid: string, poll = false, enabled = true) =>
  useQuery({ queryKey: reviewKeys.overview(pid), queryFn: () => api('GET /api/projects/:id/findings', { params: { id: pid } }), enabled, refetchInterval: (q) => (poll && q.state.data?.job ? 6000 : false) });
export const FINDINGS_PAGE = 25;
/** `filter`: tab, kind, severity, source and status, as in the query of the route. */
export const useFindingList = (pid: string, filter: Record<string, string | undefined>) =>
  useInfiniteQuery({
    queryKey: [...reviewKeys.lists(pid), filter],
    queryFn: ({ pageParam, signal }) => api('GET /api/projects/:id/findings/list', { params: { id: pid }, query: { ...filter, offset: pageParam, limit: FINDINGS_PAGE }, signal }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => { const got = pages.reduce((n, p) => n + p.items.length, 0); return last.items.length && got < last.total ? got : undefined; },
  });
export const useFinding = (iid: string | null | undefined) =>
  useQuery({ queryKey: reviewKeys.detail(iid ?? ''), queryFn: () => api('GET /api/findings/:iid', { params: { iid: iid! } }), enabled: !!iid });
export const useJob = (runId: string | undefined) =>
  useQuery({
    queryKey: reviewKeys.job(runId ?? ''), queryFn: () => api('GET /api/runs/:runId/job', { params: { runId: runId! } }), enabled: !!runId,
    refetchInterval: (q) => (q.state.data && !['completed', 'failed', 'cancelled'].includes(q.state.data.run.status) ? 6000 : false),
  });
export const useJobPieces = (runId: string, part: JobPart) =>
  useInfiniteQuery({
    queryKey: reviewKeys.pieces(runId, part),
    queryFn: ({ pageParam, signal }) => api('GET /api/runs/:runId/pieces', { params: { runId }, query: { part, offset: pageParam, limit: 25 }, signal }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => { const got = pages.reduce((n, p) => n + p.items.length, 0); return last.items.length && got < last.total ? got : undefined; },
  });

export type { Res };
export { useMutation };

/** A section the service just returned after a change of its figures: the page shows it at once, and everything built from it is read again. */
export function applySectionView(qc: QueryClient, pid: string, sv: Res<'GET /api/projects/:id/sections/:nodeId'>) {
  qc.setQueryData(qk.section(pid, sv.sectionId), sv);
  for (const key of [qk.contents(pid), qk.preview(pid, sv.chapterId), qk.history(pid, sv.sectionId), qk.issues(pid), qk.assets(pid)]) void qc.invalidateQueries({ queryKey: key });
}
