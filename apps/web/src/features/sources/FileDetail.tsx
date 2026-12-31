import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { PageLight, Resource, ResourceLink, ResourceRole, RunSummary } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { qk, useLinks } from '../../lib/queries';
import { bytes } from '../../lib/format';
import { Icon } from '../../components/Icon';
import { ExamSplit } from './ExamSplit';
import { LinkRow } from './LinkRow';
import { ROLES, hasPages, type SourceActions, useLeaveOut, useReading, useRouteLabel } from './data';
import { count, hasText, inBook, inBrackets, isRead, modelsPhrase, pageState, readingStarted, retryTime, unitOf, waitsToOpen, type PageState, type Row } from './model';

const KIND: Record<Resource['kind'], string> = { pdf: 'PDF', docx: 'Word', pptx: 'PowerPoint', md: 'Markdown', url: 'Web page' };
type CellState = PageState | 'left';
const STATE_LABEL: Record<CellState, string> = { read: 'read', ai: 'read with AI', garbled: 'text garbled', image: 'needs AI reading', reading: 'reading with AI', failed: 'reading with AI failed', left: 'left out' };
const LEGEND: Record<Exclude<CellState, 'ai'>, string> = { read: 'Read', garbled: 'Text garbled', image: 'Image, needs AI reading', reading: 'Reading with AI', failed: 'Reading with AI failed', left: 'Left out' };

export interface DetailProps {
  pid: string; row: Row; linked: Map<string, Resource>; mapRun: RunSummary | null; actions: SourceActions;
  onDelete: (r: Resource) => void;
}

/**
 * Everything about one file, loaded only when the author opens it: its role, its pages, its links and its index. `inCard`:
 * the card around it already says what is wrong with the file, so the error and the split warning are not repeated.
 */
export function FileDetail({ pid, row, linked, mapRun, actions, onDelete, inCard = false }: DetailProps & { inCard?: boolean }) {
  const { r, s } = row;
  const meta = [KIND[r.kind], r.status === 'ready' && r.pageCount ? count(r.pageCount, unitOf(r)) : '', bytes(r.size)].filter(Boolean).join(', ');
  const pages = useQuery({ queryKey: qk.pages(r.id), queryFn: () => api('GET /api/resources/:rid/pages', { params: { rid: r.id } }), enabled: hasPages(r) });
  return (
    <div className="so-detail">
      <div className="so-detail__head">
        <span className="ui-muted">{meta}{!r.included && ', left out of the book'}</span>
        <div className="so-detail__controls">
          <label className="so-inline">Role
            <select className="ui-select ui-select--sm" aria-label={`Role of ${r.filename}`} value={r.role} onChange={(e) => actions.patchResource.mutate({ rid: r.id, role: e.target.value as ResourceRole })}>
              {ROLES.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
            </select>
          </label>
          <label className="ui-check"><input type="checkbox" checked={r.included} onChange={(e) => actions.patchResource.mutate({ rid: r.id, included: e.target.checked })} />Include</label>
          <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon" aria-label={`Delete ${r.filename}`} onClick={() => onDelete(r)}><Icon name="trash" /></button>
        </div>
      </div>

      {(r.status === 'queued' || r.status === 'extracting') && (
        <p className="so-status" role="status"><span className="ui-spinner" />Reading the text on this computer. Nothing is sent anywhere.</p>
      )}
      {!inCard && r.status === 'failed' && <FailedFile r={r} />}
      {!inCard && <ExamSplit r={r} pid={pid} mapRun={mapRun} />}

      {pages.isLoading && <div className="ui-skeleton so-skeleton" aria-label="Loading the pages" />}
      {pages.error && <div className="ui-banner ui-banner--danger" role="alert">The pages could not be loaded. {errorText(pages.error)}</div>}
      {pages.data && pages.data.length > 0 && <PagesSection pid={pid} row={row} pages={pages.data} actions={actions} />}
      {s.links.total > 0 && <LinksSection pid={pid} r={r} linked={linked} actions={actions} inCard={inCard} />}
      {r.status === 'ready' && !r.slides && <FileIndex pid={pid} r={r} />}
    </div>
  );
}

export function FailedFile({ r }: { r: Resource }) {
  return (
    <div className="ui-banner ui-banner--danger" role="alert">
      <Icon name="alert" /><div><b>This file could not be read.</b> {r.error ?? ''} Delete it, then add the file again. A Word or PowerPoint file can go in as PDF instead.</div>
    </div>
  );
}

function PagesSection({ pid, row: { r, s }, pages, actions }: { pid: string; row: Row; pages: PageLight[]; actions: SourceActions }) {
  const reading = useReading(pid);
  const leaveOut = useLeaveOut(pid);
  const unit = unitOf(r);
  const Unit = unit === 'slide' ? 'Slide' : 'Page';
  const left = new Set(s.leftOut);
  const states: CellState[] = pages.map((p) => (left.has(p.idx) ? 'left' : pageState(p)));
  const nums = (x: CellState) => states.flatMap((st, i) => (st === x ? [i + 1] : []));
  const read = pages.filter(hasText).length;
  const busy = nums('reading');
  const image = nums('image');
  const garbled = nums('garbled');
  const failed = pages.filter((_, i) => states[i] === 'failed');
  let line: string;
  if (busy.length) line = `Reading ${count(busy.length, unit)} with AI. ${read} of ${pages.length} are read so far.`;
  else if (read === pages.length) line = pages.length === 1 ? `The ${unit} is read.` : `All ${count(pages.length, unit)} read.`;
  else line = `${read} of ${count(pages.length, unit)} read. ${count(pages.length - read, unit)} can't be used yet.`;
  const legend = (Object.keys(LEGEND) as (keyof typeof LEGEND)[])
    .map((k) => ({ k, n: k === 'read' ? states.filter((x) => x !== 'left' && isRead(x)).length : nums(k).length }))
    .filter((x) => x.n > 0);
  return (
    <section className="so-sub" aria-label={`${Unit}s of ${r.filename}`}>
      <h4 className="so-sub__title">{Unit}s</h4>
      <p><b>{line}</b> Open a {unit} to see what the builder got from it.</p>
      <div className={`so-map${pages.length > 120 ? ' is-long' : ''}`} role="group" aria-label={`The ${count(pages.length, unit)}`}>
        {pages.map((pg, i) => (
          <Link key={pg.idx} className={`so-cell s-${states[i]}`} to={`/books/${pid}/sources/${r.id}/${unit}s/${i + 1}`} aria-label={`${Unit} ${pg.label}, ${STATE_LABEL[states[i]]}`} title={`${Unit} ${pg.label}: ${STATE_LABEL[states[i]]}`}>{pg.label.length > 4 ? i + 1 : pg.label}</Link>
        ))}
      </div>
      <ul className="so-legend">
        {legend.map(({ k, n }) => <li key={k}><span className={`so-swatch s-${k}`} aria-hidden="true" />{LEGEND[k]}: {n}</li>)}
      </ul>
      {(image.length > 0 || garbled.length > 0 || failed.length > 0) && (
        <ul className="so-notes">
          {image.length > 0 && <li><b>{count(image.length, `${unit} has`, `${unit}s have`)} no text</b>{inBrackets(image)}. They are images, tables or charts, and the file has no text for them.</li>}
          {garbled.length > 0 && <li><b>{count(garbled.length, `${unit} has`, `${unit}s have`)} garbled text</b>{inBrackets(garbled)}. The file stores the letters wrongly, so the text can't be used as it is.</li>}
          {failed.map((pg) => (
            <li key={pg.idx}>
              <b>{Unit} {pg.label}: reading with AI failed.</b> {pg.reading?.error}{pg.reading?.retryAt ? ` The builder retries by itself at ${retryTime(pg.reading.retryAt)}.` : ''}
              <div className="so-actions">
                <button type="button" className="ui-btn ui-btn--sm" disabled={actions.readPages.isPending || !inBook(r)} onClick={() => actions.readPages.mutate({ rid: r.id, pages: [pg.idx] })}>{pg.reading?.retryAt ? 'Retry now' : 'Read it again'}</button>
                <Link className="ui-btn ui-btn--link" to={`/books/${pid}/sources/${r.id}/${unit}s/${pg.idx + 1}`}>Open {unit} {pg.label}</Link>
                {!inBook(r) && <span className="ui-muted">The file is left out of the book, so nothing is sent.</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {s.leftOut.length > 0 && (
        <div className="so-left">
          <p>{count(s.leftOut.length, `${unit} is`, `${unit}s are`)} left out{inBrackets(s.leftOut.map((i) => i + 1))}: the builder no longer asks about {s.leftOut.length === 1 ? 'it' : 'them'}, and you can still read {s.leftOut.length === 1 ? 'it' : 'them'}.</p>
          <div className="so-actions">
            <button type="button" className="ui-btn ui-btn--sm" disabled={leaveOut.isPending} onClick={() => leaveOut.mutate({ rid: r.id, pages: s.leftOut, out: false, unit })}>Ask about {s.leftOut.length === 1 ? 'it' : 'them'} again</button>
            <button type="button" className="ui-btn ui-btn--sm" disabled={reading.isPending || !inBook(r)} onClick={() => reading.mutate({ pages: [{ rid: r.id, idx: s.leftOut }], linksOf: [] })}>Read {count(s.leftOut.length, unit)} with AI</button>
          </div>
        </div>
      )}
    </section>
  );
}

function LinksSection({ pid, r, linked, actions, inCard }: { pid: string; r: Resource; linked: Map<string, Resource>; actions: SourceActions; inCard: boolean }) {
  const all = useLinks(pid);
  const reading = useReading(pid);
  const vision = useRouteLabel('vision');
  const unit = unitOf(r);
  const Unit = unit === 'slide' ? 'Slide' : 'Page';
  if (all.isLoading) return <div className="ui-skeleton so-skeleton" aria-label="Loading the links" />;
  if (all.error) return <div className="ui-banner ui-banner--warning" role="alert">The links of this file could not be loaded. {errorText(all.error)}</div>;
  const links: ResourceLink[] = (all.data ?? []).filter((l) => l.resourceId === r.id);
  if (!links.length) return null;
  const started = readingStarted(links);
  // The card around a file has this button. A file opened in its group has no card until it is closed.
  const toOpen = !inCard && inBook(r) ? links.filter(waitsToOpen).length : 0;
  const groups = new Map<number, ResourceLink[]>();
  for (const l of links) groups.set(l.page, [...(groups.get(l.page) ?? []), l]);
  return (
    <section className="so-sub" aria-label={`Links found in ${r.filename}`}>
      <h4 className="so-sub__title">Links found in this {r.slides ? 'deck' : 'file'} ({links.length})</h4>
      <p className="ui-muted">
        {!inBook(r)
          ? `The file is left out of the book, ${started ? 'and so are the pages read from its links, except those another file in the book links to' : 'so its links are not read. The ticks stay as they are for when you include it'}.`
          : started
          ? 'Each page that was read is a source of its own, tied to the slide that links it. Links inside these pages are not followed.'
          : 'Tick the links the builder should read. The ones that look like study material are ticked already, and nothing is opened before you confirm. Links inside the linked pages are not followed.'}
      </p>
      {[...groups.entries()].map(([page, ls]) => (
        <div key={page} className="so-group">
          <div className="so-group__head">
            <b>{Unit} {ls[0].pageLabel}</b>
            <Link className="ui-btn ui-btn--link" to={`/books/${pid}/sources/${r.id}/${unit}s/${page + 1}`}>Open {unit} {ls[0].pageLabel}</Link>
          </div>
          <ul className="so-links">
            {ls.map((l) => <LinkRow key={l.id} link={l} child={l.childId ? linked.get(l.childId) : undefined} unit={unit} started={started} actions={actions} />)}
          </ul>
        </div>
      ))}
      {toOpen > 0 && (
        <div className="so-actions">
          <button type="button" className="ui-btn ui-btn--sm" disabled={reading.isPending} onClick={() => reading.mutate({ pages: [], linksOf: [r.id] })}>Open {count(toOpen, 'link')}</button>
          <span className="ui-muted">An address that is garbled in the PDF is read from its {unit} image, which goes to {modelsPhrase([vision]) || 'the vision model'}.</span>
        </div>
      )}
    </section>
  );
}

/** The table of contents of a document, from its bookmarks or worked out from its headings. Loaded when opened. */
function FileIndex({ pid, r }: { pid: string; r: Resource }) {
  const [open, setOpen] = useState(false);
  const index = useQuery({ queryKey: qk.sourceIndex(r.id), queryFn: () => api('GET /api/resources/:rid/index', { params: { rid: r.id } }), enabled: open });
  const unit = unitOf(r);
  return (
    <details className="so-index" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>Index of this file{index.data ? <span className="ui-muted"> · {index.data.origin === 'extracted' ? 'from the file' : 'inferred from the headings'}</span> : null}</summary>
      {index.isLoading && <div className="ui-skeleton" style={{ height: 60 }} />}
      {index.data && index.data.entries.length === 0 && <p className="ui-muted">This file has no index yet. Map topics works one out from its headings.</p>}
      {!index.isLoading && !index.data && open && <p className="ui-muted">This file has no index yet. Map topics works one out from its headings.</p>}
      {index.data && index.data.entries.length > 0 && (
        <ul className="so-index__list">
          {index.data.entries.map((en, i) => (
            <li key={i} style={{ paddingLeft: (Math.max(1, en.level) - 1) * 14 }}>
              <Link to={`/books/${pid}/sources/${r.id}/${unit}s/${en.page + 1}`}>{en.title}</Link> <span className="ui-muted ui-mono">p. {en.page + 1}</span>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
