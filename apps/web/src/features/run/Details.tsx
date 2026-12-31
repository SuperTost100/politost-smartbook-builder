// The two quiet folds at the end of a job: its steps with the model calls, and the other jobs of the book. Each is
// mounted when its line opens, so its download starts then.
import { useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ROLE_LABELS, type Role, type RunSummary, type TaskRow, type TaskState } from '@smartbuilder/domain';
import { errorText } from '../../lib/api';
import { useRun, useRuns } from '../../lib/queries';
import { canRetryTask, dateTime, TASK_STATE_LABEL, TERMINAL_RUN, tokenCount } from '../../lib/format';
import { useScrollMore } from '../../lib/hooks';
import { jobName, jobState, providerName } from './jobText';
import { Tx } from './parts';

const STATE_ORDER: TaskState[] = ['waiting_for_user', 'running', 'retry_wait', 'queued', 'failed', 'interrupted', 'succeeded', 'skipped', 'cancelled'];
const STATE_TONE: Record<TaskState, string> = {
  waiting_for_user: 'warning', running: 'accent', retry_wait: 'warning', queued: 'neutral', failed: 'danger', interrupted: 'danger',
  succeeded: 'success', skipped: 'neutral', cancelled: 'neutral',
};
export const toneClass = (tone: string) => `ui-badge ui-badge--${tone}`;

export function Steps({ run, onRetry, busy }: { run: RunSummary; onRetry: (taskId: string) => void; busy: boolean }) {
  const live = !TERMINAL_RUN.has(run.status);
  const detail = useRun(run.id, live);
  // Polling stops with the job, and the last answer can be older than its end: read once more for the final steps.
  useEffect(() => { if (!live && detail.data && detail.data.status !== run.status) void detail.refetch(); }, [live, run.status, detail.data?.status]);
  const tasks = detail.data?.tasks;
  const usage = detail.data?.usage ?? [];
  const usageRef = useRef<HTMLDivElement>(null);
  useScrollMore(usageRef, `${run.id}|${usage.length}`);
  const grouped = useMemo(() => {
    const m = new Map<TaskState, TaskRow[]>();
    for (const t of tasks ?? []) m.set(t.state, [...(m.get(t.state) ?? []), t]);
    return STATE_ORDER.filter((s) => m.has(s)).map((s) => ({ state: s, tasks: m.get(s)! }));
  }, [tasks]);

  if (detail.isLoading) return <div className="ui-skeleton" style={{ height: 80 }} aria-label="Loading the steps" />;
  if (detail.isError && !detail.data) {
    return <div className="rn-error" role="alert"><p>{errorText(detail.error)}</p><button type="button" className="ui-btn" onClick={() => void detail.refetch()}>Try again</button></div>;
  }
  return (
    <>
      <section aria-label="Steps" className="rn-section">
        {grouped.length === 0 && <p className="ui-muted">No steps yet.</p>}
        {grouped.map((g) => (
          <details key={g.state} className="rn-group" open={g.state !== 'succeeded' && g.state !== 'skipped' && g.state !== 'cancelled'}>
            <summary>
              <span className={toneClass(STATE_TONE[g.state])}>{TASK_STATE_LABEL[g.state]}</span>
              <span className="ui-muted">{g.tasks.length}</span>
            </summary>
            <ul className="rn-tasks">
              {g.tasks.slice(0, 200).map((t) => (
                <li key={t.id} className="rn-task">
                  <div className="rn-task__main">
                    <span className="ui-wrap"><Tx text={t.label} /></span>
                    <span className="ui-muted rn-task__meta">
                      {t.provider && <span>{providerName(t.provider)}</span>}
                      {t.attempts > 0 && <span>attempt {t.attempts}</span>}
                      {t.waitReason && <span>{t.waitReason}</span>}
                    </span>
                    {t.error && <span className="rn-task__error">{t.error.message}{t.error.action ? ` ${t.error.action}` : ''}</span>}
                  </div>
                  {canRetryTask(run, t) && <button type="button" className="ui-btn ui-btn--sm" onClick={() => onRetry(t.id)} disabled={busy}>Retry</button>}
                </li>
              ))}
            </ul>
            {g.tasks.length > 200 && <p className="ui-muted rn-group__more">Showing 200 of {g.tasks.length}.</p>}
          </details>
        ))}
      </section>
      <section aria-label="Model usage" className="rn-section">
        {usage.length === 0 ? <p className="ui-muted">No model calls yet.</p> : (
          // On a phone the table scrolls sideways, with the model under its provider as on Connections, and a fade at the edge with more.
          <div ref={usageRef} className="ui-table-wrap ui-more" tabIndex={0} role="region" aria-label="Model calls of this job">
            <table className="ui-table">
              <thead><tr><th>Provider and model</th><th>Used for</th><th className="ui-num">Calls</th><th className="ui-num">Input tokens</th><th className="ui-num">Output tokens</th></tr></thead>
              <tbody>
                {usage.map((u, i) => (
                  <tr key={i}>
                    <td>{providerName(u.provider)}<br /><span className="ui-muted ui-mono rn-model">{u.model}</span></td>
                    <td>{ROLE_LABELS[u.role as Role]?.label ?? u.role}</td>
                    <td className="ui-num rn-calls">{u.calls}{u.failed > 0 && <><br /><span className="ui-muted">{u.failed} failed</span></>}</td>
                    <td className={`ui-num${u.inputTokens === null ? ' ui-muted' : ''}`}>{tokenCount(u.inputTokens)}</td>
                    <td className={`ui-num${u.outputTokens === null ? ' ui-muted' : ''}`}>{tokenCount(u.outputTokens)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {usage.some((u) => u.failed > 0) && <p className="ui-field__hint">A failed call got no answer, for example because the model's CLI is not installed or the call timed out. Calls counts it too. A call you stopped is not counted as failed.</p>}
      </section>
    </>
  );
}

/** The jobs of the book, the newest first. `except`: the one the page shows. */
export function JobList({ pid, except }: { pid: string; except?: string }) {
  const runs = useRuns(pid);
  const list = (runs.data ?? []).filter((r) => r.id !== except).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (runs.isLoading) return <div className="ui-skeleton" style={{ height: 80 }} aria-label="Loading the jobs" />;
  if (runs.isError && !runs.data) {
    return <div className="rn-error" role="alert"><p>{errorText(runs.error)}</p><button type="button" className="ui-btn" onClick={() => void runs.refetch()}>Try again</button></div>;
  }
  if (!list.length) return <p className="ui-muted">No other job yet.</p>;
  return (
    <ul className="rn-runs">
      {list.map((r) => {
        const state = jobState(r);
        return (
          <li key={r.id}>
            <Link className="rn-run" to={`/books/${pid}/run/${r.id}`}>
              <span className="ui-wrap"><Tx text={jobName(r)} /></span>
              <span className={toneClass(state.tone === 'working' ? 'accent' : state.tone)}>{state.label}</span>
              <span className="ui-muted rn-run__time">{dateTime(r.createdAt)}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
