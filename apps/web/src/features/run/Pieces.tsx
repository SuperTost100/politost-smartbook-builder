// The sections, exercises, files and steps of a job, one line each.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { JobPiece } from '@smartbuilder/domain';
import { errorText } from '../../lib/api';
import { readable } from '../../lib/readable';
import { useJobPieces } from '../../lib/queries';
import { findingsLine, pieceName, textLink } from './jobText';
import { Tx } from './parts';

/** `status`: what happens to the piece now. `children`: what the author can do with it, under its text. */
export function PieceRow({ pid, piece, status, detail, children }: { pid: string; piece: JobPiece; status?: boolean; detail?: ReactNode; children?: ReactNode }) {
  const { name, where } = pieceName(piece);
  const link = textLink(pid, piece);
  const findings = findingsLine(piece.findings);
  const line = [where, findings].filter(Boolean).join(' ');
  return (
    <li className="rn-piece">
      <div className="rn-piece__text">
        <strong className="ui-wrap"><Tx text={name} /></strong>
        {detail ?? (line && <span className="ui-wrap"><Tx text={line} /></span>)}
        {children}
      </div>
      {((status && piece.step) || (link && !children)) && (
        <div className="rn-piece__side">
          {status && piece.step && <span className="ui-badge rn-step">{piece.step}</span>}
          {link && !children && <Link className="rn-link" to={link} aria-label={`Open in the text, ${readable(name)}`}>Open in the text</Link>}
        </div>
      )}
    </li>
  );
}

const rows = (pid: string, items: JobPiece[]) => items.map((p) => <PieceRow key={p.id} pid={pid} piece={p} />);

/** The first ten of the pieces still to do or done, and "Show more" for the others, 25 at a time. */
export function PartList({ pid, runId, part, first }: { pid: string; runId: string; part: 'next' | 'done'; first: { total: number; items: JobPiece[] } }) {
  const [more, setMore] = useState(false);
  if (more) return <AllPieces pid={pid} runId={runId} part={part} first={first} />;
  return (
    <>
      <ul className="rn-pieces">{rows(pid, first.items)}</ul>
      {first.total > first.items.length && <button type="button" className="ui-btn rn-more" onClick={() => setMore(true)}>Show more</button>}
    </>
  );
}

/** How many pieces a part has, and which stand first with how many findings. */
const partMark = (total: number, items: JobPiece[]) => `${total} ${items.map((p) => `${p.id}:${p.findings.length}`).join()}`;

/** Mounted by the first "Show more", so nothing is downloaded before it. */
function AllPieces({ pid, runId, part, first }: { pid: string; runId: string; part: 'next' | 'done'; first: { total: number; items: JobPiece[] } }) {
  const q = useJobPieces(runId, part);
  const items = q.data?.pages.flatMap((p) => p.items) ?? first.items;
  // Without the event stream only the job view is asked again, so the list is read again when the view no longer matches it.
  // Once for each new view: when the events have already refreshed the list, the two match and nothing is downloaded.
  const view = partMark(first.total, first.items);
  const compared = useRef('');
  useEffect(() => {
    if (!q.data || q.isFetching || compared.current === view) return;
    compared.current = view;
    if (partMark(q.data.pages.at(-1)!.total, items.slice(0, first.items.length)) !== view) void q.refetch();
  }, [view, q.isFetching]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useRef<HTMLUListElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const hasButton = !q.data || q.hasNextPage;
  // The button that was pressed is gone: focus stays on "Show more", or on the list once everything is shown.
  useEffect(() => {
    const at = document.activeElement;
    if (!at || at === document.body) (button.current ?? list.current)?.focus({ preventScroll: true });
  }, [hasButton]);
  return (
    <>
      <ul className="rn-pieces" ref={list} tabIndex={-1}>{rows(pid, items)}</ul>
      {q.isError && <p className="rn-error" role="alert">{errorText(q.error)}</p>}
      {(hasButton || q.isError) && (
        <button ref={button} type="button" className="ui-btn rn-more" aria-disabled={q.isFetching} onClick={() => { if (!q.isFetching) void (q.data && !q.isError ? q.fetchNextPage() : q.refetch()); }}>
          {q.isFetching ? <><span className="ui-spinner" aria-hidden="true" />Loading</> : q.isError ? 'Try again' : 'Show more'}
        </button>
      )}
    </>
  );
}
