import { useLayoutEffect, useRef } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { STEPS, STEP_LABEL, type ProjectSummary } from '@smartbuilder/domain';
import { WaitsForYou } from '../../components/Path';
import { useProject, useProjects } from '../../lib/queries';
import { STEP_SCREEN, bookPath, stepOfPath } from '../../lib/stage';

/** The book's summary, from the books list while its own answer is on the way. */
export function useBookSummary(bookId: string | undefined): ProjectSummary | undefined {
  const project = useProject(bookId);
  const projects = useProjects();
  return project.data ?? projects.data?.find((p) => p.id === bookId);
}

/** The height of a book's line when it was last on screen, kept in this browser with the width of the window it was measured at. A book that stopped has a taller one. */
const lineKey = (bookId: string) => `smartbuilder.path-line.${bookId}`;
function lastLineHeight(bookId: string): number | undefined {
  try {
    const [width, height] = (localStorage.getItem(lineKey(bookId)) ?? '').split(' ').map(Number);
    return width === window.innerWidth && height ? height : undefined;
  } catch { return undefined; /* storage unavailable */ }
}

/**
 * The six steps and the line that says where the book stands. The tile of the open screen is filled, the step where the book
 * stands has a ring. Without a summary yet it draws the steps and an empty line as tall as this book's was last time, so the page below stays put.
 */
export function BookPathNav({ bookId, summary }: { bookId: string; summary: ProjectSummary | undefined }) {
  const { pathname } = useLocation();
  const open = stepOfPath(pathname);
  const path = summary && bookPath(summary);
  const connect = summary?.points?.gate?.connect;
  const line = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!path || !line.current) return;
    try { localStorage.setItem(lineKey(bookId), `${window.innerWidth} ${line.current.offsetHeight}`); } catch { /* storage unavailable */ }
  }, [bookId, path?.line.text, connect]);

  return (
    <div className="sh-path">
      <nav aria-label="Steps of the book">
        <ol className="sh-steps">
          {STEPS.map((id, i) => {
            const step = path?.steps[i];
            return (
              <li key={id}>
                <Link
                  to={`/books/${bookId}/${STEP_SCREEN[id]}`}
                  className={`sh-step${step?.done ? ' is-done' : ''}${step?.current ? ' is-current' : ''}${open === id ? ' is-open' : ''}`}
                  aria-current={open === id ? 'page' : undefined}
                >
                  <span className="sh-step__no" aria-hidden="true">{i + 1}</span>
                  <span className="sh-step__label">{STEP_LABEL[id]}</span>
                  <span className="sh-step__text">
                    <span className="ui-sr">. </span>{step?.text ?? ''}{step?.current && <span className="ui-sr">. The book is at this step.</span>}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </nav>
      {!path ? <div className="sh-line" aria-busy="true" style={{ height: lastLineHeight(bookId) }}><span className="ui-skeleton sh-line__wait" /></div>
        : path.waits ? (
          <div ref={line} className="sh-line sh-line--waits">
            <WaitsForYou />
            <p><strong>{path.line.lead}</strong> {path.line.text}{connect && <> <ToConnections action={connect} /></>}</p>
            <Link className="ui-btn ui-btn--sm" to={path.waits.action.to}>{path.waits.approval ? 'Go to the approval' : 'See the job'}</Link>
          </div>
        ) : <div ref={line} className="sh-line"><p><strong>{path.line.lead}</strong> {path.line.text}</p></div>}
    </div>
  );
}

/** What to do about a program that is missing or signed out, with the way to Connections. A sign-in text does not name that screen. */
function ToConnections({ action }: { action: string }) {
  const [before, after] = action.split('Connections');
  const link = <Link to="/connections">{after === undefined ? 'Open Connections' : 'Connections'}</Link>;
  return <>{before}{after === undefined && ' '}{link}{after}</>;
}

export function PageLoading() {
  return <div className="ui-page" aria-busy="true"><div className="ui-skeleton" style={{ height: 28, width: 240 }} /><div className="ui-skeleton" style={{ height: 160 }} /></div>;
}

/** /books/:id opens the step where the book stands, and the text of a book whose six steps are done. */
export function BookStart({ bookId }: { bookId: string }) {
  const summary = useBookSummary(bookId);
  const { isError } = useProject(bookId);
  if (!summary && !isError) return <PageLoading />;
  const at = summary ? bookPath(summary).at : 'sources';
  return <Navigate to={`/books/${bookId}/${STEP_SCREEN[at ?? 'write']}`} replace />;
}
