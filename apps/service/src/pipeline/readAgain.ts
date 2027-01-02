// "Read again with AI": the questions the author picks are read again from the pages of their files, with the same steps as a first import.
import type { QuestionFilter, RunSummary } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import type { TaskSpec } from '../queue/queue.ts';
import { questionPages, questionsInWork, questionsToReadAgain } from '../repo/questionViews.ts';
import { HttpError } from '../server.ts';
import { MAX_SESSION_PAGES, sessionImportKey } from './practice.ts';

/** Questions one call reads together. A file of exercises can hold thirty of them on a few pages, too many to copy in one answer. */
const MAX_QUESTIONS_PER_CALL = 12;

type Asked = ReturnType<typeof questionsToReadAgain>[number];

/**
 * Starts a run that reads the questions again and then checks the ones that are in the book. The check files a finding for
 * each mistake of the paper itself, and the final export waits for every finding, so a question the book does not hold is
 * checked only when the author asks. `again` in the input of a
 * task tells it apart from a first import: the question is read although it was read before, a page that cannot be read
 * leaves the text as it was, and the new text is recorded as a change by the AI. Two or more questions of one paper are read
 * in one call, like the papers of a chapter.
 */
export function startReadAgain(ctx: AppContext, projectId: string, what: { questionIds?: string[]; filter?: QuestionFilter }): RunSummary {
  const questions = questionsToReadAgain(ctx, projectId, what);
  if (!questions.length) {
    const work = questionsInWork(ctx, projectId);
    const owner = what.questionIds?.map((id) => work.get(id)?.runId).find(Boolean);
    // A second click, or a question a job already reads: the author gets that job.
    if (owner) return ctx.queue.runSummary(owner)!;
    throw new HttpError(409, 'nothing_to_read', 'None of these questions can be read again.', 'A question needs a page in a file that is in the book, and text you have not edited yourself.');
  }
  const papers = new Map<string, Asked[]>();
  for (const q of questions) {
    const key = sessionImportKey(q.resourceId!, q.examGroup);
    papers.set(key, [...(papers.get(key) ?? []), q]);
  }
  const specs: TaskSpec[] = [];
  for (const [paper, all] of papers) {
    for (const [i, list] of calls(all).entries()) {
      const first = list[0]!;
      const key = `${paper}:again-${i + 1}`;
      if (list.length > 1) specs.push({ kind: 'question.session', key, label: `Read ${list.length} questions of ${first.examGroup ?? 'one file'} again`, input: { resourceId: first.resourceId, examGroup: first.examGroup, questionIds: list.map((q) => q.id), again: true }, pool: 'vision' });
      for (const q of list) {
        const name = [q.examGroup, q.number && `no. ${q.number}`].filter(Boolean).join(', ') || 'the question';
        specs.push({ kind: 'question.import', key: `import:${q.id}`, label: `Read ${name} again`, input: { questionId: q.id, again: true }, deps: list.length > 1 ? [key] : [], pool: 'vision' });
        if (q.inBook) specs.push({ kind: 'question.verify', key: `verify:${q.id}`, label: `Check the solution of ${name}`, input: { questionId: q.id }, deps: [`import:${q.id}`], pool: 'checker' });
      }
    }
  }
  // `readAgain` names the job: "Reading 546 questions again".
  const runId = ctx.queue.createRun(projectId, 'review', specs, { reviewScope: { exercises: questions.length }, readAgain: questions.length });
  return ctx.queue.runSummary(runId)!;
}

/** The questions of one paper in groups that one call can read: at most MAX_QUESTIONS_PER_CALL, on at most MAX_SESSION_PAGES pages. */
function calls(paper: Asked[]): Asked[][] {
  const out: Asked[][] = [];
  let pages = new Set<number>();
  for (const q of paper) {
    const next = new Set([...pages, ...questionPages(q)]);
    const open = out.at(-1);
    if (open && open.length < MAX_QUESTIONS_PER_CALL && next.size <= MAX_SESSION_PAGES) { open.push(q); pages = next; } else { out.push([q]); pages = new Set(questionPages(q)); }
  }
  return out;
}
