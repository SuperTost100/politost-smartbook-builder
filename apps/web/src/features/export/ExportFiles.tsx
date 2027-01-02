import { useState } from 'react';
import type { ExportOverview, ExportRow } from '@smartbuilder/domain';
import { apiUrl, errorText } from '../../lib/api';
import { useExports } from '../../lib/queries';
import { bytes, plural, shortHash } from '../../lib/format';
import { reportRows } from '../../lib/report';
import { Fold } from '../../components/Path';
import { Icon } from '../../components/Icon';
import { dayAt } from './dates';
import { PAGE, showMore } from './ChangedSince';
import { ReportView } from './ReportView';

export const downloadUrl = (exportId: string) => apiUrl('GET /api/exports/:exportId/download', { params: { exportId } });
const kind = (approved: boolean) => (approved ? 'Final export' : 'Draft');

/** Book format, checksum and the report of one export. */
function Details({ row }: { row: ExportRow }) {
  const [said, setSaid] = useState('');
  // The clipboard is missing outside a secure page and it can refuse a write.
  const copy = async () => {
    let result = ' copied';
    try { await navigator.clipboard.writeText(row.sha256); } catch { result = ' not copied'; }
    setSaid(result);
    setTimeout(() => setSaid(''), 1500);
  };
  return (
    <>
      <div className="ui-muted ex2-item__meta">
        {row.report.format && <span>book format {row.report.format}</span>}
        <button type="button" className="ui-btn ui-btn--link ui-mono ex2-hash" title={row.sha256} onClick={() => void copy()}>sha256 {shortHash(row.sha256)}{said}</button>
        <span>{plural(row.report.errors.length, 'error')}, {plural(reportRows(row.report).warnings.length, 'warning')}</span>
      </div>
      <details className="ex2-details"><summary>Report</summary><ReportView report={row.report} /></details>
    </>
  );
}

/** The list of exports, asked for when its line is opened. `skip` is the one the card above already shows. */
function List({ pid, skip }: { pid: string; skip: string | null }) {
  const [shown, setShown] = useState(PAGE);
  const q = useExports(pid);
  if (q.isLoading) return <div className="ui-skeleton" style={{ height: 80 }} />;
  if (q.error) return <div className="ui-banner ui-banner--danger" role="alert">{errorText(q.error)}</div>;
  const rows = (q.data ?? []).filter((r) => r.id !== skip).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <>
      <ul className="ex2-list">
        {rows.slice(0, shown).map((r) => (
          <li key={r.id} className="ex2-item">
            <div className="ex2-item__main">
              <div><strong>{dayAt(r.createdAt).replace(/^./, (x) => x.toUpperCase())}</strong> <span className={`ui-badge ${r.approved ? 'ui-badge--success' : 'ui-badge--warning'}`}>{kind(r.approved)}</span></div>
              <div className="ui-muted ex2-item__meta"><span className="ui-mono ui-wrap">{r.filename}</span><span>{bytes(r.size)}</span></div>
              <Details row={r} />
            </div>
            <a className="ui-btn ui-btn--sm" href={downloadUrl(r.id)} download aria-label={`Download ${r.filename}`}><Icon name="download" />Download</a>
          </li>
        ))}
      </ul>
      {rows.length > shown && <div><button type="button" className="ui-btn" onClick={() => setShown((n) => n + PAGE)}>{showMore(rows.length - shown)}</button></div>}
    </>
  );
}

/** The file of the export just made, or of the last final one, with its download. */
export function ExportedFile({ pid, file, onExportAgain }: { pid: string; file: NonNullable<ExportOverview['latest']>; onExportAgain?: () => void }) {
  return (
    <section className="ui-card ex2-card ex2-file-card" aria-labelledby="ex2-exported">
      <h2 className="ui-panel-title" id="ex2-exported">Exported {dayAt(file.createdAt)}</h2>
      <dl className="ex2-facts">
        <dt>File</dt><dd className="ui-mono ui-wrap">{file.filename}</dd>
        <dt>Size</dt><dd>{bytes(file.size)}</dd>
        <dt>Kind</dt><dd>{kind(file.approved)}</dd>
      </dl>
      <div className="ui-row">
        <a className="ui-btn" href={downloadUrl(file.id)} download><Icon name="download" />Download the book file</a>
        {onExportAgain && <button type="button" className="ui-btn ui-btn--link" onClick={onExportAgain}>Export the book again</button>}
      </div>
      <Fold title="Format, checksum and report"><LatestDetails pid={pid} id={file.id} /></Fold>
    </section>
  );
}

function LatestDetails({ pid, id }: { pid: string; id: string }) {
  const q = useExports(pid);
  const row = q.data?.find((r) => r.id === id);
  if (q.error) return <div className="ui-banner ui-banner--danger" role="alert">{errorText(q.error)}</div>;
  return row ? <Details row={row} /> : <div className="ui-skeleton" style={{ height: 40 }} />;
}

export function EarlierExports({ pid, count, skip }: { pid: string; count: number; skip: string | null }) {
  return (
    <Fold title={skip ? 'Earlier exports' : 'Exports'} meta={String(count)} level={2}>
      <List pid={pid} skip={skip} />
    </Fold>
  );
}
