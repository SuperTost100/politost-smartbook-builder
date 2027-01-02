// What a figure action did, in a few words, for the History list. A revision does not store it: the note is read from what differs
// between the revision and its parent, so it also describes revisions made before it existed. A redraw's instruction is the one
// thing that is not in the text or the assets, so it is read from the task that made the revision.
import { imageFiles } from '@smartbuilder/content';
import type { Asset, ContentRevision } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { listAssets } from '../repo/assets.ts';
import { drawingSpec } from './drawing/edit.ts';

const quote = (s: string, max: number) => `"${s.length > max ? `${s.slice(0, max - 1)}…` : s}"`;

/** The first words of a caption. History draws its formulas, so the quote ends before one it would cut in half. */
function quoteName(caption: string): string {
  const text = quote(caption, 40);
  return text.endsWith('…"') && text.split('$').length % 2 === 0 ? `${text.slice(0, text.lastIndexOf('$')).trimEnd()}…"` : text;
}

const CAPTION_QUOTE = 60;

/** Words of the old caption kept before the change in a long caption, so the quote reads as a phrase. */
const CAPTION_LEAD = 30;

/**
 * The caption's new text when it fits or when the first words show what changed. A long caption that changed further on is
 * quoted from a few words before the change, so the note shows what changed instead of the words that stayed.
 */
function captionNote(was: string, is: string): string {
  const next = is.trim();
  const prev = was.trim();
  let same = 0;
  while (same < prev.length && same < next.length && prev[same] === next[same]) same++;
  if (next.length <= CAPTION_QUOTE || same < CAPTION_QUOTE * 2 / 3) return `caption changed to ${quote(next, CAPTION_QUOTE)}`;
  // Start at the first word that begins at least CAPTION_LEAD characters before the change. A long token there (a formula)
  // would push the change out of the quote, so the quote then starts CAPTION_LEAD characters before it, inside the token.
  const word = next.slice(0, Math.max(0, same - CAPTION_LEAD)).lastIndexOf(' ') + 1;
  const from = same - word > CAPTION_LEAD * 1.5 ? same - CAPTION_LEAD : word;
  return `caption changed to ${quote(`…${next.slice(from)}`, CAPTION_QUOTE)}`;
}

/** One sentence about the figure that changed between a revision and its parent, or null when no single figure changed. */
export function figureNote(before: string, after: string, assets: Map<string, Asset>, o: { origin: string; instruction?: string | null }): string | null {
  const was = imageFiles(before);
  const is = imageFiles(after);
  const added = is.filter((f) => !was.includes(f));
  const removed = was.filter((f) => !is.includes(f));
  if (added.length > 1 || removed.length > 1 || (!added.length && !removed.length)) return null;
  const now = added[0] ? assets.get(added[0]) : undefined;
  const old = removed[0] ? assets.get(removed[0]) : undefined;
  const label = (a: Asset | undefined) => (a?.caption.trim() ? `Figure ${quoteName(a.caption.trim())}` : 'Figure');
  if (!old && now) return `${label(now)} added`;
  if (old && !now) return `${label(old)} removed`;
  if (!old || !now) return null;
  const was1 = drawingSpec(old);
  const is1 = drawingSpec(now);
  if (was1 && !is1) return `${label(old)}: the drawing was replaced with an image`;
  // The caption and the alt text are all a copy of an image can change, so a new image with both unchanged is a replacement.
  if (!was1 && !is1 && now.caption === old.caption && now.alt === old.alt) return `${label(old)}: the image was replaced`;
  const parts: string[] = [];
  if (now.caption !== old.caption) parts.push(captionNote(old.caption, now.caption));
  if (now.alt !== old.alt) parts.push('alt text changed');
  if (was1 && is1) {
    if (is1.shows !== was1.shows) parts.push('description changed');
    // A redraw can give back the same source: the task that made the revision still says it was one.
    if (o.instruction || is1.source !== was1.source) parts.push(o.origin === 'ai' ? `redrawn${o.instruction ? `: ${quote(o.instruction, 80)}` : ''}` : 'source rendered');
  }
  return parts.length ? `${label(old)}: ${parts.join(', ')}` : null;
}

/** The note of each revision of a section that changed one figure, by revision id. */
export function figureNotes(ctx: AppContext, projectId: string, revisions: ContentRevision[]): Map<string, string> {
  const byId = new Map(revisions.map((r) => [r.id, r]));
  const assets = new Map(listAssets(ctx, projectId).map((a) => [a.filename, a]));
  const out = new Map<string, string>();
  for (const r of revisions) {
    const parent = r.parentRevId ? byId.get(r.parentRevId) : undefined;
    // A restore is a copy of an older version, so what differs from the version before it is the other way round from what the author did: History says it was a restore instead.
    if (!parent || r.restoredFromId) continue;
    const task = r.origin === 'ai'
      ? ctx.db.get<{ input: string }>(`SELECT t.input FROM content_revisions c JOIN tasks t ON t.id = c.task_id WHERE c.id = ? AND t.kind = 'figure.redraw'`, r.id)
      : undefined;
    const instruction = task ? (JSON.parse(task.input) as { instruction?: string }).instruction : null;
    const note = figureNote(parent.markdown, r.markdown, assets, { origin: r.origin, instruction });
    if (note) out.set(r.id, note);
  }
  return out;
}
