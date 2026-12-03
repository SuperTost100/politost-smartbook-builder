import { splitBlocks } from '@smartbuilder/content/blocks';
import type { HistoryRevision } from '@smartbuilder/domain';
import { diffBlocks } from './diff.ts';
import { dateTime } from './format.ts';

const SNIPPET = 180;
/** Characters kept before the first changed word, so the snippet starts on a phrase. */
const LEAD = 40;

const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
const cut = (s: string) => (s.length > SNIPPET ? `${s.slice(0, SNIPPET)}…` : s);

/** The time of a revision, with seconds when another revision of the list was written in the same minute. */
function timeOf(r: HistoryRevision, revs: HistoryRevision[]): string {
  const minute = dateTime(r.createdAt);
  if (!revs.some((o) => o.id !== r.id && dateTime(o.createdAt) === minute)) return minute;
  return new Date(r.createdAt).toLocaleString('en', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/** A version made by Restore says which version it copied, by the time that one was written. */
export function restoredNote(fromId: string, revs: HistoryRevision[]): string {
  const from = revs.find((r) => r.id === fromId);
  return from ? `Restored the version of ${timeOf(from, revs)}` : 'Restored an earlier version';
}

/**
 * A line of what a revision changed from the revision it was made from: the first changed block, from a few words before its
 * first changed word, or the block it removed. The start of the text when there is no parent to compare with (the first
 * version, a Restore, which copies an older text) or when no block differs.
 */
export function changeSnippet(r: HistoryRevision, revs: HistoryRevision[]): string {
  const parent = r.restoredFromId ? undefined : revs.find((p) => p.id === r.parentRevId);
  if (parent) {
    const row = diffBlocks(splitBlocks(parent.markdown).map((b) => b.text), splitBlocks(r.markdown).map((b) => b.text)).find((x) => x.kind !== 'same');
    if (row?.kind === 'removed') return `Removed: ${cut(flat(row.before!))}`;
    if (row) {
      const after = flat(row.after!);
      const before = flat(row.before ?? '');
      let same = 0;
      while (same < before.length && same < after.length && before[same] === after[same]) same++;
      // From the word that starts LEAD characters before the change, or from inside a long token (a formula) there.
      const word = after.slice(0, Math.max(0, same - LEAD)).lastIndexOf(' ') + 1;
      const from = same - word > LEAD * 1.5 ? same - LEAD : word;
      return cut(`${from > 0 ? '…' : ''}${after.slice(from)}`);
    }
  }
  return cut(flat(r.markdown));
}
