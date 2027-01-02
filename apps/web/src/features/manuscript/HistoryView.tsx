import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { splitBlocks } from '@smartbuilder/content/blocks';
import type { HistoryRevision, SectionView } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { diffBlocks } from '../../lib/diff';
import { plural } from '../../lib/format';
import { changeSnippet, restoredNote } from '../../lib/history';
import { qk } from '../../lib/queries';
import { readable } from '../../lib/readable';
import { MathText } from '../../components/MathText';
import { useToast } from '../../components/Toast';
import { useModelLabel } from '../sources/data';
import { LoadError } from './LoadError';
import { DiffToggle, Passage, RenderedDiff, useReading, type DiffMode } from './Passage';
import { madeBy, when } from './words';

/** Versions are newest first. Edits by the author within this long of the previous one count as one sitting. */
const SITTING_MS = 10 * 60 * 1000;

/** Newest first; each group is a run of consecutive edits by hand, the latest first. Everything else stands alone. */
export function groupVersions(revs: HistoryRevision[]): HistoryRevision[][] {
  const groups: HistoryRevision[][] = [];
  const mine = (r: HistoryRevision) => r.origin === 'human' && !r.restoredFromId && (r.status === 'current' || r.status === 'superseded');
  for (const r of revs) {
    const prev = groups.at(-1)?.at(-1);
    if (prev && mine(prev) && mine(r) && Date.parse(prev.createdAt) - Date.parse(r.createdAt) <= SITTING_MS) groups.at(-1)!.push(r);
    else groups.push([r]);
  }
  return groups;
}

/** Every version of a section, in the place of its text: who made it, how many passages changed, before and after, and Restore. */
export function HistoryView({ number, back, currentId, onRestored }: { number: string; back: string; currentId: string | null; onRestored: (sv: SectionView) => void }) {
  const { pid, nodeId } = useReading();
  const toast = useToast();
  const qc = useQueryClient();
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  const history = useQuery({ queryKey: qk.history(pid, nodeId), queryFn: () => api('GET /api/projects/:id/sections/:nodeId/history', { params: { id: pid, nodeId } }) });
  const restore = useMutation({
    mutationFn: (revId: string) => api('POST /api/projects/:id/sections/:nodeId/restore', { params: { id: pid, nodeId }, body: { revId } }),
    onSuccess: (sv) => { title.current?.focus(); toast('Version restored. It is the text in the book now.'); void qc.invalidateQueries({ queryKey: qk.history(pid, nodeId) }); onRestored(sv); },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });
  const revs = useMemo(() => [...(history.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [history.data]);
  const groups = useMemo(() => groupVersions(revs), [revs]);
  const [shown, setShown] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setShown((o) => { const n = new Set(o); if (!n.delete(id)) n.add(id); return n; });
  const row = (r: HistoryRevision, earlier: HistoryRevision[] = []) => (
    <li key={r.id} className="hi-item">
      <Version rev={r} revs={revs} current={r.id === currentId} restoring={restore.isPending} onRestore={() => { if (!restore.isPending) restore.mutate(r.id); }} />
      {earlier.length > 0 && (
        <button type="button" className="ui-btn ui-btn--link hi-more" aria-expanded={shown.has(r.id)} onClick={() => toggle(r.id)}>
          {shown.has(r.id) ? 'Hide earlier edits' : `${plural(earlier.length, 'earlier edit')} by you`}
        </button>
      )}
      {shown.has(r.id) && <ol className="hi-list hi-list--inner">{earlier.map((e) => row(e))}</ol>}
    </li>
  );
  return (
    <>
      <div><Link className="ui-btn ui-btn--sm" to={back} replace>‹ Back to the text</Link></div>
      <header className="ms-head">
        <h2 ref={title} tabIndex={-1} className="ms-title"><span className="ms-title__id">{number}</span>History of this section</h2>
        {revs.length > 0 && <p className="ms-meta">{plural(revs.length, 'version')}, newest first. Each one says who made it and what changed.</p>}
      </header>
      {history.isLoading && <div className="ui-skeleton" style={{ height: 160 }} />}
      {history.error && <LoadError error={history.error} />}
      <ol className="hi-list" aria-label="Versions">{groups.map(([latest, ...earlier]) => row(latest, earlier))}</ol>
      {!history.isLoading && !history.error && revs.length === 0 && <p className="ui-muted">This section has no versions yet. The first one appears when its text is written.</p>}
    </>
  );
}

function Version({ rev, revs, current, restoring, onRestore }: { rev: HistoryRevision; revs: HistoryRevision[]; current: boolean; restoring: boolean; onRestore: () => void }) {
  const { numbers } = useReading();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<DiffMode>('marked');
  const model = useModelLabel(rev.model);
  const parent = revs.find((p) => p.id === rev.parentRevId);
  const { changed, total } = useMemo(() => {
    const now = splitBlocks(rev.markdown).map((b) => b.text);
    let at = 0;
    const rows = parent ? diffBlocks(splitBlocks(parent.markdown).map((b) => b.text), now).map((r) => ({ ...r, at: r.after === undefined ? null : ++at })) : [];
    return { changed: rows.filter((r) => r.kind !== 'same'), total: now.length };
  }, [rev.markdown, parent]);
  const who = madeBy(rev);
  const what = !parent ? 'First version of the section' : changed.length ? `${plural(changed.length, 'passage')} changed` : 'No passage changed';
  const note = rev.restoredFromId ? restoredNote(rev.restoredFromId, revs) : rev.figureNote;
  return (
    <>
      <div className="ui-row">
        <strong className="hi-time">{cap(when(rev.createdAt))}</strong>
        <span className={`ui-badge${rev.model ? ' ui-badge--info' : ''}`}>{cap(who)}</span>
        {rev.model ? <span className="ui-muted">{model}</span> : rev.origin === 'repair' && <span className="ui-muted">no AI</span>}
        {current && <span className="ui-badge ui-badge--success">This is the text in the book now</span>}
        {rev.status === 'proposal' && <span className="ui-badge ui-badge--warning">Rewrite waits, not applied</span>}
        {rev.status === 'rejected' && <span className="ui-badge">Discarded</span>}
      </div>
      <p className="hi-what">{what}{note ? `. ${note}` : ''}</p>
      {!open && <p className="hi-snippet"><MathText text={readable(changeSnippet(rev, revs), numbers)} /></p>}
      <div className="ui-row">
        {(!parent || changed.length > 0) && <button type="button" className="ui-btn ui-btn--sm" aria-expanded={open} onClick={() => setOpen(!open)}>{parent ? (open ? 'Hide what changed' : 'See what changed') : open ? 'Hide the text' : 'See the text'}</button>}
        {!current && <button type="button" className="ui-btn ui-btn--sm" aria-disabled={restoring || undefined} onClick={onRestore}>Restore this version</button>}
      </div>
      {open && parent && (
        <section className="df-card" aria-label="What changed">
          <div className="df-head"><span className="df-what">{plural(changed.length, 'passage')} of {total}</span><DiffToggle mode={mode} onChange={setMode} /></div>
          {changed.map((r, i) => (
            <div key={i} className="df-passage">
              {r.at !== null && <p className="df-label">Passage {r.at} of {total}</p>}
              <RenderedDiff before={r.before ?? ''} after={r.after ?? ''} mode={mode} />
            </div>
          ))}
        </section>
      )}
      {open && !parent && <section className="df-card" aria-label="The text of this version"><div className="df-passage">{splitBlocks(rev.markdown).map((b, i) => <Passage key={i} source={b.text} first={i === 0} />)}</div></section>}
    </>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
