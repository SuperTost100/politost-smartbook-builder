import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { FindingAnswer } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { useToast } from '../../components/Toast';
import { answered } from './findingText';

/** Everything an answer, or an undone change, can change on any screen. */
export function refreshReview(qc: QueryClient, pid: string) {
  for (const key of [['findings', pid], ['finding-list', pid], ['finding'], ['job'], ['job-pieces'], ['issues', pid], ['issue-quotes', pid], ['project', pid], ['projects'], ['contents', pid], ['section', pid], ['runs', pid], ['changes', pid]]) void qc.invalidateQueries({ queryKey: key });
}

export interface Answer { answer: FindingAnswer; ids?: string[]; kind?: string }

/** Gives an answer to findings, says what happened, and offers to take it back. A fix goes to the job, which has its own Undo for each change. */
export function useAnswer(pid: string) {
  const qc = useQueryClient();
  const toast = useToast();
  const send = useMutation({
    mutationFn: ({ answer, ids, kind }: Answer) => api('POST /api/projects/:id/findings/answer', { params: { id: pid }, body: { answer, ...(ids ? { ids } : { kind }) } }),
    onSuccess: (res, v) => {
      const text = answered(v.answer, res.ids.length, res.joined);
      if (res.run) toast(text, { action: { label: 'See the job', to: `/books/${pid}/run/${res.run.id}` } });
      else if (v.answer === 'open' || !res.ids.length) toast(res.ids.length ? text : 'These findings already wait for your answer.');
      else toast(text, { ms: 8000, action: { label: 'Take it back', onClick: () => send.mutate({ answer: 'open', ids: res.ids }) } });
    },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
    // Also after an error: a finding another tab or a job took is no longer in the list.
    onSettled: () => refreshReview(qc, pid),
  });
  return send;
}
