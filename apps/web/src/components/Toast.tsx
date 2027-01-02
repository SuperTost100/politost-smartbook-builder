import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from './Icon';

interface ToastItem { id: number; text: string; tone: 'default' | 'danger'; ms: number; action?: { label: string; to?: string; onClick?: () => void } }
interface ToastApi { toast: (text: string, opts?: { tone?: 'default' | 'danger'; action?: ToastItem['action']; ms?: number }) => void }

const Ctx = createContext<ToastApi>({ toast: () => {} });
export const useToast = () => useContext(Ctx).toast;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  // While the pointer is over a message or focus is in one, none of them goes away by itself (WCAG 2.2.1).
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const seq = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  /** What had focus before it moved into the messages, and whether it goes back there after the next change of the list. */
  const from = useRef<HTMLElement | null>(null);
  const giveBack = useRef(false);

  const dismiss = useCallback((id: number) => {
    // A message that is removed sends no blur of its own.
    if (box.current?.querySelector(`[data-toast="${id}"]`)?.contains(document.activeElement)) { giveBack.current = true; setFocused(false); }
    setItems((l) => l.filter((t) => t.id !== id));
  }, []);
  useLayoutEffect(() => {
    // The last one takes the pointer with it and sends no event. While others are left, the pointer may be over one of them.
    if (!items.length) setHovered(false);
    if (!giveBack.current) return;
    giveBack.current = false;
    (from.current?.isConnected ? from.current : document.getElementById('main'))?.focus({ preventScroll: true });
  }, [items]);

  const toast = useCallback<ToastApi['toast']>((text, opts) => {
    const item = { id: ++seq.current, text, tone: opts?.tone ?? 'default' as const, ms: opts?.ms ?? (opts?.tone === 'danger' ? 9000 : 5000), action: opts?.action };
    const held = document.activeElement?.closest('[data-toast]')?.getAttribute('data-toast');
    // At most four, without the oldest, unless focus is in it.
    setItems((l) => [...(l.length < 4 ? l : l.filter((t) => t !== l.find((x) => String(x.id) !== held))), item]);
  }, []);
  const value = useMemo(() => ({ toast }), [toast]);

  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    if (!focused) from.current = e.relatedTarget instanceof HTMLElement ? e.relatedTarget : null;
    setFocused(true);
  };
  // When another window takes focus, the control here stays the active one.
  const onBlur = (e: FocusEvent<HTMLDivElement>) => { if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.contains(document.activeElement)) setFocused(false); };

  return (
    <Ctx.Provider value={value}>
      {children}
      <div ref={box} className="ui-toasts" role="status" aria-live="polite" onFocus={onFocus} onBlur={onBlur}
        onPointerOver={(e) => { if (e.pointerType !== 'touch') setHovered(true); }} onPointerLeave={() => setHovered(false)}>
        {items.map((t) => <Toast key={t.id} t={t} held={hovered || focused} onClose={dismiss} />)}
      </div>
    </Ctx.Provider>
  );
}

function Toast({ t, held, onClose }: { t: ToastItem; held: boolean; onClose: (id: number) => void }) {
  // The full time starts again when the message is let go.
  useEffect(() => {
    if (held) return;
    const timer = window.setTimeout(() => onClose(t.id), t.ms);
    return () => window.clearTimeout(timer);
  }, [held, t.id, t.ms, onClose]);
  return (
    <div data-toast={t.id} className={`ui-toast${t.tone === 'danger' ? ' ui-toast--danger' : ''}`}>
      <span className="ui-grow">{t.text}</span>
      {t.action?.to && <Link className="ui-toast__action" to={t.action.to} onClick={() => onClose(t.id)}>{t.action.label}</Link>}
      {t.action?.onClick && <button type="button" className="ui-toast__action" onClick={() => { t.action?.onClick?.(); onClose(t.id); }}>{t.action.label}</button>}
      <button type="button" className="ui-toast__close" aria-label="Dismiss" onClick={() => onClose(t.id)}><Icon name="x" size={14} /></button>
    </div>
  );
}
