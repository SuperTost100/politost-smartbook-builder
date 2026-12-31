// The job of a book, on its own page and in the run panel: which one to show, and what to say when there is none.
import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, errorText } from '../../lib/api';
import { qk, useProject, useRuns } from '../../lib/queries';
import { useToast } from '../../components/Toast';
import { JobScreen, Loading, PageHead } from './JobScreen';
import { whichRun } from './jobText';
import './run.css';

/**
 * `asked`: the job to show. Without it, the one that has not ended, else the latest one, chosen once: the page does not
 * change to another job while the author reads it.
 */
export function RunView({ projectId, asked, page }: { projectId: string; asked?: string | null; page?: boolean }) {
  const [found, setFound] = useState<string>();
  const runId = asked || found;
  if (runId) return <JobScreen key={runId} pid={projectId} runId={runId} page={page} />;
  return <FindJob pid={projectId} page={page} onFound={setFound} />;
}

/** Mounted only until the job is chosen, so the list of jobs is not downloaded again while the page is open. */
function FindJob({ pid, page, onFound }: { pid: string; page?: boolean; onFound: (runId: string) => void }) {
  const runs = useRuns(pid);
  // A cached list can miss a job that just started: choose from the answer that is on its way, not from the old one.
  const id = runs.data && !runs.isFetching ? whichRun(runs.data) : undefined;
  useEffect(() => { if (id) onFound(id); }, [id]);
  if (runs.data && !runs.data.length) return <NoJobs pid={pid} page={page} onStarted={onFound} />;
  if (runs.isError && !runs.data) {
    return (
      <div className="rn-root">
        {page && <PageHead title="Jobs" />}
        <div className="rn-error" role="alert"><p>{errorText(runs.error)}</p><button type="button" className="ui-btn" onClick={() => void runs.refetch()}>Try again</button></div>
      </div>
    );
  }
  return <Loading page={page} />;
}

function NoJobs({ pid, page, onStarted }: { pid: string; page?: boolean; onStarted: (runId: string) => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const project = useProject(pid);
  const start = useMutation({
    mutationFn: () => api('POST /api/projects/:id/runs', { params: { id: pid }, body: { kind: 'generate' } }),
    onSuccess: (r) => {
      toast('Writing the book started');
      void qc.invalidateQueries({ queryKey: qk.runs(pid) });
      void qc.invalidateQueries({ queryKey: qk.project(pid) });
      onStarted(r.id);
    },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });
  return (
    <div className="rn-root">
      {page && <PageHead title="Jobs" />}
      <div className="ui-empty">
        <p className="ui-empty__text">No jobs yet. A job maps the topics of your sources, plans the outline or writes the book, and goes on while this window is closed.</p>
        <div className="ui-row">
          {/* Map topics starts from Sources, where the button says what it sends to which model. */}
          <Link className="ui-btn ui-btn--accent" to={`/books/${pid}/sources`}>Go to Sources</Link>
          {!!project.data?.outlineRevId && <button type="button" className="ui-btn" disabled={start.isPending} onClick={() => start.mutate()}>Generate book</button>}
        </div>
      </div>
    </div>
  );
}
