// One job of a book: where it stands, what it works on, what did not work, and what comes next.
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import type { JobPiece, JobView } from '@smartbuilder/domain';
import { api, describeError, errorText, isNotFound } from '../../lib/api';
import { qk, reviewKeys, useJob, useProject } from '../../lib/queries';
import { plural, retryableCount, TERMINAL_RUN } from '../../lib/format';
import { useDocumentTitle, useFocusWhenLost } from '../../lib/hooks';
import { readable } from '../../lib/readable';
import { AiWorking, Fold, NextBlock, ProgressBar } from '../../components/Path';
import { Icon } from '../../components/Icon';
import { ConfirmDialog } from '../../components/Dialog';
import { useToast } from '../../components/Toast';
import { JobList, Steps, toneClass } from './Details';
import { PartList, PieceRow } from './Pieces';
import { controlsLine, countsLine, failedTitle, headline, jobState, nextStep, paceLine, partLine, pieceName, sentence, startedLine, stopQuestion, waitingGroups, whenText } from './jobText';
import { Tx } from './parts';
import { useResolve } from './resolve';

export function JobScreen({ pid, runId }: { pid: string; runId: string }) {
  const job = useJob(runId);
  if (job.data && job.data.run.projectId === pid) return <Job pid={pid} job={job.data} />;
  if (job.data || isNotFound(job.error)) return <Missing pid={pid} />;
  if (job.isError) {
    return (
      <div className="rn-root">
        <PageHead title="Job" />
        <div className="ui-banner ui-banner--danger" role="alert">
          <Icon name="alert" />
          <div className="ui-banner__body">
            <span>{errorText(job.error)}</span>
            <div className="ui-banner__actions"><button type="button" className="ui-btn ui-btn--sm" onClick={() => void job.refetch()}>Try again</button></div>
          </div>
        </div>
      </div>
    );
  }
  return <Loading />;
}

export function Loading() {
  useDocumentTitle('Job');
  return (
    <div className="rn-root" aria-busy="true" aria-label="Loading the job">
      <div className="ui-skeleton rn-skel-title" />
      <div className="ui-card rn-card">
        <div className="ui-skeleton" style={{ height: 24, width: '55%' }} />
        <div className="ui-skeleton" style={{ height: 8 }} />
        <div className="ui-skeleton" style={{ height: 16, width: '80%' }} />
        <div className="ui-skeleton" style={{ height: 40, width: 220 }} />
      </div>
      <div className="ui-skeleton" style={{ height: 140 }} />
    </div>
  );
}

export function PageHead({ title, lede, titleRef }: { title: string; lede?: string; titleRef?: React.Ref<HTMLHeadingElement> }) {
  useDocumentTitle(readable(title));
  return (
    <header className="rn-pagehead">
      <h1 ref={titleRef} tabIndex={-1} className="ui-screen-title ui-wrap"><Tx text={title} /></h1>
      {lede && <p className="ui-lede">{lede}</p>}
    </header>
  );
}

function Missing({ pid }: { pid: string }) {
  return (
    <div className="rn-root">
      <PageHead title="This job is not there" />
      <p className="ui-muted">It may belong to another book, or the address is wrong. These are the jobs of this book:</p>
      <JobList pid={pid} />
    </div>
  );
}

function Job({ pid, job }: { pid: string; job: JobView }) {
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const project = useProject(pid);
  const { run, progress } = job;
  const live = !TERMINAL_RUN.has(run.status);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => { if (!live) setConfirming(false); }, [live]);

  const refresh = () => {
    for (const key of [reviewKeys.job(run.id), qk.run(run.id), qk.runs(pid), qk.project(pid)]) void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ['job-pieces', run.id] });
  };
  const fail = (e: unknown) => { const d = describeError(e); toast(`${d.message}${d.action ? ` ${d.action}` : ''}`, { tone: 'danger' }); };
  const params = { runId: run.id };

  const control = useMutation({
    mutationFn: async (a: 'pause' | 'resume' | 'cancel' | 'retry') => {
      if (a === 'pause') await api('POST /api/runs/:runId/pause', { params });
      if (a === 'resume') await api('POST /api/runs/:runId/resume', { params });
      if (a === 'cancel') await api('POST /api/runs/:runId/cancel', { params });
      if (a === 'retry') await api('POST /api/runs/:runId/retry', { params, body: {} });
    },
    onSuccess: (_d, a) => { toast({ pause: 'Pausing the job', resume: 'Job resumed', cancel: 'Stopping the job', retry: 'Retrying the failed steps' }[a]); refresh(); },
    onError: fail,
  });
  const retryTasks = useMutation({
    mutationFn: (taskIds: string[]) => api('POST /api/runs/:runId/retry', { params, body: { taskIds } }),
    onSuccess: () => { toast('Trying again'); refresh(); },
    onError: fail,
  });
  const fixAgain = useMutation({
    mutationFn: (ids: string[]) => api('POST /api/projects/:id/findings/answer', { params: { id: pid }, body: { answer: 'fix', ids } }),
    onSuccess: (r) => {
      toast(r.run ? 'Trying again' : 'Nothing was started. The finding is in Review.');
      refresh();
      if (r.run && r.run.id !== run.id) navigate(`/books/${pid}/run/${r.run.id}`);
    },
    onError: fail,
  });
  const tryAgain = (p: JobPiece) => (p.retryTaskIds.length ? retryTasks.mutate(p.retryTaskIds) : fixAgain.mutate(p.findings.map((f) => f.id)));
  const resolve = useResolve(refresh);
  const start = useMutation({
    mutationFn: () => api('POST /api/projects/:id/runs', { params: { id: pid }, body: { kind: 'generate' } }),
    onSuccess: (r) => { toast('Writing the sections started'); refresh(); navigate(`/books/${pid}/run/${r.id}`); },
    onError: fail,
  });

  // Stop, Continue, Skip and Try again go away with the state they act on, so focus moves to the job's title.
  const titleRef = useRef<HTMLHeadingElement>(null);
  useFocusWhenLost(titleRef, `${run.status}:${job.waiting.length}:${job.failed.length}`);

  const state = jobState(run, job.now.length > 0);
  const counts = countsLine(job);
  const pace = paceLine(job);
  const retryable = retryableCount(run);
  const quota = run.waiting?.kind === 'quota' && live ? run.waiting : null;
  // The job stopped for the author. The pieces say where; a job without them still has the reason and the step.
  const gates: JobPiece[] = job.waiting.length || run.waiting?.kind !== 'author' || !live ? job.waiting : [{
    id: run.waiting.taskId, state: 'waiting', place: null, title: '', step: '', findings: [], reason: run.waiting.reason, action: run.waiting.action,
    retryTaskIds: [], waitingTaskId: run.waiting.taskId, at: null,
  }];
  const firstGate = gates.find((g) => g.waitingTaskId)?.id;
  const skip = (g: JobPiece) => resolve.mutate({ taskIds: [g.waitingTaskId!], decision: 'skip' });

  // After a job has ended, drafting again only makes sense while sections are missing.
  const undrafted = !live && project.data?.outlineRevId ? Math.max(0, project.data.counts.sections - project.data.counts.drafted) : 0;
  const changes = useQuery({
    queryKey: [...qk.changes(pid), 'job', run.id], enabled: !live && progress.unit === 'finding' && progress.done > 0,
    queryFn: () => api('GET /api/projects/:id/changes', { params: { id: pid }, query: { state: 'new', runId: run.id, limit: 1 } }),
  });
  const next = nextStep(job, !!changes.data?.total);
  const retryInBlock = !live && retryable > 0;
  const filled = firstGate ? null : retryInBlock ? 'retry' : undrafted > 0 && run.kind === 'generate' ? 'draft' : 'go';
  const btn = (name: string) => `ui-btn${filled === name ? ' ui-btn--accent' : ''}`;
  const retryButton = <button type="button" className={btn('retry')} onClick={() => control.mutate('retry')} disabled={control.isPending}><Icon name="refresh" />Retry failed</button>;
  const goLink = <Link className={btn('go')} to={`/books/${pid}/${next.go.to}`}>{next.go.label}</Link>;
  const draftButton = undrafted > 0 && <button type="button" className={btn('draft')} onClick={() => start.mutate()} disabled={start.isPending}>{`Draft ${plural(undrafted, 'remaining section')}`}</button>;

  return (
    <div className="rn-root">
      <PageHead title={job.title} titleRef={titleRef} lede={live ? 'What the AI is doing in this book, how much is left and what you can do.' : 'What the AI did in this job.'} />

      <section className="ui-card rn-card rn-head" aria-label="This job">
        <div className="rn-state">
          {state.tone === 'working' ? <AiWorking /> : <span className={toneClass(state.tone)}>{state.label}</span>}
          <strong className="rn-headline">{headline(progress, run.kind)}</strong>
        </div>
        {progress.total > 0 && <ProgressBar done={progress.done} total={progress.total} label={headline(progress, run.kind)} />}
        {counts && <p>{counts}</p>}
        <p className="rn-note">{startedLine(job)}{pace && ` ${pace}`}</p>
        {(live || retryable > 0) && (
          <div className="ui-row">
            {run.status === 'running' && <button type="button" className="ui-btn" onClick={() => control.mutate('pause')} disabled={control.isPending}><Icon name="pause" />Pause</button>}
            {run.status === 'pausing' && <button type="button" className="ui-btn" disabled><span className="ui-spinner" />Pausing…</button>}
            {run.status === 'paused' && <button type="button" className="ui-btn" onClick={() => control.mutate('resume')} disabled={control.isPending}><Icon name="play" />Resume</button>}
            {run.status === 'cancelling' && <button type="button" className="ui-btn" disabled><span className="ui-spinner" />Stopping…</button>}
            {live && run.status !== 'cancelling' && <button type="button" className="ui-btn ui-btn--danger" onClick={() => setConfirming(true)}>Stop the job</button>}
            {live && retryable > 0 && retryButton}
          </div>
        )}
        {run.status === 'pausing' && <p className="rn-note" aria-live="polite">Pausing: what is in work now finishes, nothing new starts, and the job shows Paused when that is done.</p>}
        {run.status === 'paused' && <p className="rn-note">Paused. Resume goes on with what is in the queue, and finished work is kept.</p>}
        {run.status === 'cancelling' && <p className="rn-note" aria-live="polite">Stopping: the queue is dropped and what is in work now is being stopped.</p>}
        {(run.status === 'running' || run.status === 'paused' || run.status === 'waiting') && <p className="rn-note">{controlsLine(job)}</p>}
        {run.status === 'running' && <p className="rn-note">You can close this page or the browser, and the job goes on.</p>}
      </section>

      {gates.length > 0 && (
        <section className="rn-waiting" aria-label="Waiting for you">
          {waitingGroups(gates).map((group) => {
            const g = group[0]!;
            const many = group.length > 1;
            const { name, where } = pieceName(g);
            const taskIds = group.flatMap((p) => p.waitingTaskId ?? []);
            return (
              <div key={g.id} className="rn-gate">
                <h2 className="ui-panel-title ui-wrap">{many ? `${group.length} steps wait for the same reason` : <Tx text={name || g.action || 'The job waits for you'} />}</h2>
                {!many && where && <p className="ui-wrap"><Tx text={where} /></p>}
                {g.reason && <p className="ui-wrap"><Tx text={g.reason} /></p>}
                {g.action && (many || name) && <p className="ui-wrap"><Tx text={g.action} /></p>}
                {g.waitingTaskId && (
                  <div className="ui-row">
                    <button type="button" className={`ui-btn${g.id === firstGate ? ' ui-btn--accent' : ''}`} disabled={resolve.isPending} onClick={() => resolve.mutate({ taskIds, decision: 'continue' })}>Continue</button>
                    {!many && <button type="button" className="ui-btn" disabled={resolve.isPending} onClick={() => skip(g)}>Skip</button>}
                  </div>
                )}
                {many && (
                  <ul className="rn-waitsteps">
                    {group.map((p) => {
                      const step = pieceName(p);
                      const label = step.name || 'The job waits for you';
                      return (
                        <li key={p.id}>
                          <span className="ui-wrap"><Tx text={[label, step.where].filter(Boolean).join('. ')} /></span>
                          <button type="button" className="ui-btn ui-btn--sm" disabled={resolve.isPending} aria-label={`Skip ${readable(label)}`} onClick={() => skip(p)}>Skip</button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
          <p className="rn-note">Continue lets the job go on. Skip leaves this step out and goes on without it.</p>
        </section>
      )}

      {quota && (
        <section className="rn-waiting" aria-label="Waiting for a provider limit">
          <h2 className="ui-panel-title">
            {quota.retryAt && whenText(quota.retryAt) ? `The provider limit resets ${whenText(quota.retryAt)}` : 'Waiting for the provider limit to reset'}
          </h2>
          <p className="ui-wrap">{quota.reason}</p>
          <p className="rn-note">Nothing to do: the job goes on by itself when the limit resets. Waiting does not use up retries.</p>
        </section>
      )}

      {run.warnings.length > 0 && (
        <section className="rn-warnings" aria-label="Warnings">
          <h2 className="ui-panel-title"><Icon name="alert" />{plural(run.warnings.length, 'warning')} from this job</h2>
          <ul>
            {run.warnings.map((w) => <li key={w.taskId}><strong className="ui-wrap"><Tx text={w.label} /></strong><span className="ui-wrap"><Tx text={w.message} /></span></li>)}
          </ul>
        </section>
      )}

      {job.now.length > 0 && (
        <section className="ui-card rn-list" aria-label="In work now">
          <h2 className="ui-panel-title">In work now ({job.now.length})</h2>
          <ul className="rn-pieces">{job.now.map((p) => <PieceRow key={p.id} pid={pid} piece={p} status />)}</ul>
        </section>
      )}

      {job.failed.length > 0 && (
        <section className="ui-card rn-list" aria-label={failedTitle(progress.unit)}>
          <h2 className="ui-panel-title">{failedTitle(progress.unit)} ({job.failed.length})</h2>
          <ul className="rn-pieces">
            {job.failed.map((p) => {
              const { name, where } = pieceName(p);
              const labels = [...new Set(p.findings.map((f) => f.label))].join('; ');
              const why = [where, labels && `${labels}.`, p.reason && sentence(p.reason), p.action].filter(Boolean).join(' ');
              const again = p.retryTaskIds.length > 0 || p.findings.length > 0;
              return (
                <PieceRow key={p.id} pid={pid} piece={p} detail={why ? <span className="ui-wrap"><Tx text={why} /></span> : undefined}>
                  {again && (
                    <div className="ui-row rn-piece__actions">
                      <button type="button" className="ui-btn" disabled={retryTasks.isPending || fixAgain.isPending} aria-label={`Try again, ${readable(name)}`} onClick={() => tryAgain(p)}>Try again</button>
                      {p.findings[0] && <Link className="rn-link" to={`/books/${pid}/review?finding=${encodeURIComponent(p.findings[0].id)}`} aria-label={`Open in Review, ${readable(name)}`}>Open in Review</Link>}
                    </div>
                  )}
                </PieceRow>
              );
            })}
          </ul>
        </section>
      )}

      <div className="rn-folds">
        {job.next.total > 0 && (
          <Fold level={2} title="Next" meta={partLine(job, 'next', job.next)} defaultOpen={live}>
            <PartList pid={pid} runId={run.id} part="next" first={job.next} />
          </Fold>
        )}
        {job.done.total > 0 && (
          <Fold level={2} title="Done" meta={partLine(job, 'done', job.done)}>
            <PartList pid={pid} runId={run.id} part="done" first={job.done} />
          </Fold>
        )}
        {job.steps.total > 0 && (
          // Failed steps with nothing above to say why start open, so their errors are on the page.
          <Fold level={2} title="Steps and model usage" meta={`${job.steps.done} of ${plural(job.steps.total, 'step')} done`}
            defaultOpen={!job.failed.length && !!(job.steps.byState.failed || job.steps.byState.interrupted)}>
            <Steps run={run} busy={retryTasks.isPending} onRetry={(id) => retryTasks.mutate([id])} />
          </Fold>
        )}
        {job.earlier > 0 && (
          <Fold level={2} title="Earlier jobs of this book" meta={plural(job.earlier, 'job')}>
            <JobList pid={pid} except={run.id} />
          </Fold>
        )}
      </div>

      <NextBlock action={(
        <>
          {filled === 'retry' && retryButton}
          {filled === 'draft' && draftButton}
          {goLink}
          {filled !== 'draft' && draftButton}
        </>
      )}>
        <p><strong>{next.title}</strong> {next.text}</p>
        {next.more && <p>{next.more}</p>}
      </NextBlock>

      <ConfirmDialog
        open={live && confirming}
        title="Stop the job"
        message={stopQuestion(job.held)}
        confirmLabel="Stop the job"
        cancelLabel={run.status === 'paused' ? 'Keep the job' : 'Keep running'}
        danger
        onClose={() => setConfirming(false)}
        onConfirm={() => { setConfirming(false); control.mutate('cancel'); }}
      />
    </div>
  );
}
