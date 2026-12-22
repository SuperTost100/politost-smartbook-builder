import { useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Resource, ResourceLink, ResourceRole } from '@smartbuilder/domain';
import { causeOf, count, isMail, linkPlace, linkView, longDate, shortAddress, unitOf } from './model';
import { ROLES, type SourceActions } from './data';

/** The address as the row prints it: the repaired one once read, the garbled print while it can't be opened. */
function Address({ l }: { l: ResourceLink }) {
  return <div className="so-url ui-mono">{l.address ? shortAddress(l.address) : l.printed}</div>;
}

export function LinkRow({ link: l, child, unit, started, actions }: { link: ResourceLink; child?: Resource; unit: string; started: boolean; actions: SourceActions }) {
  const view = linkView(l, started);
  const fileInput = useRef<HTMLInputElement>(null);
  const tickId = useId();
  const working = actions.readLinks.isPending || actions.archive.isPending || actions.document.isPending || actions.attach.isPending;
  const busy = working || actions.tick.isPending;
  const garbledNote = l.state === 'unreadable' && (
    <p className="ui-muted">The address is garbled in the PDF text. The builder repairs it from the {unit} image when it reads this link.</p>
  );
  const leaveOut = <button type="button" className="ui-btn ui-btn--sm" disabled={busy} onClick={() => actions.tick.mutate({ id: l.id, ticked: false })}>Leave it out</button>;
  const addFile = (
    <>
      <input ref={fileInput} type="file" accept=".pdf,.docx,.pptx,.md,.markdown,application/pdf" className="ui-sr" tabIndex={-1} aria-label={`Saved copy of ${l.address ?? l.printed}`}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) actions.attach.mutate({ id: l.id, file: f }); e.target.value = ''; }} />
      <button type="button" className="ui-btn ui-btn--sm" disabled={busy} onClick={() => fileInput.current?.click()}>{actions.attach.isPending ? <><span className="ui-spinner" />Adding…</> : 'Add the saved PDF'}</button>
    </>
  );
  const readAgain = <button type="button" className="ui-btn ui-btn--sm" disabled={busy} onClick={() => actions.readLinks.mutate([l.id])}>Read this link again</button>;
  const openPage = l.address && <a className="ui-btn ui-btn--sm" href={l.address} target="_blank" rel="noreferrer noopener">Open the page</a>;

  if (view === 'choose') {
    return (
      <li className="so-link">
        <div className="so-link__top so-link__top--check">
          <input id={tickId} type="checkbox" checked={l.ticked} disabled={working || (isMail(l) && !l.ticked)} onChange={(e) => actions.tick.mutate({ id: l.id, ticked: e.target.checked })} />
          <label htmlFor={tickId} className="so-link__name">{linkPlace(l, unit)}</label>
        </div>
        <div className="so-link__body is-indented">
          <Address l={l} />
          {l.guess && <p className="ui-muted">{l.guess}</p>}
          {garbledNote}
          {l.reason && l.state === 'unreadable' && started && <p>{l.reason}</p>}
        </div>
      </li>
    );
  }

  let tag: { text: string; tone: string };
  let body: React.ReactNode;
  switch (view) {
    case 'not-chosen':
      tag = { text: 'Not chosen', tone: 'dash' };
      body = <><Address l={l} />{garbledNote}{isMail(l)
        ? <p className="ui-muted">A mail address has no page to read.</p>
        : <div className="so-actions"><button type="button" className="ui-btn ui-btn--sm" disabled={busy} onClick={() => actions.readLinks.mutate([l.id])}>Read this link</button></div>}</>;
      break;
    case 'left-out':
      tag = { text: 'Left out', tone: 'dash' };
      body = <><Address l={l} /><div className="so-actions"><button type="button" className="ui-btn ui-btn--sm" disabled={busy} onClick={() => actions.tick.mutate({ id: l.id, ticked: true })}>Put back</button></div></>;
      break;
    case 'reading':
      tag = { text: 'Reading', tone: 'info' };
      body = <><Address l={l} /><div className="so-bar" role="progressbar" aria-label="Reading this link" /></>;
      break;
    case 'blocked':
      tag = { text: 'Could not be read', tone: 'danger' };
      body = (
        <>
          <Address l={l} />
          <p><b>Why:</b> {l.reason ? causeOf(l.reason) : 'The site refuses automated readers.'}</p>
          <p><b>What you can do:</b> open the page, save it as PDF and add the file to this link. It stays tied to {unit} {l.pageLabel}.</p>
          <div className="so-actions">{openPage}{addFile}{leaveOut}</div>
        </>
      );
      break;
    case 'dead':
      tag = { text: 'Could not be read', tone: 'danger' };
      body = (
        <>
          <Address l={l} />
          <p><b>Why:</b> {l.reason ? causeOf(l.reason) : 'The page no longer exists.'}</p>
          {l.archive
            ? <p><b>What you can do:</b> an archived copy from {longDate(l.archive.capturedAt)} exists on the Internet Archive. Use it?</p>
            : <p><b>What you can do:</b> read the link again in case the page is back, or add a saved copy of it if you have one.</p>}
          <div className="so-actions">
            {l.archive && <button type="button" className="ui-btn ui-btn--sm" disabled={busy} onClick={() => actions.archive.mutate(l.id)}>Use the archived copy</button>}
            {l.archive && <a className="ui-btn ui-btn--sm" href={l.archive.url} target="_blank" rel="noreferrer noopener">Look at it first</a>}
            {readAgain}
            {!l.archive && addFile}
            {leaveOut}
          </div>
        </>
      );
      break;
    case 'failed':
      tag = { text: 'Could not be read', tone: 'danger' };
      body = (
        <>
          <Address l={l} />
          <p><b>Why:</b> {l.reason ?? 'The builder could not read it.'}</p>
          <div className="so-actions">
            {/* Without an address, reading again would only read the same slide image, and a mail address has no page at all. */}
            {l.address && !isMail(l) && readAgain}
            {!isMail(l) && addFile}{leaveOut}
          </div>
        </>
      );
      break;
    case 'offered':
      return <OfferRow l={l} unit={unit} actions={actions} busy={busy} />;
    case 'read':
      return <ReadRow l={l} child={child} unit={unit} actions={actions} busy={busy} />;
  }
  return (
    <li className="so-link">
      <div className="so-link__top"><span className={`so-tag so-tag--${tag.tone}`}>{tag.text}</span><span className="so-link__name">{linkPlace(l, unit)}</span></div>
      <div className="so-link__body">{body}</div>
    </li>
  );
}

/** The choice of what to read from the document a cover page offers. Shown when the link waits for it, and again on Change. */
function OfferChoice({ l, unit, actions, busy, onDone }: { l: ResourceLink; unit: string; actions: SourceActions; busy: boolean; onDone?: () => void }) {
  const offer = l.offer!;
  const named = offer.parts.length > 0;
  const [pick, setPick] = useState<'named' | 'whole'>(offer.choice === 'whole' || !named ? 'whole' : 'named');
  const name = useId();
  const choose = (choice: 'named' | 'whole' | 'none') => actions.document.mutate({ id: l.id, choice }, { onSuccess: () => onDone?.() });
  return (
    <div className="so-offer">
      <p><b>This page is only a cover.</b> It has {count(offer.coverWords, 'word')} and offers a document: <b className="ui-wrap">{offer.linkText || offer.fileName}</b>{offer.pageCount ? ` (PDF, ${count(offer.pageCount, 'page')})` : ''}.</p>
      {offer.error && <p className="so-error">{offer.error}</p>}
      {offer.pageCount !== null && (
        <fieldset className="so-offer__pick">
          <legend>What should the builder read from the document?</legend>
          {named && (
            <label className="ui-check so-offer__opt">
              <input type="radio" name={name} checked={pick === 'named'} onChange={() => setPick('named')} />
              <span><b>Only the pages {unit} {l.pageLabel} names</b> (proposed): {offer.parts.map((p) => `${p.number} p. ${p.printedPage}`).join(', ')}. About {count(offer.namedPages, 'page')}.</span>
            </label>
          )}
          <label className="ui-check so-offer__opt">
            <input type="radio" name={name} checked={pick === 'whole'} onChange={() => setPick('whole')} />
            <span><b>The whole document</b>, {count(offer.pageCount, 'page')}.</span>
          </label>
        </fieldset>
      )}
      <div className="so-actions">
        {offer.pageCount !== null && <button type="button" className="ui-btn ui-btn--sm ui-btn--accent" disabled={busy} onClick={() => choose(pick)}>Read the document</button>}
        <button type="button" className="ui-btn ui-btn--sm" disabled={busy} onClick={() => choose('none')}>Leave it out</button>
      </div>
      <p className="ui-muted">Links inside linked pages are not followed. A document offered by a cover page is the one exception.</p>
    </div>
  );
}

/**
 * Why the last choice or file for the link was not applied. The service keeps the earlier state and stores the reason,
 * after the request already succeeded, so no error toast says it.
 */
function KeptChoice({ l }: { l: ResourceLink }) {
  return l.reason ? <p className="so-error" role="alert">{l.reason}</p> : null;
}

function OfferRow({ l, unit, actions, busy }: { l: ResourceLink; unit: string; actions: SourceActions; busy: boolean }) {
  return (
    <li className="so-link">
      <div className="so-link__top"><span className="so-tag so-tag--warning">Waits for your choice</span><span className="so-link__name ui-wrap">{l.offer?.linkText || linkPlace(l, unit)}</span></div>
      <div className="so-link__body"><Address l={l} /><KeptChoice l={l} />{l.offer && <OfferChoice l={l} unit={unit} actions={actions} busy={busy} />}</div>
    </li>
  );
}

function ReadRow({ l, child, unit, actions, busy }: { l: ResourceLink; child?: Resource; unit: string; actions: SourceActions; busy: boolean }) {
  const [changing, setChanging] = useState(false);
  const offer = l.offer;
  let from: React.ReactNode = null;
  if (l.readFrom === 'archive' && l.archive) from = <p>Read from the archived copy of {longDate(l.archive.capturedAt)}. The book cites it as an archived page.</p>;
  else if (l.readFrom === 'archive') from = <p>Read from an archived copy. The book cites it as an archived page.</p>;
  else if (l.readFrom === 'upload') from = <p>Read from your file{child ? <> <span className="ui-mono">{child.filename}</span>, {count(child.pageCount, 'page')}</> : ''}.</p>;
  else if (l.readFrom === 'document' && offer) {
    from = <p>{offer.choice === 'named' ? `Read from the document: ${offer.parts.map((p) => p.number).join(', ')}, ${offer.namedPages} of ${offer.pageCount ?? '?'} pages.` : `Read from the document: the whole of it, ${count(offer.pageCount ?? 0, 'page')}.`} <button type="button" className="ui-btn ui-btn--link" onClick={() => setChanging(true)}>Change</button></p>;
  } else if (l.readFrom === 'cover') from = <p>The document it offers was left out. <button type="button" className="ui-btn ui-btn--link" onClick={() => setChanging(true)}>Choose again</button></p>;
  const title = child?.filename ?? l.offer?.linkText ?? linkPlace(l, unit);
  return (
    <li className="so-link">
      <div className="so-link__top">
        <span className="so-tag so-tag--success">Read</span>
        <span className="so-link__name ui-wrap">{title}</span>
        {child && child.status === 'ready' && <span className="ui-muted">{l.readFrom === 'cover' ? 'cover page only' : count(child.pageCount, 'page')}</span>}
      </div>
      <div className="so-link__body">
        <Address l={l} />
        <KeptChoice l={l} />
        {child?.status === 'ready' && <p><Link className="ui-btn ui-btn--link" to={`/books/${child.projectId}/sources/${child.id}/${unitOf(child)}s/1`}>Open the text the builder read</Link></p>}
        {l.repaired && <p className="ui-muted">The address was garbled in the PDF text (<span className="ui-mono">{l.printed}</span>), so the builder repaired it from the {unit} image.</p>}
        {from}
        {changing && offer && <OfferChoice l={l} unit={unit} actions={actions} busy={busy} onDone={() => setChanging(false)} />}
        {child && <ChildControls child={child} unit={unit} pageLabel={l.pageLabel} actions={actions} />}
      </div>
    </li>
  );
}

/** Role and Include of the source read from a link, which stays tied to its slide. */
function ChildControls({ child, unit, pageLabel, actions }: { child: Resource; unit: string; pageLabel: string; actions: SourceActions }) {
  return (
    <div className="so-srcctl">
      <span className="ui-muted">Source tied to {unit} {pageLabel}</span>
      <label className="so-inline">Role
        <select className="ui-select ui-select--sm" aria-label={`Role of ${child.filename}`} value={child.role} onChange={(e) => actions.patchResource.mutate({ rid: child.id, role: e.target.value as ResourceRole })}>
          {ROLES.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
        </select>
      </label>
      <label className="ui-check"><input type="checkbox" checked={child.included} onChange={(e) => actions.patchResource.mutate({ rid: child.id, included: e.target.checked })} />Include</label>
    </div>
  );
}
