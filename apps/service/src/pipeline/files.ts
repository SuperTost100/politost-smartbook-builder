// Reading a file the author adds, on this computer only: its text, the quality of each page and the links it holds.
// Nothing here calls a model or NotebookLM. The files of a book are read one at a time in this process, after the
// files already waiting; Map topics waits for them before it reads the same files itself.
import type { AppContext } from '../context.ts';
import { extractResource } from '../extract/extract.ts';

const chains = new Map<string, Promise<void>>();

/** Collaborator that tests replace. */
export const fileDeps = { extract: (ctx: AppContext, resourceId: string, signal: AbortSignal) => extractResource(ctx, resourceId, signal) };

/** Queues the local reading of these files. A file already read, deleted or being read by a run is left alone. */
export function extractFiles(ctx: AppContext, projectId: string, resourceIds: string[]): void {
  for (const id of resourceIds) {
    const next = (chains.get(projectId) ?? Promise.resolve()).then(async () => {
      const r = ctx.db.get<{ status: string }>('SELECT status FROM resources WHERE id = ?', id);
      if (!r || r.status !== 'queued') return;
      // extractResource marks the file failed with its reason and sends the state to the screens.
      await fileDeps.extract(ctx, id, new AbortController().signal);
    }).catch(() => undefined);
    chains.set(projectId, next);
    void next.then(() => { if (chains.get(projectId) === next) chains.delete(projectId); });
  }
}

/**
 * Resolves when the book has no file left to read in the background. With a signal it rejects as soon as the signal aborts,
 * so a cancelled task stops waiting while the background reading goes on.
 */
export async function filesIdle(projectId: string, signal?: AbortSignal): Promise<void> {
  while (chains.has(projectId)) {
    signal?.throwIfAborted();
    if (!signal) {
      await chains.get(projectId);
      continue;
    }
    let onAbort!: () => void;
    const aborted = new Promise<never>((_, reject) => { onAbort = () => reject(signal.reason); signal.addEventListener('abort', onAbort, { once: true }); });
    try {
      await Promise.race([chains.get(projectId), aborted]);
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

/** After a restart nothing is reading: files left queued or half read are read again. */
export function resumeFiles(ctx: AppContext): void {
  const rows = ctx.db.all<{ id: string; project_id: string }>(`SELECT id, project_id FROM resources WHERE status IN ('queued', 'extracting') ORDER BY created_at`);
  if (!rows.length) return;
  ctx.db.run(`UPDATE resources SET status = 'queued' WHERE status = 'extracting'`);
  for (const r of rows) extractFiles(ctx, r.project_id, [r.id]);
}
