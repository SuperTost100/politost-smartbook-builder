// Adapted from politost-smartbook (AGPL-3.0)
import { renderTextWithMath } from '@politost/content-core';

/** A figure caption or the name of a formula: text that can hold formulas in dollars, and no other markup. */
export function TextWithMath({ text }: { text: string }) {
  if (!/[$\\]/.test(text)) return text;
  return <span dangerouslySetInnerHTML={{ __html: renderTextWithMath(text) }} />;
}
