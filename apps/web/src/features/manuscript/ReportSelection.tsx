import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { MappedBlock } from '../../lib/blocks';
import { renderedSelection, sentenceForSelection, textKey } from '../../lib/sentence';
import { Icon } from '../../components/Icon';
import { FindingDialog, type FindingTarget } from '../review/FindingDialog';

/** Where the selection is and what it can file: a sentence, or a note that says why it cannot. */
interface Spot { block: number; top: number; left: number; target: FindingTarget | null; note: string }

const NOTE = {
  figure: 'This is a figure, so there is no sentence to report here. Select words of a sentence instead.',
  formula: 'This is a formula on its own, so there is no sentence to report here. Select words of a sentence instead.',
  other: 'This block is not running text, so there is no sentence to report here.',
  unmatched: 'This selection could not be matched to a sentence of the section, so it cannot be reported from here.',
};

/**
 * "Report a problem" from the Manuscript: after a selection in a block's rendered text (mouse, keyboard or a long press), a
 * button below it opens the report dialog with the source sentence that holds the selection. The button is placed after
 * the block in the list, so Tab reaches it from the block, and it floats over the text, so the text does not move.
 */
export function useReportSelection({ pid, nodeId, blocks, listRef, onClosed }: {
  pid: string;
  nodeId: string | undefined;
  blocks: MappedBlock[];
  listRef: RefObject<HTMLDivElement | null>;
  /** Focus goes back to the block the selection was in. */
  onClosed: (block: number) => void;
}) {
  const [spot, setSpot] = useState<Spot | null>(null);
  const [report, setReport] = useState<{ block: number; target: FindingTarget } | null>(null);
  const blocksNow = useRef(blocks);
  blocksNow.current = blocks;
  const spotRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const read = () => {
      const list = listRef.current;
      const sel = document.getSelection();
      if (!list || !nodeId || !sel || sel.isCollapsed || !sel.rangeCount) { setSpot(null); return; }
      const range = sel.getRangeAt(0);
      // The blocks whose text the selection covers; the first one is reported. An open editor is not rendered text.
      const covered: { content: Element; index: number; shown: ReturnType<typeof renderedSelection> }[] = [];
      for (const content of list.querySelectorAll('.ms-content')) {
        if (!range.intersectsNode(content) || content.closest('.ms-edit')) continue;
        const shown = renderedSelection(content, range);
        if (textKey(shown.text.slice(shown.start, shown.end))) covered.push({ content, index: Number(content.closest<HTMLElement>('[data-block]')?.dataset.block), shown });
      }
      const found = covered[0];
      const block = found ? blocksNow.current[found.index] : undefined;
      if (!found || !block) { setSpot(null); return; }

      let target: FindingTarget | null = null;
      let note = '';
      if (block.kind === 'image') note = NOTE.figure;
      else if (block.kind === 'formula' || block.kind === 'math') note = NOTE.formula;
      else if (block.kind === 'other') note = NOTE.other;
      else if ([range.startContainer, range.endContainer].every((n) => (n instanceof Element ? n : n.parentElement)?.closest('.katex-display'))) note = NOTE.formula;
      else {
        const picked = sentenceForSelection(block.source, found.shown.text, found.shown.start, found.shown.end);
        if (picked.ok) {
          target = { nodeId, quote: picked.quote, several: picked.several || covered.length > 1 };
        } else note = picked.reason === 'empty' ? NOTE.formula : NOTE.unmatched;
      }
      const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
      const end = rects.at(-1) ?? range.getBoundingClientRect();
      const base = list.getBoundingClientRect();
      setSpot({ block: block.index, top: end.bottom - base.top + 6, left: end.left - base.left, target, note });
    };

    let pointer = false;
    let timer = 0;
    const later = (ms: number) => { window.clearTimeout(timer); timer = window.setTimeout(read, ms); };
    // While a mouse or a finger is still selecting, the button waits for it to lift.
    const down = (e: PointerEvent) => { if (!(e.target as Element | null)?.closest?.('.ms-report')) pointer = true; };
    const up = () => { if (pointer) { pointer = false; later(10); } };
    const changed = () => { if (!pointer) later(150); };
    const resized = () => later(50);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', up, true);
    document.addEventListener('selectionchange', changed);
    window.addEventListener('resize', resized);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', up, true);
      document.removeEventListener('selectionchange', changed);
      window.removeEventListener('resize', resized);
    };
  }, [listRef, nodeId]);

  useEffect(() => { setSpot(null); }, [nodeId]);

  // Kept inside the column of text: the button is measured once it is drawn.
  useLayoutEffect(() => {
    const el = spotRef.current;
    const list = listRef.current;
    if (!el || !list || !spot) return;
    el.style.left = `${Math.max(0, Math.min(spot.left, list.clientWidth - el.offsetWidth))}px`;
  }, [spot, listRef]);

  const close = useCallback(() => {
    const at = report?.block;
    setReport(null);
    setSpot(null);
    document.getSelection()?.removeAllRanges();
    if (at !== undefined) requestAnimationFrame(() => onClosed(at));
  }, [report, onClosed]);

  const node = spot && (
    <div role="listitem" className="ms-report" ref={spotRef} style={{ top: spot.top, left: spot.left }}>
      {spot.target ? (
        <button
          type="button"
          className="ui-btn ui-btn--sm"
          aria-haspopup="dialog"
          // The selection stays while the button is pressed.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => spot.target && setReport({ block: spot.block, target: spot.target })}
        ><Icon name="flag" />Report a problem</button>
      ) : <p className="ms-report__note" role="status">{spot.note}</p>}
    </div>
  );

  return {
    /** The block after which `node` goes. */
    block: spot?.block ?? null,
    node,
    dialog: <FindingDialog open={!!report} onClose={close} pid={pid} target={report?.target ?? null} />,
  };
}
