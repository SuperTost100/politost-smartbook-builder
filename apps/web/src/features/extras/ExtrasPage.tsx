import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useBlocker, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TextWithMath } from '../../reader/TextWithMath';
import type { Asset, ChapterEntry, Enrichment, PlacedFigure, QuestionCheck } from '@smartbuilder/domain';
import { api, apiUrl, errorText } from '../../lib/api';
import { checkText } from '../../lib/checkText';
import { qk, useAssets, useContents, useEnrichments } from '../../lib/queries';
import { useBookId, useDocumentTitle, useFocusWhenLost, useTabRow, useUnsavedWarning } from '../../lib/hooks';
import { Icon } from '../../components/Icon';
import { ConfirmDialog } from '../../components/Dialog';
import { useToast } from '../../components/Toast';
import './extras.css';

type Tab = 'figures' | 'ide' | 'graphs';
const tabOf = (search: string) => new URLSearchParams(search).get('tab') ?? 'figures';
const ORIGIN_LABEL: Record<Asset['origin'], string> = { plot: 'plot', structure: 'structure', diagram: 'diagram', stock: 'photo', 'generated-svg': 'generated', imported: 'imported' };

export default function ExtrasPage() {
  useDocumentTitle('Figures, code examples and graphs');
  const pid = useBookId();
  const [params, setParams] = useSearchParams();
  const tab = (['figures', 'ide', 'graphs'].includes(params.get('tab') ?? '') ? params.get('tab') : 'figures') as Tab;
  const assets = useAssets(pid);
  const contents = useContents(pid);
  const figures = useQuery({ queryKey: qk.placedFigures(pid), queryFn: () => api('GET /api/projects/:id/placed-figures', { params: { id: pid } }) });
  const placed = useMemo(() => withAssets(figures.data ?? [], contents.data?.chapters ?? [], assets.data ?? []), [figures.data, contents.data, assets.data]);
  const enr = useEnrichments(pid);
  const ide = (enr.data ?? []).filter((e) => e.kind === 'ide');
  const graphs = (enr.data ?? []).filter((e) => e.kind === 'graph');
  const tabList = useTabRow(tab, `${placed.length}:${ide.length}:${graphs.length}`);
  // A deleted card takes its Delete button with it, so focus goes to the selected tab, which reads the new count.
  const selectedTab = useRef<HTMLButtonElement>(null);
  useFocusWhenLost(selectedTab, `${ide.length}:${graphs.length}`);

  // The cards with an edit that is not saved. Another tab takes them off the page as another screen does, so both ask first.
  const [unsaved, setUnsaved] = useState<ReadonlySet<string>>(new Set());
  const onDirty = useCallback((id: string, dirty: boolean) => setUnsaved((s) => {
    if (s.has(id) === dirty) return s;
    const next = new Set(s);
    if (dirty) next.add(id); else next.delete(id);
    return next;
  }), []);
  useUnsavedWarning(unsaved.size > 0);
  const blocker = useBlocker(({ currentLocation: a, nextLocation: b }) => unsaved.size > 0 && (a.pathname !== b.pathname || tabOf(a.search) !== tabOf(b.search)));

  return (
    <div className="ui-page">
      <div className="ui-page__head">
        <div>
          <Link to={`/books/${pid}/manuscript`}>‹ Back to Write</Link>
          <h1 className="ui-screen-title">Figures, code examples and graphs</h1>
          <p className="ui-lede">What goes with the text of the book, in one place.</p>
        </div>
      </div>
      <div ref={tabList} className="ui-tabs ui-more" role="tablist" aria-label="Extras">
        {([['figures', `Figures (${placed.length})`], ['ide', `Code examples (${ide.length})`], ['graphs', `Graphs (${graphs.length})`]] as const).map(([t, l]) => (
          <button key={t} ref={tab === t ? selectedTab : undefined} type="button" role="tab" className="ui-tab" aria-selected={tab === t} onClick={() => setParams({ tab: t }, { replace: true })}>{l}</button>
        ))}
      </div>
      {tab === 'figures' && <Figures pid={pid} placed={placed} loading={assets.isLoading || contents.isLoading || figures.isLoading} error={assets.error ?? contents.error ?? figures.error} />}
      {tab === 'ide' && <EnrichmentList pid={pid} items={ide} loading={enr.isLoading} error={enr.error} kind="ide" onDirty={onDirty} />}
      {tab === 'graphs' && <EnrichmentList pid={pid} items={graphs} loading={enr.isLoading} error={enr.error} kind="graph" onDirty={onDirty} target={params.get('graph')} />}
      <ConfirmDialog open={blocker.state === 'blocked'} title="Leave without saving?" message="You changed a graph or a code example and did not save it." confirmLabel="Leave without saving" cancelLabel="Go on editing" danger onClose={() => blocker.reset?.()} onConfirm={() => blocker.proceed?.()} />
    </div>
  );
}

function Checks({ checks, of }: { checks: QuestionCheck[]; of: 'figure' | 'graph' | 'ide' }) {
  if (checks.length === 0) return <p className="ui-muted ex-nocheck">No checks have run.</p>;
  return (
    <ul className="ex-checks">
      {checks.map((c, i) => {
        const { name, detail } = checkText(c, of);
        return <li key={i} className={c.ok ? 'is-ok' : 'is-bad'}><Icon name={c.ok ? 'check' : 'x'} size={13} /><span><strong>{name}</strong>: {detail}</span></li>;
      })}
    </ul>
  );
}

interface Placed { key: string; asset: Asset; nodeId: string; where: string; number: string | null }

/** The placed figures whose asset is known, with the section they are in. */
function withAssets(figures: PlacedFigure[], chapters: ChapterEntry[], assets: Asset[]): Placed[] {
  const byFile = new Map(assets.map((a) => [a.filename, a]));
  const where = new Map(chapters.flatMap((c) => [[c.chapterId, `${c.number}. ${c.title}, introduction`] as const, ...c.sections.map((s, i) => [s.sectionId, `${c.number}.${i + 1} ${s.title}`] as const)]));
  return figures.flatMap((f) => {
    const asset = byFile.get(f.filename);
    return asset ? [{ key: `${f.nodeId}:${f.block}`, asset, nodeId: f.nodeId, where: where.get(f.nodeId) ?? 'the text', number: f.number }] : [];
  });
}

function Figures({ pid, placed, loading, error }: { pid: string; placed: Placed[]; loading: boolean; error: unknown }) {
  return (
    <div className="ui-stack">
      <p className="ui-muted">The figures the text of the book shows now. To change one, open it in its section: every change there is a version of the section, so you can go back in its History.</p>
      {loading && <div className="ui-skeleton" style={{ height: 160 }} />}
      {!!error && <div className="ui-banner ui-banner--danger" role="alert">{errorText(error)}</div>}
      {!loading && !error && placed.length === 0 && <div className="ui-empty"><p className="ui-empty__text">No figures in the text yet. Drafting adds plots and diagrams where the text needs them, and you can add your own from a section: More, then Add a figure.</p></div>}
      <ul className="ex-grid">{placed.map((f) => <li key={f.key}><FigureCard pid={pid} f={f} /></li>)}</ul>
    </div>
  );
}

function FigureCard({ pid, f }: { pid: string; f: Placed }) {
  const a = f.asset;
  return (
    <article className="ex-card ui-card">
      <div className="sb-figure-frame ex-fig"><img src={apiUrl('GET /api/assets/:assetId/file', { params: { assetId: a.id } })} alt={a.alt || a.filename} loading="lazy" /></div>
      <div className="ex-card__body">
        <div className="ui-row"><span className="ex-where ui-wrap">{f.number ? `Fig. ${f.number}` : 'No number'} in {f.where}</span><span className="ui-badge">{ORIGIN_LABEL[a.origin]}</span></div>
        <p className={`ex-caption${a.caption.trim() ? '' : ' ui-muted'}`}><TextWithMath text={a.caption.trim() || 'No caption'} /></p>
        <span className="ui-mono ui-wrap ex-fname">{a.filename}</span>
        <Checks checks={a.checks} of="figure" />
        <div><Link className="ui-btn ui-btn--sm" to={`/books/${pid}/manuscript/${f.nodeId}?figure=${encodeURIComponent(a.filename)}`}>Edit in its section</Link></div>
      </div>
    </article>
  );
}

type OnDirty = (id: string, dirty: boolean) => void;

/** `target`: the card the address names, which the page opens at. */
function EnrichmentList({ pid, items, loading, error, kind, onDirty, target }: { pid: string; items: Enrichment[]; loading: boolean; error: unknown; kind: 'ide' | 'graph'; onDirty: OnDirty; target?: string | null }) {
  return (
    <div className="ui-stack">
      {loading && <div className="ui-skeleton" style={{ height: 160 }} />}
      {!!error && <div className="ui-banner ui-banner--danger" role="alert">{errorText(error)}</div>}
      {!loading && items.length === 0 && <div className="ui-empty"><p className="ui-empty__text">{kind === 'ide' ? 'No code examples yet. Turn them on in Setup and drafting adds runnable examples to the sections that need them.' : 'No graphs yet. Turn them on in Setup and drafting adds function plots where they help.'}</p></div>}
      <ul className="ex-list">{items.map((e) => <li key={e.id}><EnrichmentCard e={e} pid={pid} onDirty={onDirty} target={e.id === target} /></li>)}</ul>
    </div>
  );
}

function EnrichmentCard({ e, pid, onDirty, target }: { e: Enrichment; pid: string; onDirty: OnDirty; target: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!target) return;
    heading.current?.scrollIntoView({ block: 'start' });
    heading.current?.focus({ preventScroll: true });
  }, [target]);
  const qc = useQueryClient();
  const toast = useToast();
  const stored = JSON.stringify(e.payload, null, 2);
  const [text, setText] = useState(stored);
  // A save or an accept stores the payload as the formatter writes it. The field follows the stored payload while the
  // author has not edited it, so the card does not count the formatter's changes as unsaved edits.
  const base = useRef(stored);
  useEffect(() => {
    const before = base.current;
    if (stored === before) return;
    setText((t) => (t === before ? stored : t));
    base.current = stored;
  }, [stored]);
  const [confirm, setConfirm] = useState(false);
  let parsed: Record<string, unknown> | null = null;
  let parseError: string | null = null;
  try { const v = JSON.parse(text) as unknown; if (v && typeof v === 'object' && !Array.isArray(v)) parsed = v as Record<string, unknown>; else parseError = 'The payload must be a JSON object.'; } catch (err) { parseError = (err as Error).message; }
  const dirty = text !== stored;
  useEffect(() => { onDirty(e.id, dirty); return () => onDirty(e.id, false); }, [e.id, dirty, onDirty]);
  const save = useMutation({
    mutationFn: (_sent: string) => api('PATCH /api/enrichments/:eid', { params: { eid: e.id }, body: { payload: parsed! } }),
    // The field shows what was stored, formatted, so the card is not left with an unsaved edit. Text typed while the save
    // was on its way stays.
    onSuccess: (row, sent) => { const saved = JSON.stringify(row.payload, null, 2); base.current = saved; setText((t) => (t === sent ? saved : t)); toast('Saved'); void qc.invalidateQueries({ queryKey: qk.enrichments(pid) }); },
    onError: (er) => toast(errorText(er), { tone: 'danger' }),
  });
  // "Accept anyway" accepts the findings this card lists, warnings included, so the graph ships as it is. It sends no payload:
  // the service accepts those of the stored graph's findings, so a card behind another tab's save neither writes its older
  // graph back nor accepts a finding it never showed (those stay listed after the refresh). Several findings can share a
  // key (fifteen copies of one trace make 105), so each key is sent once.
  const accept = useMutation({
    mutationFn: () => api('PATCH /api/enrichments/:eid', { params: { eid: e.id }, body: { acceptLint: [...new Set(e.lintOpen.map((f) => f.key))] } }),
    onSuccess: () => { toast('Accepted'); setRefocus('Stop accepting'); void qc.invalidateQueries({ queryKey: qk.enrichments(pid) }); },
    onError: (er) => toast(errorText(er), { tone: 'danger' }),
  });
  // "Stop accepting" takes one finding out of the accepted list, so it fails the graph and reaches the export report again.
  // It sends no payload, so the service works on the graph as stored.
  const stop = useMutation({
    mutationFn: (key: string) => api('PATCH /api/enrichments/:eid', { params: { eid: e.id }, body: { stopAccepting: [key] } }),
    onSuccess: () => { toast('No longer accepted'); setRefocus('Accept anyway'); void qc.invalidateQueries({ queryKey: qk.enrichments(pid) }); },
    onError: (er) => toast(errorText(er), { tone: 'danger' }),
  });
  // The button pressed goes away with the finding it moved, so focus goes to the button that undoes it once the card shows it.
  const lintBox = useRef<HTMLDivElement>(null);
  const [refocus, setRefocus] = useState<string | null>(null);
  useEffect(() => {
    if (!refocus) return;
    const next = [...lintBox.current?.querySelectorAll('button') ?? []].find((b) => b.textContent === refocus);
    if (next) { next.focus(); setRefocus(null); }
  });
  const lintOpen = e.kind === 'graph' && e.lintOpen.length > 0;
  const lintAccepted = e.kind === 'graph' && e.lintAcceptedFindings.length > 0;
  const finding = (f: Enrichment['lintOpen'][number]) => <><strong>{f.code}</strong>{f.trace ? ` on "${f.trace}"` : ''}: {f.detail}</>;
  const remove = useMutation({
    mutationFn: () => api('DELETE /api/enrichments/:eid', { params: { eid: e.id } }),
    onSuccess: () => { toast('Deleted'); setConfirm(false); void qc.invalidateQueries({ queryKey: qk.enrichments(pid) }); },
    onError: (er) => toast(errorText(er), { tone: 'danger' }),
  });
  const title = typeof e.payload.title === 'string' ? e.payload.title : e.id.slice(0, 8);
  const noun = e.kind === 'ide' ? 'example' : 'graph';
  const language = typeof e.payload.language === 'string' ? e.payload.language : null;
  const code = typeof e.payload.code === 'string' ? e.payload.code : null;
  const type = typeof e.payload.type === 'string' ? e.payload.type : null;
  return (
    <article className="ex-enr ui-card">
      <header className="ex-enr__head">
        <h3 ref={heading} tabIndex={-1} className="ui-panel-title ui-wrap">{title}</h3>
        {language && <span className="ui-badge ui-badge--mono">{language}</span>}
        {type && <span className="ui-badge ui-badge--mono">{type}</span>}
        <span className={`ui-badge ui-badge--${e.status === 'verified' ? 'success' : e.status === 'issue' ? 'danger' : 'neutral'}`}>{e.status}</span>
      </header>
      <div className="ex-enr__cols">
        <div className="ui-field">
          <label className="ui-field__label" htmlFor={`json-${e.id}`}>{e.kind === 'ide' ? 'Example (JSON)' : 'Graph payload (JSON)'}</label>
          <textarea id={`json-${e.id}`} className="ui-textarea ui-textarea--mono ex-json" rows={Math.min(18, Math.max(6, text.split('\n').length))} spellCheck={false} value={text} onChange={(ev) => setText(ev.target.value)} aria-invalid={!!parseError} />
          {parseError && <span className="ex-bad" role="alert">{parseError}</span>}
        </div>
        <div className="ui-stack">
          {e.kind === 'ide' && code && (<div><div className="ui-meta">Code preview</div><pre className="ui-pre ex-code">{code}</pre></div>)}
          {e.kind === 'graph' && <p className="ui-muted">Graphs are evaluated when the book is checked and drawn in the reader. Figures of origin plot appear on the Figures tab.</p>}
          <div><div className="ui-meta">Check results</div><Checks checks={e.checks} of={e.kind} /></div>
          {(lintOpen || lintAccepted) && !dirty && (
            <div ref={lintBox} className="ui-stack">
              <div>
                <div className="ui-meta">Problems in the graph data</div>
                {lintOpen && <p className="ui-muted ex-lint-hint">Accept them only if the graph is right as it is. Accepted findings stop failing the graph and leave the export report.</p>}
                <ul className="ex-checks">
                  {e.lintOpen.map((f) => <li key={f.key} className="is-warn"><Icon name="alert" size={13} /><span>{finding(f)}</span></li>)}
                  {e.lintAcceptedFindings.map((f) => (
                    <li key={f.key} className="is-accepted">
                      <Icon name="check" size={13} />
                      <span><span className="ui-badge ex-accepted">accepted</span> {finding(f)}</span>
                      <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost ex-unaccept" disabled={stop.isPending} onClick={() => stop.mutate(f.key)}>Stop accepting</button>
                    </li>
                  ))}
                </ul>
              </div>
              {lintOpen && <div><button type="button" className="ui-btn ui-btn--sm" disabled={accept.isPending} onClick={() => accept.mutate()}>Accept anyway</button></div>}
            </div>
          )}
        </div>
      </div>
      <div className="ui-row">
        <button type="button" className="ui-btn ui-btn--sm ui-btn--accent" disabled={!dirty || !!parseError || save.isPending} onClick={() => save.mutate(text)}>Save</button>
        <button type="button" className="ui-btn ui-btn--sm" disabled={!dirty} onClick={() => setText(stored)}>Revert</button>
        <span className="ui-grow" />
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost ui-btn--danger" aria-label={`Delete ${noun} "${title}"`} onClick={() => setConfirm(true)}><Icon name="trash" />Delete</button>
      </div>
      <ConfirmDialog open={confirm} title={`Delete ${noun}`} message={<span className="ui-wrap">The {noun} "{title}" is removed from the book and cannot be restored.</span>} confirmLabel="Delete" danger busy={remove.isPending} onClose={() => setConfirm(false)} onConfirm={() => remove.mutate()} />
    </article>
  );
}
