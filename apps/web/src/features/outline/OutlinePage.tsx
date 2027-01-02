import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useBlocker, useLocation } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { STEP_LABEL, type Outline, type OutlineChapter, type OutlineLoss, type ProjectSummary } from '@smartbuilder/domain';
import { ApiRequestError, api, errorText, isConflict } from '../../lib/api';
import { qk, reviewKeys, useProgram, useProject, useResources, useRuns, useTopics } from '../../lib/queries';
import { coverage, emptyOutline, move, newChapter, programCoverage, putBack, removeSections, sourceStanding } from '../../lib/outline';
import { onDay, plural, TERMINAL_RUN } from '../../lib/format';
import { bookPath, jobHold, STEP_SCREEN, stepNumber } from '../../lib/stage';
import { useBookId, useDocumentTitle } from '../../lib/hooks';
import { Icon } from '../../components/Icon';
import { ConfirmDialog } from '../../components/Dialog';
import { AiWorking, Fold, NextBlock, StepHead, WaitsForYou } from '../../components/Path';
import { useToast } from '../../components/Toast';
import { useRouteLabel } from '../sources/data';
import { inBook, modelsPhrase } from '../sources/model';
import { chapterList, ChapterFold, SourceChoice, whyBare, type OutlineContext } from './ChapterFold';
import { focusFirst, focusLater } from './fields';
import { LossDialog, ProgramCoverage, RemovedSections, SourceIndexes, TopicCoverage } from './panels';
import { useOutlineDraft, type SaveState } from './useOutlineDraft';
import './outline.css';

/** The list an approval was refused with, when it waits for the author's yes. */
const lossOf = (e: unknown) => (e instanceof ApiRequestError && e.code === 'confirm_approval' ? e.details as OutlineLoss : null);
const chapterButton = (c: OutlineChapter | undefined) => (c ? [`#ol-chapter-${c.id} .pt-fold__btn`] : []);
const ADD_CHAPTER = '.ol-chapters > .ol-add';

/** Where focus goes after sections left: to the section beside the one removed, then to their chapter or the one beside it. */
function besideRemoved(o: Outline, ids: string[]): string[] {
  const ci = o.chapters.findIndex((c) => c.sections.some((s) => ids.includes(s.id)));
  const sections = o.chapters[ci]?.sections ?? [];
  const i = sections.findIndex((s) => ids.includes(s.id));
  const near = ids.length === 1 ? [sections[i + 1], sections[i - 1]].filter((s) => s).map((s) => `#ol-edit-${s.id}`) : [];
  return [...near, ...[ci, ci + 1, ci - 1].flatMap((k) => chapterButton(o.chapters[k])), ADD_CHAPTER];
}

export default function OutlinePage() {
  useDocumentTitle('Outline');
  const pid = useBookId();
  const qc = useQueryClient();
  const toast = useToast();
  const edit = useOutlineDraft(pid);
  const { query: outlineQ, current, draft, conflict, update } = edit;
  const topicsQ = useTopics(pid);
  const resourcesQ = useResources(pid);
  const project = useProject(pid);
  const programQ = useProgram(pid);

  /** A link from Write leads to the removed sections, which the page lists only while the outline is edited. */
  const toRemoved = useLocation().hash === '#ol-removed';
  /** The author pressed Back to editing on an approved outline. */
  const [reopened, setReopened] = useState(toRemoved);
  const [editing, setEditing] = useState<string | null>(null);
  const [openChapters, setOpenChapters] = useState<Set<string>>(new Set());
  const [openPanel, setOpenPanel] = useState<Set<string>>(new Set(toRemoved ? ['ol-removed'] : []));
  const [replan, setReplan] = useState(false);

  const topics = topicsQ.data ?? [];
  const resources = useMemo(() => (resourcesQ.data ?? []).filter(inBook), [resourcesQ.data]);
  const topicById = useMemo(() => new Map((topicsQ.data ?? []).map((t) => [t.id, t])), [topicsQ.data]);
  // The service reads the same facts at the approval; until they are here the page claims nothing about the sections.
  const outsideEverywhere = project.data?.options.outsideMaterial;
  const standing = useMemo(
    () => (draft && topicsQ.data && resourcesQ.data && outsideEverywhere !== undefined ? sourceStanding(draft, topicsQ.data, new Set(resources.map((r) => r.id)), outsideEverywhere) : null),
    [draft, topicsQ.data, resourcesQ.data, resources, outsideEverywhere],
  );
  // Items from an earlier reading stay in use while a new one runs or fails, as in the service.
  const programItems = programQ.data?.items ?? [];

  const programLinked = useMemo(() => {
    const own = (draft?.chapters ?? []).flatMap((c) => c.sections).filter((s) => s.role !== 'exam-guide');
    return programItems.length > 0 && own.filter((s) => s.programItems.length).length * 2 > own.length;
  }, [draft, programItems.length]);

  const approved = !!current?.approvedAt && !edit.waiting;
  const readOnly = approved && !reopened;
  const approvedBefore = !!current?.approvedAt || (outlineQ.data?.history ?? []).some((h) => h.approvedAt);
  const run = project.data?.activeRun;
  const planning = run?.kind === 'plan' && !TERMINAL_RUN.has(run.status) ? run : null;
  const hold = planning && jobHold(planning);

  const refresh = () => { for (const key of [qk.outline(pid), qk.project(pid), qk.contents(pid), ['section', pid], reviewKeys.overview(pid), reviewKeys.lists(pid)]) void qc.invalidateQueries({ queryKey: key }); };

  const [loss, setLoss] = useState<OutlineLoss | null>(null);
  const approve = useMutation({
    mutationFn: async (confirmed: string[]) => {
      // A save that fails has already said why, and one that is still open shows as Saving.
      if (!(await edit.flush())) return null;
      return api('POST /api/projects/:id/outline/approve', { params: { id: pid }, body: { revId: edit.revId()!, confirmed } });
    },
    onSuccess: (rev) => { setLoss(null); if (!rev) return; justApproved.current = true; setReopened(false); setEditing(null); toast('Outline approved'); refresh(); },
    onError: (e) => {
      const asks = lossOf(e);
      setLoss(asks);
      if (asks) return;
      toast(errorText(e), { tone: 'danger' });
      if (isConflict(e)) void outlineQ.refetch();
    },
  });
  // Approve goes away when the approved outline arrives, so focus moves to the next step.
  const justApproved = useRef(false);
  useEffect(() => { if (readOnly && justApproved.current) { justApproved.current = false; focusFirst('#ol-next'); } }, [readOnly]);

  const plan = useMutation({
    mutationFn: async () => {
      if (draft && !(await edit.flush())) throw new Error('Your last change to the outline is not saved, so nothing was started.');
      return api('POST /api/projects/:id/runs', { params: { id: pid }, body: { kind: 'plan' } });
    },
    onSuccess: () => { setReplan(false); void qc.invalidateQueries({ queryKey: qk.project(pid) }); void qc.invalidateQueries({ queryKey: qk.runs(pid) }); },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });

  // Moving to another screen saves first, and asks only when the save fails.
  const [asking, setAsking] = useState(false);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => edit.waiting && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state !== 'blocked') { setAsking(false); return; }
    let live = true;
    void edit.flush().then((ok) => { if (!live) return; if (ok) blocker.proceed(); else setAsking(true); });
    return () => { live = false; };
  }, [blocker.state]); // eslint-disable-line react-hooks/exhaustive-deps
  // The question came because the author was still typing. Once that is saved too, nothing is left to ask.
  useEffect(() => { if (asking && !edit.waiting) blocker.proceed?.(); }, [asking, edit.waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Takes sections or a chapter out, with a way back that keeps the edits made meanwhile. */
  const takeOut = (after: Outline, what: string, focus: string[]) => {
    const before = draft!;
    update(() => after);
    setEditing(null);
    focusFirst(...focus);
    toast(`${what} removed`, { ms: 10_000, action: { label: 'Undo', onClick: () => update((o) => putBack(o, before, after)) } });
  };

  const ctx: OutlineContext = {
    pid, topics, topicById, resources, programItems, programKnown: programQ.data !== undefined, programLinked, standing, editing, setEditing, readOnly,
    allowOutside: (ids, allow = true) => update((o) => ({
      ...o,
      chapters: o.chapters.map((c) => ({ ...c, sections: c.sections.map((s) => { if (!ids.includes(s.id)) return s; const { outside: _, ...rest } = s; return allow ? { ...rest, outside: true } : rest; }) })),
    })),
    remove: (ids, from) => takeOut(removeSections(draft!, new Set(ids)), plural(ids.length, 'section'), from ? ['#ol-standing', ADD_CHAPTER] : besideRemoved(draft!, ids)),
    chosen: (ids, from) => focusFirst(...(from ? ['#ol-standing'] : [...(ids.length === 1 ? [`#ol-edit-${ids[0]}`] : []), ...chapterButton(draft!.chapters.find((c) => c.sections.some((s) => s.id === ids[0])))])),
  };

  const toggle = (set: Set<string>, id: string, on: boolean) => { const next = new Set(set); if (on) next.add(id); else next.delete(id); return next; };
  const showPanel = (id: string) => {
    setOpenPanel((s) => toggle(s, id, true));
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));
  };
  const changeChapter = (ci: number, next: OutlineChapter) => update((o) => {
    const chapters = o.chapters.map((c, i) => (i === ci ? next : c));
    // An item a section now teaches is no longer left out (the planner applies the same rule).
    const taught = new Set(chapters.flatMap((c) => c.sections.flatMap((s) => s.programItems)));
    return { ...o, chapters, programExclusions: o.programExclusions.filter((e) => !taught.has(e.item)) };
  });
  const addChapter = () => {
    const slugs = new Set(draft!.chapters.map((c) => c.slug));
    let n = draft!.chapters.length + 1;
    while (slugs.has(`chapter-${n}`)) n++;
    const c = newChapter(n);
    update((o) => ({ ...o, chapters: [...o.chapters, c] }));
    setOpenChapters((s) => toggle(s, c.id, true));
    setEditing(c.id);
    focusLater(`ol-ch-${c.id}`);
  };
  const startEmpty = () => { const c = newChapter(1); edit.start({ ...emptyOutline(), chapters: [c] }); setOpenChapters(new Set([c.id])); setEditing(c.id); };

  const sections = draft?.chapters.reduce((n, c) => n + c.sections.length, 0) ?? 0;
  const openCount = standing?.open.size ?? 0;

  return (
    <div className="ui-page ol-page">
      <StepHead step="outline" lede={readOnly ? 'The chapters and sections of the book, and the sources each section comes from.' : 'Check the chapters and sections the builder proposes, then approve them.'} />

      {conflict && (
        <div className="ui-banner ui-banner--warning ol-conflict" role="alert">
          <div className="ui-banner__body">
            <span className="ui-banner__title">The outline changed somewhere else</span>
            <span>Your last changes are still here and are not saved. Load the other version, or save yours over it.</span>
            <div className="ui-banner__actions">
              <button type="button" className="ui-btn ui-btn--sm" disabled={edit.resolving} onClick={() => void edit.loadLatest()}>Load the other version</button>
              <button type="button" className="ui-btn ui-btn--sm" disabled={edit.resolving} onClick={() => void edit.saveOver()}>Save my version over it</button>
            </div>
          </div>
        </div>
      )}
      {outlineQ.isLoading && <div className="ui-skeleton" style={{ height: 240 }} />}
      {outlineQ.error && !draft && <div className="ui-banner ui-banner--danger" role="alert">The outline could not be loaded. {errorText(outlineQ.error)}</div>}
      {topicsQ.error && !topicsQ.data && <div className="ui-banner ui-banner--danger" role="alert">The topics could not be loaded. {errorText(topicsQ.error)} Reload the page to try again.</div>}

      {draft && (
        <>
          {sections > 0 && <Standing ctx={ctx} outline={draft} onShow={showPanel} />}
          {!readOnly && <SaveLine state={edit.state} onRetry={() => void edit.flush()} hidden={!!conflict} />}
          <div className="ol-chapters" role="group" aria-label="Chapters">
            {draft.chapters.map((ch, ci) => (
              <ChapterFold
                key={ch.id}
                ctx={ctx}
                chapter={ch}
                index={ci}
                count={draft.chapters.length}
                open={openChapters.has(ch.id)}
                onToggle={(on) => setOpenChapters((s) => toggle(s, ch.id, on))}
                takenSlugs={draft.chapters.filter((c) => c.id !== ch.id).map((c) => c.slug)}
                onChange={(next) => changeChapter(ci, next)}
                onMove={(dir) => { update((o) => ({ ...o, chapters: move(o.chapters, ci, dir) })); focusLater(`ol-ch-${ch.id}`); }}
                onDelete={() => takeOut({ ...draft, chapters: draft.chapters.filter((c) => c.id !== ch.id) }, `Chapter ${ci + 1}`, [...chapterButton(draft.chapters[ci + 1]), ...chapterButton(draft.chapters[ci - 1]), ADD_CHAPTER])}
              />
            ))}
            {!readOnly && <button type="button" className="ui-btn ol-add" onClick={addChapter}><Icon name="plus" />Add chapter</button>}
          </div>

          <div className="ol-panels" role="group" aria-label="Checks and reference">
            {!readOnly && <RemovedSections id="ol-removed" arriving={toRemoved} open={openPanel.has('ol-removed')} onToggle={(on) => setOpenPanel((s) => toggle(s, 'ol-removed', on))} outline={draft} saved={current?.outline} update={update} onBack={(n) => setOpenChapters((s) => toggle(s, n.chapter.id, true))} />}
            <Panels ctx={ctx} outline={draft} open={openPanel} onToggle={(id, on) => setOpenPanel((s) => toggle(s, id, on))} update={update} examSessions={outlineQ.data?.examSessions ?? 0} />
          </div>
        </>
      )}

      {!outlineQ.isLoading && (draft || !outlineQ.error) && (
        planning ? (
          <NextBlock action={<Link className="ui-btn" to={`/books/${pid}/run/${planning.id}`}>Open job</Link>}>
            <span>{hold?.tone === 'waiting' ? <WaitsForYou>{sentence(hold.text)}</WaitsForYou> : hold?.tone === 'paused' ? <span className="ui-badge">{sentence(hold.text)}</span> : <AiWorking />}</span>
            <strong>{hold?.tone === 'waiting' ? `The job that plans the outline ${hold.text}.` : hold?.tone === 'paused' ? `The job that plans the outline is ${hold.text}.` : 'The outline is being planned from your sources.'}</strong>
            <span>{planning.waiting ? planning.waiting.reason : draft ? 'It takes the place of this one when the job ends.' : 'It shows here when the job ends. You can leave this page.'}</span>
          </NextBlock>
        ) : !draft ? (
          <FirstOutline pid={pid} hasSources={resources.some((r) => r.status === 'ready')} sourcesKnown={!!resourcesQ.data} topics={topicsQ.data?.length} topicsFailed={!!topicsQ.error} items={programItems.length} busy={plan.isPending} onGenerate={() => plan.mutate()} onStart={startEmpty} />
        ) : approved ? (
          <ApprovedNext pid={pid} project={project.data} at={current!.approvedAt!} chapters={draft.chapters.length} sections={sections} editing={reopened} onEdit={() => { setReopened(true); focusFirst('#ol-stop'); }} onStop={() => { setReopened(false); setEditing(null); focusFirst('#ol-reopen'); }} onReplan={() => setReplan(true)} />
        ) : (
          <NextBlock action={<>
            <button type="button" id="ol-approve" className="ui-btn ui-btn--accent" onClick={() => approve.mutate([])} disabled={!sections || openCount > 0 || !!conflict || approve.isPending} aria-describedby="ol-why">Approve outline</button>
            {topics.length > 0 && <button type="button" className="ui-btn" onClick={() => setReplan(true)}>Generate again</button>}
          </>}>
            <strong id="ol-why">{conflict ? 'The outline changed somewhere else, so it cannot be approved yet.' : !sections ? 'The outline has no sections yet.' : openCount ? `The outline is not approved, and ${plural(openCount, 'section')} still ${openCount === 1 ? 'needs' : 'need'} a choice.` : 'The outline is not approved.'}</strong>
            <span>{conflict ? 'Load the other version or save yours over it first, in the notice at the top.' : approvedBefore ? 'The book keeps the outline you approved before until you approve this one.' : 'Approving opens step 4, Write. Nothing is written before that.'}</span>
          </NextBlock>
        )
      )}

      <ConfirmDialog
        open={replan}
        title="Generate the outline again?"
        message={<>
          <p>The builder proposes a new outline, and it takes the place of this one with the changes you made to it. {approvedBefore ? 'The book keeps the outline you approved until you approve the new one. Sections already written stay with the outline they were written for.' : ''}</p>
          <PlanSends />
        </>}
        confirmLabel="Generate again"
        busy={plan.isPending}
        onConfirm={() => plan.mutate()}
        onClose={() => setReplan(false)}
      />
      <LossDialog
        loss={loss}
        busy={approve.isPending}
        onConfirm={() => loss && approve.mutate([...loss.leavesOut.map((n) => n.nodeId), ...loss.emptyChapters.map((c) => c.id)])}
        onClose={() => { setLoss(null); focusFirst('#ol-approve'); }}
      />
      <ConfirmDialog
        open={asking}
        title="Leave without saving?"
        message={`Your last changes to the outline are not saved. ${edit.state.kind === 'failed' ? edit.state.reason : ''} If you leave this page, they are lost.`}
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
        danger
        onConfirm={() => blocker.proceed?.()}
        onClose={() => { setAsking(false); blocker.reset?.(); }}
      />
    </div>
  );
}

function SaveLine({ state, onRetry, hidden }: { state: SaveState; onRetry: () => void; hidden: boolean }) {
  if (hidden) return null;
  return (
    <p className={`ol-save${state.kind === 'failed' ? ' is-failed' : ''}`} role="status">
      {state.kind === 'failed'
        ? <>Not saved. {state.reason} <button type="button" className="ui-btn ui-btn--link" onClick={onRetry}>Try again</button></>
        : state.kind === 'saved' ? 'Changes are saved as you type.' : 'Saving…'}
    </p>
  );
}

/** How many sections have source material, what the rest need, and the coverage of the program and the topics. */
function Standing({ ctx, outline, onShow }: { ctx: OutlineContext; outline: Outline; onShow: (panel: string) => void }) {
  const { standing, programItems, programLinked, topics, readOnly } = ctx;
  const program = useMemo(() => programCoverage(outline, programItems), [outline, programItems]);
  const covered = useMemo(() => coverage(outline, topics), [outline, topics]);
  if (!standing) return <div className="ui-skeleton" style={{ height: 96 }} />;
  const open = [...standing.open];
  const bare = outline.chapters.flatMap((c) => c.sections).filter((s) => standing.open.has(s.id));
  const chapters = outline.chapters.flatMap((c, i) => (c.sections.some((s) => standing.open.has(s.id)) ? [i + 1] : []));
  const outside = outline.chapters.flatMap((c) => c.sections).filter((s) => !standing.covered.has(s.id) && s.outside).length;
  const inSection = (rows: { sections: unknown[]; excludedReason: string | null }[]) => ({ done: rows.filter((r) => r.sections.length).length, gaps: rows.filter((r) => !r.sections.length && r.excludedReason === null).length });
  const p = inSection(program);
  const t = inSection(covered);
  return (
    <section className="ui-card ui-card--pad ol-standing" aria-label="Source material">
      <h2 id="ol-standing" tabIndex={-1} className="ui-panel-title">{standing.covered.size} of {standing.total} sections have source material.</h2>
      {outside > 0 && <p>{plural(outside, 'section')} {outside === 1 ? 'uses' : 'use'} outside material, as you allowed.</p>}
      {!readOnly && open.length > 0 && (
        <>
          <p><strong>{plural(open.length, 'section')} in {chapterList(chapters)} {open.length === 1 ? 'has' : 'have'} none.</strong> {whyBare(bare)} The writer would have nothing to write from.</p>
          <p>{open.length === 1 ? 'Choose here, or in its chapter below:' : `Choose for ${open.length === 2 ? 'both' : `all ${open.length}`} here, or chapter by chapter below:`}</p>
          <SourceChoice ctx={ctx} ids={open} removeLabel={open.length === 1 ? 'Remove it' : 'Remove them'} them={open.length > 1} from="standing" />
          <p className="ui-muted ol-hint">If you add sources, map the topics again on Sources. Then link the new topics to the sections here, or generate the outline again.</p>
        </>
      )}
      <div className="ui-muted">
        {programItems.length > 0 && <p>{programLinked || p.done * 2 > programItems.length ? `Course program: ${p.done} of ${programItems.length} items have a section.` : `Course program: only ${p.done} of ${programItems.length} items are linked to a section. To see whether the book covers the others, use "Check against the course program" on Review.`}{p.gaps > 0 && <> <button type="button" className="ui-btn ui-btn--link" onClick={() => onShow('ol-program')}>See the {p.gaps === 1 ? 'one' : p.gaps} without</button></>}</p>}
        {topics.length > 0 && <p>Topics: {t.done} of {topics.length} are in a section.{t.gaps > 0 && <> <button type="button" className="ui-btn ui-btn--link" onClick={() => onShow('ol-topics')}>See the {t.gaps === 1 ? 'one' : t.gaps} without</button></>}</p>}
      </div>
    </section>
  );
}

function Panels({ ctx, outline, open, onToggle, update, examSessions }: { ctx: OutlineContext; outline: Outline; open: Set<string>; onToggle: (id: string, on: boolean) => void; update: (fn: (o: Outline) => Outline) => void; examSessions: number }) {
  const { programItems, topics, resources, readOnly } = ctx;
  const line = (rows: { sections: unknown[]; excludedReason: string | null }[]) => {
    const gaps = rows.filter((r) => !r.sections.length && r.excludedReason === null).length;
    return gaps ? <span className="ui-badge ui-badge--warning">{gaps} without a section</span> : 'All covered or left out';
  };
  const props = (id: string) => ({ id, open: open.has(id), onToggle: (on: boolean) => onToggle(id, on) });
  return (
    <>
      {programItems.length > 0 && (
        <Fold {...props('ol-program')} title="Program coverage" meta={line(programCoverage(outline, programItems))}>
          <ProgramCoverage outline={outline} items={programItems} onExclude={readOnly ? undefined : (item, reason) => update((o) => ({ ...o, programExclusions: [...o.programExclusions.filter((e) => e.item !== item), ...(reason !== null ? [{ item, reason }] : [])] }))} />
        </Fold>
      )}
      {topics.length > 0 && (
        <Fold {...props('ol-topics')} title="Topic coverage" meta={line(coverage(outline, topics))}>
          <TopicCoverage outline={outline} topics={topics} total={examSessions} onExclude={readOnly ? undefined : (topicId, reason) => update((o) => ({ ...o, exclusions: [...o.exclusions.filter((e) => e.topicId !== topicId), ...(reason !== null ? [{ topicId, reason }] : [])] }))} />
        </Fold>
      )}
      <Fold {...props('ol-notation')} title="Notation" meta={outline.notation.trim() ? undefined : 'Not set'}>
        {readOnly ? <p className="ol-notation">{outline.notation.trim() || 'No notation is set for this book.'}</p> : (
          <textarea className="ui-textarea" rows={4} aria-label="Notation" value={outline.notation} onChange={(e) => { const notation = e.target.value; update((o) => ({ ...o, notation })); }} placeholder="Symbols and conventions used across the book" />
        )}
      </Fold>
      {resources.length > 0 && <Fold {...props('ol-indexes')} title="Source indexes" meta={plural(resources.length, 'file')}><SourceIndexes resources={resources.filter((r) => r.status === 'ready')} /></Fold>}
    </>
  );
}

/** What generating sends, and where. */
function PlanSends() {
  const models = modelsPhrase([useRouteLabel('planner')]);
  return <span>Generating sends the topics, the indexes of the files and the course program to {models || 'the planning model'}.</span>;
}

function FirstOutline({ pid, hasSources, sourcesKnown, topics, topicsFailed, items, busy, onGenerate, onStart }: { pid: string; hasSources: boolean; sourcesKnown: boolean; topics: number | undefined; topicsFailed: boolean; items: number; busy: boolean; onGenerate: () => void; onStart: () => void }) {
  const last = useRuns(pid).data?.find((r) => r.kind === 'plan');
  const byHand = <button type="button" className="ui-btn" onClick={onStart}>Write it by hand</button>;
  if (sourcesKnown && !hasSources) {
    return (
      <NextBlock action={<><Link className="ui-btn ui-btn--accent" to={`/books/${pid}/sources`}>Go to Sources</Link>{byHand}</>}>
        <strong>An outline needs sources first.</strong>
        <span>Add the course material in step 2, Sources, and map its topics. The builder plans the outline from them.</span>
      </NextBlock>
    );
  }
  if (topics === 0 && !topicsFailed) {
    return (
      <NextBlock action={<><Link className="ui-btn ui-btn--accent" to={`/books/${pid}/sources`}>Go to Sources</Link>{byHand}</>}>
        <strong>The topics are not mapped yet.</strong>
        <span>The builder plans the outline from the topics in your sources. Map them in step 2, Sources, then come back here.</span>
      </NextBlock>
    );
  }
  const failed = last && (last.status === 'failed' || last.status === 'cancelled') ? last : null;
  return (
    <NextBlock action={<><button type="button" className="ui-btn ui-btn--accent" onClick={onGenerate} disabled={busy || (topics === undefined && !topicsFailed) || !sourcesKnown}>Generate outline</button>{byHand}</>}>
      <strong>No outline yet.</strong>
      {failed && <span>The last try {failed.status === 'failed' ? 'failed' : 'was cancelled'}. <Link to={`/books/${pid}/run/${failed.id}`}>Open job</Link></span>}
      <span>The builder proposes chapters and sections from {topics ? `the ${plural(topics, 'mapped topic')}` : 'the mapped topics'}{items ? ` and the ${plural(items, 'item')} of the course program` : ''}. After that you check the proposal and approve it.</span>
      <PlanSends />
    </NextBlock>
  );
}

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function ApprovedNext({ pid, project, at, chapters, sections, editing, onEdit, onStop, onReplan }: { pid: string; project: ProjectSummary | undefined; at: string; chapters: number; sections: number; editing: boolean; onEdit: () => void; onStop: () => void; onReplan: () => void }) {
  const path = project && bookPath(project);
  // The step the line above the page names. This outline is approved, so the book is at Write or later, also before its summary says so.
  const step = path && (path.at === null || path.at === 'review' || path.at === 'export') ? path.at : 'write';
  const to = step ?? 'export';
  return (
    <NextBlock action={<>
      <Link id="ol-next" className="ui-btn ui-btn--accent" to={`/books/${pid}/${STEP_SCREEN[to]}`}>Go to {STEP_LABEL[to]}</Link>
      {editing ? <><button type="button" id="ol-stop" className="ui-btn" onClick={onStop}>Stop editing</button><button type="button" className="ui-btn" onClick={onReplan}>Generate again</button></> : <button type="button" id="ol-reopen" className="ui-btn" onClick={onEdit}>Back to editing</button>}
    </>}>
      <strong>Outline approved {onDay(at)}: {plural(chapters, 'chapter')}, {plural(sections, 'section')}.</strong>
      <span>{editing ? 'Once you change something, the new version needs your approval. Until then the book keeps this one.' : <>The book is written from it. {step ? `Next: step ${stepNumber(step)}, ${STEP_LABEL[step]}.` : 'All six steps are done.'}{step === 'write' && project ? ` ${project.counts.drafted} of ${project.counts.sections} sections are written.` : ''}</>}</span>
    </NextBlock>
  );
}
