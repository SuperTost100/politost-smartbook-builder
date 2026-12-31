import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { joinBlocks, splitBlocks, type Block } from '@smartbuilder/content/blocks';
import type { SectionView } from '@smartbuilder/domain';
import { api, errorText, isConflict } from '../../lib/api';
import { qk } from '../../lib/queries';
import { useToast } from '../../components/Toast';

/** How long the author must stop typing before the draft is saved on its own. */
export const AUTOSAVE_MS = 3000;

export type SaveState = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'error'; reason: string };

export function useSection(pid: string, nodeId: string | undefined) {
  return useQuery({
    queryKey: qk.section(pid, nodeId ?? ''),
    queryFn: () => api('GET /api/projects/:id/sections/:nodeId', { params: { id: pid, nodeId: nodeId! } }),
    enabled: !!nodeId,
  });
}

/**
 * The author's unsaved text for one block. It lives in the page (keyed by section), not in the block
 * component and not under the revision id, so a refetch never replaces it.
 * baseRevId / baseMarkdown / baseText record what the author started from (after an autosave: what was saved last).
 * span is how many blocks of the latest text baseText covers; it is above 1 once a saved draft contains blank lines.
 * below is the text under the draft's block. It is kept from when the block was opened, because an autosave can store a block
 * or a formula that is not closed yet: the text below then reads as part of it, and replacing the draft's blocks would drop it.
 */
export interface Draft {
  id: number;
  index: number;
  text: string;
  baseText: string;
  baseRevId: string | null;
  baseMarkdown: string;
  span: number;
  below: Block[];
  /** Saved at least once while the editor stayed open. */
  saved?: boolean;
}

/**
 * Where a draft goes in the latest text: `above` it and `below` it is what the text keeps. index: the block the editor shows in.
 * fit: 'found', the block is as the draft knew it; 'replaces', it is the only thing that changed meanwhile, so the draft takes its
 * place; 'adds', more changed than the block, so the draft is added and nothing goes.
 */
export interface DraftPlace { index: number; above: Block[]; below: Block[]; fit: 'found' | 'replaces' | 'adds' }

export function locateDraft(draft: Draft, latest: Block[]): DraftPlace {
  /** The block nearest to `index` that `is` true for, or -1. */
  const nearest = (index: number, is: (i: number) => boolean) => latest.reduce((best, _, i) => (is(i) && (best < 0 || Math.abs(i - index) < Math.abs(best - index)) ? i : best), -1);
  const want = joinBlocks(splitBlocks(draft.baseText));
  const here = (i: number) => joinBlocks(latest.slice(i, i + draft.span));
  const base = splitBlocks(draft.baseMarkdown);
  // Longer than the draft: a block it left open took in the text below it.
  const is = (i: number) => here(i) === want || here(i).startsWith(`${want}\n\n`);
  // Of blocks with the same text, the draft's is the one with the most unchanged blocks right above and below it.
  const run = (a: Block[], b: Block[]) => { let k = 0; while (k < a.length && a[k].text === b[k]?.text) k++; return k + (k === a.length && k === b.length ? 1 : 0); };
  const around = latest.map((_, i) => (is(i) ? run(latest.slice(0, i).reverse(), base.slice(0, draft.index).reverse()) + run(latest.slice(i + draft.span), draft.below) : -1));
  const most = Math.max(-1, ...around);
  // Two that fit equally well, or a text that was there twice with nothing around it as it was, do not tell which one is the draft's.
  const unclear = around.filter((k) => k === most).length > 1 || (most === 0 && base.filter((b) => b.text === draft.baseText).length > 1);
  const at = most < 0 || unclear ? -1 : around.indexOf(most);
  if (at >= 0) {
    const rest = here(at).slice(want.length).trimStart();
    return { index: at, above: latest.slice(0, at), below: [...(rest ? [{ kind: 'other' as const, text: rest }] : []), ...latest.slice(at + draft.span)], fit: 'found' };
  }
  // The block was changed or removed. With everything around it as it was, what stands in its place, if anything, is the changed block.
  const [above, below] = [latest.slice(0, draft.index), latest.slice(draft.index + draft.span)];
  if (draft.index < latest.length && joinBlocks(above) === joinBlocks(base.slice(0, draft.index)) && joinBlocks(below) === joinBlocks(draft.below)) return { index: draft.index, above, below, fit: 'replaces' };
  // Otherwise the draft goes under the nearest block above it that is still there.
  let from = 0;
  for (let b = draft.index - 1; b >= 0; b--) {
    const i = nearest(b, (k) => latest[k].text === base[b]?.text);
    if (i >= 0) { from = i + 1; break; }
  }
  return { index: Math.min(from, latest.length - 1), above: latest.slice(0, from), below: latest.slice(from), fit: 'adds' };
}

/** The text with the draft in its place: what is above it, the draft (nothing when it is removed) and what is below. */
export function applyDraft(above: Block[], text: string, below: Block[]): string {
  return joinBlocks([...above, ...(text ? [{ kind: 'paragraph' as const, text }] : []), ...below]);
}

/** `place`: where the draft went when it was saved over a newer text, for a draft that stays open after it. */
interface SaveVars { nodeId: string; markdown: string; baseRevId: string | null; draftId?: number; text?: string; auto?: boolean; place?: Pick<Draft, 'index' | 'below'> }

/**
 * Block-level editing on top of "PUT the whole section".
 * An edit starts from one revision. If another revision becomes the head meanwhile, the draft is kept
 * (and followed to its block in the new text); saving stays off until the author picks what to do.
 */
export function useSectionEditor(pid: string, nodeId: string, section: SectionView | undefined) {
  const qc = useQueryClient();
  const toast = useToast();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [state, setState] = useState<SaveState>({ kind: 'idle' });
  const [conflict, setConflict] = useState<string | null>(null);
  // Counts the times the author tried to leave a block whose section changed elsewhere; the page moves focus to the notice on each.
  const [noticeAsks, setNoticeAsks] = useState(0);
  const nextId = useRef(1);
  // What the author is leaving the block for; it happens once the block is saved (or found to need no saving).
  const [leave, setLeave] = useState<{ kind: 'close' } | { kind: 'open'; index: number; text: string } | null>(null);
  const failedText = useRef<string | null>(null);
  // The save that is on its way, so a second write for the same draft waits for it instead of racing it.
  const inflight = useRef<{ vars: SaveVars; done: Promise<SectionView> } | null>(null);
  const live = useRef({ nodeId, draft: null as Draft | null, savable: false, latestBlocks: [] as Block[], saving: false });

  // Drafts are kept per section; only the transient save feedback resets when moving to another one.
  useEffect(() => { setState({ kind: 'idle' }); setConflict(null); }, [nodeId]);

  const draft: Draft | null = drafts[nodeId] ?? null;
  const currentId = section?.current?.id ?? null;
  const latestMarkdown = section?.current?.markdown ?? '';
  const latestBlocks = useMemo(() => splitBlocks(latestMarkdown), [latestMarkdown]);
  const newerHead = !!draft && !!section && draft.baseRevId !== currentId;
  // Only text the author typed needs protecting; an untouched editor just follows the new head (effect below).
  const changedElsewhere = newerHead && draft!.text !== draft!.baseText;
  const located = useMemo<DraftPlace | null>(() => (draft && newerHead ? locateDraft(draft, latestBlocks) : draft ? { index: draft.index, above: latestBlocks.slice(0, draft.index), below: draft.below, fit: 'found' } : null), [draft, newerHead, latestBlocks]);
  const editing = located && located.index >= 0 ? located.index : null;
  // How many blocks under the editor are the draft's own: a draft with blank lines is saved as several blocks.
  const covered = useMemo(() => {
    if (!draft || located?.fit !== 'found') return 0;
    const own = splitBlocks(draft.baseText);
    let k = 1;
    while (k < draft.span && own[k]?.text === latestBlocks[located.index + k]?.text) k++;
    return k - 1;
  }, [draft, located, latestBlocks]);

  // Nothing typed yet: there is nothing to lose, so follow the new head silently. When the block is not in it any more (an older
  // version was restored, say), the editor closes, because it would otherwise go on with another block.
  useEffect(() => {
    if (!draft || !section || !newerHead || !located || draft.text !== draft.baseText) return;
    if (located.fit === 'adds') { setDrafts((all) => { const { [nodeId]: gone, ...rest } = all; return gone === draft ? rest : all; }); return; }
    if (located.index < 0) return;
    const at = located.index;
    setDrafts((all) => {
      const d = all[nodeId];
      if (!d || d.text !== d.baseText || d.baseRevId === currentId) return all;
      const t = latestBlocks[at].text;
      return { ...all, [nodeId]: { ...d, index: at, text: t, baseText: t, baseRevId: currentId, baseMarkdown: latestMarkdown, span: 1, below: latestBlocks.slice(at + 1) } };
    });
  }, [draft, section, newerHead, located, nodeId, currentId, latestBlocks, latestMarkdown]);

  // The AI changed other passages (a fix of a finding, say) while the author types in this one. The passage is as the draft
  // knew it, so the draft goes on from the new text by itself and both changes stay. After a change by hand elsewhere, or one
  // of this passage, the author chooses in the notice.
  const followsAi = changedElsewhere && located?.fit === 'found' && section?.current?.origin !== 'human';
  useEffect(() => {
    if (!followsAi || !located || !draft) return;
    setDrafts((all) => (all[nodeId] === draft ? { ...all, [nodeId]: { ...draft, index: located.index, below: located.below, baseRevId: currentId, baseMarkdown: latestMarkdown } } : all));
    failedText.current = null;
    setConflict(null);
    setState((s) => (s.kind === 'error' ? { kind: 'idle' } : s));
  }, [followsAi, located, draft, nodeId, currentId, latestMarkdown]);

  const setDraft = useCallback((next: Draft | null) => {
    setDrafts((all) => {
      const copy = { ...all };
      if (next) copy[nodeId] = next; else delete copy[nodeId];
      return copy;
    });
  }, [nodeId]);

  // `draftId`, `text` and `auto` describe the draft text being saved; they are not sent. An autosave keeps the editor open.
  // The section is named in the variables because a flush can run while the page moves to another one.
  const write = useMutation({
    mutationFn: (vars: SaveVars) => {
      const done = api('PUT /api/projects/:id/sections/:nodeId', { params: { id: pid, nodeId: vars.nodeId }, body: { markdown: vars.markdown, baseRevId: vars.baseRevId } });
      const entry = { vars, done };
      inflight.current = entry;
      const clear = () => { if (inflight.current === entry) inflight.current = null; };
      done.then(clear, clear);
      return done;
    },
    onMutate: (v) => { if (v.nodeId === live.current.nodeId) setState({ kind: 'saving' }); },
    onSuccess: (sv, saved) => {
      qc.setQueryData(qk.section(pid, saved.nodeId), sv);
      void qc.invalidateQueries({ queryKey: qk.contents(pid) });
      void qc.invalidateQueries({ queryKey: qk.history(pid, saved.nodeId) });
      void qc.invalidateQueries({ queryKey: qk.preview(pid, sv.chapterId) });
      void qc.invalidateQueries({ queryKey: qk.issues(pid) });
      failedText.current = null;
      const here = saved.nodeId === live.current.nodeId;
      // An autosave, or text typed while the save was on its way, stays as a draft on top of the saved revision.
      // Nobody is looking at a draft of another section that is fully saved, so that one is dropped.
      setDrafts((all) => {
        const d = all[saved.nodeId];
        const copy = { ...all };
        if (d && saved.text !== undefined && d.id === saved.draftId && (saved.auto || d.text !== saved.text) && (here || d.text !== saved.text)) {
          copy[saved.nodeId] = { ...d, ...saved.place, baseText: saved.text, baseRevId: sv.current?.id ?? null, baseMarkdown: sv.current?.markdown ?? '', span: splitBlocks(saved.text).length, saved: true };
        } else delete copy[saved.nodeId];
        return copy;
      });
      if (here) { setConflict(null); setState({ kind: 'saved' }); }
    },
    onError: (e, failed) => {
      failedText.current = failed.text ?? null;
      setLeave(null);
      // The draft has followed the AI's text since this save left, so there is nothing to choose: the next save has the new base.
      const now = live.current;
      if (isConflict(e) && now.nodeId === failed.nodeId && now.draft?.id === failed.draftId && now.draft?.baseRevId !== failed.baseRevId) {
        failedText.current = null;
        setState({ kind: 'idle' });
        return;
      }
      if (isConflict(e)) {
        // Somebody saved first. Fetch what is current: the draft stays and the banner offers the choices.
        setConflict(errorText(e));
        setState({ kind: 'error', reason: 'the section changed since you opened it' });
        void qc.fetchQuery({ queryKey: qk.section(pid, failed.nodeId), queryFn: () => api('GET /api/projects/:id/sections/:nodeId', { params: { id: pid, nodeId: failed.nodeId } }), staleTime: 0 });
      } else {
        const t = errorText(e);
        setState({ kind: 'error', reason: t });
        if (!failed.auto) toast(`Couldn't save. ${t}`, { tone: 'danger' });
      }
    },
  });
  const { mutate } = write;

  const submit = useCallback((nid: string, d: Draft, blocks: Block[], auto: boolean) => {
    mutate({ nodeId: nid, markdown: applyDraft(blocks.slice(0, d.index), d.text, d.below), baseRevId: d.baseRevId, draftId: d.id, text: d.text, auto });
  }, [mutate]);

  const dirty = !!draft && draft.text !== draft.baseText;
  // An empty block is a removal, which stays an explicit choice; a changed section waits for the banner.
  const savable = dirty && !!draft!.text.trim() && !changedElsewhere && !!section && draft!.index < latestBlocks.length;
  useEffect(() => { live.current = { nodeId, draft, savable, latestBlocks, saving: write.isPending }; });

  // Save about AUTOSAVE_MS after the last keystroke, never while a save is on its way, and not again for text that just failed.
  useEffect(() => {
    if (!draft || !savable || write.isPending || leave || failedText.current === draft.text) return;
    const t = setTimeout(() => submit(nodeId, draft, latestBlocks, true), AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [draft, savable, write.isPending, leave, submit, nodeId, latestBlocks]);

  // Leaving the section (or the page) saves what is typed, if it may be saved. This cleanup runs before the effect above refreshes `live`.
  useEffect(() => () => {
    const s = live.current;
    if (s.draft && s.savable && !s.saving) submit(s.nodeId, s.draft, s.latestBlocks, false);
  }, [nodeId, submit]);

  // Closing the tab cannot wait for a save: warn instead.
  const unsaved = write.isPending || Object.values(drafts).some((d) => d.text !== d.baseText);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const openAt = useCallback((index: number, blocks: Block[]) => {
    const t = blocks[index]?.text;
    if (t === undefined) return;
    setDraft({ id: nextId.current++, index, text: t, baseText: t, baseRevId: currentId, baseMarkdown: latestMarkdown, span: 1, below: blocks.slice(index + 1) });
  }, [currentId, latestMarkdown, setDraft]);

  // Carry out what the author asked for once their text is safe: save first when needed, then close or move on.
  useEffect(() => {
    if (!leave || write.isPending) return;
    if (draft && dirty) {
      if (savable) submit(nodeId, draft, latestBlocks, false); else setLeave(null);
      return;
    }
    setLeave(null);
    if (leave.kind === 'close') { setDraft(null); return; }
    // The saved block may have grown or shrunk, so look for the target by its text, nearest to where it was.
    let at = -1;
    latestBlocks.forEach((b, i) => { if (b.text === leave.text && (at < 0 || Math.abs(i - leave.index) < Math.abs(at - leave.index))) at = i; });
    openAt(at >= 0 ? at : Math.min(leave.index, latestBlocks.length - 1), latestBlocks);
  }, [leave, write.isPending, draft, dirty, savable, submit, nodeId, latestBlocks, openAt, setDraft]);

  const blocked = useCallback(() => {
    setState({ kind: 'error', reason: 'the section changed while you were editing. Choose how to continue above' });
  }, []);

  /** Leaving the block is refused while the section changed elsewhere: the draft stays and the author is pointed at the notice. */
  const askToChoose = useCallback(() => { blocked(); setNoticeAsks((n) => n + 1); }, [blocked]);

  const startEdit = useCallback((index: number) => {
    const blocks = splitBlocks(section?.current?.markdown ?? '');
    if (index >= blocks.length) return;
    // Re-opening the block that already has a draft keeps that draft; another block's typed text is saved first, never dropped.
    const open = drafts[nodeId];
    if (open && located && located.index === index) { setConflict(null); return; }
    if (open && changedElsewhere) { askToChoose(); return; }
    setConflict(null);
    if (open && open.text !== open.baseText) {
      if (savable) setLeave({ kind: 'open', index, text: blocks[index].text });
      else toast('Finish the passage you are editing first.');
      return;
    }
    openAt(index, blocks);
  }, [section?.current?.markdown, drafts, nodeId, located, changedElsewhere, askToChoose, savable, openAt, toast]);

  const changeText = useCallback((text: string) => {
    // Typing goes on after Done, while the save is on its way: the author is still here, so the editor stays open.
    setLeave(null);
    setDrafts((all) => (all[nodeId] ? { ...all, [nodeId]: { ...all[nodeId], text } } : all));
  }, [nodeId]);

  /** Close the editor. Typed text is saved first when it can be; emptied text is dropped as before. While the section changed elsewhere the draft stays until the author chooses in the notice. */
  const cancelEdit = useCallback(() => {
    if (changedElsewhere) { askToChoose(); return; }
    if (savable) { setLeave({ kind: 'close' }); return; }
    setDraft(null); setConflict(null); if (state.kind === 'error') setState({ kind: 'idle' });
  }, [changedElsewhere, askToChoose, savable, setDraft, state.kind]);

  const removeDraftBlock = useCallback(() => {
    if (!draft) return;
    if (changedElsewhere) { blocked(); return; }
    mutate({ nodeId, markdown: applyDraft(latestBlocks.slice(0, draft.index), '', draft.below), baseRevId: draft.baseRevId });
  }, [draft, changedElsewhere, latestBlocks, mutate, blocked, nodeId]);

  /** What "Keep my version" would save: the latest text with the draft in place of its block. */
  const merged = useMemo(() => (draft && located ? applyDraft(located.above, draft.text, located.below) : null), [draft, located, latestBlocks]);

  /** The author chose to keep their text: save it over the latest head, read fresh at this moment. */
  const keepMine = useCallback(async () => {
    if (!draft) return;
    try {
      const fresh = await qc.fetchQuery({ queryKey: qk.section(pid, nodeId), queryFn: () => api('GET /api/projects/:id/sections/:nodeId', { params: { id: pid, nodeId } }), staleTime: 0 });
      const blocks = splitBlocks(fresh.current?.markdown ?? '');
      const at = locateDraft(draft, blocks);
      mutate({ nodeId, markdown: applyDraft(at.above, draft.text, at.below), baseRevId: fresh.current?.id ?? null, draftId: draft.id, text: draft.text, place: { index: at.above.length, below: at.below } });
    } catch (e) { toast(errorText(e), { tone: 'danger' }); }
  }, [draft, qc, pid, nodeId, mutate, toast]);

  /**
   * "Add figure" works on the saved text: text typed in the open block is saved first (the editor stays open), and the figure
   * goes after the last block of what the author is editing. Throws with the reason when the text cannot be saved now.
   */
  const prepareInsert = useCallback(async (): Promise<{ baseRevId: string; afterBlock: number }> => {
    if (!draft || !section?.current) throw new Error('Open the passage the figure goes after first.');
    if (changedElsewhere) throw new Error('The section changed while you were editing. Choose how to continue in the notice above the text, then add the figure.');
    // A save of this draft may be on its way (the autosave): wait for it and go on from the revision it wrote, because a second
    // write on the old base would be refused as stale.
    let d = draft;
    let revId = currentId;
    let blocks = latestBlocks;
    const saving = inflight.current;
    if (saving) {
      const sv = await saving.done.catch(() => null);
      if (!sv?.current || saving.vars.nodeId !== nodeId || saving.vars.draftId !== draft.id || saving.vars.text === undefined) throw new Error('The section was being saved. Try adding the figure again.');
      d = { ...draft, ...saving.vars.place, baseText: saving.vars.text, baseRevId: sv.current.id, span: splitBlocks(saving.vars.text).length };
      revId = sv.current.id;
      blocks = splitBlocks(sv.current.markdown);
    }
    if (d.text !== d.baseText) {
      if (!d.text.trim()) throw new Error('This passage is empty. Write its text, or delete it, before adding a figure.');
      if (d.index >= blocks.length) throw new Error('This passage is no longer in the section.');
      const sv = await write.mutateAsync({ nodeId, markdown: applyDraft(blocks.slice(0, d.index), d.text, d.below), baseRevId: d.baseRevId, draftId: d.id, text: d.text, auto: true });
      revId = sv.current?.id ?? null;
    }
    if (!revId) throw new Error('This section has no text yet.');
    return { baseRevId: revId, afterBlock: (saving ? d.index : located?.index ?? d.index) + Math.max(1, splitBlocks(d.text).length) - 1 };
  }, [draft, section?.current, changedElsewhere, currentId, latestBlocks, write, nodeId, located]);

  const discard = useCallback(() => { setDraft(null); setConflict(null); setLeave(null); setState({ kind: 'idle' }); }, [setDraft]);

  return {
    editing, covered, draft, located, startEdit, cancelEdit, changeText, removeDraftBlock, state, saving: write.isPending, conflict,
    changedElsewhere: changedElsewhere && !followsAi, noticeAsks, keepMine, discard, merged, prepareInsert,
  };
}
