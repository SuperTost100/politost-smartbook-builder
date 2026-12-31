import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QuestionFilter } from '@smartbuilder/domain';
import { api } from '../../lib/api';
import { qk } from '../../lib/queries';
import { useRouteLabel } from '../sources/data';
import { joinNames, PAGE_SIZE } from './model';

const query = (f: QuestionFilter) => ({ ...f }) as Record<string, string | undefined>;

export const useQuestionCounts = (pid: string) =>
  useQuery({ queryKey: qk.questionCounts(pid), queryFn: () => api('GET /api/projects/:id/questions/overview', { params: { id: pid } }) });

/** 25 questions. While a job reads or checks questions the rows are asked again every half a minute: the counts carry the live state. */
export const useQuestionList = (pid: string, filter: QuestionFilter, offset: number, o: { enabled?: boolean; live?: boolean } = {}) =>
  useQuery({
    queryKey: [...qk.questionList(pid), filter, offset],
    queryFn: ({ signal }) => api('GET /api/projects/:id/questions/list', { params: { id: pid }, query: { ...query(filter), offset, limit: PAGE_SIZE }, signal }),
    placeholderData: keepPreviousData, enabled: o.enabled ?? true, refetchInterval: o.live ? 30_000 : false,
  });

export const useQuestionDetail = (id: string | null, filter: QuestionFilter) =>
  useQuery({
    queryKey: [...qk.question(id ?? ''), filter],
    queryFn: ({ signal }) => api('GET /api/questions/:qid', { params: { qid: id! }, query: query(filter), signal }),
    placeholderData: (prev) => (prev?.question.id === id ? prev : undefined), enabled: !!id, refetchInterval: (q) => (q.state.data?.busy ? 10_000 : false),
  });

/** What the AI changed in one question and the author has not looked at yet. */
export const useQuestionChanges = (pid: string, id: string) =>
  useQuery({ queryKey: [...qk.changes(pid), 'question', id], queryFn: () => api('GET /api/projects/:id/changes', { params: { id: pid }, query: { questionId: id, state: 'new' } }) });

/** Everything on this screen that a change of a question touches. */
export function useRefreshQuestions(pid: string) {
  const qc = useQueryClient();
  return () => { for (const key of [qk.questionCounts(pid), qk.questionList(pid), ['question'], qk.questions(pid), qk.changes(pid), qk.project(pid)]) void qc.invalidateQueries({ queryKey: key }); };
}

export function useReadAgain(pid: string) {
  const refresh = useRefreshQuestions(pid);
  return useMutation({ mutationFn: (what: { questionIds?: string[]; filter?: QuestionFilter }) => api('POST /api/projects/:id/questions/read-again', { params: { id: pid }, body: what }), onSuccess: refresh });
}

/** The models that get the pages and copy the questions out of them, and with `check` the one that solves them again. Null while the settings load. */
export function useReaders(check: boolean): string | null {
  const checker = useRouteLabel('checker').primary;
  return joinNames([useRouteLabel('vision').primary, useRouteLabel('bulk').primary, check ? checker : null]);
}
