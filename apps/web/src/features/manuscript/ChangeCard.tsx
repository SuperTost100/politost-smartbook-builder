import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { splitBlocks } from '@smartbuilder/content/blocks';
import type { AiChange, EvidenceNote, SectionView } from '@smartbuilder/domain';
import { api, errorText, isConflict } from '../../lib/api';
import { diffBlocks } from '../../lib/diff';
import { plural } from '../../lib/format';
import { qk } from '../../lib/queries';
import { ChangedByAi } from '../../components/Path';
import { useToast } from '../../components/Toast';
import { useModelLabel } from '../sources/data';
import { DiffToggle, Passage, RenderedDiff, type DiffMode } from './Passage';
import type { ChangeRow } from './changeRows';
import { useRefresh } from './useRefresh';
import { when } from './words';

/** Undo or Keep for changes of the AI. Each one the service refuses comes back with its reason, which is shown as it is. */
function useDecide(pid: string, changes: AiChange[]) {
  const toast = useToast();
  const refresh = useRefresh(pid);
  return useMutation({
    mutationFn: (action: 'undo' | 'keep') => api('POST /api/projects/:id/changes/decide', { params: { id: pid }, body: { action, ids: changes.map((c) => c.id) } }),
    onSuccess: ({ done, refused }, action) => {
      const findings = new Set(changes.filter((c) => done.includes(c.id)).flatMap((c) => c.issueIds)).size;
      const said = !done.length ? '' : action === 'keep' ? `${done.length > 1 ? `${done.length} changes` : 'Change'} kept.`
        : `The earlier text is back${done.length > 1 ? ` in ${done.length} passages` : ''}.${findings ? ` ${findings > 1 ? 'The findings are' : 'The finding is'} open again.` : ''}`;
      toast([said, ...new Set(refused.map((r) => r.reason))].filter(Boolean).join(' '), refused.length ? { tone: 'danger' } : undefined);
      refresh();
    },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });
}

/** Several changes in one section, after a rewrite of all of it for example, answered together. */
export function AllChanges({ pid, changes }: { pid: string; changes: AiChange[] }) {
  const decide = useDecide(pid, changes);
  return (
    <div className="ui-row ms-all" role="group" aria-label="All changes of this section">
      <ChangedByAi />
      <span>{changes.length} changes are marked in this section.</span>
      <button type="button" className="ui-btn ui-btn--sm" onClick={() => decide.mutate('undo')} disabled={decide.isPending}>Undo all</button>
      <button type="button" className="ui-btn ui-btn--sm" onClick={() => decide.mutate('keep')} disabled={decide.isPending}>Keep all</button>
    </div>
  );
}

/** What one passage shows of a change. `start` is the first passage of the change and `passages` how many it covers. */
export interface ChangePart { change: AiChange; rows: ChangeRow[]; at: number; start: number; passages: number }

/**
 * A passage the AI changed. The new text is in the book already: Undo puts the old one back, Keep takes the mark away. A change
 * over several passages has one card at each, and its first card has the Undo and Keep of all of it.
 */
export function ChangeCard({ pid, change, part }: { pid: string; change: AiChange; part?: ChangePart }) {
  const [mode, setMode] = useState<DiffMode>('marked');
  const model = useModelLabel(change.model);
  const why = change.reason === 'fix' ? (change.issueIds.length > 1 ? `fix for ${change.issueIds.length} findings` : 'fix for a finding') : change.reason === 'agent' ? 'edit by an agent' : 'rewrite you asked for';
  const decide = useDecide(pid, [change]);
  const first = !part || part.at === part.start;
  const several = !!part && part.passages > 1;
  return (
    <section className="df-card" aria-label="Changed by AI" onClick={(e) => e.stopPropagation()}>
      <div className="df-head">
        <ChangedByAi />
        <span className="df-what">{first ? [when(change.createdAt), model, why].filter(Boolean).join(', ') : `Part of the change that starts at passage ${part.start + 1}`}</span>
        <DiffToggle mode={mode} onChange={setMode} />
      </div>
      {(part?.rows ?? [change]).map((r, i) => (
        <div key={i} className="df-passage">
          {r.before === r.after ? <><p className="df-label">This passage is as it was.</p><Passage source={r.after} /></> : <RenderedDiff before={r.before} after={r.after} mode={mode} />}
        </div>
      ))}
      {first && <div className="df-foot">
        <button type="button" className="ui-btn ui-btn--sm" onClick={() => decide.mutate('undo')} disabled={decide.isPending}>Undo</button>
        <button type="button" className="ui-btn ui-btn--sm" onClick={() => decide.mutate('keep')} disabled={decide.isPending}>Keep</button>
        <span className="ui-muted">{several && `This change covers ${part.passages} passages, and Undo and Keep act on all of them. `}The change is already in the book. Keep only takes this mark away.</span>
      </div>}
    </section>
  );
}

/** What a waiting rewrite would change, passage by passage. `at` is the passage of the current text, or null for one it adds. */
export function rewriteRows(section: Pick<SectionView, 'current' | 'proposal'>) {
  let at = -1;
  const rows = diffBlocks(splitBlocks(section.current?.markdown ?? '').map((b) => b.text), splitBlocks(section.proposal?.markdown ?? '').map((b) => b.text)).map((r) => {
    if (r.before !== undefined) at++;
    return { before: r.before ?? '', after: r.after ?? '', same: r.kind === 'same', at: r.before === undefined ? null : at };
  });
  return { changed: rows.filter((r) => !r.same), same: rows.filter((r) => r.same).length };
}

export function useRewrite(pid: string, section: SectionView | undefined, onDone: (sv: SectionView) => void) {
  const toast = useToast();
  const [refused, setRefused] = useState<{ id: string; reason: string } | null>(null);
  const proposal = section?.proposal ?? null;
  // The page stays when the author goes to another section, so a refusal counts only for the rewrite it was given for.
  const stale = refused && refused.id === proposal?.id ? refused.reason : null;
  // The text the rewrite is compared with. It goes with the decision, so the service can refuse to apply the rewrite over
  // text that changed after the author looked at it.
  const headRevId = section?.current?.id ?? null;
  const decide = useMutation({
    mutationFn: ({ action, revId }: { action: 'accept' | 'reject'; revId: string }) => api('POST /api/projects/:id/sections/:nodeId/proposal', { params: { id: pid, nodeId: section!.sectionId }, body: { action, revId, headRevId } }),
    onSuccess: (sv, { action }) => { setRefused(null); toast(action === 'accept' ? 'Rewrite applied' : 'Rewrite discarded'); onDone(sv); },
    onError: (e, { revId }) => { if (isConflict(e)) setRefused({ id: revId, reason: errorText(e) }); else toast(errorText(e), { tone: 'danger' }); },
  });
  const send = (action: 'accept' | 'reject') => decide.mutate({ action, revId: proposal!.id });
  return { stale, clearStale: () => setRefused(null), pending: decide.isPending, apply: () => send('accept'), discard: () => send('reject') };
}

/** A rewrite the service did not apply by itself: why it waits, what it would change, Apply and Discard. */
export function RewriteCard({ pid, section, rewrite }: { pid: string; section: SectionView; rewrite: ReturnType<typeof useRewrite> }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [mode, setMode] = useState<DiffMode>('marked');
  const proposal = section.proposal!;
  const model = useModelLabel(proposal.model);
  const { changed, same } = useMemo(() => rewriteRows(section), [section]);
  const total = splitBlocks(section.current?.markdown ?? '').length;
  // Web pages behind what the rewrite adds (outside research), so the author can read them first: one entry for each addition.
  const sources = useMemo(() => {
    const cited = new Set(Object.values(proposal.citations).flat());
    for (const ids of Object.values(section.current?.citations ?? {})) for (const id of ids) cited.delete(id);
    const groups = new Map<string, EvidenceNote[]>();
    for (const n of section.evidence?.notes ?? []) if (n.url && cited.has(n.id)) groups.set(n.claim, [...(groups.get(n.claim) ?? []), n]);
    return [...groups];
  }, [proposal.citations, section.current?.citations, section.evidence?.notes]);
  const reload = useMutation({
    mutationFn: () => qc.fetchQuery({ queryKey: qk.section(pid, section.sectionId), queryFn: () => api('GET /api/projects/:id/sections/:nodeId', { params: { id: pid, nodeId: section.sectionId } }), staleTime: 0 }),
    onSuccess: () => { rewrite.clearStale(); void qc.invalidateQueries({ queryKey: qk.contents(pid) }); },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });
  const why = proposal.waitReason ?? (sources.length ? 'This rewrite adds material from outside your sources, so it waits for you. Read the pages it uses first.'
    : 'This rewrite was not applied by itself. Read what it changes before you apply it.');
  return (
    <section className="df-card df-card--waits" aria-label="Rewrite by AI" onClick={(e) => e.stopPropagation()}>
      <div className="df-head">
        <span className="ui-badge ui-badge--warning">Rewrite by AI, not applied</span>
        <span className="df-what">{[when(proposal.createdAt), model].filter(Boolean).join(', ')}. {plural(changed.length, 'passage')} {changed.length === 1 ? 'differs' : 'differ'} and {same} {same === 1 ? 'stays' : 'stay'} the same.</span>
        <DiffToggle mode={mode} onChange={setMode} />
      </div>
      <p className="df-why">{why}</p>
      {rewrite.stale && (
        <div className="ui-banner ui-banner--warning" role="alert">
          <div className="ui-banner__body">
            <span className="ui-banner__title">The text changed after this comparison was shown</span>
            <span>{rewrite.stale}</span>
            <div className="ui-banner__actions"><button type="button" className="ui-btn ui-btn--sm" onClick={() => reload.mutate()} disabled={reload.isPending}>Reload</button></div>
          </div>
        </div>
      )}
      {sources.length > 0 && (
        <section className="df-passage df-sources" aria-label="Sources of the additions">
          <h3 className="ui-meta">Sources</h3>
          <ul>
            {sources.map(([reason, notes]) => (
              <li key={notes[0].id}>
                {reason && <p>{reason}</p>}
                {notes.map((n) => (
                  <div key={n.id}>
                    <a href={n.url} target="_blank" rel="noopener noreferrer">{n.title || webHost(n.url!)}</a> <span className="ui-muted">{webHost(n.url!)}</span>
                    <blockquote className="ev-quote ev-quote--small">{n.quote}</blockquote>
                  </div>
                ))}
              </li>
            ))}
          </ul>
        </section>
      )}
      {changed.map((r, i) => (
        <div key={i} className="df-passage">
          {changed.length > 1 && <p className="df-label">{r.at === null ? 'New passage' : `Passage ${r.at + 1} of ${total}`}</p>}
          <RenderedDiff before={r.before} after={r.after} mode={mode} />
        </div>
      ))}
      <div className="df-foot">
        <button type="button" className="ui-btn ui-btn--sm" onClick={rewrite.apply} disabled={rewrite.pending || !!rewrite.stale}>Apply</button>
        <button type="button" className="ui-btn ui-btn--sm" onClick={rewrite.discard} disabled={rewrite.pending}>Discard</button>
        <span className="ui-muted">The book has the text marked as before until you apply.</span>
      </div>
    </section>
  );
}

export const webHost = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };
