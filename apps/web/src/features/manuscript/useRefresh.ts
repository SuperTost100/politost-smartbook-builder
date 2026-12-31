import { useQueryClient } from '@tanstack/react-query';
import type { SectionView } from '@smartbuilder/domain';
import { qk } from '../../lib/queries';

/** Everything an answer to a finding, a change or a rewrite can touch is read again. The section the service sent back shows at once. */
export function useRefresh(pid: string) {
  const qc = useQueryClient();
  return (sv?: SectionView) => {
    if (sv) qc.setQueryData(qk.section(pid, sv.sectionId), sv);
    for (const queryKey of [...(sv ? [] : [['section', pid]]), qk.contents(pid), qk.issues(pid), qk.changes(pid), qk.project(pid), qk.runs(pid), ['preview', pid], ['history', pid]]) void qc.invalidateQueries({ queryKey });
  };
}
