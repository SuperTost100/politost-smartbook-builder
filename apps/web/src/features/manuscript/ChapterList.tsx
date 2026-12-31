import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import type { ChapterEntry, SectionEntry } from '@smartbuilder/domain';
import { AiWorking, Fold, InQueue } from '../../components/Path';
import { plural } from '../../lib/format';
import { useMediaQuery } from '../../lib/hooks';
import './chapter-list.css';

interface Props { pid: string; chapters: ChapterEntry[]; currentId: string | undefined }

type Marks = Partial<Pick<SectionEntry, 'proposal' | 'openIssues' | 'job' | 'changes'>>;

/** What the marks of several sections add up to, for the row of a chapter whose sections are not listed. */
export function chapterMarks(c: ChapterEntry): Marks & { written: boolean } {
  const all: Marks[] = [...(c.intro ? [c.intro] : []), ...c.sections];
  const jobs = new Set(all.map((m) => m.job));
  return {
    job: jobs.has('now') ? 'now' : jobs.has('queued') ? 'queued' : undefined,
    proposal: all.some((m) => m.proposal),
    openIssues: all.reduce((n, m) => n + (m.openIssues ?? 0), 0),
    changes: all.reduce((n, m) => n + (m.changes ?? 0), 0),
    written: c.hasIntro || c.sections.some((s) => s.drafted),
  };
}

function Badges({ m, written }: { m: Marks; written: boolean }) {
  const job = m.job === 'now' ? <AiWorking /> : m.job === 'queued' ? <InQueue /> : null;
  if (!job && !m.proposal && !m.openIssues && !m.changes && written) return null;
  return (
    <span className="cl-badges">
      {job}
      {!job && !written && <span className="ui-badge">not written</span>}
      {m.proposal && <span className="ui-badge ui-badge--warning">Rewrite waits</span>}
      {!!m.openIssues && <span className="ui-badge ui-badge--danger">{plural(m.openIssues, 'finding')}</span>}
      {!!m.changes && <span className="ui-badge ui-badge--info">{plural(m.changes, 'change')}</span>}
    </span>
  );
}

/** Every chapter, and the sections of the one that is open. On a phone it is one line that opens. */
export function ChapterList({ pid, chapters, currentId }: Props) {
  const narrow = useMediaQuery('(max-width: 860px)');
  const chapter = chapters.find((c) => c.chapterId === currentId || c.sections.some((s) => s.sectionId === currentId));
  const at = chapter?.sections.findIndex((s) => s.sectionId === currentId) ?? -1;
  if (!narrow) {
    return (
      <div className="cl-card">
        <h2 className="ui-meta cl-title">Chapters</h2>
        <List pid={pid} chapters={chapters} currentId={currentId} />
      </div>
    );
  }
  const here = !chapter ? 'No section open' : at < 0 ? `Chapter ${chapter.number}, introduction` : `Chapter ${chapter.number}, section ${chapter.number}.${at + 1}`;
  // The key closes the line again when another section opens.
  return <Fold key={currentId} title={here} meta="Change section" level={2}><List pid={pid} chapters={chapters} currentId={currentId} /></Fold>;
}

/** Up, Down, Home and End move between the rows. */
function List({ pid, chapters, currentId }: Props) {
  const root = useRef<HTMLElement>(null);
  // The open section can be far down a long list, which scrolls on its own beside the text. The page itself does not move.
  useEffect(() => {
    const nav = root.current;
    const row = nav?.querySelector<HTMLElement>('.cl-section[aria-current="page"]');
    if (!nav || !row || nav.scrollHeight <= nav.clientHeight) return;
    const top = row.getBoundingClientRect().top - nav.getBoundingClientRect().top;
    if (top < 0 || top + row.offsetHeight > nav.clientHeight) nav.scrollTop += top - nav.clientHeight / 3;
  }, [currentId, chapters.length]);

  const onKey = (e: React.KeyboardEvent) => {
    const rows = [...(root.current?.querySelectorAll<HTMLElement>('a') ?? [])];
    const i = rows.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: rows.length - 1 }[e.key];
    if (i < 0 || to === undefined) return;
    e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, to))].focus();
  };

  const link = (id: string) => ({ to: `/books/${pid}/manuscript/${id}`, 'aria-current': currentId === id ? 'page' as const : undefined });
  return (
    <nav ref={root} className="cl-nav" aria-label="Chapters and sections" onKeyDown={onKey}>
      <ul>
        {chapters.map((c) => {
          const open = c.chapterId === currentId || c.sections.some((s) => s.sectionId === currentId);
          const m = chapterMarks(c);
          const first = c.hasIntro ? c.chapterId : c.sections[0]?.sectionId ?? c.chapterId;
          return (
            <li key={c.chapterId} className="cl-item">
              <Link className="cl-chapter" to={`/books/${pid}/manuscript/${first}`} aria-current={open ? 'true' : undefined}>
                <span className="cl-num">{c.number}</span>
                <span className="cl-name">{c.title}</span>
                {!open && <Badges m={m} written={m.written} />}
              </Link>
              {open && (
                <ul>
                  {(c.hasIntro || c.intro) && (
                    <li><Link className="cl-section" {...link(c.chapterId)}><span className="cl-num" aria-hidden="true" /><span className="cl-name">Introduction</span><Badges m={c.intro ?? {}} written={c.hasIntro} /></Link></li>
                  )}
                  {c.sections.map((s, i) => (
                    <li key={s.sectionId}>
                      <Link className="cl-section" {...link(s.sectionId)}>
                        <span className="cl-num">{c.number}.{i + 1}</span>
                        <span className="cl-name">{s.title}</span>
                        <Badges m={s} written={s.drafted} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
