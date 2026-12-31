// What the AI changed and the author has not looked at yet. Every change is already in the book: Undo takes it out, Keep takes the mark away.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiChange, BookContents, BookPlace, DecideChangesResult } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { qk, useFinding } from '../../lib/queries';
import { plural } from '../../lib/format';
import { ChangedByAi } from '../../components/Path';
import { ConfirmDialog } from '../../components/Dialog';
import { MathText } from '../../components/MathText';
import { useToast } from '../../components/Toast';
import { pieceName, textLink, whenText } from '../run/jobText';
import { refreshReview } from './answer';
import { SeverityBadge } from './FindingOpen';
import { More } from './Findings';
import { modelText, placeMark, refusedLines } from './findingText';
import { Line, MarkedChanges, Passage } from './Passage';

const PAGE = 25;
/** How many a job's list shows before "Show the other fixes". */
const FIRST = 3;
const HOUR = 3_600_000;
/** The most changes one request can name. */
const AT_ONCE = 1000;

type Action = 'undo' | 'keep';
type Numbers = Record<string, string> | undefined;

function placeOf(c: AiChange, contents: BookContents | undefined, questions: Record<string, BookPlace> | undefined): BookPlace {
  if (c.questionId) return questions?.[c.questionId] ?? { kind: 'exercise', number: null, title: '', nodeId: c.nodeId, questionId: c.questionId };
  for (const ch of contents?.chapters ?? []) {
    if (ch.chapterId === c.nodeId) return { kind: 'intro', number: String(ch.number), title: ch.title, nodeId: c.nodeId, questionId: null };
    const i = ch.sections.findIndex((s) => s.sectionId === c.nodeId);
    if (i >= 0) return { kind: 'section', number: `${ch.number}.${i + 1}`, title: ch.sections[i]!.title, nodeId: c.nodeId, questionId: null };
  }
  return { kind: 'section', number: null, title: '', nodeId: c.nodeId, questionId: null };
}

/** `runId`: the fix job that is going. Without one, every change the author has not decided about. */
export function Changes({ pid, runId, contents }: { pid: string; runId: string | null; contents: BookContents | undefined }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [openId, setOpenId] = useState<string | null | undefined>(undefined);
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<DecideChangesResult['refused']>([]);
  const q = useInfiniteQuery({
    queryKey: [...qk.changes(pid), 'review', runId],
    queryFn: ({ pageParam, signal }) => api('GET /api/projects/:id/changes', { params: { id: pid }, query: { state: 'new', runId: runId ?? undefined, offset: pageParam, limit: PAGE }, signal }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => { const got = pages.reduce((n, p) => n + p.items.length, 0); return last.items.length && got < last.total ? got : undefined; },
  });
  const loaded = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  const total = q.data?.pages.at(-1)?.total ?? 0;
  const items = all || total <= FIRST + 1 ? loaded : loaded.slice(0, FIRST);
  const questionIds = [...new Set(items.flatMap((c) => (c.questionId ? [c.questionId] : [])))].slice(0, 100).sort().join();
  const questions = useQuery({ queryKey: ['question-places', pid, questionIds], queryFn: () => api('GET /api/projects/:id/question-places', { params: { id: pid }, query: { ids: questionIds } }), enabled: !!questionIds, placeholderData: (last) => last }).data;

  const decide = useMutation({
    mutationFn: async (v: { action: Action; id?: string }) => {
      const send = (body: { ids?: string[]; runId?: string }) => api('POST /api/projects/:id/changes/decide', { params: { id: pid }, body: { action: v.action, ...body } });
      if (v.id) return send({ ids: [v.id] });
      if (runId) return send({ runId });
      // The ones on the screen are only a page: read which others there are.
      const ids: string[] = [];
      for (;;) {
        const page = await api('GET /api/projects/:id/changes', { params: { id: pid }, query: { state: 'new', offset: ids.length, limit: 100 } });
        ids.push(...page.items.map((c) => c.id));
        if (!page.items.length || ids.length >= page.total) break;
      }
      // Newest first, as the list gives them, because a change under a later one comes off after it.
      const res: DecideChangesResult = { done: [], refused: [] };
      for (let i = 0; i < ids.length; i += AT_ONCE) {
        const part = await send({ ids: ids.slice(i, i + AT_ONCE) });
        res.done.push(...part.done);
        res.refused.push(...part.refused);
      }
      return res;
    },
    onSuccess: (res, v) => {
      setRefused(res.refused);
      const n = res.done.length;
      if (n) toast(v.action === 'undo' ? `${plural(n, 'change')} undone. ${n === 1 ? 'The passage is' : 'The passages are'} as before${fixes ? ', and the findings wait for your answer again' : ''}.` : `${plural(n, 'change')} kept.`);
      else if (res.refused.length) toast(res.refused[0]!.reason, { tone: 'danger' });
    },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
    onSettled: () => { setAsking(false); refreshReview(qc, pid); },
  });

  if (q.error && !q.data) {
    return <div className="rv-card rv-foot"><p className="rv-error" role="alert">The AI changes did not load. {errorText(q.error)}</p><button type="button" className="ui-btn ui-btn--sm" onClick={() => void q.refetch()}>Try again</button></div>;
  }
  if (!total) return null;

  const fixes = loaded.every((c) => c.reason === 'fix');
  const fresh = Date.now() - new Date(loaded[0]?.createdAt ?? 0).getTime() < HOUR;
  const title = runId ? 'Fixed by the job so far' : !fixes ? 'Changed by AI, not looked at yet' : fresh ? 'Fixed just now' : 'Fixes you have not looked at yet';
  const one = total === 1;
  // A single change is open from the start, because there is nothing to choose from.
  const open = openId === undefined ? (one && !runId ? loaded[0]?.id : null) : openId;
  // Undoing a whole job takes some seconds, so the button that was pressed says it is at work.
  const doing = decide.isPending ? decide.variables : null;
  const label = (action: Action, id: string | undefined, text: string) => (doing?.action === action && doing.id === id ? (action === 'undo' ? 'Undoing…' : 'Keeping…') : text);
  const [known, others] = refusedLines(refused, loaded);
  return (
    <section className="rv-card" aria-labelledby="rv-changes">
      <div className="rv-card__head">
        <div className="rv-card__title">
          <h2 id="rv-changes" className="ui-panel-title">{title} ({total})</h2>
          <span className="ui-muted">{one ? 'The change is already in the book.' : 'The changes are already in the book.'}</span>
        </div>
        <div className="ui-row">
          <button type="button" className="ui-btn" disabled={decide.isPending} onClick={() => (one ? decide.mutate({ action: 'undo', id: loaded[0]!.id }) : setAsking(true))}>{one ? label('undo', loaded[0]!.id, 'Undo it') : label('undo', undefined, `Undo all ${total}`)}</button>
          <button type="button" className="ui-btn" disabled={decide.isPending} onClick={() => decide.mutate(one ? { action: 'keep', id: loaded[0]!.id } : { action: 'keep' })}>{one ? label('keep', loaded[0]!.id, 'Keep it') : label('keep', undefined, `Keep all ${total}`)}</button>
        </div>
      </div>
      {refused.length > 0 && (
        <div className="rv-refused" role="status">
          <p>{plural(refused.length, 'change')} stayed as {refused.length === 1 ? 'it is' : 'they are'}:</p>
          <ul>
            {known.map(({ change, reason }) => <li key={change.id}>{placeMark(placeOf(change, contents, questions))}: {reason}</li>)}
            {others.map(([reason, n]) => <li key={reason}>{plural(n, known.length ? 'more change' : 'change')}: {reason}</li>)}
          </ul>
        </div>
      )}
      <ul className="rv-rows" aria-label={title}>
        {items.map((c) => {
          const place = placeOf(c, contents, questions);
          const isOpen = open === c.id;
          return (
            <li key={c.id} className={isOpen ? 'is-open' : undefined} data-change={c.id}>
              <button type="button" className="rv-row" aria-expanded={isOpen} onClick={() => setOpenId(isOpen ? null : c.id)}>
                <span className="rv-row__place">{placeMark(place)}</span>
                <span className="rv-row__main"><span className="rv-row__text"><Line text={c.after.trim() || c.before} numbers={contents?.formulaNumbers} /></span></span>
                <ChangedByAi />
              </button>
              {isOpen && <Change pid={pid} c={c} place={place} numbers={contents?.formulaNumbers} busy={decide.isPending} doing={doing?.id === c.id ? doing.action : null} onDecide={(action) => decide.mutate({ action, id: c.id })} />}
            </li>
          );
        })}
      </ul>
      {!all && items.length < total && <More left={total - items.length} loading={false} onClick={() => setAll(true)}>{`Show the other ${total - items.length} ${fixes ? 'fixes' : 'changes'}`}</More>}
      {all && q.hasNextPage && <More left={total - loaded.length} loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()} />}
      <ConfirmDialog
        open={asking} title={`Undo all ${total}`} confirmLabel={label('undo', undefined, `Undo all ${total}`)} busy={decide.isPending}
        message={`The ${total} passages go back to how they were, and their findings wait for your answer again. A passage you edited after the change stays as it is.`}
        onClose={() => setAsking(false)} onConfirm={() => decide.mutate({ action: 'undo' })}
      />
    </section>
  );
}

const FIELD = { statement: 'the text of the exercise', hint: 'the hint', solution: 'the solution' } as const;

function Change({ pid, c, place, numbers, busy, doing, onDecide }: { pid: string; c: AiChange; place: BookPlace; numbers: Numbers; busy: boolean; doing: Action | null; onDecide: (a: Action) => void }) {
  const [side, setSide] = useState(false);
  const { name, where } = pieceName({ place, title: 'A section' });
  const link = textLink(pid, { place, findings: [] });
  return (
    <div className="rv-open">
      <div className="rv-open__head">
        <strong className="ui-wrap"><MathText text={name} />{where && <span className="rv-where"> <MathText text={where} /></span>}</strong>
        {c.issueIds[0] && <FindingOf id={c.issueIds[0]} />}
        {link && <Link className="rv-link" to={link}>Open in the text</Link>}
      </div>
      <div className="rv-change">
        <div className="rv-change__head">
          <ChangedByAi />
          <span className="ui-muted">{whenText(c.createdAt)}{c.model ? `, ${modelText(c.model)}` : ''}{c.field ? `, ${FIELD[c.field]}` : ''}<Why c={c} /></span>
          <div className="ui-tabs rv-mode" role="tablist" aria-label="How to show the change">
            <button type="button" role="tab" className="ui-tab" aria-selected={!side} onClick={() => setSide(false)}>Marked changes</button>
            <button type="button" role="tab" className="ui-tab" aria-selected={side} onClick={() => setSide(true)}>Before and after</button>
          </div>
        </div>
        {side ? (
          <div className="rv-sides">
            <div><span className="ui-meta">Before</span>{c.before.trim() ? <Passage source={c.before} numbers={numbers} /> : <p className="ui-muted">There was no text here.</p>}</div>
            <div><span className="ui-meta">After</span>{c.after.trim() ? <Passage source={c.after} numbers={numbers} /> : <p className="ui-muted">The passage was taken out.</p>}</div>
          </div>
        ) : <MarkedChanges before={c.before} after={c.after} numbers={numbers} />}
        <div className="ui-row">
          <button type="button" className="ui-btn" disabled={busy} onClick={() => onDecide('undo')}>{doing === 'undo' ? 'Undoing…' : 'Undo'}</button>
          <button type="button" className="ui-btn" disabled={busy} onClick={() => onDecide('keep')}>{doing === 'keep' ? 'Keeping…' : 'Keep'}</button>
          <span className="ui-muted">The change is already in the book. Keep only takes this mark away.</span>
        </div>
      </div>
    </div>
  );
}

function FindingOf({ id }: { id: string }) {
  const f = useFinding(id).data;
  return f ? <><SeverityBadge severity={f.severity} /><span className="ui-muted">Found by {f.foundBy} {whenText(f.createdAt)}</span></> : null;
}

function Why({ c }: { c: AiChange }) {
  if (c.reason === 'rewrite') return <>, a rewrite you asked for</>;
  if (c.reason === 'read-again') return <>, read again from the exam page</>;
  return c.issueIds[0] ? <FixFor id={c.issueIds[0]} more={c.issueIds.length - 1} /> : null;
}
function FixFor({ id, more }: { id: string; more: number }) {
  const f = useFinding(id).data;
  return f ? <>, fix for "{f.label}"{more > 0 ? ` and ${plural(more, 'other finding')}` : ''}</> : null;
}
