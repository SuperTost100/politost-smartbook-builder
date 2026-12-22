import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, apiUrl, errorText } from '../../lib/api';
import { qk, useLinks, useResources } from '../../lib/queries';
import { useBookId, useDocumentTitle } from '../../lib/hooks';
import { plural } from '../../lib/format';
import { ContentFlow } from '../../reader/ContentFlow';
import { formulaMap, prepareSnippet } from '../../reader/render';
import { LinkRow } from './LinkRow';
import { hasPages, useModelLabel, useRouteLabel, useSourceActions } from './data';
import { inBook, modelsPhrase, pageNumber, pageState, readingStarted, retryTime, textOrigin, unitOf } from './model';
import './sources.css';

/** One slide (or page) of a file: what the builder got from it, its image and text, and the links on it. */
export default function SlidePage() {
  const pid = useBookId();
  const { rid = '', n = '1' } = useParams();
  const navigate = useNavigate();
  const resources = useResources(pid);
  const links = useLinks(pid);
  const actions = useSourceActions(pid);
  const vision = useRouteLabel('vision');
  const r = resources.data?.find((x) => x.id === rid);
  const unit = r ? unitOf(r) : 'page';
  const Unit = unit === 'slide' ? 'Slide' : 'Page';
  const pages = useQuery({ queryKey: qk.pages(rid), queryFn: () => api('GET /api/resources/:rid/pages', { params: { rid } }), enabled: r?.status === 'ready' });
  const total = pages.data?.length ?? r?.pageCount ?? 0;
  // Known only once the pages are: until then the address is taken at its word.
  const missing = !!pages.data?.length && !(/^\d+$/.test(n) && Number(n) >= 1 && Number(n) <= total);
  const num = Math.max(1, Math.min(Number(n) || 1, Math.max(1, total)));
  const idx = num - 1;
  const light = missing ? undefined : pages.data?.[idx];
  const page = useQuery({ queryKey: qk.page(rid, idx), queryFn: () => api('GET /api/resources/:rid/pages/:idx', { params: { rid, idx } }), enabled: !!light });
  const readBy = useModelLabel(page.data?.transcriptModel);
  const [imgFailed, setImgFailed] = useState(false);
  useDocumentTitle(missing ? `${Unit} not found` : r ? `${Unit} ${num} · ${r.filename}` : 'Sources');
  useEffect(() => setImgFailed(false), [rid, idx]);

  // A page read from a link has no card of its own in Sources: it shows under the file whose slide links it.
  const back = `/books/${pid}/sources/${r?.fromLink && r.linkedFrom ? r.linkedFrom.resourceId : rid}`;
  const to = (k: number) => `/books/${pid}/sources/${rid}/${unit}s/${k}`;
  // Arrow keys move between slides when no field has the focus. An element made focusable with tabindex, such as a display
  // formula wide enough to scroll, uses the arrows to scroll itself.
  useEffect(() => {
    if (missing) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.altKey || e.ctrlKey || e.metaKey || /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || el.isContentEditable) return;
      if (el.closest?.('[tabindex]:not([tabindex="-1"])')) return;
      if (e.key === 'ArrowLeft' && num > 1) navigate(to(num - 1));
      if (e.key === 'ArrowRight' && num < total) navigate(to(num + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const fileLinks = useMemo(() => (links.data ?? []).filter((l) => l.resourceId === rid), [links.data, rid]);
  const here = fileLinks.filter((l) => l.page === idx);
  const children = new Map((resources.data ?? []).filter((x) => x.linkedFrom).map((x) => [x.id, x]));

  if (resources.isLoading) return <div className="ui-page so-slide"><div className="ui-skeleton so-skeleton" aria-label="Loading" /></div>;
  if (resources.error) return <div className="ui-page so-slide"><div className="ui-banner ui-banner--danger" role="alert">{errorText(resources.error)}</div></div>;
  if (!r) {
    return (
      <div className="ui-page so-slide">
        <div className="ui-empty"><p className="ui-empty__text">This file is no longer in the book.</p><Link className="ui-btn" to={`/books/${pid}/sources`}>Back to Sources</Link></div>
      </div>
    );
  }

  if (missing) {
    return (
      <div className="ui-page so-slide">
        <div className="ui-empty">
          <p className="ui-empty__text">There is no {unit} "{n}" in this file, which has {plural(total, unit)}.</p>
          <p className="ui-muted ui-wrap">{r.filename}</p>
          <div className="ui-row"><Link className="ui-btn" to={to(1)}>Open {unit} 1</Link><Link className="ui-btn" to={back}>Back to Sources</Link></div>
        </div>
      </div>
    );
  }

  const st = light ? pageState(light) : null;
  const p = page.data;
  const read = () => actions.readPages.mutate({ rid, pages: [idx] });
  const used = inBook(r);
  const readBtn = (label: string, primary = true) => (
    <div className="so-actions">
      <button type="button" className={`ui-btn${primary ? ' ui-btn--accent' : ''}`} disabled={actions.readPages.isPending || !used} onClick={read}>{label}</button>
      <span className="ui-muted">{used ? `Sends the image of ${unit} ${num} to ${modelsPhrase([vision]) || 'the vision model'}.` : 'The file is left out of the book, so nothing is sent.'}</span>
    </div>
  );
  let state: React.ReactNode = null;
  switch (st) {
    case 'read': state = (
      <>
        <span className="so-tag so-tag--success">Read</span>
        <p>The text comes from the {textOrigin(r)}, and the builder found nothing wrong with it.</p>
        {hasPages(r) && <><p>The check can miss a lost formula or a garbled word. If the text below has one, reading with AI takes the text from the {unit} image instead.</p>{readBtn(`Read this ${unit} with AI`, false)}</>}
      </>
    ); break;
    case 'garbled': state = <><span className="so-tag so-tag--danger">Text garbled</span><p>The PDF stores the letters of this {unit} wrongly, so the text below can't be used as it is. Reading with AI takes the text from the {unit} image instead.</p>{readBtn(`Read this ${unit} with AI`)}</>; break;
    case 'image': state = <><span className="so-tag so-tag--danger">Needs AI reading</span><p>The PDF has no text for this {unit}, as for an image, a table or a chart. Without AI reading the book can't use it.</p>{readBtn(`Read this ${unit} with AI`)}</>; break;
    case 'reading': state = <><span className="so-tag so-tag--info">Reading</span><p role="status">The builder is reading this {unit} with AI.</p><div className="so-bar" role="progressbar" aria-label={`Reading this ${unit}`} /></>; break;
    case 'failed': state = <><span className="so-tag so-tag--danger">Reading with AI failed</span><p><b>Why:</b> {light!.reading?.error}{light!.reading?.retryAt ? ` The builder retries by itself at ${retryTime(light!.reading.retryAt)}.` : ''}</p>{readBtn('Retry now')}</>; break;
    case 'ai': state = <><span className="so-tag so-tag--success">Read with AI</span><p>The text comes from the {unit} image{readBy ? `, read by ${readBy}` : ''}.{light!.quality !== 'good' ? ' The PDF text is not used.' : ''}</p>{readBtn(`Read this ${unit} again with AI`, false)}</>; break;
  }
  const transcript = p?.transcript ? prepareSnippet(p.transcript) : null;
  const rawLabel = light?.quality === 'garbled' ? 'Text from the PDF, garbled' : 'Text from the PDF';

  return (
    <div className="ui-page so-slide">
      <div className="so-slide__head">
        <div>
          <Link className="ui-btn ui-btn--link so-back" to={back}>‹ Back to Sources</Link>
          <h1 className="ui-screen-title">{Unit} {pageNumber(light?.label, num)} of {total || '…'}</h1>
          <p className="ui-muted ui-wrap">{r.filename}</p>
        </div>
        {total !== 1 && <nav className="so-slide__nav" aria-label={`Other ${unit}s`}>
          {num > 1 ? <Link className="ui-btn ui-btn--sm" to={to(num - 1)}>‹ {Unit} {num - 1}</Link> : <span className="ui-btn ui-btn--sm" aria-disabled="true">‹ {Unit} 1</span>}
          {num < total ? <Link className="ui-btn ui-btn--sm" to={to(num + 1)}>{Unit} {num + 1} ›</Link> : <span className="ui-btn ui-btn--sm" aria-disabled="true">{Unit} {total} ›</span>}
        </nav>}
      </div>

      {r.status !== 'ready' && <div className="ui-banner ui-banner--info" role="status">The builder is still reading this file. Its {unit}s appear when it has finished.</div>}
      {pages.isLoading && <div className="ui-skeleton so-skeleton" aria-label={`Loading ${unit} ${num}`} />}
      {pages.error && <div className="ui-banner ui-banner--danger" role="alert">{errorText(pages.error)}</div>}
      {state && <section className="so-slide__state ui-card" aria-label={`State of ${unit} ${num}`}>{state}</section>}

      {light && (
        <div className={`so-slide__cols${hasPages(r) ? '' : ' is-text'}`}>
          {hasPages(r) && <figure className="so-slide__image">
            <figcaption className="ui-meta">{Unit}</figcaption>
            {imgFailed
              ? <p className="ui-muted">The image of this {unit} could not be drawn.</p>
              : <img src={apiUrl('GET /api/resources/:rid/pages/:idx/image', { params: { rid, idx }, query: { scale: 1.5 } })} alt={`${Unit} ${num} of ${r.filename}`} onError={() => setImgFailed(true)} />}
          </figure>}
          <div className="so-slide__text">
            {page.isLoading && <div className="ui-skeleton" style={{ height: 160 }} />}
            {page.error && <div className="ui-banner ui-banner--danger" role="alert">{errorText(page.error)}</div>}
            {p && transcript && (
              <>
                <h2 className="ui-meta">Text the builder uses</h2>
                <div className="so-textbox so-transcript"><ContentFlow content={transcript.content} formulaIndex={formulaMap(transcript.formulas)} /></div>
                {p.text.trim() && (
                  <details className="so-fold">
                    <summary>{light.quality === 'garbled' ? 'Show the garbled PDF text' : 'Show the PDF text'}</summary>
                    <pre className="so-textbox so-raw">{p.text}</pre>
                  </details>
                )}
              </>
            )}
            {p && !transcript && st === 'garbled' && <><h2 className="ui-meta">{rawLabel}</h2><pre className="so-textbox so-raw">{p.text}</pre></>}
            {p && !transcript && st !== 'garbled' && (
              <>
                <h2 className="ui-meta">Text the builder uses</h2>
                {light.quality === 'good' && p.text.trim() ? <pre className="so-textbox">{p.text}</pre> : <div className="so-textbox"><p className="ui-muted">No text yet.</p></div>}
              </>
            )}
          </div>
        </div>
      )}

      {here.length > 0 && (
        <section className="so-sub so-slide__links ui-card" aria-label={`Links on ${unit} ${num}`}>
          <h2 className="so-sub__title">Links on this {unit} ({here.length})</h2>
          {!readingStarted(fileLinks) && <p className="ui-muted">Tick them here or in Sources. They are read from Sources.</p>}
          <ul className="so-links">
            {here.map((l) => <LinkRow key={l.id} link={l} child={l.childId ? children.get(l.childId) : undefined} unit={unit} started={readingStarted(fileLinks)} actions={actions} />)}
          </ul>
        </section>
      )}
    </div>
  );
}
