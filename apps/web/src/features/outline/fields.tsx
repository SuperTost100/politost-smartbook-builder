import { useState } from 'react';
import type { ProgramItem, Topic } from '@smartbuilder/domain';

export function focusLater(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}

/** Focus the first of these that is there once the page shows the change, when the control that made it is gone. */
export function focusFirst(...selectors: string[]) {
  requestAnimationFrame(() => selectors.map((s) => document.querySelector<HTMLElement>(s)).find((el) => el)?.focus());
}

/** Alt with the arrows moves the item the field names. */
export function onReorderKey(e: React.KeyboardEvent, dir: (d: -1 | 1) => void) {
  if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); dir(e.key === 'ArrowUp' ? -1 : 1); }
}

export function Lines({ id, label, value, onChange, rows = 2 }: { id: string; label: string; value: string[]; onChange: (v: string[]) => void; rows?: number }) {
  return (
    <div className="ui-field">
      <label className="ui-field__label ol-small-label" htmlFor={id}>{label}</label>
      <textarea id={id} className="ui-textarea ol-lines" rows={Math.max(rows, value.length)} value={value.join('\n')} onChange={(e) => onChange(e.target.value.split('\n'))} onBlur={(e) => onChange(e.target.value.split('\n').map((l) => l.trim()).filter(Boolean))} />
      <span className="ui-field__hint">One per line.</span>
    </div>
  );
}

export function TopicPicker({ topics, value, onChange, id }: { topics: Topic[]; value: string[]; onChange: (v: string[]) => void; id: string }) {
  const [q, setQ] = useState('');
  // The linked ones first, in the order the list opened with, so a tick does not move the line under the pointer.
  const [first] = useState(() => new Set(value));
  const shown = [...topics.filter((t) => first.has(t.id)), ...topics.filter((t) => !first.has(t.id))].filter((t) => t.name.toLowerCase().includes(q.toLowerCase()));
  if (topics.length === 0) return <p className="ui-muted ol-hint">No topics yet. Map topics on Sources finds them.</p>;
  return (
    <div className="ui-field">
      <label className="ui-field__label ol-small-label" htmlFor={`ol-tq-${id}`}>Linked topics</label>
      <input id={`ol-tq-${id}`} className="ui-input ui-input--sm" type="search" placeholder="Filter topics" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="ol-topic-list" role="group" aria-label="Topics">
        {shown.map((t) => (
          <label key={t.id} className="ui-check">
            <input type="checkbox" checked={value.includes(t.id)} onChange={(e) => onChange(e.target.checked ? [...value, t.id] : value.filter((x) => x !== t.id))} />
            <span className="ui-wrap">{t.name}</span>
          </label>
        ))}
        {shown.length === 0 && <span className="ui-muted">No topic matches.</span>}
      </div>
    </div>
  );
}

export function ProgramPicker({ items, value, onChange, id }: { items: ProgramItem[]; value: string[]; onChange: (v: string[]) => void; id: string }) {
  const [q, setQ] = useState('');
  const [first] = useState(() => new Set(value));
  const shown = [...items.filter((t) => first.has(t.key)), ...items.filter((t) => !first.has(t.key))].filter((t) => t.title.toLowerCase().includes(q.toLowerCase()));
  // Keys the program no longer has stay listed, so the author can untick them.
  const stale = value.filter((k) => !items.some((t) => t.key === k));
  return (
    <div className="ui-field">
      <label className="ui-field__label ol-small-label" htmlFor={`ol-pq-${id}`}>Program items taught here</label>
      <input id={`ol-pq-${id}`} className="ui-input ui-input--sm" type="search" placeholder="Filter program items" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="ol-topic-list" role="group" aria-label="Program items">
        {shown.map((t) => (
          <label key={t.key} className="ui-check">
            <input type="checkbox" checked={value.includes(t.key)} onChange={(e) => onChange(e.target.checked ? [...value, t.key] : value.filter((x) => x !== t.key))} />
            <span className="ui-wrap">{t.title}</span>
          </label>
        ))}
        {stale.map((k) => (
          <label key={k} className="ui-check">
            <input type="checkbox" checked onChange={() => onChange(value.filter((x) => x !== k))} />
            <span className="ui-wrap">{k} <span className="ui-muted">(no longer in the program)</span></span>
          </label>
        ))}
        {shown.length === 0 && stale.length === 0 && <span className="ui-muted">No item matches.</span>}
      </div>
    </div>
  );
}

