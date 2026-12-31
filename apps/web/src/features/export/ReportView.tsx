import { Link } from 'react-router-dom';
import type { ReportFile, ValidationReport } from '@smartbuilder/domain';
import { plural } from '../../lib/format';
import { useBookId } from '../../lib/hooks';
import { Icon } from '../../components/Icon';
import { reportRows } from '../../lib/report';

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

function FileGroup({ file, info, rows, tone }: { file: string; info?: ReportFile; rows: { text: string; line?: number }[]; tone: string }) {
  const pid = useBookId();
  const t = info?.target;
  const to = !t ? null : 'nodeId' in t ? `/books/${pid}/manuscript/${t.nodeId}` : `/books/${pid}/practice?tab=${t.kind}&q=${t.questionId}`;
  return (
    <div className="ex2-file">
      {info
        ? <div className="ex2-file__name ui-wrap">{to ? <Link to={to}>{info.label}</Link> : info.label}</div>
        : <div className="ui-mono ex2-file__name ui-wrap">{file}</div>}
      <ul className="ex2-rows">
        {rows.map((r, i) => (
          <li key={i} className={`ex2-row ${tone ? `ex2-row--${tone}` : ''}`}>
            <span className="ui-wrap">{r.text}{r.line ? <span className="ui-muted ui-mono"> · line {r.line}</span> : null}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
