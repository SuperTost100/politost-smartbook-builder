import type { RunSummary, TaskRow, TaskState } from '@smartbuilder/domain';

const rtf = typeof Intl !== 'undefined' ? new Intl.RelativeTimeFormat('en', { numeric: 'auto' }) : null;

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const s = Math.round((t - Date.now()) / 1000);
  const abs = Math.abs(s);
  if (!rtf) return new Date(iso).toLocaleString();
  if (abs < 45) return 'just now';
  if (abs < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(s / 86400), 'day');
  return new Date(iso).toLocaleDateString('en-GB', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// ---------- days and times in a sentence ----------

const daysApart = (d: Date, now: Date) => Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000);

/** "today", "yesterday", "4 Dec", or "4 Dec 2025" for another year. */
export function shortDay(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const days = daysApart(d, now);
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

/** The same with the word a sentence needs: "today", "yesterday", "on 4 Dec". */
export function onDay(iso: string, now = new Date()): string {
  const day = shortDay(iso, now);
  return /^\d/.test(day) ? `on ${day}` : day;
}

/** "yesterday at 23:40", "today at 14:02", "4 Dec at 09:15". */
export function dayTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = daysApart(d, now) === -1 ? 'tomorrow' : shortDay(iso, now);
  return `${day} at ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

/** How long something has waited: "15 hours", "3 days". Rounded down, so it never says more than the truth. */
export function waited(iso: string, now = new Date()): string {
  const min = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000));
  if (min < 1) return 'less than a minute';
  if (min < 60) return plural(min, 'minute');
  return min < 48 * 60 ? plural(Math.floor(min / 60), 'hour') : plural(Math.floor(min / 1440), 'day');
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function slugify(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function shortHash(h: string): string {
  return h.slice(0, 10);
}

export function tokenCount(n: number | null): string {
  return n === null || n === undefined ? 'unknown' : n.toLocaleString('en');
}

const COMPACT = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
/** 41 800 000 as "41.8M", for tables where the exact count is in the cell's title. */
export const compactCount = (n: number) => COMPACT.format(n);

export function newId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;
}

export const RUN_KIND_LABEL: Record<RunSummary['kind'], string> = {
  prepare: 'Map topics',
  plan: 'Planning the outline',
  generate: 'Writing the book',
  review: 'Checking the book',
  export: 'Exporting the book',
  regenerate: 'Rewriting',
  research: 'Looking for outside material',
  figures: 'Adding figures',
  figure: 'Drawing a figure',
  program: 'Reading the course program',
  align: 'Checking against the course program',
};

/** The name of a job: the one the service gave it, or its kind for a summary without a name. */
export function runTitle(run: Pick<RunSummary, 'kind' | 'fixesIssues' | 'title'>): string {
  return run.title ?? (run.kind === 'regenerate' && run.fixesIssues ? 'Fixing findings' : RUN_KIND_LABEL[run.kind]);
}

export const TASK_STATE_LABEL: Record<TaskState, string> = {
  queued: 'Queued',
  running: 'Running',
  succeeded: 'Done',
  retry_wait: 'Waiting to retry',
  waiting_for_user: 'Waiting for you',
  failed: 'Failed',
  interrupted: 'Interrupted',
  cancelled: 'Cancelled',
  skipped: 'Skipped',
};

export const TERMINAL_RUN = new Set(['cancelled', 'completed', 'failed']);

export function runCounts(run: RunSummary): { done: number; total: number; running: number; failed: number } {
  const c = run.counts;
  const sum = (...k: TaskState[]) => k.reduce((a, s) => a + (c[s] ?? 0), 0);
  const total = sum('queued', 'running', 'succeeded', 'retry_wait', 'waiting_for_user', 'failed', 'interrupted', 'cancelled', 'skipped');
  return { done: sum('succeeded', 'skipped'), total, running: sum('running'), failed: sum('failed', 'interrupted') };
}

/**
 * Whether Retry on this task alone can run it again: failed or interrupted work, and the cancelled tasks of a run that ended
 * without the author cancelling it (failed, or completed after a Retry of one task while another was still stopping). A task
 * blocked by an earlier failure is left out: it runs again once that one is retried.
 */
export function canRetryTask(run: Pick<RunSummary, 'status'>, t: Pick<TaskRow, 'state' | 'error'>): boolean {
  if (t.state === 'failed' || t.state === 'interrupted') return true;
  return (run.status === 'failed' || run.status === 'completed') && t.state === 'cancelled' && !t.error?.blocked;
}

/** How many of the run's tasks Retry would put back. */
export function retryableCount(run: Pick<RunSummary, 'status' | 'counts'>): number {
  // The run-level Retry also puts back the tasks blocked behind a failure, so every cancelled task counts here.
  return (Object.entries(run.counts) as [TaskState, number][]).reduce((a, [s, n]) => a + (canRetryTask(run, { state: s, error: null }) ? n ?? 0 : 0), 0);
}
