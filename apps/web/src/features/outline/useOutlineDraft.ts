import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Outline, OutlineRevision } from '@smartbuilder/domain';
import { api, errorText, isConflict } from '../../lib/api';
import { cannotSave } from '../../lib/outline';
import { qk, useOutline } from '../../lib/queries';

/** Long enough to join the letters of a word into one save. */
const PAUSE_MS = 700;

export type SaveState = { kind: 'saved' | 'waiting' | 'saving' } | { kind: 'failed'; reason: string };

/**
 * The outline as the author edits it, saved after every pause. One save runs at a time, and each goes over the revision
 * the last one made. A save refused because the outline changed elsewhere stops the saving and keeps the author's text
 * until they choose a version.
 */
export function useOutlineDraft(pid: string) {
  const qc = useQueryClient();
  const query = useOutline(pid);
  const current = query.data?.current ?? null;
  const [draft, setDraft] = useState<Outline | null>(null);
  const [state, setState] = useState<SaveState>({ kind: 'saved' });
  const [conflict, setConflict] = useState<string | null>(null);

  const live = useRef<Outline | null>(null);
  /** The text of the outline as last saved or loaded, and its revision. */
  const saved = useRef<{ text: string; revId: string | null }>({ text: 'null', revId: null });
  /** Every revision this page has shown. A slow answer that still names one of them brings nothing new. */
  const seen = useRef(new Set<string>());
  const timer = useRef<number | undefined>(undefined);
  const running = useRef<Promise<boolean> | null>(null);
  const stopped = useRef(false);

  const isDirty = () => JSON.stringify(live.current) !== saved.current.text;

  const adopt = useCallback((rev: OutlineRevision | null) => {
    window.clearTimeout(timer.current);
    live.current = rev?.outline ?? null;
    saved.current = { text: JSON.stringify(live.current), revId: rev?.id ?? null };
    if (rev) seen.current.add(rev.id);
    stopped.current = false;
    setDraft(live.current);
    setConflict(null);
    setState({ kind: 'saved' });
  }, []);

  // A revision made elsewhere (a job, another window) replaces the one on screen while nothing waits to be saved. With
  // edits waiting, their save is refused and the author chooses.
  const loaded = query.data !== undefined;
  useEffect(() => {
    if (!loaded || running.current || isDirty()) return;
    if (current ? !seen.current.has(current.id) : saved.current.revId === null) adopt(current);
  }, [loaded, current, state, adopt]);

  /** Sends what is not saved yet. True when everything is saved. `over` saves on top of another revision, which stays in the history. */
  const flush = useCallback((over?: string | null): Promise<boolean> => {
    window.clearTimeout(timer.current);
    if (running.current) return running.current.then((ok) => (ok ? flush() : false));
    // Typing that ended where it began leaves nothing to send.
    if (over === undefined && !isDirty()) { setState({ kind: 'saved' }); return Promise.resolve(true); }
    const outline = live.current;
    if (!outline || (stopped.current && over === undefined)) return Promise.resolve(false);
    const reason = cannotSave(outline);
    if (reason) { setState({ kind: 'failed', reason }); return Promise.resolve(false); }
    setState({ kind: 'saving' });
    const text = JSON.stringify(outline);
    const work = (async () => {
      try {
        const rev = await api('PUT /api/projects/:id/outline', { params: { id: pid }, body: { outline, baseRevId: over === undefined ? saved.current.revId : over, ...(over === undefined ? { typing: true } : {}) } });
        seen.current.add(rev.id);
        saved.current = { text, revId: rev.id };
        stopped.current = false;
        setConflict(null);
        // An answer on its way was asked before this save.
        await qc.cancelQueries({ queryKey: qk.outline(pid) });
        qc.setQueryData(qk.outline(pid), (old: typeof query.data) => (old ? { ...old, current: rev } : old));
        setState({ kind: isDirty() ? 'waiting' : 'saved' });
        return true;
      } catch (e) {
        if (isConflict(e)) { stopped.current = true; setConflict(errorText(e)); }
        setState({ kind: 'failed', reason: isConflict(e) ? 'The outline changed somewhere else.' : errorText(e) });
        return false;
      } finally {
        running.current = null;
      }
    })();
    running.current = work;
    return work;
  }, [pid, qc]);

  const later = useCallback(() => {
    window.clearTimeout(timer.current);
    // Typing during a save is sent after it.
    timer.current = window.setTimeout(() => void flush(), PAUSE_MS);
  }, [flush]);

  const update = useCallback((fn: (o: Outline) => Outline) => {
    if (!live.current) return;
    live.current = fn(live.current);
    setDraft(live.current);
    if (stopped.current) return;
    if (!running.current) setState({ kind: 'waiting' });
    later();
  }, [later]);

  /** The first outline of a book, written by hand. */
  const start = useCallback((o: Outline) => { live.current = o; setDraft(o); setState({ kind: 'waiting' }); later(); }, [later]);

  const loadLatest = async () => adopt((await query.refetch()).data?.current ?? null);
  const saveOver = async () => { const fresh = await query.refetch(); return flush(fresh.data?.current?.id ?? null); };

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const waiting = state.kind !== 'saved';
  useEffect(() => {
    if (!waiting) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [waiting]);

  return { query, current, draft, state, conflict, waiting, update, start, flush, loadLatest, saveOver, revId: () => saved.current.revId };
}
