import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Outline, ProgramItem, Resource, Topic } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { qk } from '../../lib/queries';
import { coverage, programCoverage, sessionsPhrase } from '../../lib/outline';
import { useBookId } from '../../lib/hooks';
import { Fold } from '../../components/Path';
import { useToast } from '../../components/Toast';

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
