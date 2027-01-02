import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ValidationReport } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { qk } from '../../lib/queries';
import { plural } from '../../lib/format';
import { reportRows } from '../../lib/report';
import { Fold } from '../../components/Path';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { ReportView } from './ReportView';

/**
 * The check of the whole package, which runs by itself when the screen opens, as it takes about a second. What it finds in
 * a section or a question is filed in Review by the service.
 */
export function usePackageCheck(pid: string, written: boolean, fixing: boolean) {
  const qc = useQueryClient();
  const toast = useToast();
  const [report, setReport] = useState<ValidationReport | null>(null);
  const refresh = () => { void qc.invalidateQueries({ queryKey: qk.project(pid) }); void qc.invalidateQueries({ queryKey: qk.issues(pid) }); };

  // `quiet`: the check that runs when the page opens shows its report without a toast.
  const check = useMutation({
    mutationFn: (_quiet?: boolean) => api('POST /api/projects/:id/validate', { params: { id: pid } }),
    onSuccess: (r, quiet) => {
      setReport(r);
      refresh();
      if (!quiet) toast(r.ok ? 'The package check found no errors' : 'The package check found errors', { tone: r.ok ? 'default' : 'danger' });
    },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });
  const fix = useMutation({
    mutationFn: () => api('POST /api/projects/:id/validate/fix', { params: { id: pid } }),
    onSuccess: (run) => {
      toast('Fixing what the package check found. It checks again when the job is done.', { action: { label: 'See the job', to: `/books/${pid}/run/${run.id}` } });
      refresh();
    },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });

  const checkedFor = useRef<string | null>(null);
  const { mutate } = check;
  useEffect(() => {
    if (!written || checkedFor.current === pid) return;
    checkedFor.current = pid;
    mutate(true);
  }, [written, pid, mutate]);

  // The report on screen describes the text as it was before a fix. When the fix job ends it is checked again.
  const wasFixing = useRef(false);
  useEffect(() => {
    if (wasFixing.current && !fixing) mutate(true);
    wasFixing.current = fixing;
  }, [fixing, mutate]);

  return {
    report, check, fix,
    /** The last check ended and found no error. Not so while one runs or after one that failed, also when an earlier report is still on screen. */
    passed: !check.isPending && !check.isError && !!report?.ok,
    /** An export makes the same check, so its report also takes the place of a check that failed. It changes no finding, so what waits in Review stays as the check said. */
    setReport: (r: ValidationReport) => { if (check.isError) check.reset(); setReport((was) => ({ ...r, review: r.review ?? was?.review })); },
  };
}

function stateOf(report: ValidationReport | null, checking: boolean, failed: boolean): string {
  if (checking) return 'Checking…';
  if (failed) return 'The check did not run';
  if (!report) return 'Not checked yet';
  const warnings = reportRows(report).warnings.length;
  return [report.ok ? 'No errors' : plural(report.errors.length, 'error'), warnings ? plural(warnings, 'warning') : ''].filter(Boolean).join(', ');
}

/** `hold`: what stops the fix job, as in "waits for you". */
export function PackageCheck({ check: c, fixing, hold }: { check: ReturnType<typeof usePackageCheck>; fixing: boolean; hold: string }) {
  const { report, check, fix } = c;
  // Open by itself when there is an error, because the export is off until it is gone.
  const [open, setOpen] = useState(false);
  useEffect(() => { if (report?.ok === false) setOpen(true); }, [report]);
  // Fix takes the findings of the check that wait in Review. What sits in a generated file is not there, and what has an answer does not wait.
  const fixable = report?.review?.toAnswer ?? 0;
  const answered = report?.review?.answered ?? 0;
  return (
    <Fold title="Package check" meta={stateOf(report, check.isPending, check.isError)} open={open} onToggle={setOpen} level={2}>
      <p className="ui-muted">The check builds the whole book as an export does. What it finds in a section or a question is also in Review.</p>
      <div className="ui-row">
        {/* While a request runs the button is aria-disabled, not disabled, so it keeps keyboard focus. */}
        <button type="button" className="ui-btn" onClick={() => { if (!check.isPending) check.mutate(false); }} aria-disabled={check.isPending || undefined}>
          {check.isPending ? <><span className="ui-spinner" />Checking…</> : report ? 'Check the package again' : 'Check the package'}
        </button>
        {fixable > 0 && (
          <button type="button" className="ui-btn" onClick={() => fix.mutate()} disabled={fix.isPending || fixing}>
            {fixing ? (hold ? `The fix job ${hold}` : <><span className="ui-spinner" />Fixing…</>) : <><Icon name="sparkle" />Fix {plural(fixable, 'finding')} with AI</>}
          </button>
        )}
      </div>
      {answered > 0 && <p className="ui-muted">{answered === 1 ? '1 finding below already has your answer in Review, so Fix leaves it alone.' : `${answered} findings below already have your answer in Review, so Fix leaves them alone.`}</p>}
      {report && <ReportView report={report} />}
    </Fold>
  );
}
