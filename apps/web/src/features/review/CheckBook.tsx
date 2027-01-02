// The three checks that read the book, what each one reads, and "Add a finding".
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { FindingsOverview } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { qk, reviewKeys, useJob, useProgram } from '../../lib/queries';
import { plural } from '../../lib/format';
import { ConfirmDialog } from '../../components/Dialog';
import { useToast } from '../../components/Toast';
import { waitingGroups, whenText } from '../run/jobText';
import { useResolve } from '../run/resolve';
import { runState } from '../sources/model';
import { AlignmentPanel, useProgramCheck } from './AlignmentPanel';
import { checksWait, lastCheckLine } from './findingText';

/** Starts a check. `what`: the passages that changed, those and every section of the changed chapters again, or the whole book. */
export function useCheck(pid: string) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (what: 'changed' | 'sweep' | 'full') => api('POST /api/projects/:id/runs', { params: { id: pid }, body: { kind: 'review', scope: what === 'full' ? { reviewMode: 'full' } : what === 'sweep' ? { sweep: true } : {} } }),
    onSuccess: (run, what) => {
      toast(what === 'full' ? 'Checking the whole book.' : 'Checking what changed.', { action: { label: 'See the job', to: `/books/${pid}/run/${run.id}` } });
      for (const queryKey of [reviewKeys.overview(pid), qk.project(pid), qk.runs(pid)]) void qc.invalidateQueries({ queryKey });
    },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });
}

export function CheckBook({ pid, o, hasText, onAdd }: { pid: string; o: FindingsOverview; hasText: boolean; onAdd: () => void }) {
  const check = useCheck(pid);
  const program = useProgramCheck(pid);
  // The service says "no program" also while it is being read, and Setup is not the answer then.
  const reading = useProgram(pid).data?.status === 'parsing';
  const [ask, setAsk] = useState<'sweep' | 'full' | null>(null);
  const [result, setResult] = useState(false);
  const { last, review, callsPerChapter, program: course } = o.checks;
  const wait = checksWait(o);
  const other = !o.fixJob && wait && o.job ? runState('The check', o.job) : null;
  const aligning = o.job?.kind === 'align';
  // A check that waits can be continued here: every step that waits for the reason the banner gives.
  const held = !o.fixJob && o.job?.status === 'waiting' && o.job.waiting?.kind === 'author' ? o.job : null;
  const heldJob = useJob(held?.id).data;
  const stuck = held && waitingGroups(heldJob?.waiting ?? []).find((g) => g.some((p) => p.waitingTaskId === held.waiting!.taskId));
  const qc = useQueryClient();
  const resolve = useResolve(() => {
    if (!o.job) return;
    for (const queryKey of [reviewKeys.overview(pid), reviewKeys.job(o.job.id), qk.run(o.job.id), qk.runs(pid), qk.project(pid)]) void qc.invalidateQueries({ queryKey });
  });
  // Continue goes away with the wait it ends, so pressing it moves focus to the card's title.
  const title = useRef<HTMLHeadingElement>(null);
  const off = !!wait || !hasText || check.isPending || program.isPending;
  const sweeps = review?.sweepsDue ?? 0;
  const start = (what: 'changed' | 'sweep' | 'full') => { setAsk(null); check.mutate(what); };
  // The result opens after the check was sent, so it never loads the report from before it.
  const shown = result || aligning;
  return (
    <section className="rv-card rv-checks" aria-labelledby="rv-checks">
      <div className="rv-card__title">
        <h2 id="rv-checks" className="ui-panel-title" ref={title} tabIndex={-1}>Check the book</h2>
        {/* Without text the last line says what to do first, and "no check yet" would only repeat it. */}
        {hasText && <span className="ui-muted">{lastCheckLine(last)}</span>}
      </div>
      {!hasText && <p>The checks read the text of the book, and no section is written yet.</p>}
      {wait && <p role="status"><strong>{wait.title}</strong> {wait.text} {!o.fixJob && o.job && <Link to={`/books/${pid}/run/${o.job.id}`}>See the job</Link>}</p>}
      {other && !other.moving && <div className="ui-banner ui-banner--warning"><div className="ui-banner__body"><span className="ui-banner__title">{other.title}</span>{other.detail && <span>{other.detail}</span>}{stuck && <div className="ui-banner__actions"><button type="button" className="ui-btn ui-btn--sm" disabled={resolve.isPending} onClick={() => { title.current?.focus({ preventScroll: true }); resolve.mutate({ taskIds: stuck.flatMap((p) => p.waitingTaskId ?? []), decision: 'continue' }); }}>Continue</button></div>}</div></div>}
      <div className="rv-check">
        <button type="button" className="ui-btn" disabled={off} onClick={() => (sweeps > 0 ? setAsk('sweep') : start('changed'))}>Check what changed</button>
        <p>{last ? 'Reads only the passages that changed since the last check.' : 'Reads every section the first time, and after that only the passages that changed.'}</p>
      </div>
      <div className="rv-check">
        <button type="button" className="ui-btn" disabled={off} onClick={() => setAsk('full')}>Check the whole book</button>
        <p>Reads every section again and asks a second model about each finding. Meant for once, before the final export.</p>
      </div>
      <div className="rv-check">
        <button type="button" className="ui-btn" disabled={off || !course} onClick={() => program.mutate(undefined, { onSuccess: () => setResult(true) })}>Check against the course program</button>
        {course ? (
          <p>
            Compares the outline and the structure of each section with the {plural(course.items, 'item')} of the course program.{' '}
            {course.checkedAt ? `Last run ${whenText(course.checkedAt)}: ${course.toDecide ? `${plural(course.toDecide, 'point')} to decide.` : 'nothing left to decide.'}` : 'It has not run yet.'}{' '}
            {course.checkedAt && !aligning && <button type="button" className="ui-btn ui-btn--link" aria-expanded={shown} onClick={() => setResult(!result)}>{shown ? 'Hide the result' : 'See the result'}</button>}
          </p>
        ) : reading ? <p>The course program is being read. The check is possible when its list is ready.</p>
          : <p>This book has no course program yet. <Link to={`/books/${pid}/settings`}>Add it in Setup</Link> to use this check.</p>}
      </div>
      {course && shown && <AlignmentPanel pid={pid} />}
      <div className="rv-check rv-check--add">
        <button type="button" className="ui-btn" onClick={onAdd} aria-haspopup="dialog">Add a finding</button>
        <p>For a problem you saw yourself. It opens the same form as "Report a problem" in the text.</p>
      </div>

      <ConfirmDialog
        open={ask === 'full'} title="Check the whole book" confirmLabel="Check the whole book" busy={check.isPending}
        message="Every section with text is read once by the AI, on a call of its own. Then a second model reads the findings of each chapter, and they take the place of the open findings of the last check in that chapter. Your answers and the findings you reported stay."
        onClose={() => setAsk(null)} onConfirm={() => start('full')}
      />
      <ConfirmDialog
        open={ask === 'sweep'} title="Check what changed" confirmLabel="Changes and whole chapters" busy={check.isPending}
        message={<div className="ui-stack">
          <p>{plural(sweeps, 'chapter')} {sweeps === 1 ? 'has' : 'have'} not been read whole since {sweeps === 1 ? 'its' : 'their'} text changed, and no serious finding is open there. Reading {sweeps === 1 ? 'it' : 'them'} whole again also finds what a change broke elsewhere in the chapter.</p>
          <p>Each chapter takes {plural(callsPerChapter, 'model call')}, so {callsPerChapter * sweeps} in all.</p>
          <p>With "Only the changes", the check reads just the text that changed.</p>
        </div>}
        alternative={{ label: 'Only the changes', onClick: () => start('changed') }}
        onClose={() => setAsk(null)} onConfirm={() => start('sweep')}
      />
    </section>
  );
}
