import { useMemo } from 'react';
import { MathText } from '../../components/MathText';
import { ContentFlow } from '../../reader/ContentFlow';
import { formulaMap, prepareSnippet, previewSource } from '../../reader/render';
import { lineText, markedParts, passageSource } from './findingText';

type Numbers = Record<string, string> | undefined;

/** Source of the book on one line, with its formulas drawn. */
export function Line({ text, numbers }: { text: string; numbers: Numbers }) {
  const line = useMemo(() => lineText(text, numbers), [text, numbers]);
  return <MathText text={line} />;
}

/** A passage as the reader shows it. */
export function Passage({ source, numbers }: { source: string; numbers: Numbers }) {
  const p = useMemo(() => prepareSnippet(previewSource(passageSource(source, numbers))), [source, numbers]);
  const formulas = useMemo(() => formulaMap(p.formulas), [p.formulas]);
  return <div className="sb-prose rv-prose"><ContentFlow content={p.content} formulaIndex={formulas} /></div>;
}

/** Before and after in one text, with the words that changed marked. */
export function MarkedChanges({ before, after, numbers }: { before: string; after: string; numbers: Numbers }) {
  const parts = useMemo(() => markedParts(before, after, numbers), [before, after, numbers]);
  return (
    <div className="rv-marked">
      {parts.map((p, i) => {
        const text = <MathText text={p.text} />;
        if (p.type === 'del') return <del key={i}><span className="ui-sr">Taken out: </span>{text}</del>;
        if (p.type === 'add') return <ins key={i}><span className="ui-sr">Added: </span>{text}</ins>;
        return <span key={i}>{text}</span>;
      })}
    </div>
  );
}
