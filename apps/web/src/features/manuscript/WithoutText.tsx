import { useState } from 'react';
import type { RewriteWithoutText } from '@smartbuilder/domain';

const KEY = 'smartbuilder.rewrites-read';
const stored = (): string[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]; } catch { return []; } };

/** The answers the author has read and put away, on this device. */
export function useReadAnswers() {
  const [read, setRead] = useState(stored);
  // The last hundred are enough: an answer also goes when its text changes or the rewrite is asked again.
  const put = (taskId: string) => { const next = [...stored(), taskId].slice(-100); localStorage.setItem(KEY, JSON.stringify(next)); setRead(next); };
  return { read, put };
}

/** A rewrite that changed nothing, where it was asked for: why, and the request, to put it in other words. */
export function WithoutText({ item, onAsk, onRead }: { item: RewriteWithoutText; onAsk: () => void; onRead: () => void }) {
  return (
    <section className="ms-lock" aria-label="Rewrite with no new text" onClick={(e) => e.stopPropagation()}>
      <p>{item.message}</p>
      {item.instruction && <p className="ui-muted">You asked: "{item.instruction}"</p>}
      <div className="ui-row">
        <button type="button" className="ui-btn ui-btn--sm" aria-haspopup="dialog" onClick={onAsk}>Ask in other words</button>
        <button type="button" className="ui-btn ui-btn--sm" onClick={onRead}>Close</button>
      </div>
    </section>
  );
}
