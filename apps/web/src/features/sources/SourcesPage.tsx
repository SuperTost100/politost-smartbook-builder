import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Resource, ResourceRole, SourcesState } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { qk, useProject, useResources, useSourcesState, useTopics } from '../../lib/queries';
import { plural } from '../../lib/format';
import { useBookId, useDocumentTitle } from '../../lib/hooks';
import { Icon } from '../../components/Icon';
import { Dialog, ConfirmDialog } from '../../components/Dialog';
import { AiWorking, Fold, StepHead, WaitsForYou } from '../../components/Path';
import { useToast } from '../../components/Toast';
import { FileDetail, type DetailProps } from './FileDetail';
import { SplitFound } from './ExamSplit';
import { NeedCard } from './NeedCard';
import { NextStep } from './NextStep';
import { focusAfter, ROLES, useReading, useRouteLabel, useSourceActions } from './data';
import {
  count, fileLine, goesWithFile, groupFiles, groupLine, inBook, isBusy, isExtracting, linkCounts, listAnd, modelsPhrase, ownedByLink, pagesCount, rowsOf, skippedText, totals, unitOf, unreadOf, type Row,
} from './model';
import './sources.css';

const ACCEPT = '.pdf,.docx,.pptx,.md,.markdown,application/pdf';
/** Above this many files the groups start closed, and a field finds a file by name. */
const LONG = 8;
const NEEDS_SHOWN = 5;
const NOTICE = 'Adding a file reads its text and finds its links on this computer, and sends nothing. Map topics, Split with AI and drafting a section send the files that are in the book when they run, including files added since: their text goes to the AI models, and the files go to NotebookLM when evidence is read there. Leave a file out of the book to keep it out of those steps.';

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
  // The first view is these two answers: the files and the counts of each. Pages, links and topics load when opened.
  const resources = useResources(pid);
  const state = useSourcesState(pid);
  const project = useProject(pid).data;
  const actions = useSourceActions(pid);
  const [role, setRole] = useState<ResourceRole>('theory');
  const [linkOpen, setLinkOpen] = useState(false);
  const [toDelete, setToDelete] = useState<Resource | null>(null);
  const [dragging, setDragging] = useState(false);
  const [find, setFind] = useState('');
  const [allNeeds, setAllNeeds] = useState(false);
  // One visit of /sources/<file>. It opens the file and drops a search that would hide it. A file closed afterwards stays closed.
  const { key } = useLocation();
  const visit = rid ? `${key}/${rid}` : null;
  const [shown, setShown] = useState(visit);
  const [shut, setShut] = useState(false);
  if (visit !== shown) { setShown(visit); setShut(false); if (visit) setFind(''); }
  const opening = shut ? null : visit;
  const onShut = useCallback(() => setShut(true), []);
  const navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadRole = useRef<ResourceRole | null>(null);

  const list = useMemo(() => resources.data ?? [], [resources.data]);
  const rows = useMemo(() => rowsOf(list, state.data?.sources ?? []), [list, state.data]);
  // A page only a link created sits under its deck and slide, not in the list of files. A file the author added keeps its
  // own line even when a link reads the same content.
  const files = rows.filter((x) => !ownedByLink(x.r));
  const linked = useMemo(() => new Map(list.filter((r) => r.linkedFrom).map((r) => [r.id, r])), [list]);
  const byId = new Map(list.map((r) => [r.id, r]));

  // A file that needed the author stays in the list for the visit, so settling it does not move the screen. A file the
  // author has open in its group stays there too: ticking a link in it must not lift it away from under the pointer.
  const seen = useRef(new Set<string>());
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  for (const x of rows) if (x.s.needsYou && !opened.has(x.r.id)) seen.current.add(x.r.id);
  const onOpen = useCallback((id: string, open: boolean) => setOpened((was) => {
    if (was.has(id) === open) return was;
    const next = new Set(was);
    if (open) next.add(id); else next.delete(id);
    return next;
  }), []);
  const need = [...files, ...rows.filter((x) => ownedByLink(x.r))].filter((x) => seen.current.has(x.r.id));
  const needCount = rows.filter((x) => x.s.needsYou).length;
  // A button that would open one more card is not worth its place.
  const showAll = allNeeds || need.length <= NEEDS_SHOWN + 1;
  const busy = rows.filter((x) => isBusy(x) && !seen.current.has(x.r.id));

  const ready = !!resources.data && !!state.data;
  // Opened as /sources/<file>: bring its line into view.
  const target = ready && !!rid && rows.some((x) => x.r.id === rid);
  useEffect(() => {
    if (target) document.getElementById(`file-${rid}`)?.scrollIntoView({ block: 'start' });
  }, [rid, target, visit]);

  const upload = useMutation({
    mutationFn: ({ picked, as }: { picked: File[]; as: ResourceRole }) => {
      const form = new FormData();
      form.set('role', as);
      for (const f of picked) form.append('file', f, f.name);
      return api('POST /api/projects/:id/resources', { params: { id: pid }, form });
    },
    onSuccess: (r) => toast(addedText(r)),
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
    // A refused file does not keep the others out.
    onSettled: () => { for (const queryKey of [qk.resources(pid), qk.sourcesState(pid), qk.project(pid)]) void qc.invalidateQueries({ queryKey }); },
  });
  const addFiles = (picked: FileList | File[] | null, as: ResourceRole) => {
    const all = [...(picked ?? [])];
    if (!all.length) return;
    const ok = all.filter((f) => /\.(pdf|docx|pptx|md|markdown)$/i.test(f.name));
    if (ok.length !== all.length) toast(skippedText(all.filter((f) => !ok.includes(f)).map((f) => f.name)), { ms: 9000 });
    if (ok.length) upload.mutate({ picked: ok, as });
  };
  /** Opens the file chooser. A better copy of a file takes that file's role. */
  const choose = (as: ResourceRole | null = null) => { uploadRole.current = as; fileInput.current?.click(); };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files, role); };

  // Without the list of links, the delete dialog cannot name the sources that go, so it says only that they go.
  const links = useQuery({ queryKey: qk.links(pid), queryFn: () => api('GET /api/projects/:id/links', { params: { id: pid } }), enabled: !!toDelete });
  const going = toDelete && links.data ? goesWithFile(toDelete.id, links.data, list) : null;
  const remove = useMutation({
    mutationFn: (r: Resource) => api('DELETE /api/resources/:rid', { params: { rid: r.id } }),
    onSuccess: (d, r) => { toast(deletedText(d)); setToDelete(null); actions.refresh(); if (rid === r.id) navigate(`/books/${pid}/sources`); },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });

  const detail = (row: Row): DetailProps => ({ pid, row, linked, mapRun: state.data?.mapRun ?? null, actions, onDelete: setToDelete });
  const first = ready && files.length === 0;
  const long = files.length > LONG;
  const needle = find.trim().toLowerCase();
  const found = needle ? files.filter((x) => x.r.filename.toLowerCase().includes(needle)) : null;

  const addRow = (
    <div className="so-add">
      <label className="so-inline" htmlFor="so-role">Role of new files</label>
      <select id="so-role" className="ui-select ui-select--sm" value={role} onChange={(e) => setRole(e.target.value as ResourceRole)}>
        {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
      </select>
      <button type="button" className={`ui-btn${first ? ' ui-btn--accent' : ''}`} onClick={() => choose()} disabled={upload.isPending}>{upload.isPending ? <><span className="ui-spinner" />Adding…</> : first ? 'Choose files' : 'Add more files'}</button>
      <button type="button" className="ui-btn" onClick={() => setLinkOpen(true)}><Icon name="link" />Add a link by hand</button>
    </div>
  );

  return (
    <div className={`ui-page so-page${dragging ? ' is-over' : ''}`} onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }} onDrop={onDrop}>
      <StepHead step="sources" lede="Add your course material and check what the builder could read." />
      <input ref={fileInput} type="file" multiple accept={ACCEPT} className="ui-sr" tabIndex={-1} aria-label="Choose source files" data-testid="source-file-input" onChange={(e) => { addFiles(e.target.files, uploadRole.current ?? role); uploadRole.current = null; e.target.value = ''; }} />

      {!ready && !resources.error && !state.error && <div className="ui-skeleton so-skeleton" aria-label="Loading the sources" />}
      {(resources.error || state.error) && (
        <div className="ui-banner ui-banner--danger" role="alert">
          <div className="ui-banner__body">
            <span>The sources could not be loaded. {errorText(resources.error ?? state.error)}</span>
            <div className="ui-banner__actions"><button type="button" className="ui-btn ui-btn--sm" onClick={() => { void resources.refetch(); void state.refetch(); }}>Try again</button></div>
          </div>
        </div>
      )}

      {first && (
        <section className="so-first" aria-labelledby="so-first-title">
          <h2 id="so-first-title" className="so-h2">Add your course material</h2>
          <p>Notes, slides and past exams as PDF, DOCX, PPTX or Markdown. Drop them here or choose them.</p>
          <p>{NOTICE}</p>
          {addRow}
        </section>
      )}

      {ready && files.length > 0 && (
        <>
          <Totals pid={pid} files={files} rows={rows} state={state.data!} needs={needCount} outdated={project?.topicsOutdated === true}>
            {(long || find) && (
              <label className="so-find">
                <span className="ui-sr">Find a file</span>
                <input className="ui-input" type="search" placeholder="Find a file" value={find} onChange={(e) => setFind(e.target.value)} />
              </label>
            )}
          </Totals>

          {found ? (
            <section className="so-block" aria-label="Files found">
              <p role="status">{found.length ? `${count(found.length, 'file')} with "${find.trim()}" in the name.` : `No file has "${find.trim()}" in its name.`}</p>
              {found.length > 0 && <FileList label="Files found" rows={found} detail={detail} rid={rid} opening={opening} onShut={onShut} onOpen={onOpen} />}
            </section>
          ) : (
            <>
              {need.length > 0 && (
                <section className="so-block so-needs ui-card" aria-labelledby="so-needs-title">
                  <div className="so-needs__head">
                    <h2 id="so-needs-title" tabIndex={-1} className="so-h2">Need you ({needCount})</h2>
                    <ReadAll pid={pid} rows={need} mapped={!!state.data!.topics} />
                  </div>
                  <ul className="so-needs__list" aria-label="Files that need you">
                    {need.filter((x, i) => showAll || i < NEEDS_SHOWN || x.r.id === rid).map((x) => (
                      <NeedCardOf key={x.r.id} detail={detail(x)} from={x.r.linkedFrom && ownedByLink(x.r) ? `Read from a link on ${unitOf(byId.get(x.r.linkedFrom.resourceId) ?? x.r)} ${x.r.linkedFrom.page + 1} of ${byId.get(x.r.linkedFrom.resourceId)?.filename ?? 'another file'}` : null} rid={rid} opening={opening} onShut={onShut} choose={choose} />
                    ))}
                  </ul>
                  {!showAll && <button type="button" className="ui-btn ui-btn--sm so-needs__more" onClick={() => setAllNeeds(true)}>Show all {need.length}</button>}
                </section>
              )}

              {/* With the groups closed, a file being read would be out of sight. In a short book its open line says it. */}
              {long && busy.length > 0 && (
                <section className="so-block" aria-label="Being read">
                  <h2 className="so-h2">Being read ({busy.length})</h2>
                  <ul className="so-busy">
                    {busy.map(({ r, s }) => (
                      <li key={r.id}><AiWorking>{isExtracting(r) ? 'reading on this computer' : 'reading'}</AiWorking><span className="ui-wrap">{r.filename}</span>
                        <span className="ui-muted">{isExtracting(r) ? 'Nothing is sent anywhere.' : listAnd([s.reading ? `${count(s.reading, unitOf(r))} with AI` : '', s.links.reading ? count(s.links.reading, 'link') : ''])}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {groupFiles(files).map((g) => {
                const label = g.key === 'left-out' ? 'Left out of the book' : ROLES.find((x) => x.value === g.key)!.label;
                return (
                  <div key={g.key} className="so-role">
                    <Fold title={label} level={2} meta={groupLine(g.rows, g.key === 'left-out')} defaultOpen={!long} openFor={g.rows.some((x) => x.r.id === rid && !seen.current.has(x.r.id)) ? opening : null}>
                      <FileList label={`${label} files`} rows={g.rows} detail={detail} rid={rid} opening={opening} onShut={onShut} listed={seen.current} onOpen={onOpen} />
                    </Fold>
                  </div>
                );
              })}
            </>
          )}

          {addRow}
          <details className="so-notice">
            <summary>What happens to a file you add</summary>
            <p className="ui-muted">{NOTICE}</p>
          </details>
        </>
      )}

      {ready && <NextStep pid={pid} files={files} rows={rows} state={state.data!} project={project} />}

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

function NeedCardOf({ detail, from, rid, opening, onShut, choose }: { detail: DetailProps; from: string | null; rid: string | undefined; opening: string | null; onShut: () => void; choose: (as: ResourceRole) => void }) {
  const named = detail.row.r.id === rid;
  const vision = useRouteLabel('vision');
  return <NeedCard {...detail} context={from} openFor={named ? opening : null} onShut={named ? onShut : () => {}} visionModel={modelsPhrase([vision]) || 'the vision model'} onBetterCopy={() => choose(detail.row.r.role)} />;
}

/** One action for every file with unread pages. Before the first map the block at the end offers it, so it is not repeated here. */
function ReadAll({ pid, rows, mapped }: { pid: string; rows: Row[]; mapped: boolean }) {
  const vision = useRouteLabel('vision');
  const reading = useReading(pid);
  // A file the author left out after it was listed here stays in the list, and is not sent.
  const unread = rows.filter((x) => inBook(x.r) && unreadOf(x.s).length > 0);
  if (!mapped || unread.length < 2) return null;
  const pages = unread.reduce((n, x) => n + unreadOf(x.s).length, 0);
  return (
    <div className="so-actions">
      <button type="button" className="ui-btn ui-btn--sm" disabled={reading.isPending} onClick={(e) => reading.mutate({ pages: unread.map((x) => ({ rid: x.r.id, idx: unreadOf(x.s) })), linksOf: [] }, { onSuccess: focusAfter(e.currentTarget, document.getElementById('so-needs-title')) })}>Read all {pagesCount(pages, unread)} with AI</button>
      <span className="ui-muted">Sends the images of {pagesCount(pages, unread)} from {count(unread.length, 'file')} to {modelsPhrase([vision]) || 'the vision model'}.</span>
    </div>
  );
}

function FileList({ label, rows, detail, rid, opening, onShut, listed, onOpen }: {
  label: string; rows: Row[]; detail: (row: Row) => DetailProps; rid: string | undefined; opening: string | null; onShut: () => void; listed?: Set<string>; onOpen: (id: string, open: boolean) => void;
}) {
  return (
    <ul className="so-files" aria-label={label}>
      {/* A file in the list above already has this id, which the address of a file scrolls to. */}
      {rows.map((x) => <FileLine key={x.r.id} row={x} detail={detail(x)} highlighted={x.r.id === rid} opening={opening} onShut={onShut} here={!listed?.has(x.r.id)} onOpen={onOpen} />)}
    </ul>
  );
}

function FileLine({ row, detail, highlighted, opening, onShut, here, onOpen }: { row: Row; detail: DetailProps; highlighted: boolean; opening: string | null; onShut: () => void; here: boolean; onOpen: (id: string, open: boolean) => void }) {
  const { r, s } = row;
  // A line that leaves the screen, with its group or behind a search, is no longer open.
  useEffect(() => () => onOpen(r.id, false), [r.id, onOpen]);
  return (
    <li className={`so-file${highlighted ? ' is-highlighted' : ''}`} id={here ? `file-${r.id}` : undefined}>
      <Fold title={r.filename} level={3} openFor={highlighted && here ? opening : null} onToggle={(open) => { onOpen(r.id, open); if (!open && highlighted && here) onShut(); }} badge={s.needsYou ? <WaitsForYou>Needs you</WaitsForYou> : isBusy(row) ? <AiWorking>reading</AiWorking> : undefined}
        meta={<>{fileLine(row)}{r.role === 'exams' && r.included && r.splitSessions !== null && !r.splitWarning && <> · <SplitFound r={r} /></>}</>}>
        <FileDetail {...detail} />
      </Fold>
    </li>
  );
}

/** The counts of the whole book, which need no list to be loaded. */
function Totals({ pid, files, rows, state, needs, outdated, children }: { pid: string; files: Row[]; rows: Row[]; state: SourcesState; needs: number; outdated: boolean; children: React.ReactNode }) {
  const t = totals(files, rows);
  const book = files.filter((x) => x.r.inBook ?? x.r.included);
  const pages = (n: number) => pagesCount(n, book);
  const lines: [string, string][] = [];
  if (t.read.pages) lines.push(['Read', `${pages(t.read.pages)} in ${count(t.read.files, 'file')}`]);
  if (t.unread.pages) lines.push(['Need AI reading', `${pages(t.unread.pages)} in ${count(t.unread.files, 'file')}`]);
  if (t.failed.pages) lines.push(['AI could not read', `${pages(t.failed.pages)} in ${count(t.failed.files, 'file')}`]);
  if (t.failedFiles) lines.push(['Could not be opened', count(t.failedFiles, 'file')]);
  if (t.reading) lines.push(['Being read now', pages(t.reading)]);
  if (t.leftOut) lines.push(['Left out', pages(t.leftOut)]);
  if (t.links.total) lines.push(['Links', `${t.links.total} found in ${count(t.links.files, 'file')}: ${linkCounts(t.links)}`]);
  const mappedAt = state.topics?.mappedAt ? new Date(state.topics.mappedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : null;
  lines.push(['Topics', state.topics ? `${state.topics.count}${mappedAt ? `, mapped on ${mappedAt}` : ''}${outdated ? ', before the sources changed' : ''}` : 'not mapped yet']);
  return (
    <section className="so-totals ui-card" aria-label="Totals">
      <h2 className="so-totals__title">{count(t.files, 'file')}, {pages(t.pages)}. {needs ? `${count(needs, 'file needs', 'files need')} you.` : 'Nothing waits for you.'}{t.excluded > 0 && <span className="ui-muted so-totals__out"> {t.excluded} left out of the book.</span>}</h2>
      <dl className="so-totals__list">
        {lines.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      {children}
      {state.topics && (
        <Fold title={`See the ${count(state.topics.count, 'topic')}`} level={3}>
          <TopicList pid={pid} />
        </Fold>
      )}
    </section>
  );
}

function TopicList({ pid }: { pid: string }) {
  const topics = useTopics(pid);
  if (topics.isLoading) return <div className="ui-skeleton" style={{ height: 60 }} />;
  if (topics.error) return <div className="ui-banner ui-banner--danger" role="alert">{errorText(topics.error)}</div>;
  return <ul className="so-topics" aria-label="Topics found">{(topics.data ?? []).map((t) => <li key={t.id}>{t.name}</li>)}</ul>;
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
