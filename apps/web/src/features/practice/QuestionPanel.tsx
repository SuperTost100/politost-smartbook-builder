import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useBlocker } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import type { AiChange, Difficulty, Question, QuestionChapter, QuestionDetail, QuestionOrigin, QuestionPart } from '@smartbuilder/domain';
import { api, apiUrl, errorText, isConflict } from '../../lib/api';
import { useTopics } from '../../lib/queries';
import { plural, timeAgo } from '../../lib/format';
import { useFocusWhenLost, useLatest, useUnsavedWarning } from '../../lib/hooks';
import { Icon } from '../../components/Icon';
import { MathText } from '../../components/MathText';
import { AiWorking, ChangedByAi, InQueue, NextBlock } from '../../components/Path';
import { ConfirmDialog } from '../../components/Dialog';
import { LivePreview, SourceEditor } from '../../components/SourceEditor';
import { useToast } from '../../components/Toast';
import { DifficultyTag } from '../../reader/DifficultyTag';
import { useModelLabel, useRouteLabel } from '../sources/data';
import { LoadError } from '../manuscript/LoadError';
import { useQuestionChanges, useReadAgain, useReaders, useRefreshQuestions } from './data';
import { keepTyped, ORIGINS, PART_LABEL, STATUS_LABEL, STATUS_TONE } from './model';

const DIFFS: Difficulty[] = ['facile', 'medio', 'difficile'];
const TEXTS: QuestionPart[] = ['statement', 'hint', 'solution'];
const CHECK_LABEL: Record<Question['checks'][number]['method'], string> = { 'independent-solve': 'Solved again without looking at the solution', independent: 'Solved again', source: 'Compared with its file', numeric: 'Numbers computed again', consistency: 'Data of the problem', symbolic: 'Algebra', lint: 'Text' };
const DOING = { read: 'reading this question again', check: 'checking this question', fix: 'fixing this question' };

type Draft = Pick<Question, 'statement' | 'hint' | 'solution' | 'difficulty' | 'origin' | 'topicIds' | 'chapterId'>;
const draftOf = (q: Question): Draft => ({ statement: q.statement, hint: q.hint, solution: q.solution, difficulty: q.difficulty, origin: q.origin, topicIds: q.topicIds, chapterId: q.chapterId });
const differ = (a: Draft, b: Draft) => (Object.keys(a) as (keyof Draft)[]).filter((k) => String(a[k]) !== String(b[k]));
const same = (a: Draft, b: Draft) => !differ(a, b).length;

/** One question beside the list, or as a screen of its own on a phone, and the next action under it. */
export function QuestionPanel({ pid, id, detail, error, chapters, within, phone, onOpen, onBack, onDirty }: {
  pid: string; id: string; detail: QuestionDetail | undefined; error: unknown; chapters: QuestionChapter[]; /** The name of the filter the list shows, or null for the questions of one topic. */ within: string | null; phone: boolean; onOpen: (id: string) => void; onBack: () => void; /** Told whether the open question has text that is not saved. */ onDirty: (yes: boolean) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Opening a question replaces the list it was opened from, so focus goes to its heading. "Next" keeps focus on its button, and the page shows the question from its top.
  useEffect(() => {
    const at = document.activeElement;
    if (!at || at === document.body) heading.current?.focus({ preventScroll: true });
    if ((root.current?.getBoundingClientRect().top ?? 0) < 0 || phone) root.current?.scrollIntoView({ block: 'start' });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // While the next question loads, the head keeps the buttons it had, so the one just pressed does not lose focus.
  const last = useRef(detail);
  if (detail) last.current = detail;
  const at = detail?.at;
  const nav = (to: string | null | undefined, label: ReactNode, name: string) => (
    <button type="button" className="ui-btn ui-btn--sm" aria-label={name} aria-disabled={!to || undefined} onClick={() => { if (to) onOpen(to); }}>{label}</button>
  );
  const [ownsFilled, setOwnsFilled] = useState(false);
  const place = within ? `in "${within}"` : 'on this topic';
  return (
    <div className="pr-open__main">
      <section ref={root} className="ui-card pr-panel" aria-label="Question">
        <header className="pr-panel__head">
          {phone && <button type="button" className="ui-btn ui-btn--sm" onClick={onBack}><Icon name="chevron-right" size={16} className="pr-flip" />Back to the list</button>}
          <h2 ref={heading} tabIndex={-1} className="ui-panel-title">{detail ? titleOf(detail) : 'Question'}</h2>
          {at && at.index !== null && <span className="ui-muted pr-panel__at">{at.index + 1} of {at.total} {place}</span>}
          <div className="pr-panel__nav">
            {nav(at?.previous, 'Previous', 'Previous question')}
            {nav(at?.next, 'Next', 'Next question')}
            {!phone && <button type="button" className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--sm" aria-label="Close the question" onClick={onBack}><Icon name="x" /></button>}
          </div>
        </header>
        {error && !detail ? <LoadError error={error} />
          : detail ? <Body key={id} pid={pid} d={detail} chapters={chapters} onFilled={setOwnsFilled} onDirty={onDirty} onDeleted={() => (detail.at.next ? onOpen(detail.at.next) : onBack())} />
            : <div className="ui-skeleton pr-panel__wait" aria-label="Loading the question" />}
      </section>
      {detail && (
        <NextBlock action={at?.next
          ? <button type="button" className={`ui-btn${ownsFilled ? '' : ' ui-btn--accent'}`} onClick={() => onOpen(at.next!)}>Next question</button>
          : <button type="button" className={`ui-btn${ownsFilled ? '' : ' ui-btn--accent'}`} onClick={onBack}>Back to the list</button>}>
          <strong>{at?.index == null ? `This question is no longer ${place}.` : `Question ${at.index + 1} of ${at.total} ${place}.`}</strong>
          <span>{detail.inBook ? `It is in the book as ${detail.bookId}.` : 'It is not in the book.'}{at?.next ? '' : ' It is the last one of the list.'}</span>
        </NextBlock>
      )}
    </div>
  );
}

const titleOf = (d: QuestionDetail) => (d.bookId ? `Question ${d.bookId}` : d.question.number ? `Question ${/^\d/.test(d.question.number) ? 'no. ' : ''}${d.question.number}` : d.question.kind === 'exam' ? 'Exam question' : 'Exercise');

/** The question itself. Mounted once per question, so a draft never crosses over to another one. */
function Body({ pid, d, chapters, onFilled, onDirty, onDeleted }: { pid: string; d: QuestionDetail; chapters: QuestionChapter[]; /** Whether this part shows the one filled button of the screen. */ onFilled: (yes: boolean) => void; onDirty: (yes: boolean) => void; onDeleted: () => void }) {
  const q = d.question;
  const toast = useToast();
  const refresh = useRefreshQuestions(pid);
  const topics = useTopics(pid).data ?? [];
  const readers = useReaders(d.inBook);
  const checker = useRouteLabel('checker').primary;
  const changes = useQuestionChanges(pid, q.id).data?.items ?? [];
  const failed = (e: unknown) => toast(errorText(e), { tone: 'danger' });

  // `base` is the question the draft started from. A newer one replaces it while nothing is typed, or when only its checks moved on.
  const [base, setBase] = useState(q);
  const [draft, setDraft] = useState(draftOf(q));
  /** The question as it was saved somewhere else while this one had typed text, until the author chooses. */
  const [other, setOther] = useState<Question | null>(null);
  /** The version the author did not keep. It stays until they leave the question. */
  const [aside, setAside] = useState<Draft | null>(null);
  const dirty = !same(draft, draftOf(base));
  const take = (next: Question) => { setBase(next); setDraft(draftOf(next)); setOther(null); };
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  useUnsavedWarning(dirty);

  const [part, setPart] = useState<QuestionPart>(d.garbled[0] ?? 'statement');
  const [placing, setPlacing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const patch = useMutation({
    // `over` is the other version the author saw and chose to save over. A newer one than that is refused again.
    mutationFn: ({ fields, over }: { fields: Partial<Question>; done: string; over?: Question }) => api('PATCH /api/questions/:qid', { params: { qid: q.id }, body: { ...fields, rev: (over ?? base).rev } }),
    onMutate: () => draft,
    // The author can go on typing while the save is on its way: that stays in the draft, on top of the saved question.
    onSuccess: (next, { done, over }, sent) => { setBase(next); setDraft((x) => keepTyped(x, sent, draftOf(next))); setOther(null); if (over) { setAside(draftOf(over)); setAsks((n) => n + 1); } refresh(); toast(done); },
    onError: async (e, { over }) => {
      if (!isConflict(e)) { failed(e); return; }
      try {
        const clash = arrive((await api('GET /api/questions/:qid', { params: { qid: q.id } })).question);
        refresh();
        if (!clash) failed(e);
        else { setAsks((n) => n + 1); if (over) toast('The question was changed somewhere else once more, so your version was not saved. The notice shows the newest one.', { tone: 'danger' }); }
      } catch (x) { failed(x); }
    },
  });
  const now = useLatest({ base, draft });
  /** A newer version than the draft started from. Returns whether the author has to choose between it and what they typed. */
  const arrive = (next: Question): boolean => {
    const { base, draft } = now.current;
    if (next.rev <= base.rev) return false;
    const theirs = draftOf(next);
    if (same(draft, draftOf(base)) || same(draft, theirs)) { take(next); return false; }
    if (same(theirs, draftOf(base))) { setBase(next); setOther((o) => (o && o.rev > next.rev ? o : null)); return false; }
    setOther((o) => (o && o.rev >= next.rev ? o : next));
    return true;
  };
  // A question fetched while a save is on its way can be that save itself, so it waits for the answer.
  useEffect(() => {
    if (!patch.isPending) arrive(q);
  }, [q, patch.isPending]); // eslint-disable-line react-hooks/exhaustive-deps
  // Save while there are two versions brings the choice into view, and so does a save that is refused for it. After the choice, the version not kept is shown there.
  const [asks, setAsks] = useState(0);
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => { if (asks) { notice.current?.scrollIntoView({ block: 'start' }); notice.current?.focus({ preventScroll: true }); } }, [asks]);
  const save = () => {
    if (!dirty || patch.isPending) return;
    if (other) setAsks((n) => n + 1); else patch.mutate({ fields: draft, done: 'Question saved' });
  };
  const loadOther = () => { if (!other) return; if (dirty) { setAside(draft); setAsks((n) => n + 1); } take(other); };
  const check = useMutation({
    mutationFn: () => api('POST /api/questions/:qid/verify', { params: { qid: q.id } }),
    onSuccess: () => { refresh(); toast('Checking the question', { action: { label: 'See the job', to: `/books/${pid}/run` } }); }, onError: failed,
  });
  const read = useReadAgain(pid);
  const readAgain = () => read.mutate({ questionIds: [q.id] }, { onError: failed });
  const remove = useMutation({
    mutationFn: () => api('DELETE /api/questions/:qid', { params: { qid: q.id } }),
    onSuccess: () => { setDeleting(false); leaving.current = true; toast('Question deleted'); refresh(); onDeleted(); }, onError: failed,
  });

  // Unsaved text holds back a move to another question, to the list or to another screen until the author answers.
  const leaving = useRef(false);
  const blocker = useBlocker(({ currentLocation: a, nextLocation: b }) => dirty && !leaving.current && (a.pathname !== b.pathname || new URLSearchParams(a.search).get('q') !== new URLSearchParams(b.search).get('q')));

  // The AI is writing this text: what the author typed meanwhile would be lost or would stop the job, so it can only be read.
  const locked = !!d.busy && d.busy.doing !== 'check';
  const canRead = d.readAgain.possible && !d.busy;
  const badText = d.garbled.some((p) => p !== 'hint');
  const offerRead = canRead && !dirty && (badText || !q.solution.trim());
  useEffect(() => { onFilled(offerRead); return () => onFilled(false); }, [offerRead]); // eslint-disable-line react-hooks/exhaustive-deps

  const readButton = (filled: boolean) => <button type="button" className={`ui-btn${filled ? ' ui-btn--accent' : ''}`} aria-disabled={read.isPending || dirty || undefined} title={dirty ? 'Save first' : undefined} onClick={() => { if (!read.isPending && !dirty) readAgain(); }}><Icon name="sparkle" />Read again with AI</button>;
  const readSends = `Sends ${plural(d.readAgain.pages, 'page')} of ${d.source?.filename ?? 'the file'}, and the text read from ${d.readAgain.pages === 1 ? 'it' : 'them'}, to ${readers ?? 'the models in Connections'}.`;
  const parts = TEXTS.filter((p) => p !== 'hint' || q.kind === 'exercise' || draft.hint);
  // Only while the text can be saved as it is: these write one field of the stored question, next to no unsaved one.
  const act = (label: string, run: () => void, icon?: ReactNode, why = dirty ? 'Save first' : undefined) => <button type="button" className="ui-btn" aria-disabled={!!why || patch.isPending || locked || undefined} title={why} onClick={() => { if (!why && !patch.isPending && !locked) run(); }}>{icon}{label}</button>;
  // The service refuses both while there is no statement.
  const empty = !draft.statement.trim();
  const noStatement = dirty ? 'Save first' : empty ? 'Write the statement first' : undefined;
  // Focus goes back to the text when the button that saved or placed the question goes away with the save.
  const firstTab = useRef<HTMLButtonElement>(null);
  useFocusWhenLost(firstTab, base.rev);

  return (
    <>
      <div className="pr-tags">
        <span className={`ui-badge${STATUS_TONE[q.status]}`}>{STATUS_LABEL[q.status]}</span>
        <span className="ui-badge">{q.origin}</span>
        <DifficultyTag level={q.difficulty} />
        {d.source && <span className="ui-muted ui-wrap">{[q.examGroup, q.number && d.bookId && `question ${q.number}`].filter(Boolean).join(', ') || d.source.filename}</span>}
      </div>

      {other && (
        <div ref={notice} tabIndex={-1} className="ui-banner ui-banner--warning pr-versions" role="group" aria-label="Two versions of this question"><div className="ui-banner__body">
          <div className="ui-banner__body" role="alert"><span className="ui-banner__title">This question was changed somewhere else</span><span>Your text is still in the editor and is not saved. Load the other version, or save yours over it.</span></div>
          <div className="ui-banner__actions">
            <button type="button" className="ui-btn ui-btn--sm" disabled={patch.isPending} onClick={loadOther}>Load the other version</button>
            <button type="button" className="ui-btn ui-btn--sm" disabled={patch.isPending} onClick={() => patch.mutate({ fields: draft, done: 'Question saved', over: other })}>Save my version over it</button>
          </div>
          <Version name="the other version" v={draftOf(other)} than={draft} chapters={chapters} topics={topics} />
        </div></div>
      )}
      {aside && !other && !same(aside, draft) && (
        <div ref={notice} tabIndex={-1} className="ui-banner ui-banner--info pr-versions" role="group" aria-label="The version you did not keep"><div className="ui-banner__body"><span className="ui-banner__title">The version you did not keep</span>
          <span>It stays here until you leave this question.</span>
          <div className="ui-banner__actions"><button type="button" className="ui-btn ui-btn--sm" disabled={patch.isPending || locked} onClick={() => { setDraft(aside); setAside(draft); }}>Put it back in the editor</button></div>
          <Version name="the version you did not keep" v={aside} than={draft} chapters={chapters} topics={topics} />
        </div></div>
      )}
      {d.busy && (
        <div className="ui-banner ui-banner--info" role="status"><div className="ui-banner__body"><span className="pr-tags">{d.busy.state === 'now' ? <AiWorking /> : <InQueue />}<span>{d.busy.state === 'now' ? `The AI is ${DOING[d.busy.doing]}.` : `This question is still ${{ read: 'to be read again', check: 'to be checked', fix: 'to be fixed' }[d.busy.doing]}.`}{locked ? ' The text can be edited again after that.' : ''}</span></span>
          <div className="ui-banner__actions"><Link className="ui-btn ui-btn--sm" to={`/books/${pid}/run/${d.busy.runId}`}>See the job</Link></div></div></div>
      )}
      {changes.length > 0 && !d.busy && <Changes pid={pid} items={changes} locked={dirty} />}
      {!d.busy && d.garbled.length > 0 && (
        <div className="ui-banner ui-banner--warning"><div className="ui-banner__body">
          <span className="ui-banner__title">{badText ? 'The text looks garbled' : 'The hint looks garbled'}</span>
          <span>{badText ? `The formulas lost their layout when the PDF was read, so the reader would show the ${d.garbled.map((p) => PART_LABEL[p].toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' and $1')} below as ${d.garbled.length > 1 ? 'they are' : 'it is'}.` : 'Reading the page again does not correct a hint, because the files print the hints on other pages. Correct it below, or empty it.'}
            {badText && d.garbled.includes('hint') && ' The hint is not read again: correct it by hand, or empty it.'}</span>
          {badText && (offerRead ? <div className="pr-send">{readButton(true)}<span>{readSends}</span></div> : !dirty && d.readAgain.why && <span>{WHY_NOT[d.readAgain.why]}</span>)}
        </div></div>
      )}
      {!d.busy && !badText && !q.solution.trim() && (
        <div className="ui-banner ui-banner--warning"><div className="ui-banner__body"><span className="ui-banner__title">This question has no solution</span>
          {offerRead ? <><span>The AI can look for it on the page, and writes one if the page has none.</span><div className="pr-send">{readButton(true)}<span>{readSends}</span></div></> : <span>Write it below.</span>}</div></div>
      )}
      {!d.busy && d.lastReading && <p className="ui-muted" role="status">{LAST[d.lastReading.outcome]} ({timeAgo(d.lastReading.at)}). {d.lastReading.message}</p>}

      <div className={`pr-work${d.source?.pages.length ? ' has-page' : ''}`}>
        {!!d.source?.pages.length && (
          <section className="pr-page-image" aria-label="In the file">
            <h3 className="ui-meta">In the file</h3>
            <div className="pr-page-image__scroll" tabIndex={0} role="group" aria-label={`Pages of ${d.source.filename}`}>
              {d.source.pages.map((p) => <PageImage key={p.idx} rid={d.source!.resourceId} idx={p.idx} name={`${d.source!.filename}, page ${p.label || p.idx + 1}`} />)}
            </div>
          </section>
        )}
        <section className="pr-text" aria-label="Text">
          <h3 className="ui-meta">Text</h3>
          <div className="ui-tabs" role="tablist" aria-label="Part of the question">
            {parts.map((p, i) => <button key={p} ref={i === 0 ? firstTab : undefined} type="button" role="tab" className="ui-tab" aria-selected={part === p} onClick={() => setPart(p)}>{PART_LABEL[p]}{draft[p].trim() ? '' : ' (empty)'}</button>)}
          </div>
          {!locked && <SourceEditor key={part} value={draft[part]} onChange={(v) => setDraft((x) => ({ ...x, [part]: v }))} onSave={save} label={`Source of the ${part}`} minRows={5} />}
          <LivePreview source={draft[part]} label={`${PART_LABEL[part]} as the reader shows it`} />
        </section>
      </div>

      {placing && !locked && <Placement draft={draft} set={(x) => setDraft((y) => ({ ...y, ...x }))} chapters={chapters} topics={topics} noStatement={empty && !q.chapterId} />}
      {!d.inBook && <p className="ui-muted">{q.chapterId ? 'Not in the book yet: its chapter has no text, or its statement is empty.' : 'Not in the book: it has no chapter. The AI may still see it as an example when it writes exercises.'}</p>}

      <div className="pr-actions">
        {/* aria-disabled, not disabled: a save leaves nothing to save, and the button pressed keeps keyboard focus. */}
        {dirty && <button type="button" className="ui-btn" aria-disabled={patch.isPending || undefined} onClick={save}><Icon name="check" />Save</button>}
        {dirty && <button type="button" className="ui-btn ui-btn--ghost" aria-disabled={patch.isPending || undefined} onClick={() => { if (patch.isPending) return; if (other) loadOther(); else setDraft(draftOf(base)); }}>Discard my changes</button>}
        {q.status !== 'verified' && act('Mark as verified', () => patch.mutate({ fields: { status: 'verified' }, done: 'Marked as verified' }), undefined, noStatement)}
        <button type="button" className="ui-btn" aria-expanded={placing} aria-disabled={locked || undefined} onClick={() => { if (!locked) setPlacing(!placing); }}>Change topic</button>
        {q.chapterId ? act('Take out of the book', () => patch.mutate({ fields: { chapterId: null }, done: 'Taken out of the book' })) : !placing && act('Put in the book', () => setPlacing(true), undefined, noStatement)}
        {!d.busy && act('Check with AI', () => { if (!check.isPending) check.mutate(); })}
        {canRead && !offerRead && readButton(false)}
        <button type="button" className="ui-btn ui-btn--ghost ui-btn--danger pr-actions__end" onClick={() => setDeleting(true)}><Icon name="trash" />Delete</button>
      </div>
      {other && <p className="ui-muted pr-small">Not saved. Choose which version to keep in the notice above.</p>}
      {empty && !locked && <p className="ui-muted pr-small">The statement is empty. Write it and save it before you mark this question as verified or put it in the book.</p>}
      {!d.busy && <p className="ui-muted pr-small">Check with AI sends the question to {checker ?? 'the model in Connections'}, which solves it again and compares the results.{canRead && !offerRead ? ` Read again with AI: ${readSends[0]!.toLowerCase()}${readSends.slice(1)}` : ''}</p>}

      <Checks q={q} pid={pid} />

      <ConfirmDialog open={deleting} title="Delete question" message="This question is removed from the book and cannot be restored." confirmLabel="Delete question" danger busy={remove.isPending} onClose={() => setDeleting(false)} onConfirm={() => remove.mutate()} />
      <ConfirmDialog open={blocker.state === 'blocked'} title="Leave without saving?" message="You changed this question and did not save it." confirmLabel="Leave without saving" cancelLabel="Go on editing" danger onClose={() => blocker.reset?.()} onConfirm={() => blocker.proceed?.()} />
    </>
  );
}

const WHY_NOT = {
  edited: 'You or an agent edited this question, so the AI does not read it again. Correct the text below.',
  'no-page': 'No page of your files holds this question. Correct the text below.',
  'left-out': 'Its file is left out of the book in Sources, so its page cannot be read. Correct the text below.',
};
const LAST = {
  unreadable: 'The AI could not read this question on its page, so the text stayed as it was',
  failed: 'The last reading failed, and the text stayed as it was',
  unchanged: 'The AI read the page again and found the same text',
  edited: 'You edited the question while the AI was reading it, so your text stayed. What the AI read is in Review',
};

function PageImage({ rid, idx, name }: { rid: string; idx: number; name: string }) {
  const [failed, setFailed] = useState(false);
  const url = apiUrl('GET /api/resources/:rid/pages/:idx/image', { params: { rid, idx } });
  return (
    <figure>
      {failed ? <p className="ui-muted">This page could not be shown.</p> : <a href={url} target="_blank" rel="noreferrer" title="Open the page in a new tab"><img src={url} alt={name} loading="lazy" onError={() => setFailed(true)} /></a>}
      <figcaption className="ui-muted ui-wrap">{name}</figcaption>
    </figure>
  );
}

/** Before and after of what the AI wrote, with Undo and Keep. The change is already in the question. */
function Changes({ pid, items, locked }: { pid: string; items: AiChange[]; locked: boolean }) {
  const toast = useToast();
  const refresh = useRefreshQuestions(pid);
  const model = useModelLabel(items[0]!.model);
  const decide = useMutation({
    mutationFn: (action: 'undo' | 'keep') => api('POST /api/projects/:id/changes/decide', { params: { id: pid }, body: { action, ids: items.map((c) => c.id) } }),
    onSuccess: (r, action) => { refresh(); if (r.refused.length) toast([...new Set(r.refused.map((x) => x.reason))].join(' '), { tone: 'danger' }); else toast(action === 'undo' ? 'The text is back as it was' : 'Change kept'); },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });
  const button = (action: 'undo' | 'keep', label: string) => <button type="button" className="ui-btn ui-btn--sm" aria-disabled={decide.isPending || locked || undefined} title={locked ? 'Save first' : undefined} onClick={() => { if (!decide.isPending && !locked) decide.mutate(action); }}>{label}</button>;
  const order = [...items].sort((a, b) => TEXTS.indexOf(a.field ?? 'statement') - TEXTS.indexOf(b.field ?? 'statement'));
  return (
    <section className="pr-change" aria-label="Changed by AI">
      <div className="pr-tags"><ChangedByAi /><span className="ui-muted">{[timeAgo(items[0]!.createdAt), model, items[0]!.reason === 'read-again' ? 'read again from its page' : items[0]!.reason === 'fix' ? 'fix for a finding' : items[0]!.reason === 'agent' ? 'edit by an agent' : 'rewritten'].filter(Boolean).join(', ')}</span></div>
      {order.map((c) => (
        <div key={c.id} className="pr-change__pair">
          <LivePreview source={c.before} label={`${PART_LABEL[c.field ?? 'statement']} before`} />
          <LivePreview source={c.after} label={`${PART_LABEL[c.field ?? 'statement']} after`} />
        </div>
      ))}
      <div className="pr-send">{button('undo', 'Undo')}{button('keep', 'Keep')}<span className="ui-muted">The change is already in the question. Keep only takes this mark away.</span></div>
    </section>
  );
}

/** What a version has different from the text in the editor. */
function Version({ name, v, than, chapters, topics }: { name: string; v: Draft; than: Draft; chapters: QuestionChapter[]; topics: { id: string; name: string }[] }) {
  const parts = differ(v, than);
  const chapter = chapters.find((c) => c.chapterId === v.chapterId);
  const rest = [
    parts.includes('chapterId') && `chapter: ${chapter ? `${chapter.number}. ${chapter.title}` : 'none'}`,
    parts.includes('difficulty') && `difficulty: ${v.difficulty}`,
    parts.includes('origin') && `origin: ${v.origin}`,
    parts.includes('topicIds') && `topics: ${topics.filter((t) => v.topicIds.includes(t.id)).map((t) => t.name).join(', ') || 'none'}`,
  ].filter(Boolean).join('; ');
  return (
    <>
      {TEXTS.filter((p) => parts.includes(p)).map((p) => <LivePreview key={p} source={v[p]} label={`${PART_LABEL[p]} in ${name}`} />)}
      {rest && <span>In {name}, {rest}.</span>}
    </>
  );
}

function Placement({ draft, set, chapters, topics, noStatement }: { draft: Draft; set: (d: Partial<Draft>) => void; chapters: QuestionChapter[]; topics: { id: string; name: string }[]; /** A question outside the book cannot go in while its statement is empty. */ noStatement: boolean }) {
  const known = new Set(topics.map((t) => t.id));
  return (
    <section className="pr-placement" aria-label="Topic and chapter">
      <div className="pr-meta">
        <label className="ui-field"><span className="ui-field__label">Chapter</span>
          <select className="ui-select ui-select--sm" value={draft.chapterId ?? ''} disabled={noStatement && !draft.chapterId} onChange={(e) => set({ chapterId: e.target.value || null })}>
            <option value="">None, not in the book</option>{chapters.map((c) => <option key={c.chapterId} value={c.chapterId}>{c.number}. {c.title}</option>)}</select></label>
        <label className="ui-field"><span className="ui-field__label">Difficulty</span>
          <select className="ui-select ui-select--sm" value={draft.difficulty} onChange={(e) => set({ difficulty: e.target.value as Difficulty })}>{DIFFS.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
        <label className="ui-field"><span className="ui-field__label">Origin</span>
          <select className="ui-select ui-select--sm" value={draft.origin} onChange={(e) => set({ origin: e.target.value as QuestionOrigin })}>{ORIGINS.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
      </div>
      <fieldset className="pr-topiclist"><legend className="ui-field__label">Topics</legend>
        {topics.map((t) => (
          // An id of a topic that Map topics replaced since names nothing: the first choice drops it.
          <label key={t.id} className="ui-check"><input type="checkbox" checked={draft.topicIds.includes(t.id)} onChange={(e) => set({ topicIds: [...draft.topicIds.filter((x) => known.has(x) && x !== t.id), ...(e.target.checked ? [t.id] : [])] })} /><span className="ui-wrap">{t.name}</span></label>
        ))}
        {topics.length === 0 && <span className="ui-muted">No topics yet.</span>}
      </fieldset>
    </section>
  );
}

function Checks({ q, pid }: { q: Question; pid: string }) {
  return (
    <section aria-label="Checks" className="pr-checks">
      <h3 className="ui-meta">Checks</h3>
      {q.checks.length === 0 ? <p className="ui-muted">No check has run on this text.</p> : <ul className="pr-checks__list">{q.checks.map((c, i) => <Check key={i} c={c} />)}</ul>}
      {q.status === 'issue' && <p><Link to={`/books/${pid}/review`}>See its finding in Review</Link></p>}
    </section>
  );
}

function Check({ c }: { c: Question['checks'][number] }) {
  const model = useModelLabel(c.model);
  const imported = c.method === 'lint' && c.detail === 'imported';
  return (
    <li className={`pr-check${c.ok ? ' is-ok' : ' is-bad'}`}>
      <Icon name={c.ok ? 'check' : 'x'} size={14} />
      <span><strong>{imported ? 'Read from the page of its file' : `${CHECK_LABEL[c.method]}: ${c.ok ? 'passed' : 'failed'}`}</strong>{model && <span className="ui-muted">, by {model}</span>}{!imported && <><br /><MathText className="ui-muted ui-wrap" text={c.detail} /></>}</span>
    </li>
  );
}
