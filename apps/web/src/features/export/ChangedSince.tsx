import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { splitBlocks } from '@smartbuilder/content/blocks';
import type { ExportChange } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { diffBlocks } from '../../lib/diff';
import { plural } from '../../lib/format';
import { useContents } from '../../lib/queries';
import { Fold, ChangedByAi } from '../../components/Path';
import { MathText } from '../../components/MathText';
import { DiffToggle, type DiffMode } from '../manuscript/Passage';
import { ChangedText } from '../review/Passage';
import { day, dayAt } from './dates';

export const PAGE = 25;
/** The words of the button under a list shown a page at a time. */
export const showMore = (left: number) => (left > PAGE ? `Show ${PAGE} more of ${left}` : `Show ${left} more`);

const REASON: Record<NonNullable<ExportChange['reason']>, string> = { report: 'fix for your report', fix: 'fix for a finding', rewrite: 'rewrite you asked for', 'read-again': 'read again from the exam page', agent: 'edit by an agent' };
const FIELD = { statement: 'Text of the question', hint: 'Hint', solution: 'Solution' };

/** One line on what happened to an item: how much of it, who did it, when and why. */
export function summary(c: ExportChange): string {
  if (c.kind === 'outline') return 'Titles or order changed, or sections were added or removed';
  if (c.removed) return 'No longer in the book';
  const when = c.at ? day(c.at) : '';
  const what = c.moved ? 'moved from another chapter' : c.kind === 'question' ? (c.added ? 'new question' : '') : c.added ? 'new section' : plural(c.passages, 'passage');
  const who = !c.by ? ''
    : c.by === 'author' ? `edited by you ${when}`
    : c.by === 'builder' ? `tidied by the builder ${when}`
      : c.reason === 'report' ? `fixed by AI ${when} for your report`
        : c.reason === 'fix' ? `fixed by AI ${when} for a finding`
          : c.reason === 'rewrite' ? `rewritten by AI ${when}`
            : c.reason === 'read-again' ? `read again by AI ${when}`
            : c.reason === 'agent' ? `edited by an agent ${when}`
              : c.added ? `written by AI ${when}` : `changed by AI ${when}`;
  return [what, who].filter(Boolean).join(', ').replace(/^./, (x) => x.toUpperCase());
}

/** What an opened line says when there is no text to compare. */
const noText = (c: ExportChange) => (c.moved ? 'The text is the same. Only the chapter changed.'
  : c.removed && c.kind === 'question' ? 'The question was deleted, so its text is not kept.' : 'This section has no text.');

/** Before and after of one item, asked for when its line is opened. */
function Change({ pid, change, since }: { pid: string; change: ExportChange; since: string }) {
  const [mode, setMode] = useState<DiffMode>('marked');
  const text = useQuery({
    queryKey: ['export-change', pid, change.id, since, change.at],
    queryFn: () => api('GET /api/projects/:id/export-overview/:itemId', { params: { id: pid, itemId: change.id } }),
  });
  const numbers = useContents(pid).data?.formulaNumbers;
  const blocks = (md: string) => splitBlocks(md).map((b) => b.text);
  return (
    <>
      <div className="ex2-change">
        <div className="ui-row">
          {change.by === 'ai' && <ChangedByAi />}
          {change.by && change.at && <span className="ui-muted">
            {change.by === 'ai' ? [dayAt(change.at), change.model, change.reason && REASON[change.reason]].filter(Boolean).join(', ')
              : `${change.by === 'author' ? 'Edited by you' : 'Tidied by the builder'} ${dayAt(change.at)}`}
          </span>}
        </div>
        {!!text.data?.parts.length && <DiffToggle mode={mode} onChange={setMode} />}
      </div>
      {text.isLoading && <div className="ui-skeleton" style={{ height: 96 }} />}
      {text.error && <div className="ui-banner ui-banner--danger" role="alert">{errorText(text.error)}</div>}
      {text.data && !text.data.parts.length && <p className="ui-muted">{noText(change)}</p>}
      {text.data?.parts.map((p) => (
        <div key={p.field ?? 'text'} className="ex2-part">
          {p.field && <h4 className="ui-meta">{FIELD[p.field]}</h4>}
          {diffBlocks(blocks(p.before), blocks(p.after)).filter((r) => r.kind !== 'same').map((r, i) => (
            <ChangedText key={i} before={r.before ?? ''} after={r.after ?? ''} mode={mode} numbers={numbers} />
          ))}
        </div>
      ))}
    </>
  );
}

export function ChangedSince({ pid, changes, since }: { pid: string; changes: ExportChange[]; since: string }) {
  const [shown, setShown] = useState(PAGE);
  return (
    <section className="ui-card ex2-card" aria-labelledby="ex2-changed">
      <div className="ex2-card__head">
        <h2 className="ui-panel-title" id="ex2-changed">Changed since the last export</h2>
        <span className="ui-muted">{day(since)}</span>
      </div>
      {!changes.length && <p className="ex2-card__note ui-muted">No text changed since that export.</p>}
      {changes.length > 0 && (
        <div className="ex2-changes">
          {changes.slice(0, shown).map((c) => (
            <Fold
              key={c.id}
              title={(
                <>
                  {c.number && c.kind !== 'question' && <span className="ex2-num">{c.number}</span>}
                  {c.kind === 'question' && c.number ? c.title.replace(' · ', ` ${c.number} · `) : c.title}
                  {c.excerpt && <span className="ex2-excerpt"><MathText text={c.excerpt} /></span>}
                </>
              )}
              meta={summary(c)}
            >
              <Change pid={pid} change={c} since={since} />
            </Fold>
          ))}
        </div>
      )}
      {changes.length > shown && (
        <div className="ex2-card__note">
          <button type="button" className="ui-btn" onClick={() => setShown((n) => n + PAGE)}>{showMore(changes.length - shown)}</button>
        </div>
      )}
    </section>
  );
}
