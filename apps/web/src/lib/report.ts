// The rows of a validation report. Every finding is in the report's `lint` list and, by severity, among its errors or warnings
// too, so each one is shown once: as an error or a warning, with the rule and the line that only `lint` holds.
import type { ValidationReport } from '@smartbuilder/domain';

export interface ReportRow { file: string; text: string; rule?: string; line?: number }

export function reportRows(report: Pick<ValidationReport, 'errors' | 'warnings' | 'lint'>): { errors: ReportRow[]; warnings: ReportRow[]; lint: ReportRow[] } {
  const rest = [...report.lint];
  const row = (m: { file: string; message: string }): ReportRow => {
    const i = rest.findIndex((l) => l.file === m.file && l.message === m.message);
    const [l] = i < 0 ? [] : rest.splice(i, 1);
    return { file: m.file, text: m.message, ...(l ? { rule: l.rule, line: l.line } : {}) };
  };
  // An export made before 0.8.0 lists the package's warnings a second time, as "esercizi.md: …" of the file "package".
  const named = new Set(report.warnings.filter((w) => w.file !== 'package').map((w) => `${w.file.replace(/^chapters\//, '')}: ${w.message}`));
  return {
    errors: report.errors.map(row),
    warnings: report.warnings.filter((w) => w.file !== 'package' || !named.has(w.message)).map(row),
    lint: rest.map((l) => ({ file: l.file, text: l.message, rule: l.rule, line: l.line })),
  };
}
