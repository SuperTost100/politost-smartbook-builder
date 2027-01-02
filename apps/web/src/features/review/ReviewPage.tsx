// Step 5: every problem found in the book, the answer to each, what the AI changed, and the checks that read the book.
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { FindingRow, FindingsOverview, FindingTab, JobView } from '@smartbuilder/domain';
import { api, errorText, isNotFound } from '../../lib/api';
import { useContents, useFinding, useFindings, useJob, useProject } from '../../lib/queries';
import { useBookId, useDocumentTitle, useFocusWhenLost, useTabRow } from '../../lib/hooks';
import { AiWorking, Fold, NextBlock, ProgressBar, StepHead, WaitsForYou } from '../../components/Path';
import { useToast } from '../../components/Toast';
import { headline, jobState } from '../run/jobText';
import { useAnswer, type Answer } from './answer';
import { Changes } from './Changes';
import { CheckBook, useCheck } from './CheckBook';
import { FindingDialog } from './FindingDialog';
import { FlatList, Group, inTab, waitTitle, type ListProps } from './Findings';
import { fixCounts, nextAction, severityLine } from './findingText';
import './review.css';

const TABS: [FindingTab, string][] = [['answer', 'To answer'], ['fixing', 'Being fixed'], ['answered', 'Answered'], ['all', 'All']];
const LEDE = 'Every problem found in the book is here. Give each one an answer: fix it, accept it as it is, or dismiss it.';

export default function ReviewPage() {
  useDocumentTitle('Review');
  const pid = useBookId();
  const q = useFindings(pid, true);
  if (q.data) return <Review pid={pid} o={q.data} />;
  return (
    <div className="ui-page ui-page--narrow">
      <StepHead step="review" lede={LEDE} />
      {q.error
        ? <div className="ui-banner ui-banner--danger" role="alert"><div className="ui-banner__body"><span>{errorText(q.error)}</span><div className="ui-banner__actions"><button type="button" className="ui-btn ui-btn--sm" onClick={() => void q.refetch()}>Try again</button></div></div></div>
        : <div className="ui-stack" aria-busy="true" aria-label="Loading the findings"><div className="ui-skeleton" style={{ height: 40, width: 320 }} />{[0, 1, 2].map((i) => <div key={i} className="ui-skeleton" style={{ height: 50 }} />)}</div>}
    </div>
  );
}

function Review({ pid, o }: { pid: string; o: FindingsOverview }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const contents = useContents(pid).data;
  const project = useProject(pid).data;
  const job = useJob(o.fixJob?.runId).data ?? null;
  const check = useCheck(pid);
  const send = useAnswer(pid);
  const [adding, setAdding] = useState(false);

  // ---------- the address ----------
  const openId = params.get('finding');
  const kind = params.get('kind');
  const finding = useFinding(openId);
  const opened = finding.data;
  const asked = TABS.find(([t]) => t === params.get('tab'))?.[0];
  // A link to a finding names no tab: it opens the one the finding is in now.
  const tab: FindingTab = asked ?? 'answer';
  const tabRow = useTabRow(tab, Object.values(o.counts).join());
  const change = (set: Record<string, string | null>) => setParams((was) => {
    const next = new URLSearchParams(was);
    for (const [k, v] of Object.entries(set)) if (v) next.set(k, v); else next.delete(k);
    return next;
  }, { replace: true });

  // Which groups are open. The first one opens by itself, unless a job is going: then what the job does comes first.
  const [groups, setGroups] = useState<Set<string>>(() => new Set(kind ? [kind] : !openId && !o.fixJob && o.groups[0] ? [o.groups[0].key] : []));
  const [reveal, setReveal] = useState<string | null>(openId);
  const toggle = (key: string, on: boolean) => {
    setGroups((was) => { const next = new Set(was); if (on) next.add(key); else next.delete(key); return next; });
    if (!on && (kind === key || opened?.kind === key)) change({ kind: null, finding: null });
  };
  useEffect(() => { if (kind) setGroups((was) => new Set(was).add(kind)); }, [kind]);
  const landed = useRef<string | null>(null);
  useEffect(() => {
    if (!opened || opened.id !== openId || landed.current === openId) return;
    landed.current = openId;
    setGroups((was) => new Set(was).add(opened.kind));
    if (!asked) { const in_ = (['answer', 'fixing', 'answered'] as const).find((t) => inTab(opened, t))!; if (in_ !== 'answer') change({ tab: in_ }); }
  }, [opened?.id, openId]); // eslint-disable-line react-hooks/exhaustive-deps
  // `?kind=` from another screen: the group comes into view.
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => { if (kind && !openId) page.current?.querySelector(`[data-kind="${CSS.escape(kind)}"]`)?.scrollIntoView({ block: 'start' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const open = (id: string | null) => { landed.current = id; change({ finding: id }); };
  const show = (f: { id: string; kind: string }) => {
    landed.current = f.id;
    setGroups((was) => new Set(was).add(f.kind));
    setReveal(f.id);
    change({ finding: f.id, tab: null, kind: null });
  };

  // ---------- answers ----------
  const answer = (a: Answer) => send.mutate(a, { onSuccess: (res) => { if (openId && res.ids.includes(openId) && tab !== 'all') open(null); } });

  /** The finding after the one that is open, in its group, or the first of the next group. */
  const next = useMutation({
    mutationFn: async () => {
      const list = (key: string, limit: number, offset = 0) => api('GET /api/projects/:id/findings/list', { params: { id: pid }, query: { tab: 'answer', kind: key, offset, limit } });
      const at = opened && tab === 'answer' ? o.groups.findIndex((g) => g.key === opened.kind) : -1;
      if (at >= 0) {
        // A group can be longer than one request holds: read on until the open finding and the one after it are here.
        const items: FindingRow[] = [];
        for (;;) {
          const page = await list(opened!.kind, 100, items.length);
          items.push(...page.items);
          const i = items.findIndex((f) => f.id === opened!.id);
          if (i >= 0 && items[i + 1]) return items[i + 1];
          if (page.items.length && items.length < page.total) continue;
          // The open finding is not in the list any more: the group starts over. When it was the last one, the next group follows.
          if (i < 0 && items[0]) return items[0];
          break;
        }
      }
      const group = o.groups[at + 1] ?? o.groups[0];
      return group ? (await list(group.key, 1)).items[0] ?? null : null;
    },
    onSuccess: (f) => { if (f) show(f); else void qc.invalidateQueries({ queryKey: ['findings', pid] }); },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });

  const list: ListProps = {
    pid, fixJob: o.fixJob, numbers: contents?.formulaNumbers, openId, opened: opened?.id === openId ? opened : undefined, onOpen: open,
    reveal, onRevealed: () => setReveal(null), busy: send.isPending, onAnswer: answer,
  };
  // Focus stays in the list when the last finding of a group, and the group with it, is gone.
  const title = useRef<HTMLHeadingElement>(null);
  useFocusWhenLost(title, o.groups.map((g) => g.key).join());

  const hasText = project ? project.counts.drafted > 0 || o.counts.all > 0 : true;
  const step = nextAction(o, job, hasText);
  const act = (a: { do: string; kind?: string }) => {
    if (a.do === 'fix-group') answer({ answer: 'fix', kind: a.kind });
    else if (a.do === 'next-finding') next.mutate();
    else if (a.do === 'check') check.mutate('changed');
    else if (a.do === 'see-job') navigate(`/books/${pid}/run/${o.fixJob?.runId ?? o.job?.id ?? ''}`);
    else navigate(`/books/${pid}/${a.do === 'export' ? 'export' : 'manuscript'}`);
  };
  const working = send.isPending || next.isPending || check.isPending;
  const changes = <Changes pid={pid} runId={o.fixJob?.runId ?? null} contents={contents} />;

  return (
    <div className="ui-page ui-page--narrow rv-page" ref={page}>
      <StepHead step="review" lede={LEDE} />

      <Fold title="The three answers: Fix, Accept as it is, Dismiss" level={2}>
        <dl className="rv-three">
          <div><dt>Fix</dt><dd>The AI changes what the finding is about, and a check follows. The new text goes in the book at once and is marked "Changed by AI", with Undo.</dd></div>
          <div><dt>Accept as it is</dt><dd>The finding is right, and you leave the text as it is.</dd></div>
          <div><dt>Dismiss</dt><dd>The finding is wrong, or it does not matter for this book. The text stays as it is.</dd></div>
        </dl>
        <p>The final export waits until every finding has one of these answers. A draft export is always possible. You can open an answered finding again under "Answered".</p>
      </Fold>

      <div ref={tabRow} className="ui-tabs ui-more" role="tablist" aria-label="Findings">
        {TABS.filter(([t]) => t !== 'fixing' || o.counts.fixing > 0 || tab === 'fixing').map(([t, label]) => (
          <button key={t} type="button" role="tab" className="ui-tab" aria-selected={tab === t} onClick={() => { if (t !== tab) change({ tab: t === 'answer' ? null : t, finding: null, kind: null }); }}>{label} ({o.counts[t]})</button>
        ))}
      </div>

      {openId && isNotFound(finding.error) && <p className="ui-banner ui-banner--info" role="status">The finding of this link is no longer in the book. A later check took it away or found it again as a new one.</p>}
      {o.fixJob && <FixJob pid={pid} runId={o.fixJob.runId} job={job} />}
      {tab === 'answer' && !o.fixJob && changes}

      {tab === 'answer' ? (
        <section className="rv-groups" aria-labelledby="rv-wait">
          <div className="rv-groups__head">
            <h2 id="rv-wait" className="ui-panel-title" ref={title} tabIndex={-1}>{o.counts.answer ? waitTitle(o.counts.answer) : 'No finding waits for your answer.'}</h2>
            {o.counts.answer > 0 && <span className="ui-muted">{severityLine(o.severities)}</span>}
          </div>
          {o.groups.map((g) => <Group key={g.key} group={g} open={groups.has(g.key)} onToggle={(on) => toggle(g.key, on)} {...list} />)}
          {o.answers.proposed > 0 && <p className="ui-muted">{o.answers.proposed === 1 ? 'The fix of 1 finding waits' : `The fixes of ${o.answers.proposed} findings wait`} for Apply or Discard in <Link to={`/books/${pid}/manuscript`}>Write</Link>.</p>}
        </section>
      ) : <FlatList key={tab} tab={tab} total={o.counts[tab]} {...list} />}

      {tab === 'answer' && o.fixJob && changes}
      <CheckBook pid={pid} o={o} hasText={hasText} onAdd={() => setAdding(true)} />

      <NextBlock action={<>
        <button type="button" className="ui-btn ui-btn--accent" disabled={working || (step.main.do === 'fix-group' && o.fixJob?.status === 'cancelling')} onClick={() => act(step.main)}>{step.main.label}</button>
        {step.also && <button type="button" className="ui-btn" disabled={working} onClick={() => act(step.also!)}>{step.also.label}</button>}
      </>}>
        <p><strong>{step.title}</strong> {step.text}</p>
        {step.more && <p>{step.more}</p>}
      </NextBlock>

      <FindingDialog open={adding} onClose={() => setAdding(false)} pid={pid} />
    </div>
  );
}

/** The fix job that is going: how far it is, and the way to its page. */
function FixJob({ pid, runId, job }: { pid: string; runId: string; job: JobView | null }) {
  const state = job && jobState(job.run, job.now.length > 0);
  return (
    <section className="rv-card rv-job" aria-label="The fix job">
      <div className="rv-card__head">
        <div className="ui-row">
          {state?.tone === 'working' || !state ? <AiWorking /> : state.tone === 'warning' ? <WaitsForYou>{state.label}</WaitsForYou> : <span className="ui-badge">{state.label}</span>}
          <h2 className="ui-panel-title">{job?.title ?? 'Fixing findings'}</h2>
        </div>
        <Link className="ui-btn" to={`/books/${pid}/run/${runId}`}>See the job</Link>
      </div>
      {job ? <><ProgressBar done={job.progress.done} total={job.progress.total} label={headline(job.progress, job.run.kind)} /><p>{fixCounts(job)}</p></> : <div className="ui-skeleton" style={{ height: 8 }} />}
      <p className="ui-muted">A finding in the job has no answer buttons, and no Fix button counts it. A new Fix joins this job.</p>
    </section>
  );
}
