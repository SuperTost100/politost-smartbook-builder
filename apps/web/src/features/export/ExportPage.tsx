import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { plainMessage, type ExportOverview, type IssueSeverity, type ProjectSummary } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { qk, useOutline, useProject } from '../../lib/queries';
import { plural } from '../../lib/format';
import { beingFixed, heldWords } from '../../lib/stage';
import { useBookId, useDocumentTitle } from '../../lib/hooks';
import { revealClear } from '../../lib/reveal';
import { Fold, NextBlock, StepHead } from '../../components/Path';
import { MathText } from '../../components/MathText';
import { useToast } from '../../components/Toast';
import { ChangedSince, PAGE, showMore } from './ChangedSince';
import { EarlierExports, ExportedFile, downloadUrl } from './ExportFiles';
import { PackageCheck, usePackageCheck } from './PackageCheck';
import { day } from './dates';
import './export.css';

const SEVERITY: Record<IssueSeverity, string> = { blocker: 'must fix', major: 'major', minor: 'minor' };

export default function ExportPage() {
  useDocumentTitle('Export');
  const pid = useBookId();
  const qc = useQueryClient();
  const toast = useToast();
  const project = useProject(pid).data;
  // Under the book's key, so every event that changes its counts reads this again.
  const overviewQ = useQuery({ queryKey: [...qk.project(pid), 'export-overview'], queryFn: () => api('GET /api/projects/:id/export-overview', { params: { id: pid } }) });
  const overview = overviewQ.data;
  // The export just made here, shown with its file and brought into view.
  const [made, setMade] = useState<string | null>(null);
  const fixing = project?.activeRun?.kind === 'regenerate' && !['completed', 'failed', 'cancelled'].includes(project.activeRun.status);
  const check = usePackageCheck(pid, !!overview?.sections, fixing);
  const fileRef = useRef<HTMLDivElement>(null);

  const exportBook = useMutation({
    mutationFn: (approved: boolean) => api('POST /api/projects/:id/exports', { params: { id: pid }, body: { approved } }),
    onSuccess: async (row, approved) => {
      check.setReport(row.report);
      await Promise.all([qc.invalidateQueries({ queryKey: qk.exports(pid) }), qc.invalidateQueries({ queryKey: qk.project(pid) })]);
      setMade(row.id);
      toast(`${approved ? 'Book exported' : 'Draft exported'}${row.report.format ? ` in book format ${row.report.format}` : ''}`, { action: { label: 'Download', onClick: () => { window.location.href = downloadUrl(row.id); } } });
    },
    onError: (e) => {
      toast(errorText(e), { tone: 'danger' });
      // A refused export files what the package check found, so the counts changed.
      void qc.invalidateQueries({ queryKey: qk.project(pid) }); void qc.invalidateQueries({ queryKey: qk.issues(pid) });
    },
  });
  // `isPending` is read at the last render, and the second click of a double click can come before the next one, or after a fast export has ended.
  const sending = useRef(false);
  const start = (approved: boolean, clicks = 1) => {
    if (sending.current || clicks > 1) return;
    sending.current = true;
    exportBook.mutate(approved, { onSettled: () => { sending.current = false; } });
  };

  useEffect(() => {
    if (made && fileRef.current) revealClear(fileRef.current);
  }, [made]);

  const head = <StepHead step="export" lede="Make the book file that the reader app opens." />;
  if (!overview) {
    return (
      <div className="ui-page ui-page--narrow">
        {head}
        {overviewQ.error ? <div className="ui-banner ui-banner--danger" role="alert">{errorText(overviewQ.error)}</div> : <div className="ui-skeleton" style={{ height: 180 }} />}
      </div>
    );
  }

  const { findings, latest, lastFinal, changed } = overview;
  const garbled = project?.points?.garbledQuestions ?? 0;
  // Nothing to add to the last final export: every finding answered, nothing changed since, no error known. The file shows at
  // once, and the page calls the book exported or ready only when the check has passed.
  const done = !!lastFinal && latest?.id === lastFinal.id && !changed.length && !findings.unanswered && check.report?.ok !== false;
  const file = latest && (done || made === latest.id) ? latest : null;

  const button = (approved: boolean, label: string, filled = false) => (
    // While an export runs the buttons are aria-disabled, not disabled, so the one pressed keeps keyboard focus.
    <button type="button" className={`ui-btn${filled ? ' ui-btn--accent' : ''}`} onClick={(e) => start(approved, e.detail)} aria-disabled={exportBook.isPending || undefined}>
      {exportBook.isPending && exportBook.variables === approved ? <><span className="ui-spinner" />Exporting…</> : label}
    </button>
  );
  const draftButton = button(false, 'Export a draft');

  return (
    <div className="ui-page ui-page--narrow ex2-page">
      {head}
      {file && <div ref={fileRef}><ExportedFile pid={pid} file={file} onExportAgain={done && check.passed ? () => start(true) : undefined} /></div>}
      {findings.unanswered > 0 && <Waiting pid={pid} total={findings.unanswered} project={project} />}
      {lastFinal && changed.length > 0 && <ChangedSince pid={pid} changes={changed} since={lastFinal.createdAt} />}
      {!done && <Contents overview={overview} />}
      {!done && findings.accepted > 0 && <Accepted pid={pid} count={findings.accepted} />}
      {overview.sections > 0 && <PackageCheck check={check} fixing={fixing} hold={fixing && project?.activeRun ? heldWords(project.activeRun) : ''} />}
      {overview.exports - (file ? 1 : 0) > 0 && <EarlierExports pid={pid} count={overview.exports - (file ? 1 : 0)} skip={file?.id ?? null} />}

      {!overview.sections ? (
        <NextBlock action={<Link className="ui-btn ui-btn--accent" to={`/books/${pid}/manuscript`}>Go to Write</Link>}>
          <p><strong>Nothing is written yet.</strong> There is no book file to make.</p>
        </NextBlock>
      ) : !overview.outlineApproved ? (
        <NextBlock action={<><Link className="ui-btn ui-btn--accent" to={`/books/${pid}/outline`}>Open the outline</Link>{draftButton}</>}>
          <p><strong>The final export needs an approved outline.</strong> Approve it in step 3.</p>
          <p>A draft export is possible now.</p>
        </NextBlock>
      ) : findings.unanswered > 0 ? (
        <NextBlock action={<><Link className="ui-btn ui-btn--accent" to={`/books/${pid}/review`}>Go to Review</Link>{draftButton}</>}>
          <p><strong>The final export waits until every finding has an answer.</strong> {plural(findings.unanswered, 'finding')} {findings.unanswered === 1 ? 'has' : 'have'} none yet.</p>
          <p>A draft export is possible now. It has the findings as they are, and its file name ends in “-draft”.</p>
        </NextBlock>
      ) : check.report?.ok === false ? (
        <NextBlock action={<><button type="button" className="ui-btn ui-btn--accent" onClick={() => { if (!check.check.isPending) check.check.mutate(false); }} aria-disabled={check.check.isPending || undefined}>Check the package again</button>{draftButton}</>}>
          <p><strong>The final export waits: the package check found {plural(check.report.errors.length, 'error')}.</strong> Open “Package check” above to see what failed.</p>
          <p>A draft export is possible now.</p>
        </NextBlock>
      ) : !check.passed ? (
        <NextBlock action={(
          <>
            <button type="button" className="ui-btn ui-btn--accent" onClick={() => { if (!check.check.isPending) check.check.mutate(false); }} aria-disabled={check.check.isPending || undefined}>
              {check.check.isError ? 'Check the package again' : <><span className="ui-spinner" />Checking…</>}
            </button>
            {draftButton}
          </>
        )}>
          {check.check.isError
            ? <p><strong>The package check did not run.</strong> {errorText(check.check.error)}</p>
            : <p><strong>The package check is running.</strong> The final export is possible when it finds no errors.</p>}
          <p>A draft export is possible now.</p>
        </NextBlock>
      ) : done ? (
        <NextBlock action={<><Link className="ui-btn" to="/">Back to the books</Link>{draftButton}</>}>
          <p><strong>The book is exported.</strong> The file has the text as it is now.</p>
          {garbled > 0 && <p>One point is still open in Write: <Link to={`/books/${pid}/practice?need=garbled`}>{plural(garbled, 'question')} {garbled === 1 ? 'looks' : 'look'} garbled</Link>.</p>}
        </NextBlock>
      ) : (
        <NextBlock action={<>{button(true, 'Export the book', true)}{draftButton}</>}>
          <p><strong>The book is ready for the final export.</strong> Every finding has an answer.</p>
          <p>The export makes the book file for the reader from the text as it is now.</p>
        </NextBlock>
      )}
    </div>
  );
}

/** Why the final export waits: the findings without an answer, by kind. They are answered in Review. */
function Waiting({ pid, total, project }: { pid: string; total: number; project: ProjectSummary | undefined }) {
  const groups = project?.points?.groups ?? [];
  const fixing = project?.points?.beingFixed ?? 0;
  const rest = total - fixing - groups.reduce((a, g) => a + g.count, 0);
  const rows: { key: string; to: string; text: ReactNode }[] = [
    ...groups.map((g) => ({ key: g.key, to: `review?kind=${encodeURIComponent(g.key)}`, text: <><strong>{g.count}</strong> {g.label} <span className="ui-muted">({SEVERITY[g.severity]})</span></> })),
    ...(fixing ? [{ key: 'fixing', to: 'run', text: <><strong>{fixing}</strong> {beingFixed(project?.activeRun)}</> }] : []),
    ...(groups.length && rest > 0 ? [{ key: 'rest', to: 'review', text: <><strong>{rest}</strong> more in Review</> }] : []),
  ];
  return (
    <section className="ui-card ex2-card" aria-labelledby="ex2-waits">
      <div className="ex2-card__head ex2-card__head--col">
        <h2 className="ui-panel-title" id="ex2-waits">The final export waits for {plural(total, 'finding')}</h2>
        <p className="ui-muted">Findings are answered in Review. This page only counts them.</p>
      </div>
      {rows.length > 0 && <ul className="ex2-kinds">{rows.map((r) => <li key={r.key}><Link to={`/books/${pid}/${r.to}`}>{r.text}</Link></li>)}</ul>}
    </section>
  );
}

function Contents({ overview: o }: { overview: ExportOverview }) {
  const questions = [o.exercises ? plural(o.exercises, 'exercise') : '', o.examQuestions ? plural(o.examQuestions, 'exam question') : ''].filter(Boolean).join(' and ');
  const f = o.findings;
  return (
    <section className="ui-card ex2-card ex2-contents" aria-labelledby="ex2-contents">
      <h2 className="ui-panel-title" id="ex2-contents">What goes into the book file</h2>
      <dl className="ex2-facts">
        <dt>Chapters</dt><dd>{plural(o.chapters, 'chapter')}, {plural(o.sections, 'section')}</dd>
        <dt>Questions</dt><dd>{questions || 'None'}{!!o.questionsLeftOut && <span className="ui-muted">. {o.questionsLeftOut === 1 ? '1 more question in Write stays out, because it belongs' : `${o.questionsLeftOut} more questions in Write stay out, because they belong`} to no chapter.</span>}</dd>
        <dt>Findings</dt><dd>{f.fixed} fixed, {f.dismissed} dismissed, {f.accepted} accepted as they are{f.unanswered ? `, ${f.unanswered} without an answer` : ''}</dd>
        <dt>Last export</dt><dd>{o.latest ? `${day(o.latest.createdAt).replace(/^./, (x) => x.toUpperCase())}, ${o.latest.approved ? 'final export' : 'draft'}` : 'None yet'}</dd>
      </dl>
    </section>
  );
}

/** The findings the author accepted: they go into the book unchanged, so they can be read once more before the export. */
function Accepted({ pid, count }: { pid: string; count: number }) {
  return (
    <Fold title="Findings accepted as they are" meta={`${count}, ${count === 1 ? 'it goes' : 'they go'} into the book unchanged`} level={2}>
      <AcceptedList pid={pid} />
    </Fold>
  );
}

function AcceptedList({ pid }: { pid: string }) {
  const [shown, setShown] = useState(PAGE);
  const q = useQuery({ queryKey: [...qk.issues(pid), 'accepted'], queryFn: () => api('GET /api/projects/:id/issues', { params: { id: pid }, query: { status: 'accepted' } }) });
  const chapters = useOutline(pid).data?.current?.outline.chapters ?? [];
  const where = (nodeId: string | null, questionId: string | null): string => {
    for (const [i, c] of chapters.entries()) {
      if (c.id === nodeId) return questionId ? `A question of chapter ${i + 1}` : `Introduction of chapter ${i + 1}`;
      const j = c.sections.findIndex((s) => s.id === nodeId);
      if (j >= 0) return `${i + 1}.${j + 1} ${c.sections[j].title}`;
    }
    return questionId ? 'A question' : 'The book';
  };
  if (q.isLoading) return <div className="ui-skeleton" style={{ height: 80 }} />;
  if (q.error) return <div className="ui-banner ui-banner--danger" role="alert">{errorText(q.error)}</div>;
  const rows = q.data ?? [];
  return (
    <>
      <ul className="ex2-accepted">
        {rows.slice(0, shown).map((i) => (
          <li key={i.id}>
            <Link to={`/books/${pid}/review?finding=${i.id}`}>{where(i.nodeId, i.questionId)}</Link>
            <span className="ui-muted"> ({SEVERITY[i.severity]})</span>
            <p className="ui-wrap"><MathText text={plainMessage(i.category, i.message)} /></p>
          </li>
        ))}
      </ul>
      {rows.length > shown && <div><button type="button" className="ui-btn" onClick={() => setShown((n) => n + PAGE)}>{showMore(rows.length - shown)}</button></div>}
    </>
  );
}
