import { useId, useRef, useState, type KeyboardEvent, type ToggleEvent } from 'react';
import type { ProviderStatus, Route } from '@smartbuilder/domain';
import { Icon } from '../../components/Icon';
import { pickModel } from './modelJobs';

/** The model's name and what goes with it: "Sonnet 5.6" and "Claude Code, medium effort". */
export function describeRoute(route: Route, providers: ProviderStatus[]): { name: string; detail: string; effort: string } {
  const provider = providers.find((p) => p.provider === route.provider);
  const model = provider?.models.find((m) => m.id === route.model);
  const effort = route.effort ? `${route.effort} effort` : model?.efforts.length ? 'default effort' : '';
  const missing = !model && !!provider?.models.length && 'not in its list';
  return { name: model?.label || route.model || 'Choose a model', detail: [provider?.label ?? route.provider, missing, effort].filter(Boolean).join(', '), effort };
}

/** What to know about a plan before picking one of its models. */
function planNote(p: ProviderStatus): { text: string; warn: boolean } | null {
  if (!p.installed) return { text: 'Not installed', warn: false };
  if (p.signedIn === false) return { text: 'Not signed in', warn: true };
  if (p.limit) return { text: 'Limit reached', warn: true };
  const week = p.usage.find((u) => u.weekly);
  return week ? { text: `${Math.round(week.usedPercent)}% of the week used`, warn: week.usedPercent >= 80 } : null;
}

interface PickerProps {
  /** What the model is for, such as "Write, first choice". */
  label: string;
  /** The column name, shown above the button when the columns are stacked. */
  column: string;
  route: Route | undefined;
  /** The providers that can do this work. */
  providers: ProviderStatus[];
  /** Offers "None". */
  optional?: boolean;
  onOpen?: () => void;
  onChange: (route: Route | undefined) => void;
}

/** A button with the chosen model, and a popover to pick another one and its effort. It stays open after a choice, so both can be set in one go. */
export function ModelPicker({ label, column, route, providers, optional, onOpen, onChange }: PickerProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const pop = useRef<HTMLDivElement>(null);
  const text = route ? describeRoute(route, providers) : { name: 'None', detail: 'The work waits instead' };

  const onToggle = (e: ToggleEvent<HTMLDivElement>) => {
    // Emptied only once it is closed: the browser gives the focus back to the button only while the focus is still inside.
    if (e.newState === 'closed') return setOpen(false);
    if (!pop.current) return;
    const list = pop.current.querySelector<HTMLElement>('.cn-pop__list');
    const current = list?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (list && current) list.scrollTop = current.offsetTop - list.clientHeight / 2;
    // On a touch screen the field would open the keyboard over the list.
    (matchMedia('(pointer: fine)').matches ? pop.current.querySelector('input') : pop.current)?.focus({ preventScroll: true });
  };

  return (
    <div className="cn-pick">
      <div className="cn-pick__column">{column}</div>
      <button type="button" className="cn-pick__button" popoverTarget={id} aria-haspopup="dialog" aria-label={`${label}: ${text.name}, ${text.detail}`}>
        <span><strong>{text.name}</strong><small>{text.detail}</small></span>
        <Icon name="chevron-down" />
      </button>
      <div ref={pop} id={id} popover="auto" role="dialog" aria-label={label} tabIndex={-1} className="cn-pop" onBeforeToggle={(e) => { if (e.newState === 'open') { onOpen?.(); setOpen(true); } }} onToggle={onToggle}>
        {open && <PickerBody route={route} providers={providers} optional={optional} onChange={onChange} />}
      </div>
    </div>
  );
}

function PickerBody({ route, providers, optional, onChange }: Pick<PickerProps, 'route' | 'providers' | 'optional' | 'onChange'>) {
  const [query, setQuery] = useState('');
  const body = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();

  // A saved model that its provider does not list is shown too, so the current choice is always in the list.
  const known = providers.some((p) => p.provider === route?.provider);
  const groups = [
    // Cursor resells the models of the others in one long list, so it goes last.
    ...providers.toSorted((a, b) => Number(a.provider === 'agent') - Number(b.provider === 'agent')).map((p) => ({ id: p.provider, label: p.label, note: planNote(p), models: p.models, listed: p.models.length > 0 })),
    ...(route && !known ? [{ id: route.provider, label: route.provider, note: null, models: [], listed: false }] : []),
  ].map((g) => {
    const missing = !!route?.model && g.id === route.provider && !g.models.some((m) => m.id === route.model);
    const models = [...g.models.map((m) => ({ ...m, label: m.label || m.id })), ...(missing ? [{ id: route.model, label: g.listed ? `${route.model} (not in the list)` : route.model, efforts: [] }] : [])];
    return { ...g, models: q ? models.filter((m) => `${m.label} ${m.id} ${g.label}`.toLowerCase().includes(q)) : models };
  }).filter((g) => !q || g.models.length > 0);

  const efforts = providers.find((p) => p.provider === route?.provider)?.models.find((m) => m.id === route?.model)?.efforts ?? [];

  const onKey = (e: KeyboardEvent) => {
    const items = [...(body.current?.querySelectorAll<HTMLElement>('.cn-pop__item') ?? [])];
    const input = body.current?.querySelector('input');
    const at = items.indexOf(document.activeElement as HTMLElement);
    const inField = document.activeElement === input;
    if (e.key === 'Enter' && inField) {
      e.preventDefault();
      if (q) items[0]?.click();
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && (inField || at >= 0)) {
      e.preventDefault();
      if (e.key === 'ArrowDown') items[Math.min(at + 1, items.length - 1)]?.focus();
      else if (at >= 0) (items[at - 1] ?? input)?.focus();
    }
  };

  return (
    <div ref={body} className="cn-pop__body" onKeyDown={onKey}>
      <input type="text" autoComplete="off" spellCheck={false} className="ui-input ui-input--sm" placeholder="Find a model" aria-label="Find a model" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="cn-pop__list">
        {optional && !q && <Item label="None" current={!route} onPick={() => onChange(undefined)} />}
        {groups.map((g) => (
          <div key={g.id} role="group" aria-label={g.label}>
            <div className="cn-pop__plan"><span>{g.label}</span>{g.note && <span className={g.note.warn ? 'is-warn' : undefined}>{g.note.text}</span>}</div>
            {g.models.map((m) => <Item key={m.id} label={m.label} current={route?.provider === g.id && route.model === m.id} onPick={() => onChange(pickModel(route, g.id, m))} />)}
          </div>
        ))}
        {q && groups.length === 0 && <p className="cn-pop__none">No model matches “{query.trim()}”.</p>}
      </div>
      {route && efforts.length > 0 && (
        <div className="cn-pop__efforts" role="group" aria-label="Effort">
          <span>Effort</span>
          <div>{['', ...efforts].map((x) => <button key={x} type="button" aria-pressed={(route.effort ?? '') === x} onClick={() => onChange({ provider: route.provider, model: route.model, ...(x ? { effort: x } : {}) })}>{x || 'default'}</button>)}</div>
        </div>
      )}
    </div>
  );
}

function Item({ label, current, onPick }: { label: string; current: boolean; onPick: () => void }) {
  // The current choice does nothing when picked again: it may be a model its provider no longer lists, whose effort would be lost.
  return <button type="button" className="cn-pop__item" aria-pressed={current} onClick={current ? undefined : onPick}><span>{label}</span>{current && <Icon name="check" />}</button>;
}
