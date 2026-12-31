import type { AppContext } from '../context.ts';

/** Sections of the outline that no source material supports and that still need the author's choice. Null before there is an outline. */
export function sectionsWithoutSource(_ctx: AppContext, _projectId: string): number | null {
  return null;
}
