// The lists of findings: one group that opens in place, and the flat list of the other tabs. 25 at a time.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { FOUND_BY, type FindingDetail, type FindingGroupInfo, type FindingRow, type FindingsOverview, type FindingTab, type IssueSeverity, type IssueStatus, type ReviewIssue } from '@smartbuilder/domain';
import { errorText } from '../../lib/api';
import { useFindingList } from '../../lib/queries';
import { plural } from '../../lib/format';
import { Fold } from '../../components/Path';
import type { Answer } from './answer';
import { FindingOpen, SeverityBadge } from './FindingOpen';
import { groupLine, placeMark, sends, STATE_WORD } from './findingText';
import { Line } from './Passage';

/** What every list needs from the screen. */
export interface ListProps {
  pid: string;
  fixJob: FindingsOverview['fixJob'];
  numbers: Record<string, string> | undefined;
  /** The finding that is open, and its details once they are here. */
  openId: string | null;
  opened: FindingDetail | undefined;
  onOpen: (id: string | null) => void;
  /** The finding to bring into view and focus, once. */
  reveal: string | null;
  onRevealed: () => void;
  busy: boolean;
  onAnswer: (a: Answer) => void;
}

export function Group({ group: g, open, onToggle, ...p }: ListProps & { group: FindingGroupInfo; open: boolean; onToggle: (open: boolean) => void }) {
  const { fixJob, busy, onAnswer } = p;
  const stopping = fixJob?.status === 'cancelling';
  const one = g.count === 1;
  const answer = (a: Answer['answer']) => onAnswer({ answer: a, kind: g.key });
  return (
    <div className="rv-group" data-kind={g.key}>
      <Fold title={g.label} meta={groupLine(g)} open={open} onToggle={onToggle} level={3}>
        <div className="rv-group__about">
          <p>{[g.what, g.fix, g.hand].filter(Boolean).join(' ')}{g.key === 'graph-note' && <> <Link to={`/books/${p.pid}/extras?tab=graphs`}>Open the graphs in Extras</Link></>}</p>
          <div className="ui-row">
            {g.fix && <button type="button" className="ui-btn ui-btn--accent" disabled={busy || stopping} onClick={() => answer('fix')}>{fixJob ? (one ? 'Add it to the fix job' : `Add all ${g.count} to the fix job`) : one ? 'Fix it' : `Fix all ${g.count}`}</button>}
            <button type="button" className="ui-btn" disabled={busy} onClick={() => answer('accepted')}>{one ? 'Accept it as it is' : 'Accept all as they are'}</button>
            <button type="button" className="ui-btn" disabled={busy} onClick={() => answer('dismissed')}>{one ? 'Dismiss it' : 'Dismiss all'}</button>
            {g.fix && <span className="ui-muted">{stopping ? 'The fix job is stopping. Fix works again when it has ended.' : `Fix sends ${sends(g)} to the AI.`}</span>}
          </div>
        </div>
        <Rows {...p} filter={{ tab: 'answer', kind: g.key }} label={g.label} mixed={Object.keys(g.severities).length > 1}
          pinned={p.opened && p.opened.kind === g.key && p.opened.status === 'open' && !p.opened.fixing ? p.opened : undefined} />
      </Fold>
    </div>
  );
}

const SEVERITIES: [IssueSeverity, string][] = [['blocker', 'Must fix'], ['major', 'Major'], ['minor', 'Minor']];
const ANSWERED: IssueStatus[] = ['fixed', 'accepted', 'dismissed', 'proposed'];
export const inTab = (f: Pick<FindingRow, 'status' | 'fixing'>, tab: FindingTab) =>
  tab === 'all' || (tab === 'answer' ? f.status === 'open' && !f.fixing : tab === 'fixing' ? f.status === 'open' && f.fixing : f.status !== 'open');

/** Being fixed, Answered and All: every finding of the tab in the order of the book, with filters where there are many. */
export function FlatList({ tab, total, ...p }: ListProps & { tab: Exclude<FindingTab, 'answer'>; total: number }) {
  const [severity, setSeverity] = useState('');
  const [source, setSource] = useState('');
  const [status, setStatus] = useState('');
  const clear = () => { setSeverity(''); setSource(''); setStatus(''); };
  const select = (name: string, any: string, value: string, set: (v: string) => void, options: [string, string][]) => (
    <label><span className="ui-sr">{name}</span>
      <select className="ui-select ui-select--sm" value={value} onChange={(e) => set(e.target.value)}><option value="">{any}</option>{options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select>
    </label>
  );
  const filtered = !!(severity || source || status);
  if (!total) return <p className="ui-muted">{tab === 'answered' ? 'No finding has an answer yet.' : tab === 'fixing' ? 'No job is fixing a finding now.' : 'No check has found anything yet.'}</p>;
  return (
    <div className="rv-flat">
      {tab === 'fixing' ? <p className="ui-muted">The fix job has these findings, so they take no answer until it ends.</p> : (
        <div className="ui-row rv-filters" role="group" aria-label="Filters">
          {select('Answer', 'Any answer', status, setStatus, (tab === 'all' ? ['open' as const, ...ANSWERED] : ANSWERED).map((s) => [s, STATE_WORD[s]]))}
          {select('How serious', 'Any severity', severity, setSeverity, SEVERITIES)}
          {select('Found by', 'Found by anyone', source, setSource, (Object.keys(FOUND_BY) as ReviewIssue['source'][]).map((s) => [s, `Found by ${FOUND_BY[s]}`]))}
          {filtered && <button type="button" className="ui-btn ui-btn--link" onClick={clear}>Clear the filters</button>}
        </div>
      )}
      <div className="rv-card">
        <Rows {...p} filter={{ tab, severity: severity || undefined, source: source || undefined, status: status || undefined }} label="Findings" mixed kinds
          pinned={!filtered && p.opened && inTab(p.opened, tab) ? p.opened : undefined} empty="No finding matches these filters." />
      </div>
    </div>
  );
}

interface RowsProps extends ListProps {
  filter: Record<string, string | undefined>;
  label: string;
  /** The findings are not all equally serious, so each says how serious it is. */
  mixed?: boolean;
  /** Show the kind and the state of each finding: the list has several kinds. */
  kinds?: boolean;
  /** A finding opened from a link: on top while its page of the list is not loaded. */
  pinned?: FindingRow;
  empty?: string;
}

function Rows({ filter, label, mixed, kinds, pinned, empty, onAnswer, ...p }: RowsProps) {
  const q = useFindingList(p.pid, filter);
  const loaded = q.data?.pages.flatMap((page) => page.items) ?? [];
  const items = pinned && !loaded.some((f) => f.id === pinned.id) ? [pinned, ...loaded] : loaded;
  const left = (q.data?.pages.at(-1)?.total ?? 0) - loaded.length;
  const list = useRef<HTMLUListElement>(null);
  // An answered finding leaves the list, and focus goes to the one that takes its place.
  const next = useRef<string | null>(null);
  const answer = (a: Answer) => {
    const at = items.findIndex((f) => f.id === a.ids?.[0]);
    next.current = (items[at + 1] ?? items[at - 1])?.id ?? null;
    onAnswer(a);
  };
  const ids = items.map((f) => f.id).join();
  useEffect(() => {
    const at = document.activeElement;
    if (!next.current || (at && at !== document.body)) return;
    list.current?.querySelector<HTMLElement>(`[data-finding="${CSS.escape(next.current)}"] button`)?.focus({ preventScroll: true });
    next.current = null;
  }, [ids, p.openId]);

  // The list did not load, or nothing is on screen and a new reading failed. A finding opened from a link can still be on screen, so the way to ask again is not tied to an empty list.
  const failed = q.error && (q.isLoadingError || !items.length) && <div className="rv-foot"><p className="rv-error" role="alert">{errorText(q.error)}</p><button type="button" className="ui-btn ui-btn--sm" onClick={() => void q.refetch()}>Try again</button></div>;
  if (failed && !items.length) return failed;
  if (!q.data && !items.length) return <div className="rv-foot" aria-busy="true" aria-label="Loading the findings"><div className="ui-skeleton" style={{ height: 88, flex: 1 }} /></div>;
  if (!items.length) return <p className="rv-foot ui-muted">{empty ?? 'No finding of this kind is left.'}</p>;
  return (
    <>
      <ul className="rv-rows" aria-label={label} ref={list}>
        {items.map((f) => <Row key={f.id} f={f} mixed={mixed} kinds={kinds} open={p.openId === f.id} {...p} onAnswer={answer} />)}
      </ul>
      {failed}
      {left > 0 && <More left={left} loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()} />}
      {q.isFetchNextPageError && <p className="rv-foot rv-error" role="alert">{errorText(q.error)}</p>}
    </>
  );
}

export function More({ left, loading, onClick, children }: { left: number; loading: boolean; onClick: () => void; children?: ReactNode }) {
  return (
    <div className="rv-foot">
      <button type="button" className="ui-btn ui-btn--link" aria-disabled={loading} onClick={() => { if (!loading) onClick(); }}>
        {loading ? <><span className="ui-spinner" aria-hidden="true" />Loading</> : children ?? `Show more (${left} left)`}
      </button>
    </div>
  );
}

const STATE_TONE: Record<IssueStatus, string> = { open: '', proposed: ' ui-badge--warning', fixed: ' ui-badge--success', accepted: '', dismissed: '' };

function Row({ f, open, mixed, kinds, reveal, onRevealed, ...p }: Omit<ListProps, 'openId' | 'opened'> & { f: FindingRow; open: boolean; mixed?: boolean; kinds?: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  const wanted = reveal === f.id;
  useEffect(() => {
    if (!wanted) return;
    button.current?.focus({ preventScroll: true });
    button.current?.scrollIntoView({ block: 'start' });
    onRevealed();
  }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps
  const held = f.fixing && p.fixJob?.status === 'waiting';
  const state = held ? 'Waits for you' : f.fixing ? 'Being fixed' : f.status === 'open' ? null : STATE_WORD[f.status];
  return (
    <li className={open ? 'is-open' : undefined} data-finding={f.id}>
      <button ref={button} type="button" className="rv-row" aria-expanded={open} onClick={() => p.onOpen(open ? null : f.id)}>
        <span className="rv-row__place">{placeMark(f.place)}</span>
        <span className="rv-row__main">
          <span className="rv-row__text"><Line text={f.text} numbers={p.numbers} /></span>
          {kinds && <span className="rv-row__kind">{f.label}</span>}
        </span>
        {mixed && !open && f.status === 'open' && !f.fixing && <SeverityBadge severity={f.severity} />}
        {kinds && state && <span className={`ui-badge${held ? ' ui-badge--warning' : f.fixing ? ' ui-badge--accent' : STATE_TONE[f.status]}`}>{state}</span>}
      </button>
      {open && <FindingOpen pid={p.pid} id={f.id} fixJob={p.fixJob} numbers={p.numbers} busy={p.busy} onAnswer={p.onAnswer} />}
    </li>
  );
}

/** "20 findings" for a heading. */
export const waitTitle = (n: number) => `${plural(n, 'finding')} ${n === 1 ? 'waits' : 'wait'} for your answer`;
