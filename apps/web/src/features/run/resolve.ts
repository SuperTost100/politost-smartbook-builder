// Continue and Skip for the steps of a job that wait for the author. The page of the job and Review use it.
import { useMutation } from '@tanstack/react-query';
import { api, describeError } from '../../lib/api';
import { useToast } from '../../components/Toast';
import { resolvedText } from './jobText';

/** The service answers one step at a time, so several are sent one after the other, and the ones it refuses are said. */
export function useResolve(refresh: () => void) {
  const toast = useToast();
  return useMutation({
    mutationFn: async ({ taskIds, decision }: { taskIds: string[]; decision: 'continue' | 'skip' }) => {
      let refused = 0;
      let why = '';
      for (const taskId of taskIds) {
        try {
          await api('POST /api/tasks/:taskId/resolve', { params: { taskId }, body: { decision } });
        } catch (e) {
          const d = describeError(e);
          refused++;
          why = d.action ? `${d.message} ${d.action}` : d.message;
        }
      }
      return { refused, why };
    },
    onSuccess: ({ refused, why }, { taskIds, decision }) => {
      toast(resolvedText(decision, taskIds.length, refused, why), refused ? { tone: 'danger' } : undefined);
      refresh();
    },
  });
}
