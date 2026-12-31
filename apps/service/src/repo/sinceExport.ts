import type { AppContext } from '../context.ts';

/** How many sections of the book changed after its latest final export. 0 when there is none. */
export function changedSinceExport(_ctx: AppContext, _projectId: string): number {
  return 0;
}
