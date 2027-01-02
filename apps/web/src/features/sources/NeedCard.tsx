import { useRef, type MouseEvent } from 'react';
import { Fold, useOpenFor } from '../../components/Path';
import { ExamSplit } from './ExamSplit';
import { FailedFile, FileDetail, type DetailProps } from './FileDetail';
import { focusAfter, ROLES, useLeaveOut, useReading } from './data';
import { count, failedReasons, inBook, isExtracting, leftToSettle, listAnd, nextRetry, retryTime, unitOf, unreadOf, unreadSentences } from './model';

/**
 * One file that needs the author: what is wrong in plain words, what can be done about it, and the file itself, loaded only
 * when opened. It stays in the list for the visit once settled, so nothing jumps away under the pointer.
 */
export function NeedCard({ context, openFor, onShut, visionModel, onBetterCopy, ...p }: DetailProps & {
  /** Where the file comes from, for a page read from a link. */
  context: string | null;
  /** Set while the address names this file: the file opens. `onShut` says the author closed it. */
  openFor: string | null; onShut: () => void;
  visionModel: string; onBetterCopy: () => void;
}) {
  const { pid, row, mapRun, onDelete } = p;
  const { r, s } = row;
  const [open, setOpen] = useOpenFor(openFor);
  const reading = useReading(pid);
  const leaveOut = useLeaveOut(pid);
  const unit = unitOf(r);
  const unread = unreadOf(s);
  const failed = s.failed.map((x) => x.idx);
  const out = leftToSettle(s);
  const retry = nextRetry(s);
  const sends = (n: number) => <p className="ui-muted">Sends the image{n === 1 ? '' : 's'} of {count(n, unit)} to {visionModel}.</p>;
  const name = useRef<HTMLHeadingElement>(null);
  const then = (e: MouseEvent<HTMLButtonElement>) => ({ onSuccess: focusAfter(e.currentTarget, name.current) });
  const read = (e: MouseEvent<HTMLButtonElement>, idx: number[]) => reading.mutate({ pages: [{ rid: r.id, idx }], linksOf: [] }, then(e));
  // After the last group of pages it leaves out. What it does is said by the toast, which also takes it back.
  const leave = (
    <button type="button" className="ui-btn ui-btn--sm" disabled={leaveOut.isPending} onClick={(e) => leaveOut.mutate({ rid: r.id, pages: out, out: true, unit }, then(e))}>Leave {out.length === 1 ? `this ${unit}` : `these ${out.length} ${unit}s`} out</button>
  );
  const what = listAnd([s.pages ? count(s.pages, unit) : '', s.links.total ? count(s.links.total, 'link') : '']);
  const role = ROLES.find((x) => x.value === r.role)?.label;
  // Left out of the book while it was listed here: nothing of it is sent, so nothing is offered.
  const used = inBook(r);
  const settled = used && !s.needsYou && !isExtracting(r) && !s.reading && !s.links.reading;
  return (
    <li className="so-file so-need" id={`file-${r.id}`}>
      <h3 ref={name} tabIndex={-1} className="so-need__name"><span className="ui-wrap">{r.filename}</span> <span className="ui-muted so-need__meta">{context ?? [role, s.pages ? count(s.pages, unit) : ''].filter(Boolean).join(', ')}</span></h3>

      {r.status === 'failed' && (
        <>
          <FailedFile r={r} />
          <div className="so-actions"><button type="button" className="ui-btn ui-btn--sm" onClick={() => onDelete(r)}>Delete the file</button></div>
        </>
      )}

      {used && unread.length > 0 && (
        <>
          <p>{unreadSentences(row).join(' ')}</p>
          <div className="so-actions">
            <button type="button" className="ui-btn ui-btn--sm" disabled={reading.isPending} onClick={(e) => read(e, unread)}>Read {count(unread.length, unit)} with AI</button>
            {!failed.length && leave}
          </div>
          {sends(unread.length)}
        </>
      )}

      {used && failed.length > 0 && (
        <>
          <p><b>The AI could not read {count(failed.length, unit)}.</b> {failedReasons(s, unit).join(' ')}{retry ? ` The builder retries by itself at ${retryTime(retry)}.` : ''}</p>
          <div className="so-actions">
            <button type="button" className="ui-btn ui-btn--sm" disabled={reading.isPending} onClick={(e) => read(e, failed)}>Read {failed.length === 1 ? `the ${unit}` : `the ${failed.length} ${unit}s`} again</button>
            <button type="button" className="ui-btn ui-btn--sm" onClick={onBetterCopy}>Add a better copy</button>
            {leave}
          </div>
          {sends(failed.length)}
        </>
      )}

      {used && s.links.toOpen > 0 && (
        <>
          <p>{count(s.links.toOpen, 'ticked link is', 'ticked links are')} not opened yet.</p>
          <div className="so-actions">
            <button type="button" className="ui-btn ui-btn--sm" disabled={reading.isPending} onClick={(e) => reading.mutate({ pages: [], linksOf: [r.id] }, then(e))}>Open {count(s.links.toOpen, 'link')}</button>
            <span className="ui-muted">An address that is garbled in the PDF is read from its {unit} image, which goes to {visionModel}.</span>
          </div>
        </>
      )}
      {used && (s.links.choice > 0 || s.links.failed > 0) && (
        <>
          <p>{listAnd([
            s.links.choice ? `${count(s.links.choice, 'document waits', 'documents wait')} for your choice` : '',
            s.links.failed ? `${count(s.links.failed, 'link')} could not be read` : '',
          ])}. Open the file to choose what to do.</p>
          {!open && <div className="so-actions"><button type="button" className="ui-btn ui-btn--sm" onClick={() => setOpen(true)}>Open the links</button></div>}
        </>
      )}

      <ExamSplit r={r} pid={pid} mapRun={mapRun} />
      {s.reading > 0 && <p className="so-status" role="status"><span className="ui-spinner" />Reading {count(s.reading, unit)} with AI.</p>}
      {s.links.reading > 0 && <p className="so-status" role="status"><span className="ui-spinner" />Opening {count(s.links.reading, 'link')}.</p>}
      {!used && <p className="ui-muted">Left out of the book. Nothing of this file is sent.</p>}
      {settled && <p className="ui-muted">{s.leftOut.length ? `${count(s.leftOut.length, unit)} left out. Nothing else to do.` : 'Nothing left to do for this file.'}</p>}

      <Fold title={what ? `See the ${what}` : 'Open the file'} level={4} open={open} onToggle={(on) => { setOpen(on); if (!on) onShut(); }}>
        <FileDetail {...p} inCard />
      </Fold>
    </li>
  );
}
