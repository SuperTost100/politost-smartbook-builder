import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, apiUrl, errorText } from '../../lib/api';
import { qk, useProjects } from '../../lib/queries';
import { jobCount, jobHold, jobTitle } from '../../lib/stage';
import { dayTime, plural, waited } from '../../lib/format';
import { useDocumentTitle } from '../../lib/hooks';
import { ConfirmDialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { Menu } from '../../components/Menu';
import { AiWorking, ProgressBar, WaitsForYou } from '../../components/Path';
import { useToast } from '../../components/Toast';
import { bookCounts, bookSummaryLine, groupBooks, shownPoints, type ListedBook } from './list';
import './projects.css';

export function ProjectsPage() {
  useDocumentTitle('Books');
  const { data, isLoading, error, refetch } = useProjects();
  const [params, setParams] = useSearchParams();
  const showArchived = params.get('archived') === '1';
  const [find, setFind] = useState('');
  const { you, work, nothing, archived, total } = useMemo(() => groupBooks(data ?? [], find), [data, find]);
  const allArchived = (data ?? []).filter((p) => p.archivedAt).length;
  const searching = !!find.trim();
  const found = you.length + work.length + nothing.length;
  // With every book archived, the count and the search speak of those.
  const [matches, books] = total || !allArchived ? [found, plural(total, 'book')] : [archived.length, plural(allArchived, 'archived book')];
  const ready = !isLoading && !error;

  // "See archived books" on another page leads here: the list is at the bottom, so bring it into view once it is drawn.
  const archivedRef = useRef<HTMLElement>(null);
  const linked = useRef(showArchived);
  useEffect(() => {
    if (!ready || !linked.current) return;
    linked.current = false;
    archivedRef.current?.scrollIntoView({ block: 'nearest' });
  }, [ready]);

  // A book that is archived, restored or deleted leaves its place, and the button that did it goes too: focus moves to the book beside it.
  const beside = useRef<HTMLElement | null>(null);
  const onLeave = (id: string) => {
    const titles = [...document.querySelectorAll<HTMLElement>('[id^="pj-"] > a')];
    const i = titles.findIndex((a) => a.parentElement!.id === `pj-${id}`);
    beside.current = titles[i + 1] ?? titles[i - 1] ?? heading.current;
  };
  const heading = useRef<HTMLHeadingElement>(null);
  const places = (data ?? []).map((p) => `${p.id}${p.archivedAt ? ' archived' : ''}`).sort().join();
  useEffect(() => {
    const at = document.activeElement;
    const to = beside.current;
    if (to && (!at || at === document.body)) (to.isConnected ? to : heading.current)?.focus();
    beside.current = null;
  }, [places]);

  return (
    <div className="ui-page">
      <div className="ui-page__head">
        <div>
          <h1 ref={heading} tabIndex={-1} className="ui-screen-title">Books</h1>
          {total > 0 && <p className="ui-lede">The books that need you come first, each with what is open and the next thing to do.</p>}
        </div>
        {(!ready || total > 0 || searching) && (
          <div className="ui-page__actions">
            <Link className="ui-btn ui-btn--accent" to="/new"><Icon name="plus" />New book</Link>
          </div>
        )}
      </div>

      {isLoading && <div className="ui-stack" aria-busy="true"><div className="ui-skeleton" style={{ height: 40, maxWidth: 320 }} /><div className="ui-skeleton" style={{ height: 180 }} /><div className="ui-skeleton" style={{ height: 180 }} /></div>}
      {error && (
        <div className="ui-banner ui-banner--danger" role="alert">
          <div className="ui-banner__body">
            <span className="ui-banner__title">Books did not load</span>
            <span>{errorText(error)}</span>
            <div className="ui-banner__actions"><button type="button" className="ui-btn ui-btn--sm" onClick={() => void refetch()}>Try again</button></div>
          </div>
        </div>
      )}

      {ready && total === 0 && !searching && (
        <div className="ui-empty">
          <p className="ui-empty__text">{allArchived ? 'All your books are archived. Show them below to restore one, or start a new book.' : 'A book starts from your course notes and past exams. Add your first one to begin.'}</p>
          <Link className="ui-btn ui-btn--accent" to="/new"><Icon name="plus" />New book</Link>
        </div>
      )}

      {ready && (total > 0 || allArchived > 0) && (
        <div className="pj-find">
          <input type="search" className="ui-input" placeholder="Find a book" aria-label="Find a book" value={find} onChange={(e) => setFind(e.target.value)} />
          <span className="ui-muted" role="status">{searching ? `${matches} of ${books}` : books}</span>
        </div>
      )}
      {ready && searching && found === 0 && (
        <p className="ui-muted">No book has “{find.trim()}” in its title or subject.{archived.length > 0 && ` ${plural(archived.length, 'archived book')} ${archived.length === 1 ? 'does' : 'do'}.`}</p>
      )}

      <Group title="Need you" books={you}>{(b) => <BookCard book={b} onLeave={onLeave} />}</Group>
      <Group title="AI working" books={work}>{(b) => <BookCard book={b} onLeave={onLeave} />}</Group>
      <Group title="Nothing open" books={nothing} rows>{(b) => <BookRow book={b} onLeave={onLeave} />}</Group>

      {ready && archived.length > 0 && (
        <section ref={archivedRef} className="pj-group">
          <button type="button" className="ui-btn ui-btn--link pj-archived" aria-expanded={showArchived} onClick={() => setParams(showArchived ? {} : { archived: '1' }, { replace: true })}>
            {showArchived ? 'Hide archived books' : `Show ${plural(archived.length, 'archived book')}`}
          </button>
          {showArchived && <ul className="pj-rows">{archived.map((b) => <li key={b.p.id}><BookRow book={b} onLeave={onLeave} /></li>)}</ul>}
        </section>
      )}
    </div>
  );
}

function Group({ title, books, rows, children }: { title: string; books: ListedBook[]; rows?: boolean; children: (b: ListedBook) => ReactNode }) {
  const id = useId();
  if (!books.length) return null;
  return (
    <section className="pj-group" aria-labelledby={id}>
      <h2 id={id} className="ui-panel-title">{title} ({books.length})</h2>
      <ul className={rows ? 'pj-rows' : 'pj-list'}>{books.map((b) => <li key={b.p.id}>{children(b)}</li>)}</ul>
    </section>
  );
}

/** A book with something open or a job at work: its state, where it stands, up to four open points and one next action. */
function BookCard({ book, onLeave }: { book: ListedBook; onLeave: (id: string) => void }) {
  const { p, path } = book;
  const { shown, more } = shownPoints(path.points);
  const job = path.job && `/books/${p.id}/run/${path.job.run.id}`;
  return (
    <article className={`pj-card${path.waits ? ' pj-card--waits' : ''}`} aria-labelledby={`pj-${p.id}`}>
      <StateLine book={book} />
      <div className="pj-body">
        <div className="pj-main">
          <h3 id={`pj-${p.id}`} className="pj-title"><Link to={`/books/${p.id}`}>{p.title}</Link></h3>
          <p className="pj-meta">{bookCounts(book)}</p>
          <p className="pj-step"><strong>{path.card.lead}</strong> {path.card.text}</p>
          {shown.length > 0 && (
            <ul className="pj-points" aria-label="Open points">
              {shown.map((o) => <li key={o.text}><Link to={o.action.to}>{o.text}</Link></li>)}
              {more > 0 && <li>{plural(more, 'more open point')}</li>}
            </ul>
          )}
        </div>
        <div className="pj-side">
          <Link className="ui-btn ui-btn--accent" to={path.next.to}>{path.next.label}</Link>
          {/* A book that stopped has one thing to do. Its title opens it, and More has its jobs. */}
          {!path.waits && job && path.next.to !== job && <Link className="ui-btn" to={job}>See the job</Link>}
          {!path.waits && <Link className="ui-btn" to={`/books/${p.id}`}>Open the book</Link>}
        </div>
      </div>
      <BookMore book={book} onLeave={onLeave} />
    </article>
  );
}

/** The top line of a card: since when the book waits, or how far its job is. A book without either has none. */
function StateLine({ book: { path } }: { book: ListedBook }) {
  if (path.waits) {
    return (
      <div className="pj-state">
        <WaitsForYou>{path.waits.approval ? 'Waits for your approval' : 'Waits for you'}</WaitsForYou>
        <strong>since {dayTime(path.waits.since)}, for {waited(path.waits.since)}</strong>
      </div>
    );
  }
  if (!path.job) return null;
  const { run } = path.job;
  const hold = jobHold(run);
  const count = jobCount(run);
  const g = run.progress;
  return (
    <div className="pj-state">
      {hold.tone === 'running' ? <AiWorking />
        : hold.tone === 'paused' ? <span className="ui-badge">{hold.text}</span>
          : <span className="ui-badge ui-badge--warning">{hold.text}</span>}
      <strong>{jobTitle(run)}{count && `: ${count}`}</strong>
      {g && g.total > 1 && <ProgressBar done={g.done} total={g.total} label={jobTitle(run)} />}
    </div>
  );
}

function BookRow({ book, onLeave }: { book: ListedBook; onLeave: (id: string) => void }) {
  const { p } = book;
  return (
    <article className="pj-row" aria-labelledby={`pj-${p.id}`}>
      <h3 id={`pj-${p.id}`} className="pj-row__title"><Link to={`/books/${p.id}`}>{p.title}</Link></h3>
      <p className="pj-meta">{bookSummaryLine(book)}</p>
      <div className="pj-row__actions">
        <Link className="ui-btn ui-btn--sm" to={`/books/${p.id}`} aria-label={`Open ${p.title}`}>Open</Link>
        <BookMore book={book} onLeave={onLeave} />
      </div>
    </article>
  );
}

/** What is needed rarely: setup, the exported file, earlier jobs, archive and, for an archived book, restore and delete. */
function BookMore({ book: { p }, onLeave }: { book: ListedBook; onLeave: (id: string) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const refresh = () => { onLeave(p.id); void qc.invalidateQueries({ queryKey: qk.projects }); };
  const onError = (e: unknown) => toast(errorText(e), { tone: 'danger' });
  const params = { id: p.id };
  const unarchive = useMutation({
    mutationFn: () => api('POST /api/projects/:id/unarchive', { params }),
    onSuccess: () => { toast('Book restored'); refresh(); }, onError,
  });
  const archive = useMutation({
    mutationFn: () => api('POST /api/projects/:id/archive', { params }),
    onSuccess: () => { toast('Book archived', { action: { label: 'Undo', onClick: () => unarchive.mutate() } }); refresh(); }, onError,
  });
  const remove = useMutation({
    mutationFn: () => api('DELETE /api/projects/:id', { params }),
    onSuccess: () => { toast('Book deleted'); setConfirmDelete(false); refresh(); }, onError,
  });
  const file = p.points?.lastExport;

  return (
    <div className="pj-more">
      <Menu label={`More for ${p.title}`} buttonClass="ui-btn ui-btn--ghost ui-btn--sm" button={<>More<Icon name="chevron-down" size={14} /></>}>
        {(close) => {
          const item = (label: string, run: () => void, danger = false) => (
            <button type="button" role="menuitem" className={`ui-menu__item${danger ? ' pj-danger' : ''}`} onClick={() => { close(); run(); }}>{label}</button>
          );
          return (
            <>
              {item('Setup', () => navigate(`/books/${p.id}/settings`))}
              {item('Jobs', () => navigate(`/books/${p.id}/run`))}
              {file && <a role="menuitem" className="ui-menu__item" href={apiUrl('GET /api/exports/:exportId/download', { params: { exportId: file.id } })} download onClick={close}>Download the last export</a>}
              <div className="ui-menu__sep" />
              {p.archivedAt ? <>{item('Restore', () => unarchive.mutate())}{item('Delete', () => setConfirmDelete(true), true)}</> : item('Archive', () => archive.mutate())}
            </>
          );
        }}
      </Menu>
      <ConfirmDialog
        open={confirmDelete}
        title="Delete this book"
        message={<>This removes <strong className="ui-wrap">{p.title}</strong>, its sources, drafts and exports from this computer. It cannot be undone.</>}
        confirmLabel="Delete book"
        danger
        busy={remove.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}
