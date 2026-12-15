// Finding the links of a file on this computer: annotations and printed addresses, read by mupdf in the worker. No model,
// no network. Called after a file is extracted, and on demand for files extracted before links were found.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AppContext } from '../context.ts';
import { resolveDataPath } from '../config.ts';
import { json, now } from '../db/db.ts';
import { isLinkChild, saveFoundLinks } from '../repo/links.ts';
import { ExtractError } from './errors.ts';
import { linksInWorker } from './pdf-runner.ts';

const PDF_PATH_KINDS = ['pdf', 'docx', 'pptx'];

/**
 * Finds and stores the links of one file. Files that are not read through a PDF have none, and a source read from a link
 * is not scanned, because links are followed one level deep. Returns false when the file was skipped.
 */
export async function scanLinks(ctx: AppContext, resourceId: string, signal?: AbortSignal): Promise<boolean> {
  const row = ctx.db.get<{ kind: string; path: string; sha256: string; status: string }>('SELECT kind, path, sha256, status FROM resources WHERE id = ?', resourceId);
  if (!row || !PDF_PATH_KINDS.includes(row.kind) || isLinkChild(ctx, resourceId)) return false;
  const file = resolveDataPath(ctx.config, row.path);
  const pdf = row.kind === 'pdf' ? file : join(dirname(file), `${row.sha256}.pdf`);
  if (!existsSync(pdf)) throw new ExtractError('This file has not been read yet, so its links are not known.', 409, 'not_ready', 'Wait until its text is read, then look again.');
  saveFoundLinks(ctx, resourceId, await linksInWorker(pdf, signal));
  return true;
}

/**
 * Scans the book's files that were read before links were found. A file that cannot be scanned is logged and marked, so
 * it is not tried on every request; POST /api/resources/:rid/links/scan tries it again.
 */
export async function scanUnscannedFiles(ctx: AppContext, projectId: string): Promise<void> {
  const rows = ctx.db.all<{ id: string; filename: string; meta: string }>(
    `SELECT id, filename, meta FROM resources WHERE project_id = ? AND status = 'ready' AND kind IN ('pdf', 'docx', 'pptx')
     AND id NOT IN (SELECT child_id FROM resource_links WHERE child_id IS NOT NULL) ORDER BY created_at`, projectId);
  for (const r of rows) {
    if (json<{ linksScannedAt?: string }>(r.meta, {}).linksScannedAt) continue;
    try {
      await scanLinks(ctx, r.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      ctx.db.update('resources', r.id, { meta: { ...json<Record<string, unknown>>(r.meta, {}), linksScannedAt: now(), linksError: message } });
      ctx.events.emit('log', { message: `The links of "${r.filename}" could not be found: ${message}` }, { projectId });
    }
  }
}
