// Adapted from politost-smartbook (AGPL-3.0), screen variant only.
import { Fragment, useId, useMemo } from 'react';
import { ChevronDown, Landmark, ListChecks, MessageSquareText, Pencil, Tag, TriangleAlert } from 'lucide-react';
import { parseContentBlocks, renderTextWithMath, type BoxBlock, type BoxName, type ContentBlock, type FormulaRef, type InlineSegment } from '@politost/content-core';
import { Formula } from './Formula';
import { BOX_WORDS } from './render';
import { FormulaTooltip } from './FormulaTooltip';
import { SmartbookFigure } from './SmartbookFigure';

interface ContentFlowProps {
  content: string;
  formulaIndex?: Map<string, FormulaRef>;
  resolveAsset?: (src: string) => string | undefined;
  onRefClick?: (e: React.MouseEvent) => void;
}

interface RenderContext {
  formulaIndex?: Map<string, FormulaRef>;
  resolveAsset?: (src: string) => string | undefined;
  /** Inside a box with a title: the title as boxTitleKey gives it, so a formula label repeating it is hidden. */
  boxTitle?: string;
}

function InlineFlow({ segments, ctx }: { segments: InlineSegment[]; ctx: RenderContext }) {
  return (
    <>
      {segments.map((seg, i) => {
        switch (seg.type) {
          case 'text':
            return <span key={i} className="content-flow-inline" dangerouslySetInnerHTML={{ __html: seg.html }} />;
          case 'strong':
            return <strong key={i}><InlineFlow segments={seg.children} ctx={ctx} /></strong>;
          case 'em':
            return <em key={i}><InlineFlow segments={seg.children} ctx={ctx} /></em>;
          case 'anchor':
            return seg.href ? (
              <a key={i} href={seg.href} target="_blank" rel="noopener noreferrer">
                <InlineFlow segments={seg.children} ctx={ctx} />
              </a>
            ) : (
              <InlineFlow key={i} segments={seg.children} ctx={ctx} />
            );
          case 'hover':
            // Without an index (snippet previews) show the reference as plain text.
            if (!ctx.formulaIndex) return <span key={i} className="formula-missing">({seg.formulaId})</span>;
            return <FormulaTooltip key={i} formulaId={seg.formulaId} formulas={ctx.formulaIndex} />;
          case 'link':
            return (
              <button key={i} type="button" className="smartbook-ref sb-link" data-ref={seg.ref}>
                <InlineFlow segments={seg.children} ctx={ctx} />
              </button>
            );
        }
      })}
    </>
  );
}

// ---- boxes (content format 1.3), as the reader draws them on screen: src/lib/boxes.ts and BoxView in its ContentFlow.tsx ----

/** The prefix of a box's element id: numbers repeat across kinds, and theorems of every kind share one numbering. */
const BOX_ID_PREFIX: Record<BoxName, string | undefined> = { definition: 'definizione', theorem: 'teorema', proof: undefined, example: 'esempio', mistake: 'errore', remark: 'osservazione' };
const BOX_ICONS: Record<BoxName, typeof Tag> = { definition: Tag, theorem: Landmark, proof: ListChecks, example: Pencil, mistake: TriangleAlert, remark: MessageSquareText };

const boxWord = (box: Pick<BoxBlock, 'box' | 'kind'>) => (box.box === 'theorem' && box.kind ? BOX_WORDS[box.kind] : BOX_WORDS[box.box]);
/** Definitions and theorems are tinted, mistakes are red, the other kinds plain. */
const boxTone = (box: BoxName) => (box === 'definition' || box === 'theorem' || box === 'mistake' ? box : 'plain');

const comparable = (text: string) => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase('it');
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };
/** The plain text of a title: tags dropped and the entities the renderer writes decoded. */
function segmentsText(segments: InlineSegment[]): string {
  return segments.map((seg) => {
    if (seg.type === 'text') return seg.html.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => ENTITIES[e]);
    if (seg.type === 'hover') return `(${seg.formulaId})`;
    return 'children' in seg ? segmentsText(seg.children) : '';
  }).join('');
}
/** The box title as it compares with a formula label, or undefined for a box without a title. */
const boxTitleKey = (title: InlineSegment[] | undefined) => (title?.length ? comparable(segmentsText(title)) || undefined : undefined);

/** "Teorema 1.2 · di Weierstrass": icon, word and number, then the name. A box of the editor's source has no number yet. */
function BoxLabel({ block, title, labelId, ctx }: { block: Pick<BoxBlock, 'box' | 'kind' | 'id'>; title?: InlineSegment[]; labelId?: string; ctx: RenderContext }) {
  const Icon = BOX_ICONS[block.box];
  return (
    <div className="sb-box-head" id={labelId}>
      <span className="sb-box-label">
        <Icon className="sb-box-icon" size={15} strokeWidth={1.75} aria-hidden />
        {boxWord(block)}
        {block.id && <> <span className="sb-box-num">{block.id}</span></>}
      </span>
      {title && title.length > 0 && (
        <>
          {' '}<span className="sb-box-sep" aria-hidden="true">·</span>{' '}
          <span className="sb-box-name"><InlineFlow segments={title} ctx={ctx} /></span>
        </>
      )}
    </div>
  );
}

const FOLD_WORDS = { proof: 'Dimostrazione', solution: 'Svolgimento' } as const;

/**
 * A proof, under its theorem or on its own, or the solution of an example (content format 1.5): a <details>, closed at first,
 * whose label row opens and closes it, as BoxFold in the reader's ContentFlow.tsx.
 */
function BoxFold({ fold, title, blocks, ctx }: { fold: keyof typeof FOLD_WORDS; title?: InlineSegment[]; blocks: ContentBlock[]; ctx: RenderContext }) {
  return (
    <details className="sb-box-fold" data-fold={fold}>
      <summary className="sb-box-fold-toggle">
        <ListChecks className="sb-box-icon" size={15} strokeWidth={1.75} aria-hidden />
        <span className="sb-box-word">{FOLD_WORDS[fold]}</span>
        {title && title.length > 0 && <>{' '}<span className="sb-box-fold-qual"><InlineFlow segments={title} ctx={ctx} /></span></>}
        <span className="sb-box-fold-act" aria-hidden="true">
          <span className="sb-box-fold-act-open">Nascondi</span>
          <span className="sb-box-fold-act-closed">Mostra</span>
        </span>
        <ChevronDown className="sb-box-chev" size={16} strokeWidth={1.75} aria-hidden />
      </summary>
      <div className="sb-box-fold-body">
        <Blocks blocks={blocks} ctx={ctx} />
      </div>
    </details>
  );
}

/** A definition, theorem, proof, example, typical mistake or remark: a group named by its label. */
function BoxView({ block, ctx }: { block: BoxBlock; ctx: RenderContext }) {
  const labelId = useId();
  const titleKey = boxTitleKey(block.title);
  const inner = useMemo(() => ({ ...ctx, boxTitle: titleKey }), [ctx, titleKey]);
  const tone = boxTone(block.box);
  const tinted = tone === 'definition' || tone === 'theorem';
  const prefix = BOX_ID_PREFIX[block.box];
  const className = `sb-box ${tinted ? 'sb-box--tinted' : 'sb-box--line'}${block.proof || block.solution ? ' has-fold' : ''}`;
  // A proof on its own is a fold with nothing above it: its row names it, as under a theorem.
  if (block.box === 'proof') {
    return (
      <div className={className} data-box={block.box} data-tone={tone}>
        <BoxFold fold="proof" title={block.title} blocks={block.blocks} ctx={ctx} />
      </div>
    );
  }
  return (
    <div
      className={className}
      data-box={block.box}
      data-tone={tone}
      id={prefix && block.id ? `${prefix}-${block.id}` : undefined}
      role="group"
      aria-labelledby={labelId}
    >
      <div className="sb-box-main">
        <BoxLabel block={block} title={block.title} labelId={labelId} ctx={inner} />
        <div className="sb-box-body">
          <Blocks blocks={block.blocks} ctx={inner} />
        </div>
      </div>
      {block.proof && <BoxFold fold="proof" title={block.proof.title} blocks={block.proof.blocks} ctx={ctx} />}
      {block.solution && <BoxFold fold="solution" blocks={block.solution.blocks} ctx={inner} />}
    </div>
  );
}

function Blocks({ blocks, ctx }: { blocks: ContentBlock[]; ctx: RenderContext }) {
  return blocks.map((block, i) => <Fragment key={i}>{renderBlock(block, ctx)}</Fragment>);
}

function renderBlock(block: ContentBlock, ctx: RenderContext) {
  switch (block.type) {
    case 'heading': {
      const Tag = block.level === 4 ? 'h4' : 'h3';
      return (
        <Tag className="content-subheading">
          <InlineFlow segments={block.segments} ctx={ctx} />
        </Tag>
      );
    }
    case 'p':
      return block.tight ? (
        <InlineFlow segments={block.segments} ctx={ctx} />
      ) : (
        <p className="content-paragraph">
          <InlineFlow segments={block.segments} ctx={ctx} />
        </p>
      );
    case 'math':
      // Focusable like a numbered formula (Formula.tsx), so a formula wider than its column, in a box on a phone say, can be
      // scrolled with the keyboard.
      return <div className="content-math" tabIndex={0} role="group" aria-label="Formula" dangerouslySetInnerHTML={{ __html: block.html }} />;
    case 'list': {
      const items = block.items.map((item, j) => (
        <li key={j}>
          <Blocks blocks={item} ctx={ctx} />
        </li>
      ));
      return block.ordered ? (
        <ol className="content-list" start={block.start === 1 ? undefined : block.start}>{items}</ol>
      ) : (
        <ul className="content-list">{items}</ul>
      );
    }
    case 'quote':
      return (
        <blockquote className="content-quote">
          <Blocks blocks={block.blocks} ctx={ctx} />
        </blockquote>
      );
    case 'code':
      return (
        <pre className="content-code">
          <code>{block.text}</code>
        </pre>
      );
    case 'hr':
      return <hr className="content-rule" />;
    case 'formula': {
      const f = ctx.formulaIndex?.get(block.formulaId);
      if (f) return <Formula formula={f} showLabel={ctx.boxTitle === undefined || boxTitleKey([{ type: 'text', html: renderTextWithMath(f.label) }]) !== ctx.boxTitle} />;
      return (
        <p className="formula-missing" data-formula-id={block.formulaId}>
          Formula ({block.formulaId}) non disponibile
        </p>
      );
    }
    case 'image':
      return <SmartbookFigure src={block.src} alt={block.alt} caption={block.caption} resolveAsset={ctx.resolveAsset} />;
    case 'box':
      return <BoxView block={block} ctx={ctx} />;
  }
}

/** Renders smartbook text with inline refs, links and block formulas. */
export function ContentFlow({ content, formulaIndex, resolveAsset, onRefClick }: ContentFlowProps) {
  const blocks = useMemo(() => parseContentBlocks(content), [content]);
  const ctx = useMemo(() => ({ formulaIndex, resolveAsset }), [formulaIndex, resolveAsset]);
  return (
    <div className="content-flow sb-prose" onClick={onRefClick}>
      <Blocks blocks={blocks} ctx={ctx} />
    </div>
  );
}
