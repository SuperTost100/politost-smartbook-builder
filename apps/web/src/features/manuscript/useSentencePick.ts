import { useEffect, useRef, type RefObject } from 'react';
import type { MappedBlock } from '../../lib/blocks';
import { renderedSelection, sentenceForSelection, sourceSentences, textKey } from '../../lib/sentence';

/** What a report is about: a sentence of the passage's source, or the whole source of a passage that has none (a formula, a figure). */
export interface Pick { quote: string; /** The selection ran past this sentence. */ several: boolean }

export const sentencesOf = (source: string): string[] => sourceSentences(source).map((s) => s.text);

/** Without a selection: the first sentence, and not the title of a box when it has text too. */
export function firstPick(source: string): Pick {
  const all = sourceSentences(source);
  const body = all.find((s) => s.start > source.indexOf('\n')) ?? all[0];
  return { quote: (/^:::/.test(source) ? body : all[0])?.text ?? source, several: false };
}

/** The sentence under the place the author clicked, or null where there is none. */
export function pickAt(content: Element, source: string, x: number, y: number): Pick | null {
  const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  const at = doc.caretPositionFromPoint?.(x, y);
  const caret = at ? { node: at.offsetNode, offset: at.offset } : (() => { const r = document.caretRangeFromPoint?.(x, y); return r ? { node: r.startContainer, offset: r.startOffset } : null; })();
  if (!caret || !content.contains(caret.node)) return null;
  const range = document.createRange();
  range.setStart(caret.node, caret.offset);
  return pickIn(content, source, range);
}

function pickIn(content: Element, source: string, range: Range): Pick | null {
  const shown = renderedSelection(content, range);
  const p = sentenceForSelection(source, shown.text, shown.start, shown.end);
  return p.ok ? { quote: p.quote, several: p.several } : null;
}

/**
 * Selecting words of the text (mouse, keyboard or a long press) selects their passage and picks the sentence a report is
 * about. The four actions open under the passage, so the text above them, with the selection in it, does not move.
 */
export function useSentencePick({ blocks, listRef, onPick }: { blocks: MappedBlock[]; listRef: RefObject<HTMLElement | null>; onPick: (block: number, pick: Pick) => void }) {
  const live = useRef({ blocks, onPick });
  live.current = { blocks, onPick };
  useEffect(() => {
    const read = () => {
      const list = listRef.current;
      const sel = document.getSelection();
      if (!list || !sel || sel.isCollapsed || !sel.rangeCount) return;
      const range = sel.getRangeAt(0);
      const covered: { content: Element; index: number }[] = [];
      for (const content of list.querySelectorAll('.ms-content')) {
        if (!range.intersectsNode(content)) continue;
        const shown = renderedSelection(content, range);
        if (textKey(shown.text.slice(shown.start, shown.end))) covered.push({ content, index: Number(content.closest<HTMLElement>('[data-block]')?.dataset.block) });
      }
      const block = covered.length ? live.current.blocks[covered[0].index] : undefined;
      if (!block) return;
      const pick = pickIn(covered[0].content, block.source, range) ?? firstPick(block.source);
      live.current.onPick(block.index, { ...pick, several: pick.several || covered.length > 1 });
    };
    let pointer = false;
    let timer = 0;
    const later = (ms: number) => { window.clearTimeout(timer); timer = window.setTimeout(read, ms); };
    // While a mouse or a finger is still selecting, nothing opens until it lifts.
    const down = () => { pointer = true; };
    const up = () => { if (pointer) { pointer = false; later(10); } };
    const changed = () => { if (!pointer) later(150); };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', up, true);
    document.addEventListener('selectionchange', changed);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', up, true);
      document.removeEventListener('selectionchange', changed);
    };
  }, [listRef]);
}
