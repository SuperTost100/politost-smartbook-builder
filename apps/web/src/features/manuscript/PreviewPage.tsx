import { useEffect, useMemo } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { preprocessContent } from '@politost/content-core';
import { api, describeError, errorText, isNotFound } from '../../lib/api';
import { qk, useContents } from '../../lib/queries';
import { resolveAssetFrom } from '../../lib/assets';
import { useBookId, useDocumentTitle } from '../../lib/hooks';
import { Icon } from '../../components/Icon';
import { ContentFlow } from '../../reader/ContentFlow';
import { parseCompiledChapter } from '../../reader/render';
import './manuscript.css';

/** Whole chapter as the reader shows it: serif prose, numbered formulas, figures from the compiled assets. */
export default function PreviewPage() {
  const pid = useBookId();
  const { chapterId } = useParams();
  const navigate = useNavigate();
  const { hash, state } = useLocation();
  const contents = useContents(pid);
  const chapters = contents.data?.chapters ?? [];
  const idx = chapters.findIndex((c) => c.chapterId === chapterId);
  const chapter = chapters[idx];

  const q = useQuery({ queryKey: qk.preview(pid, chapterId ?? ''), queryFn: () => api('GET /api/projects/:id/chapters/:chapterId/preview', { params: { id: pid, chapterId: chapterId! } }), enabled: !!chapterId });
  const missing = isNotFound(q.error);
  useDocumentTitle(chapter ? `Preview: ${chapter.title}` : missing ? 'Chapter not found' : 'Reader preview');
  const parsed = useMemo(() => (q.data ? parseCompiledChapter(q.data.markdown, q.data.number) : null), [q.data]);
  const assets = q.data?.assets;

  // A section link in the text is a button carrying "chapter/<number>#p<n>". Same chapter: scroll to it. Another chapter: open it at that section.
  const onRefClick = (e: React.MouseEvent) => {
    const ref = (e.target as HTMLElement).closest<HTMLElement>('[data-ref]')?.dataset.ref;
    const m = ref ? /^chapter\/(\d+)#(p\d+)$/.exec(ref) : null;
    const target = m ? chapters.find((c) => c.number === Number(m[1])) : undefined;
    if (!m || !target) return;
    if (target.chapterId === chapterId) document.getElementById(m[2])?.scrollIntoView();
    else navigate(`/books/${pid}/preview/${target.chapterId}#${m[2]}`);
  };
  // Opening a chapter at a section: the text is there only once it has loaded.
  useEffect(() => { if (parsed && hash) document.getElementById(hash.slice(1))?.scrollIntoView(); }, [parsed, hash]);

  // Back to the section the preview was opened from, while this chapter is the one shown; otherwise the chapter's first section.
  // The chapters must have loaded to tell which: until then the button waits. Without them (a failed load) it trusts the origin.
  const from = (state as { from?: unknown } | null)?.from;
  const origin = typeof from === 'string' ? from : undefined;
  const back = contents.isPending ? null
    : chapter ? (origin && (origin === chapter.chapterId || chapter.sections.some((s) => s.sectionId === origin)) ? origin : chapter.sections[0]?.sectionId)
      : origin;
  // An unknown chapter (idx -1) has no neighbours: chapters[0] is not the one after it.
  const prev = chapter ? chapters[idx - 1] : undefined;
  const next = chapter ? chapters[idx + 1] : undefined;

  return (
    <div className="ui-page ui-page--wide">
      <div className="ui-page__head">
        <div>
          <div className="ui-meta">Reader preview</div>
        </div>
        <div className="ui-page__actions">
          {missing ? null : back === null
            ? <button type="button" className="ui-btn" disabled><Icon name="edit" />Back to editing</button>
            : <Link className="ui-btn" to={`/books/${pid}/manuscript/${back ?? ''}`}><Icon name="edit" />Back to editing</Link>}
        </div>
      </div>

      {q.isLoading && <div className="ui-skeleton" style={{ height: 300, width: '100%', maxWidth: 'calc(var(--reading-width) + 2 * var(--space-12))', margin: '0 auto' }} />}
      {/* A chapter that is not in the outline does not come back with a reload, so the page offers the ways out instead. */}
      {missing && (
        <div className="ui-empty">
          <p className="ui-empty__text">{describeError(q.error).message}</p>
          <div className="ui-row"><Link className="ui-btn" to={`/books/${pid}/manuscript/${origin ?? ''}`}>Back to editing</Link><Link className="ui-btn" to="/">All books</Link></div>
        </div>
      )}
      {q.error && !missing && <div className="ui-banner ui-banner--danger" role="alert">{errorText(q.error)}</div>}

      {parsed && (
        <article className="reader-preview" aria-label="Chapter as in the reader">
          <header className="sb-chhead">
            <span className="sb-eyebrow">Capitolo {q.data!.number}</span>
            <h1>{chapter?.title}</h1>
          </header>
          {parsed.chapter.paragraphs.length === 0 && <p className="ui-muted">This chapter has no compiled text yet.</p>}
          {parsed.chapter.paragraphs.map((para, i) => (
            <section key={para.id} id={para.id} className="paragraph-section">
              <h2 className="sb-phead"><span className="sb-phead-num">{`${q.data!.number}.${i + 1}`}</span><span>{para.title}</span></h2>
              <div className="paragraph-body">
                <ContentFlow content={preprocessContent(para.content)} formulaIndex={parsed.index} resolveAsset={(src) => resolveAssetFrom(assets, src)} onRefClick={onRefClick} />
              </div>
            </section>
          ))}
        </article>
      )}

      <nav className="ui-row" style={{ justifyContent: 'space-between', maxWidth: 'calc(var(--reading-width) + 2 * var(--space-12))', width: '100%', margin: '0 auto' }} aria-label="Chapters">
        {prev ? <button type="button" className="ui-btn" onClick={() => navigate(`/books/${pid}/preview/${prev.chapterId}`)}>← Cap. {prev.number}</button> : <span />}
        {next ? <button type="button" className="ui-btn" onClick={() => navigate(`/books/${pid}/preview/${next.chapterId}`)}>Cap. {next.number} →</button> : <span />}
      </nav>
    </div>
  );
}
