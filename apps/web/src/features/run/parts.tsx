// What the parts of the page of a job share.
import { MathText } from '../../components/MathText';
import { readable } from '../../lib/readable';

/** Text of the book or of a finding, on one line, with its formulas drawn. */
export function Tx({ text }: { text: string }) {
  const s = readable(text);
  return s.includes('$') ? <MathText text={s} /> : <>{s}</>;
}

/** The heading level of the page's parts: below the page title, or below the title inside the run panel. */
export type Level = 2 | 4;
