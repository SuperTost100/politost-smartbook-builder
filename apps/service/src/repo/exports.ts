import type { ExportRow, ValidationReport } from '@smartbuilder/domain';
import { resolveDataPath, toDataPath } from '../config.ts';
import type { AppContext } from '../context.ts';
import { json, newId, now } from '../db/db.ts';
import { notFound } from './errors.ts';
import type { ExportContents } from './sinceExport.ts';
import type { Rec } from './util.ts';
import { bool } from './util.ts';

export function mapExport(r: Rec): ExportRow {
  // `contents` is for sinceExport.ts only: it has a line for every question, and no screen shows it.
  const { contents: _contents, ...report } = json<ValidationReport & { contents?: ExportContents }>(r.report, { ok: false, errors: [], warnings: [], lint: [] });
  return {
    id: r.id, createdAt: r.created_at, approved: bool(r.approved), sha256: r.sha256, size: Number(r.size),
    report, filename: r.filename,
  };
}

export function listExports(ctx: AppContext, projectId: string): ExportRow[] {
  return ctx.db.all<Rec>('SELECT * FROM exports WHERE project_id = ? ORDER BY rowid DESC', projectId).map(mapExport);
}

export function getExport(ctx: AppContext, id: string): ExportRow & { projectId: string; path: string } {
  const r = ctx.db.get<Rec>('SELECT * FROM exports WHERE id = ?', id);
  if (!r) throw notFound('This export');
  return { ...mapExport(r), projectId: r.project_id, path: resolveDataPath(ctx.config, r.path) };
}

export function insertExport(ctx: AppContext, e: { projectId: string; filename: string; path: string; sha256: string; size: number; approved: boolean; report: ValidationReport; contents?: ExportContents }): ExportRow {
  const id = newId();
  ctx.db.insert('exports', { id, project_id: e.projectId, filename: e.filename, path: toDataPath(ctx.config, e.path), sha256: e.sha256, size: e.size, approved: e.approved, report: { ...e.report, contents: e.contents }, created_at: now() });
  return getExport(ctx, id);
}
