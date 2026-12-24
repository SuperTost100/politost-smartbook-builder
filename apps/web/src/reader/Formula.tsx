// Adapted from politost-smartbook (AGPL-3.0)
import { renderFormulaLatex, sanitizeHtml, textWithMathToPlain, type FormulaRef } from '@politost/content-core';
import { TextWithMath } from './TextWithMath';

/**
 * A numbered display formula: math centred, number chip right, label below. `showLabel` false leaves the label out where the
 * text around already names the formula (a box with the same title).
 */
export function Formula({ formula, showLabel = true }: { formula: FormulaRef; showLabel?: boolean }) {
  return (
    <div className="sb-formula" data-formula-id={formula.id}>
      <div
        className="sb-formula-math"
        tabIndex={0}
        role="group"
        aria-label={`Formula ${formula.id}: ${textWithMathToPlain(formula.label)}`}
        dangerouslySetInnerHTML={{ __html: sanitizeHtml(renderFormulaLatex(formula.latex)) }}
      />
      <span className="sb-formula-num">({formula.id})</span>
      {showLabel && formula.label && <div className="sb-formula-label"><TextWithMath text={formula.label} /></div>}
    </div>
  );
}
