import { createContext, memo, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FormulaRef } from '@politost/content-core';
import { splitBlocks } from '@smartbuilder/content/blocks';
import { bothSides, markedChanges } from '../../lib/renderedDiff';
import { ContentFlow } from '../../reader/ContentFlow';
import { ExerciseCard } from '../../reader/ExerciseCard';
import { exercisesIn, formulaMap, prepareSnippet, previewSource } from '../../reader/render';
import './diff.css';

/** What a passage needs to be drawn as the reader draws it. The page gives it once for the section that is open. */
export interface Reading {
  pid: string;
  nodeId: string;
  chapterNumber: number;
  formulaIndex: Map<string, FormulaRef>;
  /** The number of each formula key of the book. */
  numbers?: Record<string, string>;
  resolveAsset?: (src: string) => string | undefined;
}
export const ReadingContext = createContext<Reading>({ pid: '', nodeId: '', chapterNumber: 0, formulaIndex: new Map() });
export const useReading = () => useContext(ReadingContext);

/**
 * One passage as the reader shows it: from the compiled text when there is one, else from its source. `unfolded` draws the
 * hint and the solution of an exercise, which the reader mounts only once they are opened.
 */
export const Passage = memo(function Passage({ source, compiled = null, first = false, unfolded = false }: { source: string; compiled?: string | null; first?: boolean; unfolded?: boolean }) {
  const { chapterNumber, formulaIndex, numbers, resolveAsset } = useReading();
  const other = useMemo(() => splitBlocks(source)[0]?.kind === 'other', [source]);
  const exercises = useMemo(() => (other ? exercisesIn(compiled ?? source) : []), [other, compiled, source]);
  const prepared = useMemo(() => prepareSnippet(compiled ?? previewSource(source, numbers), chapterNumber, !first), [compiled, source, numbers, chapterNumber, first]);
  const formulas = useMemo(() => formulaMap(prepared.formulas, formulaIndex), [prepared.formulas, formulaIndex]);
  if (exercises.length) return exercises.map((ex, i) => <ExerciseCard key={i} ex={ex} resolveAsset={resolveAsset} unfolded={unfolded} />);
  if (other && !prepared.content.trim()) return <pre className="ui-pre">{source}</pre>;
  return <ContentFlow content={prepared.content} formulaIndex={formulas} resolveAsset={resolveAsset} />;
});

export type DiffMode = 'marked' | 'sides';

export function DiffToggle({ mode, onChange }: { mode: DiffMode; onChange: (m: DiffMode) => void }) {
  return (
    <div className="ui-tabs df-toggle" role="group" aria-label="How to show the change">
      <button type="button" className="ui-tab" aria-pressed={mode === 'marked'} onClick={() => onChange('marked')}>Marked changes</button>
      <button type="button" className="ui-tab" aria-pressed={mode === 'sides'} onClick={() => onChange('sides')}>Before and after</button>
    </div>
  );
}

/**
 * A passage before and after a change, compared by whole words as the reader shows them. Both are drawn out of sight, and
 * what the author sees is a marked copy, so React never has to follow the marks.
 */
export function RenderedDiff({ before, after, mode }: { before: string; after: string; mode: DiffMode }) {
  const { formulaIndex, numbers, resolveAsset } = useReading();
  const old = useRef<HTMLDivElement>(null);
  const now = useRef<HTMLDivElement>(null);
  const out = useRef<HTMLDivElement>(null);
  const left = useRef<HTMLDivElement>(null);
  const [same, setSame] = useState(false);
  const whole = !before.trim() || !after.trim();
  useLayoutEffect(() => {
    if (whole || !old.current || !now.current) return;
    const show = (host: HTMLDivElement | null, drawn: Element) => host?.replaceChildren(...drawn.childNodes);
    if (mode === 'marked') {
      const marked = markedChanges(old.current, now.current);
      setSame(marked.changes === 0);
      show(out.current, marked.root);
    } else {
      const sides = bothSides(old.current, now.current);
      show(left.current, sides.before);
      show(out.current, sides.after);
    }
  }, [before, after, mode, whole, formulaIndex, numbers, resolveAsset]);

  if (whole) {
    const added = !before.trim();
    return (
      <div className="df-body">
        <p className="df-label">{added ? 'This passage was added.' : 'This passage was taken out.'}</p>
        <div className={added ? 'df-new' : 'df-old'}><Passage source={added ? after : before} /></div>
      </div>
    );
  }
  return (
    <div className="df-body">
      <div hidden ref={old}><Passage source={before} unfolded /></div>
      <div hidden ref={now}><Passage source={after} unfolded /></div>
      {mode === 'marked' ? (
        <>
          <div key="marked" ref={out} />
          {same && <p className="df-label">The words are the same. Only how they are written in the source changed.</p>}
        </>
      ) : (
        <div key="sides" className="df-sides">
          <section><h4 className="ui-meta">Before</h4><div ref={left} /></section>
          <section><h4 className="ui-meta">After</h4><div ref={out} /></section>
        </div>
      )}
    </div>
  );
}
