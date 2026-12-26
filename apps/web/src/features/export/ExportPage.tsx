import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ExportRow, ReportFile, ValidationReport } from '@smartbuilder/domain';
import { api, apiUrl, errorText } from '../../lib/api';
import { qk, useExports, useIssues, useOutline, useProject } from '../../lib/queries';
import { bytes, dateTime, plural, shortHash } from '../../lib/format';
import { useBookId, useDocumentTitle } from '../../lib/hooks';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { revealClear } from '../../lib/reveal';
import { reportRows } from '../../lib/report';
import './export.css';

function groupBy<T>(items: T[], key: (t: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const i of items) m.set(key(i), [...(m.get(key(i)) ?? []), i]);
  return [...m.entries()];
}

export function ReportView({ report }: { report: ValidationReport }) {
  const rows = reportRows(report);
  const errors = groupBy(rows.errors, (e) => e.file);
  const warnings = groupBy(rows.warnings, (e) => e.file);
  const lint = groupBy(rows.lint, (e) => e.file);
  return (
    <div className="ex2-report">
      <p className={`ex2-verdict ${report.ok ? 'is-ok' : 'is-bad'}`}>
        <Icon name={report.ok ? 'check' : 'alert'} />
        {report.ok ? 'No errors. The package is valid.' : `${plural(report.errors.length, 'error')} to fix before the book is valid.`}
        <span className="ui-muted"> {plural(rows.warnings.length, 'warning')}{rows.lint.length > 0 && `, ${plural(rows.lint.length, 'lint finding')}`}.</span>
      </p>
      {errors.length > 0 && (
        <section aria-label="Errors"><h3 className="ui-meta ex2-h ex2-h--danger">Errors</h3>
          {errors.map(([file, list]) => <FileGroup key={file} file={file} info={report.files?.[file]} rows={list} tone="danger" />)}</section>
      )}
      {warnings.length > 0 && (
        <section aria-label="Warnings"><h3 className="ui-meta ex2-h ex2-h--warning">Warnings</h3>
          {warnings.map(([file, list]) => <FileGroup key={file} file={file} info={report.files?.[file]} rows={list} tone="warning" />)}</section>
      )}
      {lint.length > 0 && (
        <section aria-label="Lint"><h3 className="ui-meta ex2-h">Lint</h3>
          {lint.map(([file, list]) => <FileGroup key={file} file={file} info={report.files?.[file]} rows={list} tone="" />)}</section>
      )}
    </div>
  );
}

function FileGroup({ file, info, rows, tone }: { file: string; info?: ReportFile; rows: { text: string; rule?: string; line?: number }[]; tone: string }) {
  const pid = useBookId();
  const t = info?.target;
  const to = !t ? null : 'nodeId' in t ? `/books/${pid}/manuscript/${t.nodeId}` : `/books/${pid}/practice?tab=${t.kind}&q=${t.questionId}`;
  return (
    <div className="ex2-file">
      {info
        ? <div className="ex2-file__name ui-wrap" title={file}>{to ? <Link to={to}>{info.label}</Link> : info.label}</div>
        : <div className="ui-mono ex2-file__name ui-wrap">{file}</div>}
      <ul className="ex2-rows">
        {rows.map((r, i) => (
          <li key={i} className={`ex2-row ${tone ? `ex2-row--${tone}` : ''}`}>
            {r.rule && <span className="ui-badge ui-badge--mono">{r.rule}</span>}
            <span className="ui-wrap">{r.text}{r.line ? <span className="ui-muted ui-mono"> · line {r.line}</span> : null}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function ExportPage() {
  useDocumentTitle('Export');
  const pid = useBookId();
  const qc = useQueryClient();
  const toast = useToast();
  const project = useProject(pid);
  const exportsQ = useExports(pid);
  const issuesQ = useIssues(pid);
  const outline = useOutline(pid).data;
  const [report, setReport] = useState<ValidationReport | null>(null);
  // The export just made, brought into view between the header and the toasts that announce it.
  const [made, setMade] = useState<string | null>(null);

  // `quiet`: the check that runs when the page opens shows its report without a toast.
  const validate = useMutation({
    mutationFn: (_quiet?: boolean) => api('POST /api/projects/:id/validate', { params: { id: pid } }),
    onSuccess: (r, quiet) => { setReport(r); if (!quiet) toast(r.ok ? 'Validation passed' : 'Validation found errors', { tone: r.ok ? 'default' : 'danger' }); },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });
  const fix = useMutation({
    mutationFn: () => api('POST /api/projects/:id/validate/fix', { params: { id: pid } }),
    onSuccess: (run) => {
      toast('Fixing the validation problems. The report is checked again when the run is done.', { action: { label: 'Open run', to: `/books/${pid}/run?run=${run.id}` } });
      void qc.invalidateQueries({ queryKey: qk.project(pid) }); void qc.invalidateQueries({ queryKey: qk.issues(pid) });
    },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });
  const exportBook = useMutation({
    mutationFn: (approved: boolean) => api('POST /api/projects/:id/exports', { params: { id: pid }, body: { approved } }),
    onSuccess: (row, approved) => {
      void qc.invalidateQueries({ queryKey: qk.exports(pid) }); void qc.invalidateQueries({ queryKey: qk.project(pid) });
      setReport(row.report);
      setMade(row.id);
      toast(`${approved ? 'Book approved and exported' : 'Draft exported'}${row.report.format ? ` in book format ${row.report.format}` : ''}`, { action: { label: 'Download .ptsb', onClick: () => { window.location.href = apiUrl('GET /api/exports/:exportId/download', { params: { exportId: row.id } }); } } });
    },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });

  // Validation is local and takes about a second, so it runs once when the page opens instead of waiting for a click.
  const validatedFor = useRef<string | null>(null);
  const hasDraft = (project.data?.counts.drafted ?? 0) > 0;
  useEffect(() => {
    if (!hasDraft || validatedFor.current === pid) return;
    validatedFor.current = pid;
    validate.mutate(true);
  }, [hasDraft, pid, validate]);

  const blockerIssues = (issuesQ.data ?? []).filter((i) => (i.status === 'open' || i.status === 'proposed') && i.severity === 'blocker').length;
  const drafted = project.data?.counts.drafted ?? 0;
  const draftReason = drafted === 0 ? 'Nothing is drafted yet.' : null;
  // The service refuses an approved export of a book whose outline was never approved. Saving the outline again later keeps the approved one in use.
  const outlineOpen = !!outline?.current && !outline.current.approvedAt && !outline.history.some((h) => h.approvedAt);
  const approveReason = useMemo(() => {
    if (draftReason) return draftReason;
    if (outlineOpen) return 'the outline is not approved yet.';
    if (!report) return validate.isPending ? 'Validating…' : 'Run Validate first.';
    if (!report.ok) return `${plural(report.errors.length, 'validation error')} to fix.`;
    if (blockerIssues > 0) return `${plural(blockerIssues, 'blocker issue')} still unresolved in Review (open, or fixed only by a proposal you have not accepted).`;
    return null;
  }, [report, blockerIssues, draftReason, outlineOpen, validate.isPending]);

  // Findings in files someone wrote (a section, an introduction, a question) can go to the AI fix; generated files cannot.
  const fixable = report ? [...report.errors, ...report.warnings].filter((f) => report.files?.[f.file]?.target).length : 0;
  const fixing = !!project.data?.activeRun && project.data.activeRun.kind === 'regenerate' && !['completed', 'failed', 'cancelled'].includes(project.data.activeRun.status);

  // The report on screen describes the text as it was before the fix. When the fix run ends it is checked again, so an error that is gone no longer offers a second fix.
  const wasFixing = useRef(false);
  useEffect(() => {
    if (wasFixing.current && !fixing) validate.mutate(true);
    wasFixing.current = fixing;
  }, [fixing, validate]);

  const rows = [...(exportsQ.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <div className="ui-page">
      <div className="ui-page__head">
        <div>
          <h1 className="ui-screen-title">Export</h1>
          <p className="ui-lede">Check the package, then export a draft to try in the reader or approve the finished book.</p>
        </div>
      </div>

      <section className="ui-card ui-card--pad ex2-actions" aria-label="Export actions">
        <div className="ui-row">
          {/* While a request runs the buttons are aria-disabled, not disabled, so the one pressed keeps keyboard focus. */}
          <button type="button" className="ui-btn" onClick={() => { if (!validate.isPending) validate.mutate(false); }} aria-disabled={validate.isPending || undefined}>{validate.isPending ? <><span className="ui-spinner" />Validating…</> : report ? 'Validate again' : 'Validate'}</button>
          <button type="button" className="ui-btn" onClick={() => { if (!exportBook.isPending) exportBook.mutate(false); }} disabled={!!draftReason} aria-disabled={exportBook.isPending || undefined}>Export draft</button>
          <button type="button" className="ui-btn ui-btn--accent" onClick={() => { if (!exportBook.isPending) exportBook.mutate(true); }} disabled={!!approveReason} aria-disabled={exportBook.isPending || undefined} aria-describedby={approveReason ? 'ex2-why' : undefined}>Approve and export</button>
        </div>
        {approveReason && <p id="ex2-why" className="ex2-why ui-muted">Approve and export is off: {approveReason}{outlineOpen && !draftReason ? <> <Link to={`/books/${pid}/outline`}>Open outline</Link></> : blockerIssues > 0 && <> <Link to={`/books/${pid}/review`}>Open review</Link></>}</p>}
        {draftReason && <p className="ex2-why ui-muted">Export draft is off: {draftReason}</p>}
      </section>

      {report && (
        <section className="ui-card ui-card--pad" aria-label="Validation report">
          <div className="ex2-report-head">
            <h2 className="ui-panel-title">Validation report</h2>
            {fixable > 0 && (
              <button type="button" className="ui-btn ui-btn--accent" onClick={() => fix.mutate()} disabled={fix.isPending || fixing}>
                {fixing ? <><span className="ui-spinner" />Fixing…</> : <><Icon name="sparkle" />Fix with AI ({fixable})</>}
              </button>
            )}
          </div>
          <ReportView report={report} />
        </section>
      )}

      <section aria-label="Exports" className="ui-stack">
        <h2 className="ui-panel-title">Exports</h2>
        {exportsQ.isLoading && <div className="ui-skeleton" style={{ height: 80 }} />}
        {exportsQ.error && <div className="ui-banner ui-banner--danger" role="alert">{errorText(exportsQ.error)}</div>}
        {!exportsQ.isLoading && rows.length === 0 && <div className="ui-empty"><p className="ui-empty__text">No exports yet. Export a draft to open it in the reader.</p></div>}
        <ul className="ex2-list">{rows.map((r, i) => <ExportItem key={r.id} row={r} latest={i === 0} reveal={r.id === made} />)}</ul>
      </section>
    </div>
  );
}

/** Only the newest export gets the accent button; older ones stay downloadable without competing with it. */
function ExportItem({ row, latest, reveal }: { row: ExportRow; latest: boolean; reveal: boolean }) {
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (reveal && ref.current) revealClear(ref.current);
  }, [reveal]);
  return (
    <li ref={ref} className="ex2-item ui-card">
      <div className="ex2-item__main">
        <div className="ui-row">
          <span className={`ui-badge ${row.approved ? 'ui-badge--success' : 'ui-badge--warning'}`}>{row.approved ? 'Approved' : 'Draft'}</span>
          <span className="ui-mono ui-wrap">{row.filename}</span>
        </div>
        <div className="ui-muted ex2-item__meta">
          <span>{dateTime(row.createdAt)}</span><span>{bytes(row.size)}</span>
          {row.report.format && <span>book format {row.report.format}</span>}
          <button type="button" className="ui-btn ui-btn--link ui-mono ex2-hash" title={row.sha256} onClick={() => { void navigator.clipboard?.writeText(row.sha256); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>sha256 {shortHash(row.sha256)}{copied ? ' copied' : ''}</button>
          <span>{plural(row.report.errors.length, 'error')}, {plural(reportRows(row.report).warnings.length, 'warning')}</span>
        </div>
        <details className="ex2-details"><summary>Report</summary><ReportView report={row.report} /></details>
      </div>
      <a className={`ui-btn${latest ? ' ui-btn--accent' : ''}`} href={apiUrl('GET /api/exports/:exportId/download', { params: { exportId: row.id } })} download><Icon name="download" />Download .ptsb</a>
    </li>
  );
}
