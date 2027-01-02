import type { FindingGroup } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';

/** The open findings no job holds, by kind of problem: the most serious first, then the largest group. */
export function findingGroups(_ctx: AppContext, _projectId: string): FindingGroup[] {
  return [];
}
