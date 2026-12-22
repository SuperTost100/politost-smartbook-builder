import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { MappedBlock } from '../../lib/blocks';
import { renderedSelection, sentenceForSelection, textKey } from '../../lib/sentence';
import { Icon } from '../../components/Icon';
import { FindingDialog, type FindingTarget } from '../review/FindingDialog';

/** Where the selection is (`top`: the middle of its last line, in the list when it is `width` wide) and what it can file: a sentence, or a note that says why it cannot. */
interface Spot { block: number; top: number; width: number; target: FindingTarget | null; note: string }

const NOTE = {
  figure: 'This is a figure, so there is no sentence to report here. Select words of a sentence instead.',
  formula: 'This is a formula on its own, so there is no sentence to report here. Select words of a sentence instead.',
  other: 'This block is not running text, so there is no sentence to report here.',
  unmatched: 'This selection could not be matched to a sentence of the section, so it cannot be reported from here.',
};

/**
 * "Report a problem" from the Manuscript: after a selection in a block's rendered text (mouse, keyboard or a long press), a
 * button opens the report dialog with the source sentence that holds the selection. The button is placed after the block in
 * the list, so Tab reaches it from the block. It stands in the margin beside the selection's last line, or at the bottom of
 * the window when the margin is too narrow, so it neither moves the text nor covers the lines around the selection.
 */
export function useReportSelection({ pid, nodeId, blocks, listRef, evidenceOpen, onClosed }: {
  pid: string;
  nodeId: string | undefined;
  blocks: MappedBlock[];
  listRef: RefObject<HTMLDivElement | null>;
  /** The evidence narrows the text or, in a narrow window, lies over it. Either way the button gets out of its way. */
  evidenceOpen: boolean;
  /** Focus goes back to the block the selection was in. */
  onClosed: (block: number) => void;
}) {
  const [spot, setSpot] = useState<Spot | null>(null);
  const [report, setReport] = useState<{ block: number; target: FindingTarget } | null>(null);
  const blocksNow = useRef(blocks);
  blocksNow.current = blocks;
  const spotRef = useRef<HTMLDivElement>(null);
  const readAgain = useRef(() => {});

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
      setSpot({ block: block.index, top: (end.top + end.bottom) / 2 - base.top, width: list.clientWidth, target, note });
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
    readAgain.current = resized;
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

  // Whether the margin has room is known once the button is drawn: it ends where the page column or the evidence begins.
  useLayoutEffect(() => {
    const el = spotRef.current;
    const list = listRef.current;
    if (!el || !list || !spot) return;
    const chips = list.querySelector(`[data-block="${spot.block}"] .ms-chips`);
    const from = Math.max(list.getBoundingClientRect().right, chips?.getBoundingClientRect().right ?? 0) + 10;
    const page = list.closest('.ms-center')?.getBoundingClientRect() ?? { left: 0, right: window.innerWidth };
    const evidence = document.querySelector('.ms-ev')?.getBoundingClientRect().left ?? Infinity;
    const end = Math.min(page.right, evidence);
    const beside = from + el.offsetWidth + 10 <= end;
    el.classList.toggle('is-docked', !beside);
    // A line at the bottom of the window would be under the button, which then stands below the bars. A scroll moves the line.
    const toolbar = list.closest('.ms-center')?.querySelector('.ms-toolbar');
    const place = () => {
      el.classList.toggle('is-high', !beside && list.getBoundingClientRect().top + spot.top > window.innerHeight - 96);
      const bars = Math.max(toolbar?.getBoundingClientRect().bottom ?? 0, document.querySelector('.sh-bar')?.getBoundingClientRect().bottom ?? 0);
      el.style.setProperty('--ms-report-top', `${bars + 8}px`);
    };
    place();
    window.addEventListener('scroll', place, { passive: true });
    // At the bottom it is centred on the page, or on the part of it the evidence leaves free when the button fits there.
    const free = end - page.left >= el.offsetWidth + 20 ? end : page.right;
    el.style.left = `${beside ? from - list.getBoundingClientRect().left : (page.left + free) / 2}px`;
    // A column that got narrower or wider wraps again, so the selection is on another line, and no resize or selection event tells.
    // The observer also calls when it starts, which finds a width that changed together with the evidence.
    const watch = new ResizeObserver(() => { if (list.clientWidth !== spot.width) readAgain.current(); });
    watch.observe(list);
    return () => { watch.disconnect(); window.removeEventListener('scroll', place); };
  }, [spot, listRef, evidenceOpen]);

  const close = useCallback(() => {
    const at = report?.block;
    setReport(null);
    setSpot(null);
    document.getSelection()?.removeAllRanges();
    if (at !== undefined) requestAnimationFrame(() => onClosed(at));
  }, [report, onClosed]);

  const node = spot && (
    <div role="listitem" className="ms-report" ref={spotRef} style={{ top: spot.top }}>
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
