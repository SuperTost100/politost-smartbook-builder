import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { PageLight, Resource, ResourceLink, ResourceRole, RunSummary, Topic } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { qk, useLinks, useProject, useResources, useRuns, useTopics } from '../../lib/queries';
import { plural } from '../../lib/format';
import { useBookId, useDocumentTitle } from '../../lib/hooks';
import { Icon } from '../../components/Icon';
import { Dialog, ConfirmDialog } from '../../components/Dialog';
import { useToast } from '../../components/Toast';
import { FileCard } from './FileCard';
import { ROLES, hasPages, useEvidenceMode, usePages, useRouteLabel, useSourceActions, type SourceActions } from './data';
import { beforeMapTopics, count, goesWithFile, hasText, inBook, linkView, listAnd, modelsPhrase, ownedByLink, pageState, pagesPhrase, readingStarted, runState, waitsForReading, waitsToOpen } from './model';
import './sources.css';

const ACCEPT = '.pdf,.docx,.pptx,.md,.markdown,application/pdf';
const ACTIVE: RunSummary['status'][] = ['running', 'pausing', 'paused', 'waiting', 'cancelling'];

/** What the toast says after a delete: how many questions read from the source went, and how many stayed as the author's own. */
function deletedText(d: { removedQuestions: number; keptQuestions: number }) {
  const parts = [d.removedQuestions && `${plural(d.removedQuestions, 'question')} read from it removed`, d.keptQuestions && `${plural(d.keptQuestions, 'question')} whose text you edited or that a chapter uses kept`].filter(Boolean);
  return parts.length ? `Source deleted: ${parts.join(', ')}.` : 'Source deleted';
}

/** What the toast says after an upload. A file whose content the book already has comes back marked as a duplicate. */
function addedText(r: { filename: string; duplicate: boolean }[]) {
  const added = r.filter((x) => !x.duplicate).length;
  const dups = r.filter((x) => x.duplicate).map((x) => x.filename);
  const parts = [added && (added === 1 ? 'Source added' : `${added} sources added`), dups.length && `Already in the book: ${dups.join(', ')}`].filter(Boolean);
  return parts.join('. ');
}

export default function SourcesPage() {
  useDocumentTitle('Sources');
  const pid = useBookId();
  const { rid } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const resources = useResources(pid);
  const links = useLinks(pid);
  const actions = useSourceActions(pid);
  const [role, setRole] = useState<ResourceRole>('theory');
  const [linkOpen, setLinkOpen] = useState(false);
  const [toDelete, setToDelete] = useState<Resource | null>(null);
  const navigate = useNavigate();

  const list = useMemo(() => resources.data ?? [], [resources.data]);
  // A page only a link created sits under its deck and slide, not in the list of files. A file the author added keeps its
  // own card even when a link reads the same content.
  const files = list.filter((r) => !ownedByLink(r));
  const children = useMemo(() => new Map(list.filter((r) => r.linkedFrom).map((r) => [r.id, r])), [list]);
  const withPages = files.filter(hasPages);
  // Every file's cards show its pages, while the next step waits only for the lists of the files in the book: a file left
  // out whose list failed does not hold back the others.
  const pageLists = usePages(withPages, inBook);
  const { pages } = pageLists;
  const linksOf = (id: string) => (links.data ?? []).filter((l) => l.resourceId === id);
  // Without the list of links, the dialog cannot name them, so it says only that they go.
  const going = toDelete && links.data ? goesWithFile(toDelete.id, links.data, list) : null;

  // Opened as /sources/<file>: bring that file into view.
  const target = !!rid && files.some((r) => r.id === rid);
  useEffect(() => {
    if (target) document.getElementById(`file-${rid}`)?.scrollIntoView({ block: 'start' });
  }, [rid, target]);

  const remove = useMutation({
    mutationFn: (r: Resource) => api('DELETE /api/resources/:rid', { params: { rid: r.id } }),
    onSuccess: (d, r) => { toast(deletedText(d)); setToDelete(null); actions.refresh(); if (rid === r.id) navigate(`/books/${pid}/sources`); },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });

  return (
    <div className="ui-page ui-page--wide so-page">
      <div className="ui-page__head">
        <div>
          <h1 className="ui-screen-title">Sources</h1>
          <p className="ui-lede">Add your course material and check what the builder could read.</p>
        </div>
      </div>

      <Dropzone pid={pid} first={!resources.isLoading && !resources.error && files.length === 0} role={role} setRole={setRole} onAddLink={() => setLinkOpen(true)} onAdded={() => { void qc.invalidateQueries({ queryKey: qk.resources(pid) }); }} />

      {resources.isLoading && <div className="ui-skeleton so-skeleton" aria-label="Loading the sources" />}
      {resources.error && <div className="ui-banner ui-banner--danger" role="alert">{errorText(resources.error)}</div>}
      {links.error && <div className="ui-banner ui-banner--warning" role="alert">The links of your files could not be loaded. {errorText(links.error)}</div>}

      {files.length > 0 && (
        <ul className="so-files" aria-label="Sources">
          {files.map((r) => (
            <FileCard key={r.id} pid={pid} r={r} pages={pages.get(r.id)} links={linksOf(r.id)} linked={children} actions={actions} highlighted={r.id === rid} onDelete={() => setToDelete(r)} />
          ))}
        </ul>
      )}

      {files.length > 0 && (
        <EndBlock
          pid={pid} files={files} pages={pages} links={links.data ?? []} linked={children} actions={actions}
          loading={pageLists.loading || links.isLoading} loadError={pageLists.error ?? links.error}
        />
      )}

      <AddLink open={linkOpen} onClose={() => setLinkOpen(false)} projectId={pid} defaultRole={role} onAdded={actions.refresh} />
      <ConfirmDialog
        open={!!toDelete}
        title="Delete source"
        message={<>Delete <strong className="ui-wrap">{toDelete?.filename}</strong>? Evidence drawn from it will no longer be available in the book.{' Any questions read from it are removed too, except those whose text you edited or that a chapter already uses: they stay as your own. A changed difficulty or topic alone does not keep a question.'}{!going && ' Any sources read from its links go too.'}{going && going.length > 0 && <> The {going.length === 1 ? 'source' : `${going.length} sources`} read from its links {going.length === 1 ? 'goes' : 'go'} too, including any file you added to a link: <strong className="ui-wrap">{listAnd(going.map((r) => r.filename))}</strong>.</>}</>}
        confirmLabel="Delete source"
        danger
        busy={remove.isPending}
        onClose={() => setToDelete(null)}
        onConfirm={() => toDelete && remove.mutate(toDelete)}
      />
    </div>
  );
}

function Dropzone({ pid, first, role, setRole, onAddLink, onAdded }: { pid: string; first: boolean; role: ResourceRole; setRole: (r: ResourceRole) => void; onAddLink: () => void; onAdded: () => void }) {
  const toast = useToast();
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: (files: File[]) => {
      const form = new FormData();
      form.set('role', role);
      for (const f of files) form.append('file', f, f.name);
      return api('POST /api/projects/:id/resources', { params: { id: pid }, form });
    },
    onSuccess: (r) => toast(addedText(r)),
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
    onSettled: onAdded, // a refused file does not keep the others out
  });
  const addFiles = (list: FileList | File[] | null) => {
    const files = [...(list ?? [])];
    if (!files.length) return;
    const ok = files.filter((f) => /\.(pdf|docx|pptx|md|markdown)$/i.test(f.name));
    if (ok.length !== files.length) toast(`Skipped ${plural(files.length - ok.length, 'file')}: only PDF, DOCX, PPTX and Markdown are read.`);
    if (ok.length) upload.mutate(ok);
  };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); };
  return (
    <section
      className={`so-drop${dragging ? ' is-over' : ''}${first ? ' is-first' : ''}`}
      aria-labelledby="so-drop-title"
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <h2 id="so-drop-title" className="so-drop__title"><Icon name="upload" size={18} />{first ? 'Add your course material' : 'Add more material'}</h2>
      <p>Notes, slides and past exams as PDF, DOCX, PPTX or Markdown. Drop them here or choose them.</p>
      <p className="so-notice">Adding a file reads its text and finds its links on this computer, and sends nothing. Map topics, Split with AI and drafting a section send the files that are in the book when they run, including files added since: their text goes to the AI models, and the files go to NotebookLM when evidence is read there. Leave a file out of the book to keep it out of those steps.</p>
      <div className="so-drop__actions">
        <label className="so-inline" htmlFor="so-role">Role of new files</label>
        <select id="so-role" className="ui-select ui-select--sm" value={role} onChange={(e) => setRole(e.target.value as ResourceRole)}>
          {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
        <input ref={fileInput} type="file" multiple accept={ACCEPT} className="ui-sr" tabIndex={-1} aria-label="Choose source files" data-testid="source-file-input" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
        <button type="button" className={`ui-btn${first ? ' ui-btn--accent' : ''}`} onClick={() => fileInput.current?.click()} disabled={upload.isPending}>{upload.isPending ? <><span className="ui-spinner" />Adding…</> : 'Choose files'}</button>
        <button type="button" className="ui-btn" onClick={onAddLink}><Icon name="link" />Add a link by hand</button>
      </div>
    </section>
  );
}

/** The block at the end of the screen: what the next button does, before the click, and where the book stands. */
function EndBlock({ pid, files, pages, links, linked, actions, loading, loadError }: {
  pid: string; files: Resource[]; pages: Map<string, PageLight[]>; links: ResourceLink[]; linked: Map<string, Resource>; actions: SourceActions;
  /** The page or link lists are still loading, or one of them failed: the screen does not know yet what waits for reading. */
  loading: boolean; loadError: unknown;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const runs = useRuns(pid);
  const topics = useTopics(pid);
  const outdated = useProject(pid).data?.topicsOutdated === true;
  const evidence = useEvidenceMode();
  const vision = useRouteLabel('vision');
  const editor = useRouteLabel('editor');
  const bulk = useRouteLabel('bulk');
  const included = files.filter(inBook);
  const includedIds = new Set(included.map((r) => r.id));
  const fileLinks = links.filter((l) => includedIds.has(l.resourceId));

  const perFile = included.filter((r) => pages.has(r.id)).map((r) => ({ r, states: pages.get(r.id)!.map(pageState), pages: pages.get(r.id)! }));
  const todo = perFile.map((f) => ({ r: f.r, slides: f.r.slides, idx: f.pages.filter((_, i) => waitsForReading(f.states[i])).map((p) => p.idx) })).filter((f) => f.idx.length);
  const readingPages = perFile.map((f) => ({ slides: f.r.slides, n: f.states.filter((s) => s === 'reading').length })).filter((g) => g.n);
  const toOpen = fileLinks.filter(waitsToOpen);
  const readingLinks = fileLinks.filter((l) => l.state === 'reading');
  const stillLocal = included.filter((r) => r.status === 'queued' || r.status === 'extracting');
  const prepareRuns = (runs.data ?? []).filter((r) => r.kind === 'prepare');
  const active = prepareRuns.find((r) => ACTIVE.includes(r.status));
  const last = prepareRuns[0];

  const read = useMutation({
    mutationFn: async () => {
      for (const f of todo) await api('POST /api/resources/:rid/pages/read', { params: { rid: f.r.id }, body: { pages: f.idx } });
      if (toOpen.length) await api('POST /api/projects/:id/links/read', { params: { id: pid }, body: { linkIds: toOpen.map((l) => l.id) } });
    },
    onSettled: actions.refresh,
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });
  const mapTopics = useMutation({
    mutationFn: () => api('POST /api/projects/:id/runs', { params: { id: pid }, body: { kind: 'prepare' } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: qk.runs(pid) }); void qc.invalidateQueries({ queryKey: qk.project(pid) }); },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });

  const decks = included.filter((r) => r.slides).length;
  const fileParts = [decks ? count(decks, 'deck') : '', included.length - decks ? count(included.length - decks, 'file') : ''];
  const filesPhrase = listAnd(fileParts);
  // The linked pages Map topics sends, counted with the service's rule: a page of a deck left out stays out.
  const linkedRead = [...linked.values()].filter((c) => ownedByLink(c) && inBook(c)).length;
  const sentPhrase = listAnd([...fileParts, linkedRead ? count(linkedRead, 'linked page') : '']);

  let body: React.ReactNode;
  let buttons: React.ReactNode = null;
  let extra: React.ReactNode = null;

  if (!included.length) {
    body = <p><b>Every file is left out of the book.</b> Include at least one to read it and map its topics.</p>;
  } else if (stillLocal.length) {
    body = <p role="status"><span className="ui-spinner" /> <b>Reading the text of {count(stillLocal.length, 'file')} on this computer.</b> The next step appears when it has finished.</p>;
  } else if (loading) {
    body = <p role="status"><span className="ui-spinner" /> <b>Checking which slides and links still need reading.</b></p>;
  } else if (loadError) {
    body = <p role="alert"><b>The screen could not check which slides and links still need reading.</b> {errorText(loadError)} Reload the page to see the next step.</p>;
  } else if (readingPages.length || readingLinks.length) {
    const what = listAnd([pagesPhrase(readingPages), readingLinks.length ? count(readingLinks.length, 'link') : '']);
    body = <><p role="status"><b>Reading {what}.</b> You can leave this page, and the reading goes on.</p><div className="so-bar" role="progressbar" aria-label="Reading" /></>;
    buttons = <button type="button" className="ui-btn" disabled>Reading</button>;
  } else if (todo.length || toOpen.length) {
    const pagesText = pagesPhrase(todo.map((f) => ({ slides: f.slides, n: f.idx.length })));
    const unread = listAnd([pagesText, toOpen.length ? count(toOpen.length, 'link') : '']);
    const unreadOne = todo.reduce((n, f) => n + f.idx.length, toOpen.length) === 1;
    const label = `Read ${unread}`;
    const sends = listAnd([
      todo.length ? `sends the images of ${pagesText} to ${modelsPhrase([vision]) || 'the vision model'}` : '',
      toOpen.length ? `opens the ${count(toOpen.length, 'ticked link')}` : '',
    ]);
    const garbledAddress = toOpen.some((l) => l.state === 'unreadable') ? ` A garbled address is read from its slide image by the same model.` : '';
    const untouched = perFile.every((f) => !f.states.some((s) => s === 'ai' || s === 'failed')) && !links.some((l) => !['found', 'unreadable'].includes(l.state)) && !prepareRuns.length;
    body = (
      <>
        <p><b>{untouched ? `${filesPhrase} added. Nothing has left this computer.` : `${unread} ${unreadOne ? 'is' : 'are'} still unread.`}</b></p>
        <p>The button {sends}.{garbledAddress} Nothing goes to NotebookLM yet. Map topics comes next, once {beforeMapTopics(todo.map((f) => ({ slides: f.slides })), toOpen.length)}.</p>
      </>
    );
    buttons = <button type="button" className="ui-btn ui-btn--accent" disabled={read.isPending} onClick={() => read.mutate()}>{read.isPending ? <><span className="ui-spinner" />Starting…</> : label}</button>;
  } else if (active) {
    const state = runState('Map topics', active);
    body = state.moving
      ? <><p role="status"><b>{state.title}</b> It reads {sentPhrase}.</p><div className="so-bar" role="progressbar" aria-label={state.title} /></>
      : <p role="status"><b>{state.title}</b> {state.detail ?? `It reads ${sentPhrase}.`}</p>;
    buttons = <><button type="button" className="ui-btn" disabled>{state.title.slice(0, -1)}</button><Link className="ui-btn ui-btn--link" to={`/books/${pid}/run`}>Open run</Link></>;
  } else {
    const open = openPoints(perFile.map((f) => f.states), fileLinks);
    const allPages = perFile.reduce((s, f) => s + f.states.length, 0);
    const readPages = perFile.reduce((s, f) => s + f.pages.filter(hasText).length, 0);
    const unitWord = perFile.every((f) => f.r.slides) ? 'slides' : 'pages';
    const failedLinks = fileLinks.filter((l) => ['blocked', 'dead', 'failed'].includes(linkView(l, true))).length;
    const notChosen = fileLinks.filter((l) => linkView(l, readingStarted(links.filter((x) => x.resourceId === l.resourceId))) === 'not-chosen').length;
    const waiting = fileLinks.filter((l) => l.state === 'offered').length;
    const readLinks = fileLinks.filter((l) => l.state === 'read').length;
    const sum = [
      allPages ? `${readPages} of ${allPages} ${unitWord} read.` : '',
      fileLinks.length ? `${readLinks} of ${count(fileLinks.length, 'link')} read${failedLinks ? `, ${failedLinks} could not be read` : ''}${notChosen ? `, ${notChosen} not chosen` : ''}.` : '',
      waiting ? `${count(waiting, 'document waits', 'documents wait')} for your choice.` : '',
    ].filter(Boolean).join(' ');
    const models = modelsPhrase([editor, bulk]);
    const sends = evidence === 'notebooklm'
      ? `It sends their text to ${models || 'the AI models'} and uploads the files to NotebookLM.`
      : evidence === 'local'
        ? `It sends their text to ${models || 'the AI models'}. Evidence is searched on this computer, so nothing goes to NotebookLM.`
        : `It sends their text to ${models || 'the AI models'}, and the files to NotebookLM if evidence is read there.`;
    const mapped = (topics.data?.length ?? 0) > 0 && last?.status === 'completed';
    const failed = last && (last.status === 'failed' || last.status === 'cancelled');
    if (failed) {
      body = <><p><b>Map topics {last.status === 'failed' ? 'failed' : 'was cancelled'}.</b> The Run panel shows which step stopped and why.</p><p>{sum}</p><p>{sends}</p></>;
      buttons = <><button type="button" className="ui-btn ui-btn--accent" disabled={mapTopics.isPending} onClick={() => mapTopics.mutate()}>Map topics again</button><Link className="ui-btn" to={`/books/${pid}/run`}>Open run</Link></>;
    } else if (mapped && outdated) {
      body = (
        <>
          <p><b>The topics are out of date.</b> The sources changed after Map topics found these {count(topics.data!.length, 'topic')}.</p>
          {sum && <p>{sum}</p>}
          <p>Map topics again reads the sources as they are now. {sends}</p>
        </>
      );
      buttons = <><button type="button" className="ui-btn ui-btn--accent" disabled={mapTopics.isPending} onClick={() => mapTopics.mutate()}>{mapTopics.isPending ? <><span className="ui-spinner" />Starting…</> : 'Map topics again'}</button><Link className="ui-btn" to={`/books/${pid}/outline`}>Go to Outline</Link></>;
      extra = <TopicList topics={topics.data!} />;
    } else if (mapped) {
      body = (
        <>
          <p><b>Map topics finished: {count(topics.data!.length, 'topic')} found in {sentPhrase}.</b></p>
          {open > 0 && <p>{count(open, 'point is', 'points are')} still open above. Run Map topics again after you settle {open === 1 ? 'it' : 'them'}.</p>}
          <p>Next: the outline.</p>
        </>
      );
      buttons = <><Link className="ui-btn ui-btn--accent" to={`/books/${pid}/outline`}>Go to Outline</Link><button type="button" className="ui-btn ui-btn--sm" disabled={mapTopics.isPending} onClick={() => mapTopics.mutate()}>Map topics again</button></>;
      extra = <TopicList topics={topics.data!} />;
    } else {
      body = (
        <>
          <p><b>{sum || `${filesPhrase} read.`}</b></p>
          {open > 0 && <p>You can settle the {count(open, 'open point')} above now or after Map topics.</p>}
          <p>Map topics lists the topics of the course from every included source. {sends}</p>
        </>
      );
      buttons = <button type="button" className="ui-btn ui-btn--accent" disabled={mapTopics.isPending} onClick={() => mapTopics.mutate()}>{mapTopics.isPending ? <><span className="ui-spinner" />Starting…</> : 'Map topics'}</button>;
    }
  }

  return (
    <section className="so-end ui-card" aria-label="What happens next">
      <div className="so-end__text">{body}</div>
      {buttons && <div className="so-end__actions">{buttons}</div>}
      {extra}
    </section>
  );
}

/** Pages that failed, links that could not be read and documents that wait for a choice: what the author can still settle. */
function openPoints(states: ReturnType<typeof pageState>[][], links: ResourceLink[]): number {
  const pages = states.flat().filter((s) => s === 'failed').length;
  return pages + links.filter((l) => l.ticked && ['blocked', 'dead', 'failed', 'offered'].includes(l.state)).length;
}

function TopicList({ topics }: { topics: Topic[] }) {
  return <ul className="so-topics" aria-label="Topics found">{topics.map((t) => <li key={t.id}>{t.name}</li>)}</ul>;
}

function AddLink({ open, onClose, projectId, defaultRole, onAdded }: { open: boolean; onClose: () => void; projectId: string; defaultRole: ResourceRole; onAdded: () => void }) {
  const toast = useToast();
  const [url, setUrl] = useState('');
  const [role, setRole] = useState<ResourceRole>(defaultRole);
  const [error, setError] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: (address: string) => api('POST /api/projects/:id/resources/url', { params: { id: projectId }, body: { url: address, role } }),
    onSuccess: (r) => { toast(r.duplicate ? `Already in the book: ${r.filename}` : 'Link added'); setUrl(''); setError(null); onAdded(); onClose(); },
    onError: (e) => setError(errorText(e)),
  });
  // An address typed without a scheme, such as example.com/notes or example.com:8080/notes, gets https:// in front. The service takes only http and https.
  const submit = () => {
    const typed = url.trim();
    const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
    // mailto:name@example.com would otherwise pass as https://mailto:name@example.com, a page of example.com with a user name.
    if (/^https?:\/\/[^\s/]+\.\S*$/i.test(address) && URL.canParse(address) && !new URL(address).username) add.mutate(address);
    else setError('Enter a web address, such as https://www.example.com/notes.');
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add link"
      footer={<><button type="button" className="ui-btn" onClick={onClose}>Cancel</button><button type="submit" form="so-link-form" className="ui-btn ui-btn--accent" disabled={!url.trim() || add.isPending}>Add link</button></>}
    >
      <form id="so-link-form" className="ui-stack" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="ui-field">
          <label className="ui-field__label" htmlFor="so-url">Address</label>
          <input id="so-url" className="ui-input" type="url" value={url} onChange={(e) => { setUrl(e.target.value); setError(null); }} placeholder="https://" data-autofocus />
          <span className="ui-field__hint">A public page or PDF. The builder downloads it now, on this computer, and nothing goes to an AI model.</span>
        </div>
        <div className="ui-field">
          <label className="ui-field__label" htmlFor="so-link-role">Role</label>
          <select id="so-link-role" className="ui-select" value={role} onChange={(e) => setRole(e.target.value as ResourceRole)}>
            {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </div>
        {error && <div className="ui-banner ui-banner--danger" role="alert">{error}</div>}
      </form>
    </Dialog>
  );
}
