import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { QuestionChapter, QuestionFilter, QuestionKind, QuestionOverview, QuestionPlace, QuestionTab, ReadAgainScope } from '@smartbuilder/domain';
import { QUESTION_NEEDS } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { qk, useTopics } from '../../lib/queries';
import { plural } from '../../lib/format';
import { useBookId, useDebounced, useDocumentTitle, useMediaQuery } from '../../lib/hooks';
import { Icon } from '../../components/Icon';
import { Fold, NextBlock, StepHead } from '../../components/Path';
import { useToast } from '../../components/Toast';
import { WriteSwitch } from '../manuscript/WriteSwitch';
import { useQuestionCounts, useQuestionDetail, useQuestionList, useReadAgain, useReaders, useRefreshQuestions } from './data';
import { countLine, FILTER_KEYS, filterOf, filterTitle, needCount, NEED_LABEL, noun, ORIGINS, PAGE_SIZE, STATUS_LABEL, STATUSES, tabLine, targetLine } from './model';
import { Pager, Rows } from './QuestionRows';
import { QuestionPanel } from './QuestionPanel';
import './practice.css';

type Filter = NonNullable<ReturnType<typeof filterOf>>;

export default function PracticePage() {
  useDocumentTitle('Questions');
  const pid = useBookId();
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const refresh = useRefreshQuestions(pid);
  const phone = useMediaQuery('(max-width: 900px)');

  const openId = params.get('q');
  const filter = filterOf(params);
  const page = Math.max(1, Number(params.get('page')) || 1);
  const counts = useQuestionCounts(pid);
  const tabParam = params.get('tab');
  // A link that names only a question ("?q=") opens the tab the question is in. Its own place is the filter then.
  const detail = useQuestionDetail(pid, openId, { ...filter, ...(filter && tabParam ? { kind: tabParam === 'exam' ? 'exam' : 'exercise' } : {}) });
  // A link that names only a reason ("?need=") opens a tab that has such questions: the count it came from covers both.
  const reasonOnly = !!filter?.need && !tabParam && !openId;
  const found = reasonOnly && counts.data ? (!needCount(counts.data.exercise, filter.need!) && needCount(counts.data.exam, filter.need!) ? 'exam' : 'exercise') : null;
  const kind: QuestionKind = tabParam === 'exam' ? 'exam' : tabParam === 'exercise' ? 'exercise' : found ?? detail.data?.question.kind ?? 'exercise';
  // The reason when it is the whole filter, so that the counts say how many questions have it.
  const need = filter && Object.entries(filter).every(([k, v]) => k === 'need' || !v) ? filter.need : undefined;
  const other: QuestionKind = kind === 'exam' ? 'exercise' : 'exam';
  const elsewhere = need && counts.data ? needCount(counts.data[other], need) : 0;
  const missing = !!openId && !detail.data && !!detail.error;
  const tab = counts.data?.[kind];
  const live = !!tab && tab.busy.now + tab.busy.queued > 0;

  /** Writes the address. A question the author opens is a step back away, everything else replaces the address. */
  const go = (change: Record<string, string | null>, how: { push?: boolean } = {}) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(change)) if (v) p.set(k, v); else p.delete(k);
    setParams(p, { replace: !how.push });
  };
  // The tab found for the link goes into the address, so a correction of its last question does not move the author to the other one.
  useEffect(() => { if (found) go({ tab: found }); }, [found]); // eslint-disable-line react-hooks/exhaustive-deps
  const setFilter = (change: Partial<Record<(typeof FILTER_KEYS)[number], string | null>>) => go({ ...change, tab: kind, page: null, q: null });
  const clear = () => setFilter(Object.fromEntries(FILTER_KEYS.map((k) => [k, null])));

  // Which lines of the folded list are open, by chapter id and place. Kept here, so the list is as it was after a question is closed.
  const [folds, setFolds] = useState<Set<string>>(new Set());
  const toggle = (key: string, open: boolean) => setFolds((s) => { const n = new Set(s); if (open) n.add(key); else n.delete(key); return n; });

  const tabRef = useRef<HTMLButtonElement>(null);
  const open = (id: string) => go({ q: id, tab: kind }, { push: !openId });
  const back = () => {
    const place = detail.data?.place;
    if (!filter && place) {
      const chapter = tab?.chapters.find((c) => c.topics.some((t) => t.place === place));
      setFolds((s) => new Set([...s, place, ...(chapter ? [chapter.chapterId] : place.startsWith('removed:') ? ['removed'] : [])]));
    }
    go({ q: null, tab: kind, ...(filter ? {} : { page: null }) });
  };
  // Closing a question puts focus back on it in the list, or on the tab when it is not on the page.
  const lastOpen = useRef(openId);
  useEffect(() => {
    const was = lastOpen.current;
    lastOpen.current = openId;
    if (!was || openId) return;
    const row = document.querySelector<HTMLElement>(`.pr-row[data-qid="${CSS.escape(was)}"]`);
    if (document.activeElement === document.body) (row ?? tabRef.current)?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'center' });
  }, [openId]);

  // The list beside an open question turns to the page the question is on, also after "Next" at the end of a page.
  const index = detail.data?.question.id === openId ? detail.data?.at.index ?? null : null;
  const pageOfOpen = index === null ? null : Math.floor(index / PAGE_SIZE) + 1;
  useEffect(() => { if (openId && pageOfOpen && pageOfOpen !== page) go({ page: pageOfOpen > 1 ? String(pageOfOpen) : null }); }, [openId, pageOfOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const beside: QuestionFilter | null = filter ? { kind, ...filter } : detail.data ? { kind, place: detail.data.place } : null;
  const list = useQuestionList(pid, beside ?? {}, (page - 1) * PAGE_SIZE, { enabled: !!beside && !(reasonOnly && !counts.data), live });

  // A question that changes outside a job (another window, a check that ends) shows in the open list too. While a job runs only the counts follow each question.
  const qc = useQueryClient();
  const seen = useRef(counts.data);
  useEffect(() => {
    if (seen.current && counts.data !== seen.current && !live) void qc.invalidateQueries({ queryKey: qk.questionList(pid) });
    seen.current = counts.data;
  }, [counts.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // A list that got shorter (a correction, a deletion, a job) can leave the address on a page that is not there any more.
  const pages = list.data && !list.isFetching && !list.isPlaceholderData ? Math.max(1, Math.ceil(list.data.total / PAGE_SIZE)) : null;
  useEffect(() => { if (pages && page > pages && !pageOfOpen) go({ page: pages > 1 ? String(pages) : null }); }, [pages, page, pageOfOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Whether the open question has unsaved text. A new question would be saved before the author is asked about leaving it.
  const [unsaved, setUnsaved] = useState(false);
  const create = useMutation({
    mutationFn: () => api('POST /api/projects/:id/questions', { params: { id: pid }, body: { kind, origin: 'adapted', statement: '', hint: '', solution: '', difficulty: 'medio', topicIds: filter?.topic ? [filter.topic] : [] } }),
    onSuccess: (q) => { refresh(); go({ ...Object.fromEntries(FILTER_KEYS.map((k) => [k, null])), page: null, q: q.id, tab: kind }, { push: true }); },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });

  const both = counts.data && counts.data.exercise.total + counts.data.exam.total;
  const title = filter && filterTitle(filter, kind, list.data?.total ?? 0);
  return (
    <div className="ui-page ui-page--wide pr-page">
      <StepHead step="write" lede="The questions of the book: exercises for each topic, and exam practice kept apart.">
        <WriteSwitch pid={pid} view="questions" questions={both} />
      </StepHead>

      <div className="pr-top">
        <div className="ui-tabs" role="tablist" aria-label="Kind of question">
          {(['exercise', 'exam'] as const).map((k) => (
            <button key={k} ref={kind === k ? tabRef : undefined} type="button" role="tab" className="ui-tab" aria-selected={kind === k} onClick={() => go({ tab: k, q: null, page: null })}>
              {k === 'exam' ? 'Exam practice' : 'Exercises'}{counts.data ? ` (${counts.data[k].total})` : ''}
            </button>
          ))}
        </div>
        {tab && tab.total > 0 && <p className="ui-muted pr-top__line">{tabLine(tab)}</p>}
        <button type="button" className="ui-btn ui-btn--sm" aria-disabled={unsaved || undefined} title={unsaved ? 'Save first' : undefined} onClick={() => { if (unsaved) toast('Save or discard your changes to this question first.'); else create.mutate(); }} disabled={create.isPending}><Icon name="plus" />{kind === 'exam' ? 'Add exam question' : 'Add exercise'}</button>
      </div>

      {counts.error && <div className="ui-banner ui-banner--danger" role="alert">{errorText(counts.error)}</div>}
      {counts.isLoading && <div className="ui-skeleton pr-rows__wait" aria-label="Loading questions" />}

      {tab && openId && (
        <div className={missing ? undefined : 'pr-open'}>
          {!phone && !missing && (
            <section className="pr-box pr-open__list" aria-label={title || 'Questions of this topic'}>
              <Rows list={list.data} openId={openId} narrow hide={filter?.need} onOpen={open} />
              {list.data && <Pager total={list.data.total} page={page} onPage={(n) => go({ page: String(n) })} />}
            </section>
          )}
          <QuestionPanel pid={pid} id={openId} detail={detail.data} error={detail.error} chapters={tab.chapters} within={filter ? (filter.need && title === filterTitle({ need: filter.need }, kind, list.data?.total ?? 0) ? NEED_LABEL[filter.need] : 'the filtered list') : null}
            phone={phone} onOpen={(id) => go({ q: id })} onBack={back} onDirty={setUnsaved} />
        </div>
      )}

      {tab && !openId && (
        <>
          <Needs tab={tab} filter={filter} onPick={(need) => setFilter({ need })} />
          <FilterBar key={`${kind}`} tab={tab} filter={filter} pid={pid} onChange={setFilter} />
          {filter ? (
            <>
              <div className="pr-listhead">
                <h2 className="ui-panel-title" role="status">{list.data ? title : 'Loading…'}</h2>
                <button type="button" className="ui-btn ui-btn--link" onClick={clear}>Show all {tab.total}</button>
              </div>
              {need && elsewhere > 0 && (
                <p className="ui-muted">Also in {other === 'exam' ? 'Exam practice' : 'Exercises'}: {filterTitle({ need }, other, elsewhere)}. <button type="button" className="ui-btn ui-btn--link" onClick={() => go({ tab: other, page: null })}>{elsewhere === 1 ? 'See it' : 'See them'}</button></p>
              )}
              {list.error ? <div className="ui-banner ui-banner--danger" role="alert">{errorText(list.error)}</div>
                : list.data?.total === 0 ? <div className="ui-empty"><p className="ui-empty__text">No question matches. Change the filters, or show all {tab.total}.</p></div>
                  : <div className="pr-box" aria-busy={list.isPlaceholderData}><Rows list={list.data} onOpen={open} />{list.data && <Pager total={list.data.total} page={page} onPage={(n) => go({ page: String(n) })} />}</div>}
              {/* The list keeps the last filter's answer while the new one loads: its counts must not be offered for this filter. */}
              {list.data && !list.isPlaceholderData && <FilteredNext pid={pid} kind={kind} filter={{ kind, ...filter }} own={title === filterTitle({ need: filter.need }, kind, list.data?.total ?? 0)} total={list.data?.total ?? 0} scope={list.data?.readAgain} live={live} onAll={clear} all={tab.total} onFirst={list.data?.items[0] ? () => open(list.data!.items[0]!.id) : undefined} />}
            </>
          ) : (
            <>
              <Folded pid={pid} kind={kind} tab={tab} folds={folds} onToggle={toggle} onOpen={open} live={live} />
              <OverviewNext pid={pid} counts={counts.data!} kind={kind} onNeed={(k, need) => go({ tab: k, need, page: null })} />
            </>
          )}
        </>
      )}
    </div>
  );
}

/** The row that filters by what is wrong. A reason nobody has is not shown, and neither is the row when nothing needs a look. */
function Needs({ tab, filter, onPick }: { tab: QuestionTab; filter: Filter | null; onPick: (need: string | null) => void }) {
  const shown = QUESTION_NEEDS.filter((n) => needCount(tab, n) > 0 || filter?.need === n);
  if (!shown.length) return null;
  return (
    <section className="ui-card pr-needs" aria-labelledby="pr-needs">
      <h2 className="ui-panel-title" id="pr-needs">Needs a look</h2>
      <div className="pr-needs__row">
        {shown.map((n) => (
          <button key={n} type="button" className="ui-btn ui-btn--sm pr-chip" aria-pressed={filter?.need === n} onClick={() => onPick(filter?.need === n ? null : n)}>{NEED_LABEL[n]} <strong>{needCount(tab, n)}</strong></button>
        ))}
      </div>
    </section>
  );
}

/** Search, and the four filters behind one button, open when one of them is set. */
function FilterBar({ tab, filter, pid, onChange }: { tab: QuestionTab; filter: Filter | null; pid: string; onChange: (f: Partial<Record<(typeof FILTER_KEYS)[number], string | null>>) => void }) {
  const set = [filter?.chapter, filter?.topic, filter?.origin, filter?.status].filter(Boolean).length;
  const [open, setOpen] = useState(set > 0);
  const [text, setText] = useState(filter?.search ?? '');
  const typed = useDebounced(text, 300).trim();
  const inAddress = filter?.search ?? '';
  // The box follows the address when something else clears it ("Show all"), and the address follows the box after a pause.
  const sent = useRef(inAddress);
  useEffect(() => { if (inAddress !== sent.current) { sent.current = inAddress; setText(inAddress); } }, [inAddress]);
  useEffect(() => { if (typed !== sent.current && typed === text.trim()) { sent.current = typed; onChange({ search: typed || null }); } }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps
  const topics = useTopics(open ? pid : undefined).data ?? [];
  if (!tab.total) return null;
  const select = (key: 'chapter' | 'topic' | 'origin' | 'status', label: string, any: string, options: [string, string][]) => (
    <label className="ui-field"><span className="ui-field__label">{label}</span>
      <select className="ui-select ui-select--sm" value={filter?.[key] ?? ''} onChange={(e) => onChange({ [key]: e.target.value || null })}>
        <option value="">{any}</option>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select></label>
  );
  return (
    <div className="pr-filters" role="search" aria-label="Find questions">
      <div className="pr-filters__row">
        <input type="search" className="ui-input pr-search" aria-label="Search the questions" placeholder="Search in the text, or a number such as E3.2" value={text} onChange={(e) => setText(e.target.value)} />
        <button type="button" className="ui-btn" aria-expanded={open} aria-controls="pr-more-filters" onClick={() => setOpen(!open)}>Filters{set ? ` (${set})` : ''}<Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} /></button>
      </div>
      {open && (
        <div className="pr-filters__more" id="pr-more-filters">
          {select('chapter', 'Chapter', 'All chapters', tab.chapters.map((c) => [c.chapterId, `${c.number}. ${c.title}`]))}
          {select('topic', 'Topic', 'All topics', topics.map((t) => [t.id, t.name]))}
          {select('origin', 'Origin', 'Any origin', ORIGINS.map((o) => [o, o]))}
          {select('status', 'Status', 'Any status', STATUSES.map((s) => [s, STATUS_LABEL[s]]))}
        </div>
      )}
    </div>
  );
}

interface ListProps { pid: string; kind: QuestionKind; onOpen: (id: string) => void; live: boolean }

function Folded({ tab, folds, onToggle, ...rest }: ListProps & { tab: QuestionTab; folds: Set<string>; onToggle: (key: string, open: boolean) => void }) {
  if (!tab.total && !tab.chapters.length) {
    return <div className="ui-empty"><p className="ui-empty__text">{rest.kind === 'exam' ? 'No exam questions yet. Add a past exam in Sources, or write a question by hand.' : 'No exercises yet. The job that writes the chapters writes them per topic, or add one yourself.'}</p></div>;
  }
  const placed = tab.chapters.reduce((n, c) => n + c.questions, 0);
  const place = (p: QuestionPlace, level: 3 | 4) => <PlaceFold key={p.place} p={p} level={level} open={folds.has(p.place)} onToggle={(o) => onToggle(p.place, o)} {...rest} />;
  const removed = tab.removed.reduce((n, p) => n + p.questions, 0);
  return (
    <>
      <div className="pr-listhead">
        <h2 className="ui-panel-title">{noun(rest.kind, tab.total)} by chapter and topic</h2>
        {placed < tab.total && tab.chapters.length > 0 && <span className="ui-muted">{placed} on a topic of the book</span>}
      </div>
      <div className="pr-folds">
        {tab.chapters.map((c) => (
          <Fold key={c.chapterId} title={`${c.number} ${c.title}`} meta={chapterMeta(c)} open={folds.has(c.chapterId)}
            // The only topic of a chapter opens with it.
            onToggle={(o) => { onToggle(c.chapterId, o); if (o && c.topics.length === 1) onToggle(c.topics[0]!.place, true); }}>
            {c.topics.length ? <div className="pr-topics">{c.topics.map((t) => place(t, 4))}</div> : <p className="ui-muted">The outline gives this chapter no topic.</p>}
          </Fold>
        ))}
        {tab.noTopic.questions > 0 && place(tab.noTopic, 3)}
        {tab.removed.length > 0 && (
          <Fold title={tab.chapters.length ? 'Topics removed from the book' : 'Topics, with no outline yet'} meta={countLine(removed, tab.removed.reduce((n, p) => n + p.drafts, 0), tab.removed.length)} open={folds.has('removed')} onToggle={(o) => onToggle('removed', o)}>
            <div className="pr-topics">{tab.removed.map((t) => place(t, 4))}</div>
          </Fold>
        )}
      </div>
    </>
  );
}

function chapterMeta(c: QuestionChapter): string {
  const short = c.topics.filter((t) => t.target && t.target.inBook < t.target.wanted).length;
  return `${countLine(c.questions, c.drafts, c.topics.length)}${short ? `, ${plural(short, 'topic')} below target` : ''}`;
}

function PlaceFold({ p, level, open, onToggle, ...rest }: ListProps & { p: QuestionPlace; level: 3 | 4; open: boolean; onToggle: (open: boolean) => void }) {
  const target = targetLine(p);
  const short = !!p.target && p.target.inBook < p.target.wanted;
  return (
    <Fold title={p.name} level={level} open={open} onToggle={onToggle} meta={<>{countLine(p.questions, p.drafts)}{target && <span className={short ? 'pr-short' : ''}>, {target}</span>}</>}>
      {p.questions ? <PlaceRows p={p} {...rest} /> : <p className="ui-muted">No question on this topic yet.</p>}
    </Fold>
  );
}

/** The questions of one topic, 25 at a time. */
function PlaceRows({ p, pid, kind, onOpen, live }: ListProps & { p: QuestionPlace }) {
  const [parts, setParts] = useState(1);
  const left = p.questions - parts * PAGE_SIZE;
  return (
    <div className="pr-place">
      {Array.from({ length: parts }, (_, i) => <PlacePart key={i} pid={pid} filter={{ kind, place: p.place }} offset={i * PAGE_SIZE} onOpen={onOpen} live={live} />)}
      {left > 0 && <button type="button" className="ui-btn ui-btn--link" onClick={() => setParts(parts + 1)}>{left > PAGE_SIZE ? `Show ${PAGE_SIZE} more of the other ${left}` : left === 1 ? 'Show the last question of this topic' : `Show the other ${left} questions of this topic`}</button>}
    </div>
  );
}

function PlacePart({ pid, filter, offset, onOpen, live }: { pid: string; filter: QuestionFilter; offset: number; onOpen: (id: string) => void; live: boolean }) {
  const list = useQuestionList(pid, filter, offset, { live });
  if (list.error) return <div className="ui-banner ui-banner--danger" role="alert">{errorText(list.error)}</div>;
  return <Rows list={list.data} onOpen={onOpen} />;
}

/** The next action while no filter is set: the job that runs, then the first reason some question needs a look, then Review. */
function OverviewNext({ pid, counts, kind, onNeed }: { pid: string; counts: QuestionOverview; kind: QuestionKind; onNeed: (kind: QuestionKind, need: string) => void }) {
  const navigate = useNavigate();
  const total = <strong>{noun('exercise', counts.exercise.total)} and {noun('exam', counts.exam.total)}.</strong>;
  const busy = counts.exercise.busy.now + counts.exercise.busy.queued + counts.exam.busy.now + counts.exam.busy.queued;
  if (busy) return <NextBlock action={<Link className="ui-btn ui-btn--accent" to={`/books/${pid}/run`}>See the job</Link>}><strong>The AI is working on {plural(busy, 'question')}.</strong><span>You can go on reading and editing the others. A question changes here when the AI is done with it.</span></NextBlock>;
  // The open tab first: the button then stays on what the author looks at.
  const kinds: QuestionKind[] = kind === 'exam' ? ['exam', 'exercise'] : ['exercise', 'exam'];
  const at = QUESTION_NEEDS.flatMap((need) => kinds.map((k) => ({ need, k, n: needCount(counts[k], need) }))).find((x) => x.n > 0);
  if (at) {
    const { need, k, n } = at;
    const inBook = counts[k].garbledInBook;
    const text = need === 'garbled'
      ? `${filterTitle({ need }, k, n)}: their formulas were lost when the PDF was read. ${inBook ? `${inBook === 1 ? 'One of them is' : `${inBook} of them are`} in the book, and the export takes the text as it is.` : 'None of them is in the book, so the export leaves them out.'}`
      : need === 'no-solution' ? `${filterTitle({ need }, k, n)}. A question goes into the book with the solution it has.`
        : need === 'no-topic' ? `${filterTitle({ need }, k, n)}, so no chapter counts them for its topics.`
          : `${filterTitle({ need }, k, n)}. Give them another topic, or leave them as they are.`;
    const button = need === 'garbled' ? `See the ${n} garbled` : need === 'no-solution' ? `See the ${n} without a solution` : need === 'no-topic' ? `See the ${n} without a topic` : `See these ${n}`;
    return <NextBlock action={<button type="button" className="ui-btn ui-btn--accent" onClick={() => onNeed(k, need)}>{n === 1 ? 'See this question' : button}</button>}>{total}<span>{text}</span></NextBlock>;
  }
  if (!counts.exercise.total && !counts.exam.total) return <NextBlock action={<button type="button" className="ui-btn ui-btn--accent" onClick={() => navigate(`/books/${pid}/manuscript`)}>Go to Chapters</button>}><strong>No questions yet.</strong><span>The job that writes a chapter also writes its exercises.</span></NextBlock>;
  return <NextBlock action={<button type="button" className="ui-btn ui-btn--accent" onClick={() => navigate(`/books/${pid}/review`)}>Go to Review</button>}>{total}<span>No question needs a look here. The next step is Review.</span></NextBlock>;
}

/** The next action under a filtered list. `own` is true when the list shows one reason and no other filter narrows it. */
function FilteredNext({ pid, kind, filter, own, total, scope, live, all, onAll, onFirst }: {
  pid: string; kind: QuestionKind; filter: QuestionFilter; own: boolean; total: number; scope: ReadAgainScope | undefined; live: boolean; all: number; onAll: () => void; onFirst?: () => void;
}) {
  const toast = useToast();
  const read = useReadAgain(pid);
  const readers = useReaders(!!scope?.inBook);
  const title = filterTitle(own ? { need: filter.need } : { search: 'x' }, kind, total);
  const showAll = <button type="button" className="ui-btn ui-btn--accent" onClick={onAll}>Show all {all}</button>;
  if (!total) return <NextBlock action={showAll}><strong>{filter.need && own ? `${title}.` : 'No question matches.'}</strong></NextBlock>;
  if ((filter.need === 'garbled' || filter.need === 'no-solution') && scope) {
    const rest = total - scope.questions;
    if (scope.questions) {
      const start = () => read.mutate({ filter }, {
        onSuccess: () => toast(`Reading ${plural(scope.questions, 'question')} again`, { action: { label: 'See the job', to: `/books/${pid}/run` } }),
        onError: (e) => toast(errorText(e), { tone: 'danger' }),
      });
      return (
        <NextBlock action={<button type="button" className="ui-btn ui-btn--accent" disabled={read.isPending} onClick={start}><Icon name="sparkle" />{scope.questions === 1 ? 'Read this one again with AI' : `Read these ${scope.questions} again with AI`}</button>}>
          <strong>{title}.</strong>
          <span>Reading {scope.questions === 1 ? 'it' : rest > 0 ? `${scope.questions} of them` : 'them'} again sends {plural(scope.pages, 'page')}, from {plural(scope.files, 'file')}, and the text read from {scope.pages === 1 ? 'it' : 'them'}, to {readers ?? 'the models in Connections'}.{filter.need === 'no-solution' ? ' The AI writes a solution where the page has none.' : ''} Each question then shows before and after, with Undo.{scope.inBook > 0 && ` For the ${plural(scope.inBook, 'question')} in the book, the AI also checks the solution.`}</span>
          {rest > 0 && <span className="ui-muted">{live ? 'The AI is already on the others, or they can only be corrected by hand.' : `The other ${rest === 1 ? 'one' : rest} can only be corrected by hand: ${filter.need === 'garbled' ? 'you edited the text, or only the hint is garbled' : 'you edited the text, or no page of your files holds it'}.`}</span>}
        </NextBlock>
      );
    }
    if (live) return <NextBlock action={<Link className="ui-btn ui-btn--accent" to={`/books/${pid}/run`}>See the job</Link>}><strong>{title}.</strong><span>The AI is working on them. Each one leaves this list when its text is right.</span></NextBlock>;
  }
  const how = !own ? null : filter.need === 'garbled' ? 'These can only be corrected by hand: you edited the text, or only the hint is garbled.' : filter.need === 'no-solution' ? 'Open one and write its solution.' : filter.need === 'no-topic' ? 'Open one and press Change topic to give it a place in the book.' : filter.need === 'removed-topic' ? 'No section treats their topic any more. Open one and press Change topic, or leave them out of the book.' : null;
  if (how && onFirst) return <NextBlock action={<button type="button" className="ui-btn ui-btn--accent" onClick={onFirst}>Open the first one</button>}><strong>{title}.</strong><span>{how}</span></NextBlock>;
  return <NextBlock action={showAll}><strong>{title}.</strong><span>The other questions of the book are hidden by the filters.</span></NextBlock>;
}
