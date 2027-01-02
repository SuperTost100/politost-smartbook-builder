// One change of the AI can cover several passages in a row. Each passage then shows its own part of it. Pure.
import { splitBlocks } from '@smartbuilder/content/blocks';

export interface ChangeRow { before: string; after: string }

const wordsOf = (text: string) => new Set(text.split(/\s+/));
/** From 0 to 1: how many of the words of the longer text are in both. */
function alike(a: Set<string>, b: Set<string>): number {
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / Math.max(a.size, b.size);
}

/**
 * The rows of a change for each passage of `after`, in order. An old passage stands beside the new one most like it, and one
 * that has none ('' as `after`) shows with the passage before it, or with the first.
 */
export function changeRows(before: string, after: string): ChangeRow[][] {
  const [old, now] = [splitBlocks(before).map((b) => b.text), splitBlocks(after).map((b) => b.text)];
  if (!now.length) return [];
  const [oldWords, nowWords] = [old.map(wordsOf), now.map(wordsOf)];
  // A pair counts for something even without a word in common, so passages written anew are paired in their order.
  const worth = old.map((_, i) => now.map((__, j) => 0.5 + alike(oldWords[i], nowWords[j])));
  const best = Array.from({ length: old.length + 1 }, () => new Array<number>(now.length + 1).fill(0));
  for (let i = old.length - 1; i >= 0; i--) for (let j = now.length - 1; j >= 0; j--) best[i][j] = Math.max(best[i + 1][j + 1] + worth[i][j], best[i + 1][j], best[i][j + 1]);
  const out: ChangeRow[][] = now.map(() => []);
  let i = 0;
  let j = 0;
  while (i < old.length || j < now.length) {
    if (i < old.length && j < now.length && best[i][j] === best[i + 1][j + 1] + worth[i][j]) { out[j].push({ before: old[i++], after: now[j++] }); continue; }
    if (i < old.length && (j === now.length || best[i][j] === best[i + 1][j])) { out[Math.max(0, j - 1)].push({ before: old[i++], after: '' }); continue; }
    out[j].push({ before: '', after: now[j++] });
  }
  return out;
}
