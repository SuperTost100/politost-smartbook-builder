import { memo, useMemo } from 'react';
import type { FormulaRef } from '@politost/content-core';
import type { EvidenceNote, RunSummary } from '@smartbuilder/domain';
import { SourceEditor, LivePreview } from '../../components/SourceEditor';
import { ContentFlow } from '../../reader/ContentFlow';
import { ExerciseCard } from '../../reader/ExerciseCard';
import { exercisesIn, formulaMap, prepareSnippet, previewSource } from '../../reader/render';
import { fenceProblem } from '@smartbuilder/content/blocks';
import { BLOCK_LABEL, type MappedBlock } from '../../lib/blocks';
import { useInlineConfirm } from '../../lib/hooks';
import { CiteMark } from '../../components/CiteMark';
import { Icon } from '../../components/Icon';
import { AddFigure, type FigureTarget } from './AddFigure';
import './add-figure.css';

export interface Cite { n: number; note: EvidenceNote }

/** The open editor of a block. The text belongs to the page, so a refetch can never reset it. */
export interface BlockEdit {
  text: string;
  baseText: string;
  /** Already saved while the editor stayed open: Save block then only closes it. */
  saved: boolean;
  saving: boolean;
  /** The section changed under the draft: saving waits until the author chooses how to continue. */
  blocked: boolean;
  onChange: (text: string) => void;
  onSave: () => void;
  onDelete: () => void;
  onCancel: () => void;
  /** The "Add figure" chooser of the action row. Without it the row has no such button. */
  addFigure?: { pid: string; nodeId: string; drawing: boolean; prepare: () => Promise<FigureTarget>; onDrawing: (run: RunSummary, afterBlock: number) => void };
}

/** What a figure block needs on top of a plain block: the badge for its kind and the dialog entry. */
export interface FigureInfo {
  badge: { label: string; accent: boolean } | null;
  /** The caption or alt text saved with the figure, which the book takes over those of the markup. */
  ownWords: boolean;
}

interface Props {
  block: MappedBlock;
  total: number;
  chapterNumber: number;
  formulaIndex: Map<string, FormulaRef>;
  resolveAsset?: (src: string) => string | undefined;
  cites: Cite[];
  issues: number;
  selected: boolean;
  tabbable: boolean;
  edit?: BlockEdit;
  figure?: FigureInfo;
  onEditFigure?: (index: number, opener: HTMLElement) => void;
  onSelect: (index: number, note?: string) => void;
  /** Closes the evidence of the selected block. */
  onDeselect: () => void;
  onEdit: (index: number) => void;
  onRegenerate: (index: number) => void;
  onFocusBlock: (index: number) => void;
}

export const BlockView = memo(function BlockView(p: Props) {
  const { block, cites, issues, selected, edit } = p;
  const editing = !!edit;
  const exercises = useMemo(() => (block.kind === 'other' ? exercisesIn(block.compiled ?? block.source) : []), [block]);
  const prepared = useMemo(() => prepareSnippet(block.compiled ?? previewSource(block.source), p.chapterNumber, block.index > 0), [block.compiled, block.source, block.index, p.chapterNumber]);
  const formulas = useMemo(() => formulaMap(prepared.formulas, p.formulaIndex), [prepared.formulas, p.formulaIndex]);

  const isHeading = block.kind === 'heading';
  const verified = cites.some((c) => c.note.verified);
  const rule = issues > 0 ? 'issue' : cites.length > 0 ? (verified ? 'cited' : 'unverified') : isHeading ? 'plain' : 'uncited';

  const label = `Block ${block.index + 1} of ${p.total}, ${BLOCK_LABEL[block.kind]}. ${cites.length ? `Cites ${cites.length} ${cites.length === 1 ? 'note' : 'notes'}${verified ? '' : ', none located'}.` : isHeading ? '' : 'No evidence cited.'} ${issues ? `${issues} open ${issues === 1 ? 'issue' : 'issues'}.` : ''}`.trim();

  const onKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget || editing) return;
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); p.onFocusBlock(block.index + 1); break;
      case 'ArrowUp': e.preventDefault(); p.onFocusBlock(block.index - 1); break;
      case 'Home': e.preventDefault(); p.onFocusBlock(0); break;
      case 'End': e.preventDefault(); p.onFocusBlock(p.total - 1); break;
      // On a figure block Enter opens the figure dialog; the markup behind it stays behind its own button.
      case 'Enter': e.preventDefault(); if (p.figure && p.onEditFigure) p.onEditFigure(block.index, e.currentTarget as HTMLElement); else p.onEdit(block.index); break;
      // A key held down repeats, and would open and close the evidence in turn.
      case ' ': e.preventDefault(); if (!e.repeat) { if (selected) p.onDeselect(); else p.onSelect(block.index); } break;
    }
  };

  return (
    <div
      role="listitem"
      className={`ms-block ms-block--${rule}${selected ? ' is-selected' : ''}${editing ? ' is-editing' : ''}`}
      data-block={block.index}
      tabIndex={p.tabbable ? 0 : -1}
      aria-label={label}
      aria-current={selected ? 'true' : undefined}
      aria-keyshortcuts="Enter Space"
      onKeyDown={onKey}
      onClick={(e) => {
        if (editing) return;
        // A fold's label row (a proof, a solution) opens and closes the fold, not the evidence.
        if ((e.target as HTMLElement).closest('a, summary, .formula-hover-trigger')) return;
        // A click that ends a text selection is for "Report a problem": opening the evidence would move the text under it.
        const sel = document.getSelection();
        if (sel && !sel.isCollapsed && e.currentTarget.contains(sel.anchorNode)) return;
        p.onSelect(block.index);
      }}
    >
      <span className="ms-rule" aria-hidden="true" />
      {rule === 'issue' && <span className="ms-tick" aria-hidden="true" />}

      {edit ? (
        <BlockEditor block={block} edit={edit} resolveAsset={p.resolveAsset} figureWords={!!p.figure?.ownWords} />
      ) : (
        <>
          <div className="ms-content">
            {exercises.length > 0 ? exercises.map((ex, i) => <ExerciseCard key={i} ex={ex} resolveAsset={p.resolveAsset} />) : block.kind === 'other' && !prepared.content.trim() ? <pre className="ui-pre">{block.source}</pre> : <ContentFlow content={prepared.content} formulaIndex={formulas} resolveAsset={p.resolveAsset} />}
          </div>
          {cites.length > 0 && (
            <div className="ms-chips">
              {cites.map((c) => (
                <button key={c.note.id} type="button" className={`ms-chip${c.note.verified ? '' : ' is-unverified'}`} aria-label={`Evidence note ${c.n}, ${c.note.verified ? 'verified' : 'not located'}`} onClick={(e) => { e.stopPropagation(); p.onSelect(block.index, c.note.id); }}>
                  <CiteMark n={c.n} />
                </button>
              ))}
            </div>
          )}
          {p.figure?.badge && <span className={`ui-badge${p.figure.badge.accent ? ' ui-badge--accent' : ''} ms-fig-badge`}>{p.figure.badge.label}</span>}
          {selected && (
            <div className="ms-actions" role="group" aria-label={`Actions for block ${block.index + 1}`}>
              {p.figure && p.onEditFigure && <button type="button" className="ui-btn ui-btn--sm" onClick={(e) => { e.stopPropagation(); p.onEditFigure!(block.index, e.currentTarget); }} aria-haspopup="dialog"><Icon name="image" />Edit figure</button>}
              <button type="button" className="ui-btn ui-btn--sm" onClick={(e) => { e.stopPropagation(); p.onEdit(block.index); }}><Icon name="edit" />{p.figure && p.onEditFigure ? 'Edit markup' : 'Edit'}</button>
              <button type="button" className="ui-btn ui-btn--sm" onClick={(e) => { e.stopPropagation(); p.onRegenerate(block.index); }}><Icon name="sparkle" />Regenerate selection</button>
            </div>
          )}
        </>
      )}
    </div>
  );
});

function BlockEditor({ block, edit, resolveAsset, figureWords }: { block: MappedBlock; edit: BlockEdit; resolveAsset?: (src: string) => string | undefined; figureWords: boolean }) {
  const { text, saving, blocked } = edit;
  const deleteAsk = useInlineConfirm();
  const empty = !text.trim();
  const unchanged = text === edit.baseText;
  const whyId = `ms-edit-why-${block.index}`;
  // The editor saves on a pause, so a ::: line lost while typing is in the section before Validate can report it.
  const fence = fenceProblem(text);
  return (
    <div className="ms-edit" onClick={(e) => e.stopPropagation()}>
      <div className="ui-meta">Editing block {block.index + 1} · {BLOCK_LABEL[block.kind]} · source</div>
      <SourceEditor value={text} onChange={edit.onChange} onSave={() => { if (!empty) edit.onSave(); }} onCancel={edit.onCancel} label={`Source of block ${block.index + 1}`} autoFocus minRows={3} />
      <LivePreview source={text} resolveAsset={resolveAsset} />
      <div role="status">
        {figureWords && <p className="ui-muted">Change the caption and the alt text in Edit figure. The ones saved there replace the ones written here.</p>}
        {empty && <p className="ui-muted">An empty block is not saved. Delete block removes it from the section, and Close brings its text back.</p>}
        {fence && (
          <p className="ms-edit__fence">
            <Icon name="alert" size={16} />
            <span>{fence.kind === 'open'
              ? 'A ::: block here is never closed, so the text after it in the section is read as part of it. Add a line with ::: where the block ends.'
              : `Line ${fence.line} has a ::: that closes no block, so the reader prints it. Remove the line, or add the one that opens the block.`}</span>
          </p>
        )}
      </div>
      {/* While "Remove this block?" asks, Escape anywhere in this row answers Keep, as in the figure dialog. */}
      <div className="ms-edit__actions" onKeyDown={(e) => { if (e.key === 'Escape' && deleteAsk.asking) { e.stopPropagation(); deleteAsk.dismiss(); } }}>
        <button type="button" className="ui-btn ui-btn--accent ui-btn--sm" onClick={edit.onSave} disabled={saving || empty || (unchanged && !edit.saved) || blocked} aria-describedby={blocked ? whyId : undefined}>{saving ? <><span className="ui-spinner" />Saving…</> : 'Save block'}</button>
        <button type="button" className="ui-btn ui-btn--sm" onClick={edit.onCancel}>Close</button>
        {edit.addFigure && <AddFigure {...edit.addFigure} />}
        <span className="ui-muted ms-edit__keys"><span className="ms-kbd"><kbd className="ui-kbd">Ctrl</kbd> <kbd className="ui-kbd">Enter</kbd> saves and closes, <kbd className="ui-kbd">Esc</kbd> closes. </span>Edits save when you pause.</span>
        <span className="ui-grow" />
        {deleteAsk.asking ? (
          <span className="ms-edit__confirm">
            <span className="ui-muted">Remove this block?</span>
            <button type="button" className="ui-btn ui-btn--danger-solid ui-btn--sm" onClick={edit.onDelete} disabled={saving || blocked}>Remove block</button>
            <button ref={deleteAsk.keepRef} type="button" className="ui-btn ui-btn--sm" onClick={deleteAsk.dismiss}>Keep</button>
          </span>
        ) : <button ref={deleteAsk.triggerRef} type="button" className="ui-btn ui-btn--ghost ui-btn--danger ui-btn--sm" onClick={() => { if (!blocked) deleteAsk.ask(); }} aria-disabled={blocked || undefined} aria-describedby={blocked ? whyId : undefined}><Icon name="trash" />Delete block</button>}
      </div>
      {blocked && <p id={whyId} className="ui-muted">Saving is paused: the section changed while you were editing. Choose how to continue in the notice above the text.</p>}
    </div>
  );
}
