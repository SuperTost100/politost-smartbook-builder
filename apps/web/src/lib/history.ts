import { boxOpening, lineRoles, splitBlocks } from '@smartbuilder/content/blocks';
import type { HistoryRevision } from '@smartbuilder/domain';
import { diffBlocks } from './diff.ts';
import { dateTime } from './format.ts';
import { BOX_WORDS } from '../reader/render.ts';
import { outside } from './readable.ts';

const SNIPPET = 180;
/** Characters kept before the first changed word, so the snippet starts on a phrase. */
const LEAD = 40;

const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Maths, formula references and links: a snippet is shown rendered, so it neither starts nor ends inside one. */
const TOKEN = /\$\$[\s\S]*?\$\$|\$[^$\n]*\$|\{\{[^}\n]*\}\}|!?\[[^\]\n]*\]\([^)\n]*\)/g;
const tokens = (s: string) => [...s.matchAll(TOKEN)].map((m) => [m.index, m.index + m[0].length] as const);
const cut = (s: string) => {
  if (s.length <= SNIPPET) return s;
  // A formula longer than a snippet that opens it is cut as text, as before.
  const inside = tokens(s).find(([a, b]) => a > 1 && a < SNIPPET && SNIPPET < b);
  return `${s.slice(0, inside ? inside[0] : SNIPPET)}…`;
};

/** Maths and code, where `_` and `*` are part of the text. */
const LITERAL = /```[\s\S]*?```|`[^`\n]*`|\$\$[\s\S]*?\$\$|\$[^$\n]*\$/g;
/** Bold and italic markers taken off, also around maths and code but never inside them. */
const unemphasise = (s: string) => outside(s, LITERAL, (part) => part
  .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '$1').replace(/__(?=\S)([\s\S]*?\S)__/g, '$1')
  .replace(/(?<![\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])/g, '$1').replace(/(?<![\w\\])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1'));

/** A snippet is plain text: a box opening reads as its label and title, as the reader shows them, a figure as its caption, and the other ::: lines go. */
function plain(markdown: string): string {
  const lines = markdown.split('\n');
  const roles = lineRoles(lines);
  return unemphasise(lines.flatMap((line, i) => {
    const box = boxOpening(line);
    if (box) {
      const attr = (k: string) => box.attrs.find(([key]) => key === k)?.[1];
      const kind = attr('kind');
      const word = box.name === 'theorem' && kind && kind in BOX_WORDS ? BOX_WORDS[kind as keyof typeof BOX_WORDS] : BOX_WORDS[box.name];
      return [`${word}${attr('title') ? ` (${attr('title')})` : ''}.`];
    }
    // The solution of an example reads as the row the reader shows above it; the same line in code stays as written.
    if (roles[i] === 'solution-open') return ['Svolgimento.'];
    const directive = roles[i] === 'block' ? /^\s*:::([a-z]+)/.exec(line)?.[1] : undefined;
    if (directive === 'image') return [/\bcaption="([^"]*)"/.exec(line)?.[1]?.trim() || 'Picture'];
    if (directive === 'formula') return [];
    return line.trim() === ':::' ? [] : [line];
  }).join('\n'));
}

/** The time of a revision, with seconds when another revision of the list was written in the same minute. */
function timeOf(r: HistoryRevision, revs: HistoryRevision[]): string {
  const minute = dateTime(r.createdAt);
  if (!revs.some((o) => o.id !== r.id && dateTime(o.createdAt) === minute)) return minute;
  return new Date(r.createdAt).toLocaleString('en-GB', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/** A version made by Restore says which version it copied, by the time that one was written. */
export function restoredNote(fromId: string, revs: HistoryRevision[]): string {
  const from = revs.find((r) => r.id === fromId);
  return from ? `Restored the version of ${timeOf(from, revs)}` : 'Restored an earlier version';
}

/**
 * A line of what a revision changed from the revision it was made from (for a Restore, the text it replaced): the first
 * changed block, from a few words before its first changed word, or the block it removed. The start of the text when there
 * is no parent to compare with (the first version) or when no block differs. The line is plain text, without markup.
 */
export function changeSnippet(r: HistoryRevision, revs: HistoryRevision[]): string {
  const parent = revs.find((p) => p.id === r.parentRevId);
  if (parent) {
    const row = diffBlocks(splitBlocks(parent.markdown).map((b) => b.text), splitBlocks(r.markdown).map((b) => b.text)).find((x) => x.kind !== 'same');
    if (row?.kind === 'removed') return `Removed: ${cut(flat(plain(row.before!)))}`;
    if (row) {
      const after = flat(plain(row.after!));
      const before = flat(plain(row.before ?? ''));
      let same = 0;
      while (same < before.length && same < after.length && before[same] === after[same]) same++;
      // From the word that starts LEAD characters before the change, or from inside a long token (a formula) there.
      const word = after.slice(0, Math.max(0, same - LEAD)).lastIndexOf(' ') + 1;
      let from = same - word > LEAD * 1.5 ? same - LEAD : word;
      // A start inside a formula moves past it when the change comes after it, and to its start when the change is in it.
      const inside = tokens(after).find(([a, b]) => a < from && from < b);
      if (inside) from = same >= inside[1] ? inside[1] : inside[0];
      return cut(`${from > 0 ? '…' : ''}${after.slice(from)}`);
    }
  }
  return cut(flat(plain(r.markdown)));
}

/** Versions are newest first. Edits by the author within this long of the previous one count as one sitting. */
const SITTING_MS = 10 * 60 * 1000;

/**
 * Newest first; each group is a run of consecutive edits by hand, the latest first. Everything else stands alone, and so does
 * the text in the book: the version before it opens the next group, so the first Restore on screen goes back one step.
 */
export function groupVersions(revs: HistoryRevision[]): HistoryRevision[][] {
  const groups: HistoryRevision[][] = [];
  const mine = (r: HistoryRevision) => r.origin === 'human' && !r.restoredFromId && r.status === 'superseded';
  for (const r of revs) {
    const prev = groups.at(-1)?.at(-1);
    if (prev && mine(prev) && mine(r) && Date.parse(prev.createdAt) - Date.parse(r.createdAt) <= SITTING_MS) groups.at(-1)!.push(r);
    else groups.push([r]);
  }
  return groups;
}
