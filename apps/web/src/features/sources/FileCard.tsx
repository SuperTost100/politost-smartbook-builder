import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { qk } from '../../lib/queries';
import type { PageLight, Resource, ResourceLink, ResourceRole } from '@smartbuilder/domain';
import { bytes } from '../../lib/format';
import { Icon } from '../../components/Icon';
import { ExamSplit, SplitFound } from './ExamSplit';
import { LinkRow } from './LinkRow';
import { ROLES, type SourceActions } from './data';
import { count, hasText, inBook, isRead, numberRuns, pageState, readingStarted, retryTime, unitOf, type PageState } from './model';

const KIND: Record<Resource['kind'], string> = { pdf: 'PDF', docx: 'Word', pptx: 'PowerPoint', md: 'Markdown', url: 'Web page' };
const STATE_LABEL: Record<PageState, string> = { read: 'read', ai: 'read with AI', garbled: 'text garbled', image: 'needs AI reading', reading: 'reading with AI', failed: 'reading with AI failed' };

export function FileCard(p: {
  pid: string; r: Resource; pages?: PageLight[]; links: ResourceLink[]; linked: Map<string, Resource>;
  actions: SourceActions; highlighted: boolean; onDelete: () => void;
}) {
  const { pid, r, pages, links, actions } = p;
  const unit = unitOf(r);
  const meta = [KIND[r.kind], r.status === 'ready' && r.pageCount ? count(r.pageCount, unit) : '', bytes(r.size)].filter(Boolean).join(', ');
  return (
    <li className={`so-file ui-card${p.highlighted ? ' is-highlighted' : ''}${r.included ? '' : ' is-excluded'}${r.splitWarning ? ' so-file--warn' : ''}`} id={`file-${r.id}`}>
      <div className="so-file__head">
        <div className="so-file__title">
          <h2 className="so-file__name ui-wrap"><Icon name={r.kind === 'url' ? 'link' : 'file'} size={16} />{r.filename}</h2>
          <p className="ui-muted so-file__meta">{meta}{!r.included && ' · left out of the book'}</p>
        </div>
        <div className="so-file__controls">
          <label className="so-inline">Role
            <select className="ui-select ui-select--sm" aria-label={`Role of ${r.filename}`} value={r.role} onChange={(e) => actions.patchResource.mutate({ rid: r.id, role: e.target.value as ResourceRole })}>
              {ROLES.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
            </select>
          </label>
          <label className="ui-check"><input type="checkbox" checked={r.included} onChange={(e) => actions.patchResource.mutate({ rid: r.id, included: e.target.checked })} />Include</label>
          <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon" aria-label={`Delete ${r.filename}`} onClick={p.onDelete}><Icon name="trash" /></button>
        </div>
      </div>

      {(r.status === 'queued' || r.status === 'extracting') && (
        <p className="so-file__status" role="status"><span className="ui-spinner" />Reading the text on this computer. Nothing is sent anywhere.</p>
      )}
      {r.status === 'failed' && (
        <div className="ui-banner ui-banner--danger" role="alert">
          <Icon name="alert" /><div><b>This file could not be read.</b> {r.error ?? ''} Delete it, then add the file again. A Word or PowerPoint file can go in as PDF instead.</div>
        </div>
      )}
      <SplitFound r={r} />
      <ExamSplit r={r} pid={pid} />

      {pages && pages.length > 0 && <PagesSection {...p} unit={unit} pages={pages} />}
      {links.length > 0 && <LinksSection {...p} unit={unit} />}
      {r.status === 'ready' && !r.slides && <FileIndex pid={pid} r={r} />}
    </li>
  );
}

function PagesSection({ pid, r, pages, unit, actions }: { pid: string; r: Resource; pages: PageLight[]; unit: string; actions: SourceActions }) {
  const states = pages.map(pageState);
  const nums = (s: PageState) => states.flatMap((x, i) => (x === s ? [i + 1] : []));
  const read = pages.filter(hasText).length;
  const reading = nums('reading');
  const image = nums('image');
  const garbled = nums('garbled');
  const failed = pages.filter((_, i) => states[i] === 'failed');
  const Unit = unit === 'slide' ? 'Slide' : 'Page';
  let line: string;
  if (reading.length) line = `Reading ${count(reading.length, unit)} with AI. ${read} of ${pages.length} are read so far.`;
  else if (read === pages.length) line = pages.length === 1 ? `The ${unit} is read.` : `All ${count(pages.length, unit)} read.`;
  else line = `${read} of ${count(pages.length, unit)} read. ${count(pages.length - read, unit)} can't be used yet.`;
  const legend = (['read', 'garbled', 'image', 'reading', 'failed'] as const)
    .map((s) => ({ s, n: s === 'read' ? states.filter(isRead).length : nums(s).length }))
    .filter((x) => x.n > 0);
  const legendText: Record<string, string> = { read: 'Read', garbled: 'Text garbled', image: 'Image, needs AI reading', reading: 'Reading with AI', failed: 'Reading with AI failed' };
  return (
    <section className="so-sub" aria-label={`${Unit}s of ${r.filename}`}>
      <h3 className="so-sub__title">{Unit}s</h3>
      <p><b>{line}</b> Open a {unit} to see what the builder got from it.</p>
      <div className={`so-map${pages.length > 120 ? ' is-long' : ''}`} role="group" aria-label={`The ${count(pages.length, unit)}`}>
        {pages.map((pg, i) => (
          <Link key={pg.idx} className={`so-cell s-${states[i]}`} to={`/books/${pid}/sources/${r.id}/${unit}s/${i + 1}`} aria-label={`${Unit} ${pg.label}, ${STATE_LABEL[states[i]]}`} title={`${Unit} ${pg.label}: ${STATE_LABEL[states[i]]}`}>{pg.label.length > 4 ? i + 1 : pg.label}</Link>
        ))}
      </div>
      <ul className="so-legend">
        {legend.map(({ s, n }) => <li key={s}><span className={`so-swatch s-${s === 'read' ? 'read' : s}`} aria-hidden="true" />{legendText[s]}: {n}</li>)}
      </ul>
      {(image.length > 0 || garbled.length > 0 || failed.length > 0) && (
        <ul className="so-notes">
          {image.length > 0 && <li><b>{count(image.length, `${unit} has`, `${unit}s have`)} no text</b> ({numberRuns(image)}). They are images, tables or charts, and the PDF has no text for them.</li>}
          {garbled.length > 0 && <li><b>{count(garbled.length, `${unit} has`, `${unit}s have`)} garbled text</b> ({numberRuns(garbled)}). The PDF stores the letters wrongly, so the text can't be used as it is.</li>}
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
    </section>
  );
}

function LinksSection({ pid, r, links, linked, unit, actions }: { pid: string; r: Resource; links: ResourceLink[]; linked: Map<string, Resource>; unit: string; actions: SourceActions }) {
  const started = readingStarted(links);
  const groups = new Map<number, ResourceLink[]>();
  for (const l of links) groups.set(l.page, [...(groups.get(l.page) ?? []), l]);
  const Unit = unit === 'slide' ? 'Slide' : 'Page';
  return (
    <section className="so-sub" aria-label={`Links found in ${r.filename}`}>
      <h3 className="so-sub__title">Links found in this {r.slides ? 'deck' : 'file'} ({links.length})</h3>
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
