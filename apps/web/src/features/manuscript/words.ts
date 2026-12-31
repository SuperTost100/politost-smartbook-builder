// The words of the Chapters view that depend on data: when something changed, who changed it.
import type { ContentRevision } from '@smartbuilder/domain';

const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "today at 14:58", "yesterday at 23:40", "1 Dec 2026". */
export function when(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const days = Math.round((day(now) - day(d)) / 86_400_000);
  if (days === 0 || days === 1) return `${days ? 'yesterday' : 'today'} at ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  return `${d.getDate()} ${d.toLocaleString('en', { month: 'short' })} ${d.getFullYear()}`;
}

/** Who made a version. A repair with a model is a fix or a rewrite of the AI; without one the builder changed the text by itself. */
export function madeBy(rev: Pick<ContentRevision, 'origin' | 'model' | 'parentRevId' | 'restoredFromId'>): string {
  if (rev.origin === 'human') return rev.restoredFromId ? 'restored by you' : 'edited by you';
  if (rev.origin === 'repair' && !rev.model) return 'changed by the builder';
  return rev.origin === 'ai' && !rev.parentRevId ? 'written by AI' : 'changed by AI';
}
