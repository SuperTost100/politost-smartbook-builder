import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { parseChapterMarkdown, type FormulaRef } from '@politost/content-core';
import { boxOpening, splitBlocks } from '@smartbuilder/content/blocks';
import type { AiChange, ChapterEntry, ReviewIssue, SectionView } from '@smartbuilder/domain';
import { api, describeError, errorText, isNotFound } from '../../lib/api';
import { resolveAssetFrom } from '../../lib/assets';
import { OPEN_ISSUE, QUOTE_NOTE, blockOfIssue, figureNumber, imageFilename, mapSection, quoteState, type MappedBlock } from '../../lib/blocks';
import { plural, runTitle } from '../../lib/format';
import { goneName } from '../../lib/outline';
import { useBookId, useDocumentTitle, useFocusWhenLost } from '../../lib/hooks';
import { qk, useAssets, useContents, useProject, useResources, useRuns } from '../../lib/queries';
import { BOX_WORDS } from '../../reader/render';
import { AiWorking, Fold, InQueue, NextBlock, StepHead } from '../../components/Path';
import { Dialog } from '../../components/Dialog';
import { Menu } from '../../components/Menu';
import { useToast } from '../../components/Toast';
import { useModelLabel, useRouteLabel } from '../sources/data';
import { modelsPhrase } from '../sources/model';
import { BlockView, type BlockEdit, type FigureInfo, type PanelName } from './BlockView';
import { AllChanges, ChangeCard, RewriteCard, rewriteRows, useRewrite, type ChangePart } from './ChangeCard';
import { changeRows } from './changeRows';
import { ChapterList } from './ChapterList';
import { DiffList } from './DiffList';
import { DrawGhost } from './DrawGhost';
import { FigureDialog } from './FigureDialog';
import { FiguresDialog } from './FiguresDialog';
import { FindingList, type Lock } from './FindingList';
import { HistoryView } from './HistoryView';
import { LoadError } from './LoadError';
import { nextStep } from './next';
import { ReadingContext, type Reading } from './Passage';
import { RegenerateDialog, type RewriteTarget } from './RegenerateDialog';
import { ReportPanel } from './ReportPanel';
import { SourcesPanel, type Cite } from './SourcesPanel';
import { useRefresh } from './useRefresh';
import { useSection, useSectionEditor } from './useSectionEditor';
import { firstPick, useSentencePick, type Pick } from './useSentencePick';
import { madeBy, when } from './words';
import { useReadAnswers, WithoutText } from './WithoutText';
import { WriteSwitch } from './WriteSwitch';
import './manuscript.css';

/** Shared, so a passage with none of them keeps the same props and is not drawn again. */
const NONE: never[] = [];

interface Part { id: string; name: string; number: string }
/** The introductions and sections of the book, in reading order. */
const partsOf = (chapters: ChapterEntry[]): Part[] => chapters.flatMap((c) => [
  ...(c.hasIntro || c.intro ? [{ id: c.chapterId, name: `Introduction to chapter ${c.number}`, number: String(c.number) }] : []),
  ...c.sections.map((s, i) => ({ id: s.sectionId, name: `${c.number}.${i + 1} ${s.title}`, number: `${c.number}.${i + 1}` })),
]);

/** What a passage is called where the text around it is out of sight: a box by its name, the rest "this passage". */
function nameOf(b: MappedBlock): string {
  const box = boxOpening(b.source.split('\n')[0]);
  if (!box) return b.kind === 'image' ? 'this figure' : 'this passage';
  const attr = (k: string) => box.attrs.find(([key]) => key === k)?.[1];
  const kind = attr('kind');
  const word = box.name === 'theorem' && kind && kind in BOX_WORDS ? BOX_WORDS[kind as keyof typeof BOX_WORDS] : BOX_WORDS[box.name];
  return attr('title') ? `"${word} (${attr('title')})"` : `"${word}"`;
}

/** The Chapters view of Write: the chapter list and one section, with its sources, its findings and what the AI did to it. */
export default function ManuscriptPage() {
  const pid = useBookId();
  const { nodeId } = useParams();
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const contents = useContents(pid);
  const project = useProject(pid).data;
  const resources = useResources(pid);
  const assetsQ = useAssets(pid);
  const chapters = useMemo(() => contents.data?.chapters ?? [], [contents.data]);
  const refresh = useRefresh(pid);

  const [rewriteAsk, setRewriteAsk] = useState<RewriteTarget | null>(null);
  const [figuresOpen, setFiguresOpen] = useState(false);
  const [figureAt, setFigureAt] = useState<number | null>(null);
  const [addFigureAt, setAddFigureAt] = useState<number | null>(null);
  const [drawing, setDrawing] = useState<{ nodeId: string; runId: string; afterBlock: number } | null>(null);
  /** The selected passage, the sentence a report is about, and what is open under the passage. */
  const [sel, setSel] = useState<number | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [panel, setPanel] = useState<{ name: PanelName; note?: string } | null>(null);
  const [focusIdx, setFocusIdx] = useState(0);
  const [compareOpen, setCompareOpen] = useState(false);
  const blocksRef = useRef<HTMLDivElement>(null);
  const passageAt = (i: number) => blocksRef.current?.querySelector<HTMLElement>(`[data-block="${i}"]`);

  // Land on a section when none is in the address.
  const flat = useMemo(() => chapters.flatMap((c) => c.sections.map((s) => ({ c, s }))), [chapters]);
  useEffect(() => {
    if (nodeId || flat.length === 0) return;
    const first = flat.find((x) => x.s.drafted)?.s ?? flat[0].s;
    navigate(`/books/${pid}/manuscript/${first.sectionId}${search.toString() ? `?${search}` : ''}`, { replace: true });
  }, [nodeId, flat, navigate, pid, search]);

  const chapter = chapters.find((c) => c.chapterId === nodeId || c.sections.some((s) => s.sectionId === nodeId));
  const isIntro = chapter?.chapterId === nodeId;
  const parts = useMemo(() => partsOf(chapters), [chapters]);
  const partIdx = parts.findIndex((p) => p.id === nodeId);
  const part = parts[partIdx];
  const history = search.get('view') === 'history';
  // "Back to the text" goes away with History, so focus goes to the link that opened it.
  const historyLink = useRef<HTMLAnchorElement>(null);
  useFocusWhenLost(historyLink, history);

  const sectionQ = useSection(pid, nodeId);
  const section: SectionView | undefined = sectionQ.data;
  const editor = useSectionEditor(pid, nodeId ?? '', section);
  // An address that names no section of the outline: there is nothing to preview, to illustrate or to bring back with a reload.
  const missing = isNotFound(sectionQ.error);
  const removed = useQuery({ queryKey: [...qk.outlineRemoved(pid), 'address'], queryFn: () => api('GET /api/projects/:id/outline/removed', { params: { id: pid } }), enabled: missing, staleTime: 0 }).data?.find((n) => n.nodeId === nodeId);

  useEffect(() => { setSel(null); setPick(null); setPanel(null); setFocusIdx(0); setFigureAt(null); setAddFigureAt(null); }, [nodeId]);

  const mapped = useMemo(() => (section ? mapSection(section) : null), [section]);
  const blocks = mapped?.blocks ?? NONE as MappedBlock[];
  const title = isIntro && chapter ? `Introduction to chapter ${chapter.number}` : mapped?.heading?.title ?? section?.title ?? '';
  const shortName = isIntro ? title : part?.number ?? 'this section';
  useDocumentTitle(section ? `${history ? 'History: ' : ''}${title}` : missing ? 'Section not found' : 'Write');

  // Extras links here with ?figure=<file>: open that figure's dialog once, then drop the parameter so a reload does not open it again.
  // The section in the cache can be older than the figure the link names, so the section is fetched again first and the parameter
  // stays until that answer has been looked at. If the fetch fails the parameter stays, and a reload tries again.
  const wantedFigure = search.get('figure');
  useEffect(() => {
    if (!wantedFigure || !nodeId) return;
    let live = true;
    qc.fetchQuery({ queryKey: qk.section(pid, nodeId), queryFn: () => api('GET /api/projects/:id/sections/:nodeId', { params: { id: pid, nodeId } }), staleTime: 0 }).then((fresh) => {
      if (!live) return;
      const at = mapSection(fresh).blocks.find((b) => b.kind === 'image' && imageFilename(b.source) === wantedFigure);
      if (at) { figureFile.current = wantedFigure; setFigureAt(at.index); }
      setSearch((p) => { p.delete('figure'); return p; }, { replace: true });
    }, () => { /* the section's own query shows the error; the parameter stays so a reload tries again */ });
    return () => { live = false; };
  }, [wantedFigure, nodeId, pid, qc, setSearch]);

  // Figure blocks: the badge of their kind and the entry to the figure dialog.
  const figureOf = useMemo(() => {
    const byFile = new Map((assetsQ.data ?? []).map((a) => [a.filename, a]));
    const out = new Map<number, FigureInfo>();
    for (const b of blocks) {
      if (b.kind !== 'image') continue;
      const a = byFile.get(imageFilename(b.source) ?? '');
      const drawn = !!a && a.origin === 'generated-svg' && (a.spec as { kind?: string } | null)?.kind === 'drawing';
      out.set(b.index, { badge: drawn ? { label: 'Drawn', accent: true } : a?.origin === 'stock' ? { label: 'Photo', accent: false } : a?.origin === 'imported' ? { label: 'Image', accent: false } : null, ownWords: !!(a?.caption?.trim() || a?.alt?.trim()) });
    }
    return out;
  }, [blocks, assetsQ.data]);
  // The open figure is followed by its picture, not by its block number: a drawing that finishes above it moves it down one block, and the
  // dialog must go on editing the same figure. A Render or a save gives the block a new picture, which is told from a move because the
  // old picture is gone from the section then.
  const figureFile = useRef<string | null>(null);
  const openAt = useMemo(() => {
    if (figureAt === null) return null;
    const file = figureFile.current;
    if (!file || !blocks.length || imageFilename(blocks[figureAt]?.source ?? '') === file) return figureAt;
    const moved = blocks.findIndex((b) => imageFilename(b.source) === file);
    return moved >= 0 ? moved : figureAt;
  }, [figureAt, blocks]);
  useEffect(() => {
    if (openAt === null) return;
    if (openAt !== figureAt) setFigureAt(openAt);
    figureFile.current = imageFilename(blocks[openAt]?.source ?? '') ?? figureFile.current;
  }, [openAt, figureAt, blocks]);
  const figureOpener = useRef<HTMLElement | null>(null);
  const onEditFigure = useCallback((i: number, opener: HTMLElement) => { figureOpener.current = opener; figureFile.current = null; setFigureAt(i); }, []);
  // The dialog is removed from the page when it closes, so the browser cannot return focus: do it here, to the button that opened it.
  const closeFigure = useCallback(() => {
    const at = figureAt;
    const opener = figureOpener.current;
    figureOpener.current = null;
    setFigureAt(null);
    if (at !== null) requestAnimationFrame(() => (opener?.isConnected ? opener : passageAt(at))?.focus());
  }, [figureAt]);

  // Chapter-wide formula index and figure URLs, from the compiled chapter.
  const previewQ = useQuery({
    queryKey: qk.preview(pid, chapter?.chapterId ?? ''),
    queryFn: () => api('GET /api/projects/:id/chapters/:chapterId/preview', { params: { id: pid, chapterId: chapter!.chapterId } }),
    enabled: !!chapter && !!section?.current,
    staleTime: 30_000,
  });
  const formulaIndex = useMemo(() => {
    const m = new Map<string, FormulaRef>();
    if (previewQ.data) for (const f of parseChapterMarkdown(previewQ.data.markdown, previewQ.data.number).formulas) m.set(f.id, f);
    return m;
  }, [previewQ.data]);
  const assets = previewQ.data?.assets;
  const numbers = contents.data?.formulaNumbers;
  const reading = useMemo<Reading>(() => ({ pid, nodeId: nodeId ?? '', chapterNumber: chapter?.number ?? 0, formulaIndex, numbers, resolveAsset: (src) => resolveAssetFrom(assets, src) }), [pid, nodeId, chapter?.number, formulaIndex, numbers, assets]);

  // The source notes of each passage.
  const cites = useMemo(() => {
    const notes = new Map((section?.evidence?.notes ?? []).map((note, i) => [note.id, { n: i + 1, note }]));
    return new Map(Object.entries(section?.current?.citations ?? {}).map(([i, ids]) => [Number(i), ids.map((id) => notes.get(id)).filter((x): x is Cite => !!x)]));
  }, [section?.evidence, section?.current?.citations]);

  // What the unfinished jobs hold: the passage of each finding under repair, and the one passage a rewrite was asked for.
  const jobs = section?.jobs ?? NONE;
  const runs = useRuns(jobs.length ? pid : undefined).data;
  const openIssues = useMemo(() => (section?.issues ?? []).filter((i) => OPEN_ISSUE.has(i.status)), [section?.issues]);
  const { byBlock, whole, locks, rewriting } = useMemo(() => {
    const locks = new Map<number, Lock>();
    const lockOf = (job: (typeof jobs)[number] | undefined): Lock => {
      const run = job && runs?.find((r) => r.id === job.runId);
      return { state: job?.state ?? 'now', runId: job?.runId ?? null, title: run ? run.title ?? runTitle(run) : null };
    };
    // A job over the whole section leaves every passage open: an edit made meanwhile makes its rewrite wait instead.
    let rewriting: Lock | null = null;
    for (const job of jobs) {
      if (job.selection) {
        const at = blocks.findIndex((b) => b.source.trim() === job.selection!.trim());
        if (at >= 0 && !locks.has(at)) locks.set(at, lockOf(job));
      } else if (!job.issueIds.length) rewriting ??= lockOf(job);
    }
    const byBlock = new Map<number, ReviewIssue[]>();
    const whole: ReviewIssue[] = [];
    for (const issue of openIssues) {
      const at = blockOfIssue(issue, blocks);
      const job = jobs.find((j) => j.issueIds.includes(issue.id));
      if (at === null) whole.push(issue);
      else if (job || issue.fixing) { if (!locks.has(at)) locks.set(at, lockOf(job)); }
      else byBlock.set(at, [...(byBlock.get(at) ?? []), issue]);
    }
    return { byBlock, whole, locks, rewriting };
  }, [openIssues, blocks, jobs, runs]);
  const quoteNotes = useMemo(() => new Map(openIssues.flatMap((i) => {
    const state = quoteState(i, blocks);
    return state ? [[i.id, QUOTE_NOTE[state]] as const] : [];
  })), [openIssues, blocks]);

  // What the AI changed here and the author has not kept or undone. The section is readable without it, so an error stays quiet.
  const changesQ = useQuery({
    queryKey: [...qk.changes(pid), nodeId],
    queryFn: () => api('GET /api/projects/:id/changes', { params: { id: pid }, query: { nodeId, limit: 100 } }),
    enabled: !!section?.current,
  });
  const { changesAt, changesElsewhere, changes } = useMemo(() => {
    const mine = (changesQ.data?.items ?? []).filter((c) => c.nodeId === nodeId && !c.questionId && c.state === 'new');
    const changesAt = new Map<number, ChangePart[]>();
    const changesElsewhere: AiChange[] = [];
    // The service gives the first passage of a change. The others follow it, one for each passage of its text. While one of the
    // two answers is older than the other, the text can differ, and the change then waits below instead of hiding a passage.
    const plain = (s: string) => s.replace(/[ \t]+$/gm, '').trim();
    for (const c of mine) {
      const own = c.block === null ? [] : splitBlocks(c.after);
      const start = c.block ?? 0;
      if (!own.length || !own.every((b, k) => blocks[start + k] && plain(blocks[start + k].source) === plain(b.text))) { changesElsewhere.push(c); continue; }
      const rows = own.length > 1 ? changeRows(c.before, c.after) : [[{ before: c.before, after: c.after }]];
      rows.forEach((r, k) => changesAt.set(start + k, [...(changesAt.get(start + k) ?? []), { change: c, rows: r, at: start + k, start, passages: own.length }]));
    }
    return { changesAt, changesElsewhere, changes: mine };
  }, [changesQ.data, nodeId, blocks]);

  // A rewrite the service did not apply shows in the place of its passage when it changes only that one, else above the text.
  const rewrite = useRewrite(pid, section, refresh);
  const rewriteAt = useMemo(() => {
    if (!section?.proposal || !section.current) return null;
    const { changed } = rewriteRows(section);
    return changed.length === 1 ? changed[0].at : null;
  }, [section]);
  const rewriteCard = section?.proposal ? <RewriteCard key={section.proposal.id} pid={pid} section={section} rewrite={rewrite} /> : null;

  // Rewrites that ended with no new text, at the passage they were asked for or above the text.
  const answers = useReadAnswers();
  const noText = (section?.withoutText ?? NONE).filter((r) => !answers.read.includes(r.taskId)).map((r) => ({ ...r, at: r.selection ? blocks.findIndex((b) => b.source.trim() === r.selection!.trim()) : -1 }));
  const noTextNode = (r: (typeof noText)[number]) => (
    <WithoutText key={r.taskId} item={r} onRead={() => answers.put(r.taskId)} onAsk={() => setRewriteAsk({ nodeId: nodeId!, selection: r.selection ?? undefined, instruction: r.instruction })} />
  );

  // A passage the open editor holds already is not shown a second time under it.
  const { editing: editingIdx, covered, draft, startEdit: beginEdit, cancelEdit, changeText, removeDraftBlock, saving, prepareInsert } = editor;
  const inEditor = useCallback((i: number) => editingIdx !== null && i > editingIdx && i <= editingIdx + covered, [editingIdx, covered]);
  const focusBlock = useCallback((i: number) => {
    const at = Math.max(0, Math.min(blocks.length - 1, i));
    const n = inEditor(at) ? editingIdx! : at;
    setFocusIdx(n);
    requestAnimationFrame(() => passageAt(n)?.focus());
  }, [blocks.length, inEditor, editingIdx]);

  const select = useCallback((i: number, to?: Pick | null) => {
    setSel(i); setFocusIdx(i);
    setPick(to ?? null);
    // The sources are those of the passage they were opened for.
    if (sel !== i) setPanel(null);
  }, [sel]);
  const deselect = useCallback(() => { setSel(null); setPanel(null); setPick(null); }, []);
  const openPanel = useCallback((i: number, name: PanelName, note?: string) => {
    if (sel !== i) setPick(null);
    setSel(i); setFocusIdx(i);
    setPanel((p) => (sel === i && p?.name === name && (!note || p.note === note) ? null : { name, note }));
  }, [sel]);
  const closePanel = () => { setPanel(null); if (sel !== null) requestAnimationFrame(() => passageAt(sel)?.focus()); };
  useSentencePick({ blocks, listRef: blocksRef, onPick: select });

  // Deep link from Review: ?issue=<id> selects the passage that finding points at.
  const issueParam = search.get('issue');
  useEffect(() => {
    if (!issueParam || !section) return;
    const issue = section.issues.find((i) => i.id === issueParam);
    const b = issue ? blockOfIssue(issue, blocks) : null;
    if (b !== null) {
      setSel(b); setFocusIdx(b);
      requestAnimationFrame(() => passageAt(b)?.scrollIntoView({ block: 'center' }));
    }
  }, [issueParam, section?.sectionId, blocks.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Every way to open a passage goes through here, so none opens one that a job holds.
  const startEdit = useCallback((i: number) => { if (locks.has(i)) return; deselect(); setFocusIdx(i); setAddFigureAt(null); beginEdit(i); }, [beginEdit, deselect, locks]);
  const askRewrite = useCallback((i: number) => setRewriteAsk({ nodeId: nodeId!, selection: blocks[i]?.source }), [nodeId, blocks]);
  const figureAfter = sel ?? Math.min(focusIdx, blocks.length - 1);
  const addFigure = () => { startEdit(figureAfter); setAddFigureAt(figureAfter); };

  // Leaving a passage whose section changed elsewhere does nothing but point the author at the notice's choices.
  const compareRef = useRef<HTMLButtonElement>(null);
  const noticeAsks = editor.noticeAsks;
  useEffect(() => { if (noticeAsks > 0) compareRef.current?.focus(); }, [noticeAsks]);
  // While the author must choose between two texts, nothing is saved, whatever the last save did.
  const saveText = editor.state.kind === 'saving' ? 'Saving…' : editor.state.kind === 'error' ? `Couldn't save: ${editor.state.reason}`
    : editor.changedElsewhere ? 'Not saved. Choose how to continue above.' : editor.state.kind === 'saved' ? 'Saved' : '';
  const blockedEdit = editor.changedElsewhere;
  const canDraw = !!project?.options.figures;
  const editProps = useMemo<BlockEdit | undefined>(() => (draft ? {
    text: draft.text, saving, blocked: blockedEdit, status: saveText, onChange: changeText, onDelete: removeDraftBlock, onDone: cancelEdit,
    addFigure: { pid, nodeId: nodeId ?? '', drawing: canDraw, startOpen: addFigureAt !== null, prepare: prepareInsert, onDrawing: (run, afterBlock) => setDrawing({ nodeId: nodeId ?? '', runId: run.id, afterBlock }) },
  } : undefined), [draft, saving, blockedEdit, saveText, changeText, removeDraftBlock, cancelEdit, pid, nodeId, canDraw, addFigureAt, prepareInsert]);

  // Return focus to the passage after a save closes the editor.
  const wasEditing = useRef<number | null>(null);
  useEffect(() => {
    if (wasEditing.current !== null && editingIdx === null) {
      const i = wasEditing.current;
      // Not when another passage's editor has opened meanwhile (leaving one for another): it holds the focus. And not
      // when the author has already moved to another passage: taking the focus back would make their next key act on this one.
      requestAnimationFrame(() => {
        const list = blocksRef.current;
        const moved = document.activeElement instanceof HTMLElement && document.activeElement !== document.body && !!list?.contains(document.activeElement);
        if (!list?.querySelector('.ms-edit') && !moved) passageAt(i)?.focus();
      });
    }
    wasEditing.current = editingIdx;
  }, [editingIdx]);

  const onError = (e: unknown) => toast(errorText(e), { tone: 'danger' });
  const seeJob = (runId: string) => ({ action: { label: 'See the job', to: `/books/${pid}/run/${runId}` } });
  const write = useMutation({
    mutationFn: () => api('POST /api/projects/:id/runs', { params: { id: pid }, body: { kind: 'generate', scope: { nodeIds: [nodeId!] } } }),
    onSuccess: (run) => { toast('The AI is writing this section', seeJob(run.id)); refresh(); }, onError,
  });
  const research = useMutation({
    mutationFn: () => api('POST /api/projects/:id/sections/:nodeId/research', { params: { id: pid, nodeId: nodeId! } }),
    onSuccess: (run) => { toast('Looking for outside sources. What it adds waits for you as a rewrite.', seeJob(run.id)); refresh(); }, onError,
  });
  const gate = project?.points?.gate?.kind === 'chapter' ? project.points.gate : null;
  const approve = useMutation({
    mutationFn: () => api('POST /api/tasks/:taskId/resolve', { params: { taskId: gate!.taskId }, body: { decision: 'continue' } }),
    onSuccess: () => { toast('Chapter approved. The AI is writing the rest.', seeJob(gate!.runId)); refresh(); }, onError,
  });

  const rev = section?.current ?? null;
  const model = useModelLabel(rev?.model);
  const writer = modelsPhrase([useRouteLabel('writer')]) || 'the AI';
  const head = (
    <StepHead step="write" lede="Read the book, edit a passage and see where each passage comes from.">
      <WriteSwitch pid={pid} view="chapters" questions={project?.counts.questions} />
    </StepHead>
  );

  if (contents.isLoading) return <div className="ui-page">{head}<div className="ui-skeleton" style={{ height: 320 }} /></div>;
  if (contents.error) return <div className="ui-page">{head}<LoadError error={contents.error} /></div>;
  if (chapters.length === 0) {
    return (
      <div className="ui-page">
        {head}
        <div className="ui-empty"><p className="ui-empty__text">There is no text yet. The chapters appear here once the outline is approved, and the AI then writes them one after the other.</p></div>
        <NextBlock action={<Link className="ui-btn ui-btn--accent" to={`/books/${pid}/outline`}>Go to Outline</Link>}><p><strong>This book has no outline yet.</strong> Step 3 makes it from your sources.</p></NextBlock>
      </div>
    );
  }

  const run = project?.activeRun;
  const findings = whole.filter((i) => !i.fixing).length + [...byBlock.values()].reduce((n, l) => n + l.length, 0);
  const next = project && nextStep({
    chapters, counts: project.counts, points: project.points,
    job: run ? { title: run.title ?? runTitle(run), runId: run.id, moving: ['running', 'pausing', 'cancelling'].includes(run.status) } : null,
    section: section ? { nodeId: section.sectionId, name: shortName, written: !!rev, findings, locked: locks.size, changes: changes.length, rewrite: !!section.proposal, job: jobs[0]?.state } : null,
  });
  const gateChapter = gate && chapters.find((c) => c.chapterId === gate.chapterId || c.number === gate.chapterNumber);
  const act = next?.action;
  const doing = approve.isPending || rewrite.pending || write.isPending;
  const nextAction = !act ? undefined : 'to' in act ? <Link className="ui-btn ui-btn--accent" to={`/books/${pid}/${act.to}`}>{act.label}</Link> : (
    <>
      <button type="button" className="ui-btn ui-btn--accent" disabled={doing || (act.do === 'apply' && !!rewrite.stale)} onClick={() => ({ approve: () => approve.mutate(), apply: rewrite.apply, write: () => write.mutate() })[act.do]()}>{doing && <span className="ui-spinner" />}{act.label}</button>
      {act.do === 'approve' && gateChapter && (
        <button type="button" className="ui-btn" onClick={() => {
          const own = partsOf([gateChapter]);
          setRewriteAsk({ nodeId: own.some((p) => p.id === nodeId) ? nodeId! : own[0].id, chapter: { number: gateChapter.number, parts: own } });
        }}>Ask for changes to chapter {gateChapter.number}</button>
      )}
    </>
  );
  const lastChange = !rev ? 'Not written yet'
    : gateChapter && gateChapter.chapterId === chapter?.chapterId && rev.origin === 'ai' ? `Written ${when(rev.createdAt)}${model ? ` by ${model}` : ''}, not approved yet`
      : `Last change: ${[when(rev.createdAt), madeBy(rev) + (rev.model && model ? ` (${model})` : '')].join(', ')}`;
  const prev = parts[partIdx - 1];
  const after = partIdx >= 0 ? parts[partIdx + 1] : undefined;
  const here = `/books/${pid}/manuscript/${nodeId}`;

  return (
    <ReadingContext value={reading}>
      <div className="ui-page">
        {head}
        <div className="ms-layout">
          <ChapterList pid={pid} chapters={chapters} currentId={nodeId} />
          <div className="ms-main">
            {sectionQ.isLoading && <div className="ms-sheet"><div className="ui-skeleton" style={{ height: 36, width: '60%' }} /><div className="ui-skeleton" style={{ height: 220 }} /></div>}
            {missing && (
              <div className="ui-empty">
                <p className="ui-empty__text">{removed ? `${goneName(removed)} was taken out of the outline. Nothing of it was deleted, and you can put it back from Removed sections in Outline.` : describeError(sectionQ.error).message}</p>
                <div className="ui-row">{removed && <Link className="ui-btn" to={`/books/${pid}/outline#ol-removed`}>See the removed sections</Link>}<Link className="ui-btn" to={`/books/${pid}/manuscript`}>Open the first section</Link><Link className="ui-btn" to="/">All books</Link></div>
              </div>
            )}
            {sectionQ.error && !missing && <LoadError error={sectionQ.error} />}
            {section && history && <article className="ms-sheet"><HistoryView key={nodeId} number={part?.number ?? ''} back={here} currentId={rev?.id ?? null} onRestored={refresh} /></article>}
            {section && !history && (
              <article className="ms-sheet" aria-labelledby="ms-title">
                <header className="ms-head">
                  <h2 id="ms-title" className="ms-title">{!isIntro && part && <span className="ms-title__id">{part.number}</span>}{title}</h2>
                  <p className="ms-meta">{lastChange}</p>
                  <p className={draft ? 'ui-sr' : `ms-meta${editor.state.kind === 'error' ? ' ms-error' : ''}`} role="status">{saveText}</p>
                  <div className="ms-tools">
                    {chapter && <Link className="ui-btn ui-btn--sm ms-tools__reader" to={`/books/${pid}/preview/${chapter.chapterId}`} state={{ from: nodeId }}>See it as in the reader</Link>}
                    <Link ref={historyLink} className="ui-btn ui-btn--sm" to={`${here}?view=history`}>History{section.versions ? ` (${plural(section.versions, 'version')})` : ''}</Link>
                    {rev && <button type="button" className="ui-btn ui-btn--sm" aria-haspopup="dialog" onClick={() => setRewriteAsk({ nodeId: nodeId! })}>Regenerate section</button>}
                    {canDraw && <button type="button" className="ui-btn ui-btn--sm" aria-haspopup="dialog" onClick={() => setFiguresOpen(true)}>Add figures with AI</button>}
                    <Menu label="More tools" button="More" buttonClass="ui-btn ui-btn--sm" align="right">
                      {(close) => (
                        <>
                          {/* aria-disabled, not disabled: the menu puts the focus on its first item, and the arrow keys go on from there. */}
                          {blocks.length > 0 && <button type="button" role="menuitem" className="ui-menu__item" aria-disabled={locks.has(figureAfter) || undefined} onClick={() => { if (locks.has(figureAfter)) return; close(); addFigure(); }}>Add a figure after {sel === null ? `passage ${figureAfter + 1}` : 'the selected passage'}{locks.has(figureAfter) && ' (locked by a job)'}</button>}
                          {(project?.options.outsideMaterial || chapter?.sections.some((s) => s.sectionId === nodeId && s.outside)) && rev && <button type="button" role="menuitem" className="ui-menu__item" disabled={research.isPending} onClick={() => { close(); research.mutate(); }}>Find outside sources with AI</button>}
                          {([['figures', 'Figures of the book'], ['ide', 'Code examples'], ['graphs', 'Graphs']] as const).map(([tab, label]) => <Link key={tab} role="menuitem" className="ui-menu__item" to={`/books/${pid}/extras?tab=${tab}`}>{label}</Link>)}
                        </>
                      )}
                    </Menu>
                  </div>
                </header>

                {rewriting && (
                  <div className="ms-lock" role="note">
                    <p className="ui-row">{rewriting.state === 'now' ? <AiWorking /> : <InQueue />}{rewriting.title && <strong>{rewriting.title}</strong>}{rewriting.runId && <Link to={`/books/${pid}/run/${rewriting.runId}`}>See the job</Link>}</p>
                    {rev && <p className="ui-muted">The job covers this whole section. You can go on editing: if you do, a new text by the AI waits for your choice instead of replacing yours.</p>}
                  </div>
                )}
                {rewriteCard && rewriteAt === null && rewriteCard}
                {noText.filter((r) => r.at < 0).map(noTextNode)}
                {changes.length > 1 && <AllChanges pid={pid} changes={changes} />}
                {draft && blockedEdit && (
                  <div className="ui-banner ui-banner--warning" role="alert">
                    <div className="ui-banner__body">
                      <span className="ui-banner__title">The section changed while you were editing</span>
                      <span>
                        Your unsaved text is still in the editor and nothing was overwritten.{' '}
                        {editor.located?.fit === 'replaces' ? 'The passage you were editing was changed as well, so keeping your version replaces it.'
                          : editor.located?.fit === 'adds' ? 'The text around your passage was changed as well, so keeping your version adds your passage and removes nothing. Check for text that is now there twice.'
                          : 'Keeping your version saves your passage into the latest text and keeps the other changes.'}
                        {editor.conflict ? ` ${editor.conflict}` : ''}
                      </span>
                      <div className="ui-banner__actions">
                        <button ref={compareRef} type="button" className="ui-btn ui-btn--sm" onClick={() => setCompareOpen(true)}>Compare</button>
                        <button type="button" className="ui-btn ui-btn--sm" onClick={() => void editor.keepMine()} disabled={saving}>Keep my version (save over latest)</button>
                        <button type="button" className="ui-btn ui-btn--sm" onClick={editor.discard} disabled={saving}>Discard my draft</button>
                      </div>
                    </div>
                  </div>
                )}
                {mapped && !mapped.aligned && blocks.length > 0 && (
                  <div className="ui-banner ui-banner--warning"><span>Some passages show their source here, because the finished text could not be lined up with them. "See it as in the reader" shows the finished text.</span></div>
                )}
                {whole.length > 0 && <FindingList findings={whole} quoteNotes={quoteNotes} whole />}

                {!rev && (
                  <div className="ms-unwritten">
                    <p>This section has no text yet. The AI writes it from your sources and notes the pages each passage comes from.</p>
                    {!jobs.length && next?.kind !== 'unwritten' && <button type="button" className="ui-btn" onClick={() => write.mutate()} disabled={write.isPending}>Write this section with AI</button>}
                  </div>
                )}

                {blocks.length > 0 && (
                  <div
                    className="ms-blocks" role="list" aria-label="Passages" ref={blocksRef}
                    onKeyDown={(e) => {
                      if (e.key !== 'Escape' || sel === null || editingIdx !== null || (e.target as HTMLElement).closest('select')) return;
                      e.stopPropagation();
                      if (panel) closePanel(); else { const at = sel; deselect(); passageAt(at)?.focus(); }
                    }}
                  >
                    {blocks.map((b) => (
                      // The edited passage keeps its identity (the draft id) when passages shift around it, and no key
                      // contains the revision id, so a newer revision never remounts the editor.
                      <Fragment key={editingIdx === b.index && draft ? `edit-${draft.id}` : `block-${b.index}`}>
                        {!inEditor(b.index) && <BlockView
                          block={b}
                          total={blocks.length}
                          cites={cites.get(b.index) ?? NONE}
                          findings={byBlock.get(b.index) ?? NONE}
                          quoteNotes={quoteNotes}
                          changes={changesAt.get(b.index) ?? NONE}
                          lock={locks.get(b.index)}
                          selected={sel === b.index}
                          tabbable={focusIdx === b.index}
                          panel={sel === b.index ? panel?.name : undefined}
                          panelNode={sel !== b.index || !panel || locks.has(b.index) ? undefined : panel.name === 'report'
                            ? <ReportPanel key={nodeId} block={b} pick={pick ?? firstPick(b.source)} onPick={setPick} onClose={closePanel} />
                            : <SourcesPanel name={nameOf(b)} quote={(pick ?? firstPick(b.source)).quote} cites={cites.get(b.index) ?? NONE} resources={resources.data} focusNote={panel.note} gathered={section.evidence?.notes.length ?? 0} onClose={closePanel} />}
                          note={noText.some((r) => r.at === b.index) ? noText.filter((r) => r.at === b.index).map(noTextNode) : undefined}
                          instead={rewriteAt === b.index ? rewriteCard : undefined}
                          edit={editingIdx === b.index ? editProps : undefined}
                          figure={figureOf.get(b.index)}
                          onEditFigure={onEditFigure}
                          onSelect={select}
                          onDeselect={deselect}
                          onEdit={startEdit}
                          onPanel={openPanel}
                          onRewrite={askRewrite}
                          onFocusBlock={focusBlock}
                        />}
                        {drawing && drawing.nodeId === nodeId && drawing.afterBlock === b.index && (
                          <div role="listitem"><DrawGhost key={drawing.runId} pid={pid} nodeId={nodeId!} runId={drawing.runId} afterBlock={drawing.afterBlock} onDone={() => setDrawing(null)} /></div>
                        )}
                      </Fragment>
                    ))}
                  </div>
                )}
                {changesElsewhere.length > 0 && (
                  <Fold title={`${plural(changesElsewhere.length, 'more change')} by the AI`} meta="Passages it took out, or that changed again since">
                    {changesElsewhere.map((c) => <ChangeCard key={c.id} pid={pid} change={c} />)}
                  </Fold>
                )}
                <nav className="ms-near" aria-label="Previous and next section">
                  {prev && <Link className="ui-btn" to={`/books/${pid}/manuscript/${prev.id}`}>‹ Previous: {prev.name}</Link>}
                  {after && <Link className="ui-btn ms-near__next" to={`/books/${pid}/manuscript/${after.id}`}>Next: {after.name} ›</Link>}
                </nav>
              </article>
            )}
            <p className="ms-aside"><Link to={`/books/${pid}/extras`}>Figures, code examples and graphs of the book</Link></p>
          </div>
        </div>
        {next && (
          <NextBlock action={nextAction}>
            <p><strong>{next.lead}</strong> {next.text}</p>
            {next.more && <p>{next.more}</p>}
            {act && 'do' in act && act.do === 'approve' && <p className="ui-muted">Approving sends the outline and your {plural(project.counts.resources, 'source')} to {writer}, one chapter after the other. The book stops here because Setup says to wait for your approval of the first chapter.</p>}
            {act && 'do' in act && act.do === 'write' && <p className="ui-muted">This sends the outline and the sources of this section to {writer}.</p>}
          </NextBlock>
        )}

        {draft && section && (
          <Dialog open={compareOpen} onClose={() => setCompareOpen(false)} title="Compare your draft with the latest text" variant="wide" footer={<button type="button" className="ui-btn" onClick={() => setCompareOpen(false)}>Close</button>}>
            <h3 className="ui-meta">Changed since you started editing</h3>
            <DiffList before={splitBlocks(draft.baseMarkdown).map((b) => b.text)} after={blocks.map((b) => b.source)} />
            <h3 className="ui-meta">What keeping your version would change in the latest text</h3>
            <DiffList before={blocks.map((b) => b.source)} after={splitBlocks(editor.merged ?? '').map((b) => b.text)} />
          </Dialog>
        )}
        {canDraw && <FiguresDialog open={figuresOpen} onClose={() => setFiguresOpen(false)} pid={pid} nodeId={rev && chapter && !isIntro ? nodeId ?? null : null} sectionTitle={title} chapter={chapter ?? null} />}
        {nodeId && <FigureDialog open={figureAt !== null} onClose={closeFigure} pid={pid} nodeId={nodeId} section={section} blockIndex={openAt} number={openAt === null || !mapped?.aligned ? null : figureNumber(blocks[openAt]?.compiled ?? null)} />}
        <RegenerateDialog pid={pid} target={rewriteAsk} onClose={() => setRewriteAsk(null)} />
      </div>
    </ReadingContext>
  );
}
