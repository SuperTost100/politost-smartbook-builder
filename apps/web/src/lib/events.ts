import { useEffect, useRef, useState } from 'react';
import { hashKey, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';
import type { ServiceEvent } from '@smartbuilder/domain';
import { apiUrl } from './api';

const EVENT_TYPES: ServiceEvent['type'][] = [
  'task.state', 'task.progress', 'run.state', 'resource.state', 'link.state', 'content.saved', 'proposal.created', 'proposal.decided',
  'issue.created', 'issue.updated', 'question.updated', 'change.decided', 'asset.updated', 'enrichment.updated', 'outline.created', 'export.ready', 'log',
];

/**
 * Tasks that finish write questions, assets, enrichments, issues and topics without every one of them having its own
 * event: Map topics can finish without any question changing.
 */
const TASK_SUCCEEDED_KEYS = ['questions', 'assets', 'enrichments', 'issues', 'topics'];

/**
 * Query keys touched by each event type. A key is the first element of the query key. The figure dialog's details are not listed: their key holds
 * the section head and the asset, so a change of either is a new query, and asking again for the asset the text left would answer 404.
 */
const INVALIDATE: Record<string, string[]> = {
  // `resources` is here because a split with AI replaces a file's questions and its counts while the run is still going.
  'task.state': ['runs', 'run', 'project', 'projects', 'program', 'alignment', 'resources', 'sources-state'],
  'task.progress': ['run'],
  // A run that starts or ends changes which issues are being fixed.
  'run.state': ['issues', 'section', 'runs', 'run', 'project', 'projects', 'program', 'alignment', 'question-counts', 'question-list', 'question', 'sources-state'],
  'content.saved': ['contents', 'placed-figures', 'issue-quotes', 'section', 'history', 'preview', 'issues', 'project', 'projects', 'changes'],
  'proposal.created': ['contents', 'section', 'history', 'issues'],
  'proposal.decided': ['contents', 'placed-figures', 'issue-quotes', 'section', 'history', 'preview', 'issues', 'project', 'projects'],
  'issue.created': ['issues', 'issue-quotes', 'contents', 'section', 'project', 'projects'],
  'issue.updated': ['issues', 'issue-quotes', 'contents', 'section', 'project', 'projects', 'changes'],
  // `question-list` is not here: a job that reads hundreds of questions would download the open list again for each one.
  'question.updated': ['questions', 'topics', 'changes', 'question-counts', 'question', 'project', 'projects'],
  'change.decided': ['changes', 'contents', 'question-list'],
  'asset.updated': ['assets', 'preview'],
  'enrichment.updated': ['enrichments'],
  'resource.state': ['resources', 'pages', 'page', 'source-index', 'links', 'sources-state', 'project', 'projects'],
  'link.state': ['links', 'sources-state', 'resources', 'pages', 'page', 'project', 'projects'],
  'outline.created': ['outline', 'contents', 'topics', 'project', 'projects', 'question-counts', 'question-list'],
  'export.ready': ['exports', 'project', 'projects'],
};

/**
 * The Review screen and the page of a job. While a job works, its tasks refresh the counts and the job; the lists only change with a finding,
 * or when a task that was fixing one ends (`letsGoOfFindings`).
 */
const REVIEW_KEYS: Record<string, string[]> = {
  'task.state': ['findings', 'job', 'job-pieces'],
  'run.state': ['findings', 'finding-list', 'finding', 'job', 'job-pieces'],
  'issue.created': ['findings', 'finding-list'],
  'issue.updated': ['findings', 'finding-list', 'finding', 'job', 'job-pieces'],
  // A save reads the text rules again, which can delete, add or change findings without an event of their own.
  'content.saved': ['findings', 'finding-list', 'finding'],
  'proposal.decided': ['findings', 'finding-list', 'finding'],
};

/**
 * Refreshes the queries under each key and returns the keys of those left for later: one that is still downloading keeps its
 * download, and is refreshed again after it. Starting over at every event would leave a slow connection with a pile of
 * downloads and none that ends.
 */
export function refreshKeys(qc: QueryClient, keys: Iterable<QueryKey>): QueryKey[] {
  // Every match is found before any is refreshed: two keys can name the same query, and the refresh of one would look like a download to the other.
  const hit = new Set([...keys].flatMap((queryKey) => qc.getQueryCache().findAll({ queryKey })));
  const busy = new Set([...hit].filter((q) => q.state.fetchStatus === 'fetching'));
  void qc.invalidateQueries({ predicate: (q) => hit.has(q) && !busy.has(q) });
  return [...busy].map((q) => q.queryKey);
}

/**
 * A task of a kind that fixes findings has ended. A finding it held takes answers again, also when the task failed and neither
 * the finding nor the run changed. Checks and the writing of a book end tasks by the hundred, and those hold no finding.
 */
function letsGoOfFindings(raw: string): boolean {
  try {
    const { state, kind } = (JSON.parse(raw) as Partial<ServiceEvent>).data ?? {};
    return /^(succeeded|failed|cancelled|skipped)$/.test(String(state)) && /^(section\.(revise|figures)|question\.revise|figure\.plot|enrich\.graph)$/.test(String(kind));
  } catch {
    return false;
  }
}

function taskState(raw: string): unknown {
  try {
    return (JSON.parse(raw) as Partial<ServiceEvent>).data?.state;
  } catch {
    return undefined;
  }
}

/** A task that writes a section, an introduction or a figure of one. The checks of questions, by the thousand, are not among them. */
function writesText(raw: string): boolean {
  try {
    return /^(section\.|chapter\.intro$|figure\.redraw$)/.test(String((JSON.parse(raw) as Partial<ServiceEvent>).data?.kind));
  } catch {
    return false;
  }
}

/** The query keys an event refreshes. `name` is the SSE event name, `raw` its data. */
export function eventKeys(name: string, raw: string): string[] {
  let type: string | undefined;
  try {
    type = (JSON.parse(raw) as Partial<ServiceEvent>).type;
  } catch {
    /* the type may only be in the SSE event name */
  }
  type = type && type in INVALIDATE ? type : (name !== 'message' ? name : undefined);
  const keys = type && INVALIDATE[type] ? [...INVALIDATE[type], ...(REVIEW_KEYS[type] ?? [])] : [];
  // Safety net: whatever a finished task wrote, the screens showing it refresh even if its own event is missing.
  const state = type === 'task.state' ? taskState(raw) : undefined;
  if (state === 'succeeded') keys.push(...TASK_SUCCEEDED_KEYS);
  if (type === 'task.state' && letsGoOfFindings(raw)) keys.push('finding-list', 'finding');
  // A task that ends lets go of the issues it was fixing, also while its run goes on.
  if (['succeeded', 'failed', 'cancelled', 'skipped'].includes(String(state))) keys.push('issues', 'section');
  // The chapter list marks the sections a job works on, and a section locks the passages it holds, from the moment a task starts.
  if (type === 'task.state' && writesText(raw)) keys.push('contents', 'section');
  return keys;
}

export type StreamState = 'connecting' | 'live' | 'reconnecting';

/**
 * One EventSource for the whole app. EventSource reconnects by itself and resends Last-Event-ID,
 * so events are replayed by the service; after an error we also refresh everything once, in case the
 * service restarted and lost the stream position.
 */
export function useServiceEvents(projectId: string | undefined): StreamState {
  const qc = useQueryClient();
  const [state, setState] = useState<StreamState>('connecting');
  // Kept across a change of book: the new stream does not repeat the events of the old one.
  const pending = useRef(new Map<string, QueryKey>());

  useEffect(() => {
    const url = apiUrl('GET /api/events', { query: { projectId } });
    const es = new EventSource(url);
    let hadError = false;
    let timer: number | undefined;

    const flush = () => {
      const later = refreshKeys(qc, pending.current.values());
      pending.current = new Map(later.map((k) => [hashKey(k), k]));
      timer = later.length ? window.setTimeout(flush, 500) : undefined;
    };
    const schedule = (keys: QueryKey[]) => {
      keys.forEach((k) => pending.current.set(hashKey(k), k));
      if (timer === undefined) timer = window.setTimeout(flush, 200);
    };
    if (pending.current.size) schedule([]);

    let errTimer: number | undefined;
    es.onopen = () => {
      window.clearTimeout(errTimer);
      setState('live');
      if (hadError) {
        hadError = false;
        schedule([[]]); // the empty key names every query
      }
    };
    es.onerror = () => {
      hadError = true;
      window.clearTimeout(errTimer);
      errTimer = window.setTimeout(() => setState('reconnecting'), 3000);
    };
    const onMessage = (e: MessageEvent<string>) => {
      const keys = eventKeys(e.type, e.data);
      if (keys.length) schedule(keys.map((k) => [k]));
    };
    es.onmessage = onMessage;
    for (const t of EVENT_TYPES) es.addEventListener(t, onMessage as EventListener);

    return () => {
      es.close();
      window.clearTimeout(errTimer);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [projectId, qc]);

  return state;
}
