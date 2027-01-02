import { Suspense, useEffect, useRef } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom';
import { Icon, Logo } from '../../components/Icon';
import { Menu } from '../../components/Menu';
import { isNotFound } from '../../lib/api';
import { useServiceEvents } from '../../lib/events';
import { useProject, useProjects } from '../../lib/queries';
import { useDocumentTitle } from '../../lib/hooks';
import { jobLine } from '../../lib/stage';
import { useTheme } from '../../lib/theme';
import { BookPathNav, PageLoading, useBookSummary } from './BookPath';
import './shell.css';

export function Shell() {
  const match = useMatch('/books/:id/*');
  const asked = match?.params.id;
  const stream = useServiceEvents(asked);
  // A book that does not exist (a deleted book, a mistyped address) gets one message for every step, with the way back.
  const missing = isNotFound(useProject(asked).error);
  const bookId = missing ? undefined : asked;
  const summary = useBookSummary(bookId);

  return (
    <>
      <a className="sh-skip" href="#main">Skip to content</a>
      <TopBar bookId={bookId} stream={stream} />
      {bookId && <BookPathNav bookId={bookId} summary={summary} />}
      <main id="main" className="sh-main" tabIndex={-1}>
        {/* The code of a page loads on its first visit. The bar and the steps stay meanwhile. */}
        {missing ? <BookNotFound /> : <Suspense fallback={<PageLoading />}><Outlet /></Suspense>}
      </main>
    </>
  );
}

function BookNotFound() {
  useDocumentTitle('Book not found');
  return (
    <div className="ui-page">
      <section className="ui-card ui-card--pad ui-stack">
        <h1 className="ui-screen-title">This book can't be found</h1>
        <p>The link may be old, or the book was deleted. Loading the page again will not bring it back.</p>
        <div className="ui-row">
          <Link className="ui-btn ui-btn--accent" to="/">Back to the books</Link>
          <Link className="ui-btn" to="/?archived=1">See archived books</Link>
        </div>
      </section>
    </div>
  );
}

function TopBar({ bookId, stream }: { bookId?: string; stream: string }) {
  const [theme, toggleTheme] = useTheme();
  const { pathname } = useLocation();
  const summary = useBookSummary(bookId);
  const projects = useProjects();
  // Without the book's answer its name never comes: the switcher says so instead of loading for ever.
  const unloaded = useProject(bookId).isError;
  const navigate = useNavigate();
  // A job that stopped has its own line under the steps, with the way on.
  const run = summary?.activeRun;
  const job = run && summary?.points?.gate?.runId === run.id ? null : jobLine(run);
  const bar = useRef<HTMLElement>(null);
  // Sticky panes elsewhere position themselves under the bar. The path is part of the page and scrolls away with it.
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty('--bar-h', `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <header className="sh-bar" ref={bar}>
      <Link to="/" className="sh-brand" aria-label="PoliTost Smart Builder, all books">
        <Logo size={28} />
        <span className="sh-brand__word">Smart Builder</span>
      </Link>
      {pathname !== '/' && <Link to="/" className="sh-all">All books</Link>}

      {bookId && (
        <Menu
          label={`Switch book. Open now: ${summary?.title ?? (unloaded ? 'not loaded' : 'loading')}`}
          buttonClass="sh-switch" rootClass="sh-menu"
          button={<><span className="sh-switch__title">{summary?.title ?? (unloaded ? 'Book not loaded' : 'Loading…')}</span><Icon name="chevron-down" size={14} /></>}
        >
          {(close) => {
            const item = (to: string, label: string) => (
              <button type="button" role="menuitem" className="ui-menu__item" onClick={() => { close(); navigate(to); }}>{label}</button>
            );
            return (
              <>
                {(projects.data ?? []).filter((p) => !p.archivedAt).map((p) => (
                  <button key={p.id} type="button" role="menuitem" className="ui-menu__item" aria-current={p.id === bookId} onClick={() => { close(); navigate(`/books/${p.id}`); }}>
                    <span className="ui-wrap">{p.title}</span>
                  </button>
                ))}
                <div className="ui-menu__sep" />
                {item(`/books/${bookId}/run`, 'Jobs of this book')}
                {item('/', 'All books')}
                {item('/new', 'New book')}
              </>
            );
          }}
        </Menu>
      )}

      <div className="sh-right">
        {stream === 'reconnecting' && <span className="sh-offline" role="status">Reconnecting…</span>}
        <span className="sh-jobslot" aria-live="polite">
          {bookId && job && (
            <Link to={`/books/${bookId}/run/${summary!.activeRun!.id}`} className={`sh-job sh-job--${job.tone}`}>
              <span className="sh-job__dot" aria-hidden="true" />
              <span className="sh-job__title">{job.title}{job.count && ', '}</span>
              {job.count && <span className="sh-job__count">{job.count}</span>}
              {job.hold && <span className="sh-job__hold">, {job.hold}</span>}
            </Link>
          )}
        </span>
        <NavLink to="/connections" className="ui-btn ui-btn--sm sh-conn" aria-label="Connections">
          <Icon name="plug" /><span className="sh-conn__label">Connections</span>
        </NavLink>
        <button type="button" className="ui-btn ui-btn--sm ui-btn--icon" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        </button>
      </div>
    </header>
  );
}
