import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Outline, OutlineGoneNode, OutlineLoss, ProgramItem, RemovedOutlineNode, Resource, Topic } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { qk } from '../../lib/queries';
import { comesBackWith, coverage, goneName, programCoverage, putBackRemoved, sessionsPhrase } from '../../lib/outline';
import { plural } from '../../lib/format';
import { useBookId } from '../../lib/hooks';
import { Fold } from '../../components/Path';
import { ConfirmDialog } from '../../components/Dialog';
import { useToast } from '../../components/Toast';
import { listAnd } from '../sources/model';
import { focusFirst } from './fields';

/** What it holds: "4 versions of its text", "its introduction and 12 questions". */
const goneHolds = (n: OutlineGoneNode) => (n.kind === 'section' ? `${plural(n.versions, 'version')} of its text` : listAnd([n.versions ? 'its introduction' : '', n.questions ? plural(n.questions, 'question') : ''].filter(Boolean)));

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Asked before an approval that takes written text out of the book, or leaves a chapter empty. */
export function LossDialog({ loss, busy, onConfirm, onClose }: { loss: OutlineLoss | null; busy: boolean; onConfirm: () => void; onClose: () => void }) {
  const left = loss?.leavesOut ?? [];
  const empty = loss?.emptyChapters ?? [];
  const one = left.length === 1;
  return (
    <ConfirmDialog
      open={!!loss}
      title={left.length ? 'Approve without this text?' : empty.length === 1 ? 'Approve with an empty chapter?' : 'Approve with empty chapters?'}
      message={<div className="ol-loss">
        {left.length > 0 && (
          <>
            <p>The book has text that this outline leaves out:</p>
            <ul>{left.map((n) => <li key={n.nodeId} className="ui-wrap"><strong>{goneName(n)}</strong>, {goneHolds(n)}</li>)}</ul>
            <p>{one ? 'It leaves' : 'They leave'} Write and the book you export, and links to {one ? 'it' : 'them'} stop working. Nothing is deleted: you can put {one ? 'it' : 'them'} back from Removed sections, which is on this screen while you edit the outline.</p>
          </>
        )}
        {empty.length > 0 && (
          <>
            <p>{empty.length === 1 ? 'This chapter has no sections:' : 'These chapters have no sections:'}</p>
            <ul>{empty.map((c) => <li key={c.id} className="ui-wrap"><strong>Chapter {c.number}, {c.title}</strong></li>)}</ul>
            <p>{empty.length === 1 ? 'It stays' : 'They stay'} out of the book you export while nothing is written in {empty.length === 1 ? 'it' : 'them'}.</p>
          </>
        )}
      </div>}
      confirmLabel="Approve outline"
      cancelLabel="Keep editing"
      busy={busy}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}

/** Sections with text that are not in the outline any more, each with its way back. Nothing while there are none. `saved` is the outline the service has. With `arriving` the page was opened for this list, and it comes into view once. */
export function RemovedSections({ outline, saved, update, onBack, arriving, ...fold }: { outline: Outline; saved: Outline | undefined; update: (fn: (o: Outline) => Outline) => void; onBack: (n: RemovedOutlineNode) => void; arriving: boolean; id: string; open: boolean; onToggle: (on: boolean) => void }) {
  const pid = useBookId();
  const toast = useToast();
  const idsOf = (o: Outline | undefined) => (o?.chapters ?? []).flatMap((c) => [c.id, ...c.sections.map((s) => s.id)]);
  // Typing saves the outline many times. Only a section that comes or goes changes this list.
  const q = useQuery({ queryKey: [...qk.outlineRemoved(pid), idsOf(saved).join()], queryFn: () => api('GET /api/projects/:id/outline/removed', { params: { id: pid } }), placeholderData: (old) => old });
  const here = new Set(idsOf(outline));
  const list = (q.data ?? []).filter((n) => !here.has(n.nodeId));
  const arrived = arriving && list.length > 0;
  useEffect(() => {
    if (!arrived) return;
    document.getElementById(fold.id)?.scrollIntoView({ block: 'start' });
    document.querySelector<HTMLElement>(`#${fold.id} .pt-fold__btn`)?.focus({ preventScroll: true });
  }, [arrived, fold.id]);
  if (q.error && !q.data) return <p className="ui-muted ol-hint" role="alert">The removed sections could not be loaded. {errorText(q.error)} <button type="button" className="ui-btn ui-btn--link" onClick={() => void q.refetch()}>Try again</button></p>;
  if (!list.length) return null;
  const back = (n: RemovedOutlineNode, i: number) => {
    const all = comesBackWith(n, list);
    update((o) => all.reduce(putBackRemoved, o));
    onBack(n);
    toast(`${n.title} is back in the outline${all.length > 1 ? ` with ${plural(all.length - 1, 'section')}` : ''}`);
    // The line of its chapter can go with it, so the first one still there takes focus.
    focusFirst(...[...list.slice(i + 1), ...list.slice(0, i).reverse()].filter((x) => !all.includes(x)).map((x) => `#ol-back-${x.nodeId}`), `#ol-edit-${n.nodeId}`, `#ol-chapter-${n.chapter.id} .pt-fold__btn`);
  };
  return (
    <Fold {...fold} title="Removed sections" meta={`${list.length} with text`}>
      <p className="ui-muted ol-hint">These are not in the outline, and their text and history are kept. Put one back and approve the outline, and it is in Write again as it was.</p>
      <ul className="ol-cov">
        {list.map((n, i) => (
          <li key={n.nodeId} className="ol-topic">
            <div className="ol-topic__top">
              <span className="ol-topic__name ui-wrap">{goneName(n)}</span>
              <button type="button" id={`ol-back-${n.nodeId}`} className="ui-btn ui-btn--sm" aria-label={`Put it back: ${goneName(n)}`} onClick={() => back(n, i)}>Put it back</button>
            </div>
            <p className="ol-topic__where">{upper(goneHolds(n))}.{n.section && !outline.chapters.some((c) => c.id === n.chapter.id) && ` Its chapter, ${n.chapter.title}, comes back with it.`}{comesBackWith(n, list).length > 1 && ` ${comesBackWith(n, list).length === 2 ? 'Its removed section comes' : `Its ${comesBackWith(n, list).length - 1} removed sections come`} back with it.`}</p>
          </li>
        ))}
      </ul>
    </Fold>
  );
}

/** The index of each file, asked for when its line is opened. */
export function SourceIndexes({ resources }: { resources: Resource[] }) {
  return (
    <>
      <p className="ui-muted ol-hint">As found in each file, to compare with the outline.</p>
      {resources.map((r) => <Fold key={r.id} level={4} title={r.filename}><SourceIndex rid={r.id} /></Fold>)}
    </>
  );
}

function SourceIndex({ rid }: { rid: string }) {
  const q = useQuery({ queryKey: qk.sourceIndex(rid), queryFn: () => api('GET /api/resources/:rid/index', { params: { rid } }) });
  if (q.isLoading) return <div className="ui-skeleton" style={{ height: 40 }} />;
  if (q.error) return <p className="ui-muted ol-hint" role="alert">The index could not be loaded. {errorText(q.error)}</p>;
  if (!q.data) return <p className="ui-muted ol-hint">No index found in this file.</p>;
  return (
    <ul className="ol-tree">
      {q.data.entries.map((e, k) => <li key={k} style={{ paddingLeft: Math.max(0, e.level - 1) * 12 }}><span className="ui-wrap">{e.title}</span> <span className="ui-mono ui-muted">p.{e.page + 1}</span></li>)}
    </ul>
  );
}

/** Every topic with the sections that cover it. `onExclude` is missing while the outline is only read. */
export function TopicCoverage({ outline, topics, total, onExclude }: { outline: Outline; topics: Topic[]; total: number; onExclude?: (topicId: string, reason: string | null) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const pid = useBookId();
  const [onlyGaps, setOnlyGaps] = useState(false);
  const [excluding, setExcluding] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const rows = useMemo(() => {
    const cov = coverage(outline, topics);
    const weight = { high: 2, normal: 1, low: 0 };
    return cov.sort((a, b) => {
      const ga = a.sections.length === 0 && a.excludedReason === null ? 1 : 0;
      const gb = b.sections.length === 0 && b.excludedReason === null ? 1 : 0;
      return gb - ga || weight[b.topic.priority] - weight[a.topic.priority] || b.topic.examSessions - a.topic.examSessions;
    });
  }, [outline, topics]);
  const gaps = rows.filter((r) => r.sections.length === 0 && r.excludedReason === null).length;
  const shown = onlyGaps ? rows.filter((r) => r.sections.length === 0 && r.excludedReason === null) : rows;

  const setPriority = useMutation({
    mutationFn: (v: { id: string; priority: Topic['priority'] }) => api('PATCH /api/topics/:tid', { params: { tid: v.id }, body: { priority: v.priority } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.topics(pid) }),
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });

  return (
    <>
      {(gaps > 0 || onlyGaps) && (
        <label className="ui-check"><input type="checkbox" checked={onlyGaps} onChange={(e) => setOnlyGaps(e.target.checked)} />Show uncovered only</label>
      )}
      {onlyGaps && gaps === 0 && <p className="ui-muted ol-hint">Every topic is in a section or excluded.</p>}
      <ul className="ol-cov">
        {shown.map(({ topic, sections, excludedReason }) => {
          const gap = sections.length === 0 && excludedReason === null;
          return (
            <li key={topic.id} className={`ol-topic${gap ? ' is-gap' : ''}`}>
              <div className="ol-topic__top">
                <span className="ol-topic__name ui-wrap">{topic.name}</span>
                {gap && <span className="ui-badge ui-badge--warning">Uncovered</span>}
                {excludedReason !== null && <span className="ui-badge">Excluded</span>}
              </div>
              <div className="ui-muted ol-topic__sessions">{sessionsPhrase(topic.examSessions, total)}</div>
              <div className="ol-topic__row">
                <label className="ol-topic__prio">
                  <span className="ui-sr">Priority of {topic.name}</span>
                  <select className="ui-select ui-select--sm" value={topic.priority} onChange={(e) => setPriority.mutate({ id: topic.id, priority: e.target.value as Topic['priority'] })}>
                    <option value="low">Low priority</option><option value="normal">Normal priority</option><option value="high">High priority</option>
                  </select>
                </label>
                {onExclude && gap && excluding !== topic.id && <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => { setExcluding(topic.id); setReason(''); }}>Exclude</button>}
                {onExclude && excludedReason !== null && <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => onExclude(topic.id, null)}>Include again</button>}
              </div>
              {onExclude && excluding === topic.id && (
                <form className="ol-exclude" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) { onExclude(topic.id, reason.trim()); setExcluding(null); } }}>
                  <input className="ui-input ui-input--sm" aria-label={`Reason for excluding ${topic.name}`} placeholder="Why leave it out" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
                  <button type="submit" className="ui-btn ui-btn--sm" disabled={!reason.trim()}>Exclude</button>
                  <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => setExcluding(null)}>Cancel</button>
                </form>
              )}
              {excludedReason !== null && <p className="ol-topic__where">Left out: {excludedReason}</p>}
              {sections.length > 0 && <p className="ol-topic__where">Covered in {sections.map((s) => `${s.number} ${s.title}`).join('; ')}</p>}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Which program items the outline teaches, which it leaves out with a reason, and which nothing covers yet. */
export function ProgramCoverage({ outline, items, onExclude }: { outline: Outline; items: ProgramItem[]; onExclude?: (item: string, reason: string | null) => void }) {
  const pid = useBookId();
  const [excluding, setExcluding] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const rows = useMemo(() => programCoverage(outline, items), [outline, items]);
  const gaps = rows.filter((r) => r.sections.length === 0 && r.excludedReason === null);
  const left = rows.filter((r) => r.excludedReason !== null);
  const covered = rows.filter((r) => r.sections.length > 0);
  return (
    <>
      <p className="ui-muted ol-hint">{left.length ? `${left.length} left out on purpose. ` : ''}<Link to={`/books/${pid}/settings`}>Edit the program</Link></p>
      <ul className="ol-cov">
        {gaps.map(({ item }) => (
          <li key={item.key} className="ol-topic is-gap">
            <div className="ol-topic__top">
              <span className="ol-topic__name ui-wrap">{item.title}</span>
              {onExclude && excluding !== item.key && <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => { setExcluding(item.key); setReason(''); }}>Leave out</button>}
              <span className="ui-badge ui-badge--warning">Uncovered</span>
            </div>
            {onExclude && excluding === item.key && (
              <form className="ol-exclude" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) { onExclude(item.key, reason.trim()); setExcluding(null); } }}>
                <input className="ui-input ui-input--sm" aria-label={`Reason for leaving out ${item.title}`} placeholder="Why leave it out" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
                <button type="submit" className="ui-btn ui-btn--sm" disabled={!reason.trim()}>Leave out</button>
                <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => setExcluding(null)}>Cancel</button>
              </form>
            )}
          </li>
        ))}
        {left.map(({ item, excludedReason }) => (
          <li key={item.key} className="ol-topic">
            <div className="ol-topic__top">
              <span className="ol-topic__name ui-wrap">{item.title}</span>
              <span className="ui-badge">Left out</span>
            </div>
            <p className="ol-topic__where">{excludedReason}</p>
            {onExclude && <div className="ol-topic__row"><button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => onExclude(item.key, null)}>Include again</button></div>}
          </li>
        ))}
      </ul>
      {covered.length > 0 && (
        <details className="ol-src">
          <summary><span>Covered ({covered.length})</span></summary>
          <ul className="ol-tree ol-covered">
            {covered.map(({ item, sections }) => (
              <li key={item.key}><span className="ui-wrap">{item.title}</span> <span className="ui-mono ui-muted">{sections.map((s) => s.number).join(', ')}</span></li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
