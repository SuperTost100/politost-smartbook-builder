import { memo, type ReactNode } from 'react';
import type { ReviewIssue, RunSummary } from '@smartbuilder/domain';
import { fenceProblem } from '@smartbuilder/content/blocks';
import { SourceEditor, LivePreview } from '../../components/SourceEditor';
import { BLOCK_LABEL, type MappedBlock } from '../../lib/blocks';
import { plural } from '../../lib/format';
import { useInlineConfirm } from '../../lib/hooks';
import { Icon } from '../../components/Icon';
import { AddFigure, type FigureTarget } from './AddFigure';
import { ChangeCard, type ChangePart } from './ChangeCard';
import { FindingList, LockNote, type Lock } from './FindingList';
import { Passage, useReading } from './Passage';
import type { Cite } from './SourcesPanel';
import { pickAt, type Pick } from './useSentencePick';
import './add-figure.css';

/** The open editor of a passage. The text belongs to the page, so a refetch can never reset it. */
export interface BlockEdit {
  text: string;
  saving: boolean;
  /** What the last save did: "Saved", or why it failed. */
  status: string;
  /** The section changed under the draft: saving waits until the author chooses how to continue. */
  blocked: boolean;
  onChange: (text: string) => void;
  onDelete: () => void;
  /** Saves what is typed and closes. */
  onDone: () => void;
  /** The "Add figure" chooser of the action row. Without it the row has no such button. */
  addFigure?: { pid: string; nodeId: string; drawing: boolean; startOpen: boolean; prepare: () => Promise<FigureTarget>; onDrawing: (run: RunSummary, afterBlock: number) => void };
}

/** What a figure passage needs on top of a plain one: the badge for its kind and the dialog entry. */
export interface FigureInfo {
  badge: { label: string; accent: boolean } | null;
  /** The caption or alt text saved with the figure, which the book takes over those of the markup. */
  ownWords: boolean;
}

export type PanelName = 'sources' | 'report';

interface Props {
  block: MappedBlock;
  total: number;
  cites: Cite[];
  findings: ReviewIssue[];
  quoteNotes: Map<string, string>;
  changes: ChangePart[];
  lock?: Lock;
  selected: boolean;
  tabbable: boolean;
  /** What is open under the selected passage. */
  panel?: PanelName;
  panelNode?: ReactNode;
  /** Shown under the passage: a rewrite of it that ended with no new text. */
  note?: ReactNode;
  /** Shown in place of the passage: the rewrite that would replace it. */
  instead?: ReactNode;
  edit?: BlockEdit;
  figure?: FigureInfo;
  onEditFigure: (index: number, opener: HTMLElement) => void;
  onSelect: (index: number, pick?: Pick | null) => void;
  onDeselect: () => void;
  onEdit: (index: number) => void;
  onPanel: (index: number, panel: PanelName, note?: string) => void;
  onRewrite: (index: number) => void;
  onFocusBlock: (index: number) => void;
}

export const BlockView = memo(function BlockView(p: Props) {
  const { block, cites, findings, changes, lock, selected, edit, figure } = p;
  const { pid } = useReading();
  const at = block.index;
  const label = [
    `Passage ${at + 1} of ${p.total}, ${BLOCK_LABEL[block.kind]}.`,
    cites.length ? `Cites ${plural(cites.length, 'source')}.` : '', findings.length ? `${plural(findings.length, 'open finding')}.` : '',
    changes.length ? 'Changed by AI.' : '', lock ? 'Locked while the AI works on it.' : '',
  ].filter(Boolean).join(' ');

  const onKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget || edit) return;
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); p.onFocusBlock(at + 1); break;
      case 'ArrowUp': e.preventDefault(); p.onFocusBlock(at - 1); break;
      case 'Home': e.preventDefault(); p.onFocusBlock(0); break;
      case 'End': e.preventDefault(); p.onFocusBlock(p.total - 1); break;
      // On a figure Enter opens the figure dialog; the markup behind it stays behind its own button.
      case 'Enter': e.preventDefault(); if (lock) break; if (figure) p.onEditFigure(at, e.currentTarget as HTMLElement); else p.onEdit(at); break;
      // A key held down repeats, and would open and close the actions in turn.
      case ' ': e.preventDefault(); if (!e.repeat) { if (selected) p.onDeselect(); else p.onSelect(at); } break;
    }
  };

  return (
    <div
      role="listitem"
      className={`ms-block${findings.length ? ' ms-block--issue' : ''}${lock ? ' is-locked' : ''}${selected ? ' is-selected' : ''}${edit ? ' is-editing' : ''}`}
      data-block={at}
      tabIndex={p.tabbable ? 0 : -1}
      aria-label={label}
      aria-current={selected ? 'true' : undefined}
      aria-keyshortcuts="Enter Space"
      onKeyDown={onKey}
      onClick={(e) => {
        if (edit) return;
        const target = e.target as HTMLElement;
        // A control does what it says. A fold's label row (a proof, a solution) opens the fold and selects nothing.
        if (target.closest('a, button, summary, input, textarea, select, label')) return;
        // A click that ends a selection of words is read as that selection.
        const sel = document.getSelection();
        if (sel && !sel.isCollapsed && e.currentTarget.contains(sel.anchorNode)) return;
        const content = target.closest('.ms-content');
        p.onSelect(at, content && pickAt(content, block.source, e.clientX, e.clientY));
      }}
    >
      {findings.length > 0 && <span className="ms-rule" aria-hidden="true" />}
      {edit ? <BlockEditor block={block} edit={edit} figureWords={!!figure?.ownWords} /> : (
        <>
          {p.instead ?? (changes.length > 0 ? changes.map((c) => <ChangeCard key={c.change.id} pid={pid} change={c.change} part={c} />)
            : <div className="ms-content"><Passage source={block.source} compiled={block.compiled} first={at === 0} /></div>)}
          {figure?.badge && <span className={`ui-badge${figure.badge.accent ? ' ui-badge--accent' : ''} ms-fig-badge`}>{figure.badge.label}</span>}
          {cites.length > 0 && (
            <div className="ms-sources">
              <span>Sources</span>
              {cites.map((c) => (
                <button key={c.note.id} type="button" className={`ms-source-n${c.note.verified ? '' : ' is-unverified'}`} aria-label={`Source ${c.n}, quote ${c.note.verified ? 'found' : 'not found'} in the source`} onClick={() => p.onPanel(at, 'sources', c.note.id)}>{c.n}</button>
              ))}
            </div>
          )}
          {lock ? <LockNote pid={pid} lock={lock} /> : findings.length > 0 && <FindingList findings={findings} quoteNotes={p.quoteNotes} />}
          {!lock && p.note}
          {selected && !lock && (
            <div className="ms-actions" role="group" aria-label={`Actions for passage ${at + 1}`}>
              {figure && <button type="button" className="ui-btn ui-btn--sm" onClick={(e) => p.onEditFigure(at, e.currentTarget)} aria-haspopup="dialog">Edit figure</button>}
              <button type="button" className="ui-btn ui-btn--sm" onClick={() => p.onEdit(at)}>{figure ? 'Edit markup' : 'Edit'}</button>
              <button type="button" className="ui-btn ui-btn--sm" aria-expanded={p.panel === 'sources'} onClick={() => p.onPanel(at, 'sources')}>Sources ({cites.length})</button>
              <button type="button" className="ui-btn ui-btn--sm" aria-expanded={p.panel === 'report'} onMouseDown={(e) => e.preventDefault()} onClick={() => p.onPanel(at, 'report')}>Report a problem</button>
              <button type="button" className="ui-btn ui-btn--sm" aria-haspopup="dialog" onClick={() => p.onRewrite(at)}>Rewrite with AI</button>
            </div>
          )}
          {selected && p.panelNode}
        </>
      )}
    </div>
  );
});

function BlockEditor({ block, edit, figureWords }: { block: MappedBlock; edit: BlockEdit; figureWords: boolean }) {
  const { text, saving, blocked } = edit;
  const { resolveAsset, numbers } = useReading();
  const deleteAsk = useInlineConfirm();
  const empty = !text.trim();
  const whyId = `ms-edit-why-${block.index}`;
  // The editor saves on a pause, so a ::: line lost while typing is in the section before Validate can report it.
  const fence = fenceProblem(text);
  return (
    <div className="ms-edit" onClick={(e) => e.stopPropagation()}>
      <LivePreview source={text} resolveAsset={resolveAsset} numbers={numbers} />
      <div className="ms-panel">
        <div className="ms-panel__head"><h3>Editing this passage</h3><span className="ui-muted">{edit.status || 'Saved as you type'}</span></div>
        <SourceEditor value={text} onChange={edit.onChange} onSave={() => { if (!empty) edit.onDone(); }} onCancel={edit.onDone} label={`Source of passage ${block.index + 1}`} autoFocus minRows={3} />
        <p className="ui-muted">Formulas are written between $ signs. The passage above shows the result as you type.</p>
        <div role="status">
          {figureWords && <p className="ui-muted">Change the caption and the alt text in Edit figure. The ones saved there replace the ones written here.</p>}
          {empty && <p className="ui-muted">An empty passage is not saved. Delete passage takes it out of the section, and Done brings its text back.</p>}
          {fence && (
            <p className="ms-edit__fence">
              <Icon name="alert" size={16} />
              <span>{fence.kind === 'open'
                ? 'A ::: block here is never closed, so the text after it in the section is read as part of it. Add a line with ::: where the block ends.'
                : `Line ${fence.line} has a ::: that closes no block, so the reader prints it. Remove the line, or add the one that opens the block.`}</span>
            </p>
          )}
        </div>
        {/* While "Delete this passage?" asks, Escape anywhere in this row answers Keep, as in the figure dialog. */}
        <div className="ui-row" onKeyDown={(e) => { if (e.key === 'Escape' && deleteAsk.asking) { e.stopPropagation(); deleteAsk.dismiss(); } }}>
          <button type="button" className="ui-btn ui-btn--accent ui-btn--sm" onClick={edit.onDone} aria-describedby={blocked ? whyId : undefined}>{saving && <span className="ui-spinner" />}Done</button>
          {edit.addFigure && <AddFigure {...edit.addFigure} />}
          <span className="ui-grow" />
          {deleteAsk.asking ? (
            <>
              <span className="ui-muted">Delete this passage?</span>
              <button type="button" className="ui-btn ui-btn--danger-solid ui-btn--sm" onClick={edit.onDelete} disabled={saving || blocked}>Delete</button>
              <button ref={deleteAsk.keepRef} type="button" className="ui-btn ui-btn--sm" onClick={deleteAsk.dismiss}>Keep</button>
            </>
          ) : <button ref={deleteAsk.triggerRef} type="button" className="ui-btn ui-btn--ghost ui-btn--danger ui-btn--sm" onClick={() => { if (!blocked) deleteAsk.ask(); }} aria-disabled={blocked || undefined} aria-describedby={blocked ? whyId : undefined}><Icon name="trash" />Delete passage</button>}
        </div>
        {blocked && <p id={whyId} className="ui-muted">Saving is paused: the section changed while you were editing. Choose how to continue in the notice above the text.</p>}
      </div>
    </div>
  );
}
