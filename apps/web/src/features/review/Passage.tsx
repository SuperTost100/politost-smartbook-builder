import { useMemo } from 'react';
import { MathText } from '../../components/MathText';
import { ContentFlow } from '../../reader/ContentFlow';
import { formulaMap, prepareSnippet, previewSource } from '../../reader/render';
import { ReadingContext, RenderedDiff, type DiffMode, type Reading } from '../manuscript/Passage';
import { lineText, passageSource } from './findingText';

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

/** A passage before and after a change, outside its section. A picture shows as its caption. */
export function ChangedText({ before, after, mode, numbers }: { before: string; after: string; mode: DiffMode; numbers: Numbers }) {
  const reading = useMemo<Reading>(() => ({ pid: '', nodeId: '', chapterNumber: 0, formulaIndex: new Map(), numbers }), [numbers]);
  return <ReadingContext value={reading}><RenderedDiff before={passageSource(before, numbers)} after={passageSource(after, numbers)} mode={mode} /></ReadingContext>;
}
