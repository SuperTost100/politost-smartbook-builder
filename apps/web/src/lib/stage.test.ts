import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookPoints, ProjectSummary, RunSummary } from '@smartbuilder/domain';
import { beingFixed, bookPath, jobCount, jobLine, stepOfPath, waitsForAuthor } from './stage.ts';

const now = new Date(2026, 11, 26, 14, 58);
const at = (day: number, h = 10, min = 0) => new Date(2026, 11, day, h, min).toISOString();

const none: BookPoints = {
  gate: null, toAnswer: 0, beingFixed: 0, groups: [], rewrites: 0, sources: 0, sectionsWithoutSource: 0, garbledQuestions: 0, textChanged: null, lastExport: null, lastFinalExport: null, changedSinceExport: 0,
};
const run = (more: Partial<RunSummary> = {}): RunSummary => ({
  id: 'r1', projectId: 'b', kind: 'regenerate', status: 'running', createdAt: at(26), finishedAt: null, counts: {}, waiting: null, warnings: [], fixesIssues: true,
  title: 'Fixing 39 findings', progress: { unit: 'finding', total: 39, done: 27, now: 3, queued: 8, failed: 1 }, ...more,
});
/** A written book with nothing open, never exported. */
function book(more: Partial<Omit<ProjectSummary, 'points' | 'counts'>> = {}, points: Partial<BookPoints> = {}, counts: Partial<ProjectSummary['counts']> = {}): ProjectSummary {
  return {
    id: 'b', slug: 'b', title: 'Libro', subject: 'S', authors: [], language: 'it', audience: '', goals: '', options: {} as ProjectSummary['options'], createdAt: at(1), updatedAt: at(2), archivedAt: null,
    stage: 'review', outlineRevId: 'o', activeRun: null, ...more,
    counts: { resources: 45, sections: 76, drafted: 76, questions: 280, openIssues: 0, ...counts }, points: { ...none, ...points },
  };
}
const see = (p: ProjectSummary) => {
  const b = bookPath(p, now);
  return { steps: b.steps.map((s) => `${s.done ? '✓' : s.current ? '>' : '-'} ${s.text}`), line: `${b.line.lead} ${b.line.text}`.trim(), card: `${b.card.lead} ${b.card.text}`.trim(), next: `${b.next.label} ${b.next.to}`, points: b.points.map((o) => o.text), need: b.need };
};

test('a fix job runs while findings wait: Review names the job, and the next action is the findings nobody is fixing', () => {
  assert.deepEqual(see(book({ stage: 'export', activeRun: run() }, { toAnswer: 7, beingFixed: 11, groups: [{ key: 'figure', label: 'Text and figure disagree', count: 3, severity: 'minor' }] })), {
    steps: ['✓ Done', '✓ 45 sources', '✓ Approved', '✓ 76 sections, 280 questions', '> Fixing 39 findings', '- Waits for Review'],
    line: 'This book is at step 5 of 6, Review: fixing 39 findings, and 7 findings wait for your answer.',
    card: 'Step 5 of 6, Review. 7 findings wait for your answer. The other 11 open findings are in the fix job.',
    next: 'Answer the 7 findings /books/b/review', points: ['3 findings: Text and figure disagree'], need: 'you',
  });
});

test('while a job does everything that is open, no action offers it again', () => {
  const s = see(book({ activeRun: run({ title: 'Fixing 1 finding in 1.1', progress: { unit: 'finding', total: 1, done: 0, now: 1, queued: 0, failed: 0 } }) }, { beingFixed: 1 }));
  assert.equal(s.line, 'This book is at step 5 of 6, Review: fixing 1 finding in 1.1.');
  assert.equal(s.card, 'Step 5 of 6, Review. No finding waits for you.');
  assert.deepEqual([s.next, s.need], ['See the job /books/b/run/r1', 'work']);
});

test('findings that wait hold the export, also of a book that was exported before', () => {
  const s = see(book({ stage: 'export' }, { toAnswer: 20, lastFinalExport: at(4) }));
  assert.deepEqual(s.steps.slice(4), ['> 20 findings wait for your answer', '- Waits for Review']);
  assert.equal(s.line, 'This book is at step 5 of 6, Review: 20 findings wait for your answer.');
  assert.equal(s.card, 'Step 5 of 6, Review. 20 findings wait for your answer, and the final export waits for them.');
  assert.equal(s.next, 'Answer the findings /books/b/review');
  assert.equal(see(book({}, { toAnswer: 1 })).card, 'Step 5 of 6, Review. 1 finding waits for your answer, and the final export waits for it.');
});

test('a book that stopped for the approval of chapter 1 says since when and leads to it', () => {
  const p = book({ stage: 'drafting', activeRun: run({ kind: 'generate', status: 'waiting', title: 'Writing the book', fixesIssues: false }) },
    { gate: { kind: 'chapter', runId: 'r1', taskId: 't', chapterId: 'c1', chapterNumber: 1, reason: 'ready', since: at(25, 23, 40) } }, { resources: 2, sections: 31, drafted: 5 });
  assert.deepEqual(see(p), {
    steps: ['✓ Done', '✓ 2 sources', '✓ Approved', '> Chapter 1 waits for your approval', '- After writing', '- After review'],
    line: 'This book stopped at step 4 of 6, Write. Chapter 1 has waited for your approval since yesterday at 23:40, and nothing else is written until you approve it.',
    card: 'Stopped at step 4 of 6, Write. Chapter 1 is written. The other 26 sections are not written until you approve it.',
    next: 'Read and approve chapter 1 /books/b/manuscript/c1', points: [], need: 'you',
  });
  assert.deepEqual(bookPath(p, now).waits, { since: at(25, 23, 40), approval: true, action: { label: 'Read and approve chapter 1', to: '/books/b/manuscript/c1' } });
});

test('a job that waits for a sign-in stops the book at the step of the job', () => {
  const s = see(book({ stage: 'export', activeRun: run({ status: 'waiting' }) }, { beingFixed: 3, gate: { kind: 'other', runId: 'r1', taskId: 't', chapterId: null, chapterNumber: null, reason: 'Claude is not signed in.', since: at(26, 9, 5) } }));
  assert.equal(s.line, 'This book stopped at step 5 of 6, Review. Fixing 39 findings has waited for you since today at 09:05. Claude is not signed in.');
  assert.equal(s.next, 'See the job /books/b/run/r1');
});

test('the steps before the text: sources, topics, outline, writing', () => {
  const early = (stage: ProjectSummary['stage'], more: Partial<ProjectSummary> = {}, points: Partial<BookPoints> = {}, counts: Partial<ProjectSummary['counts']> = {}) =>
    see(book({ stage, outlineRevId: null, ...more }, points, { resources: 3, sections: 0, drafted: 0, questions: 0, ...counts }));
  const empty = early('sources', {}, {}, { resources: 0 });
  assert.deepEqual(empty.steps, ['✓ Done', '> No sources yet', '- After sources', '- After the outline', '- After writing', '- After review']);
  assert.deepEqual([empty.line, empty.next], ['This book is at step 2 of 6, Sources: no sources yet.', 'Add sources /books/b/sources']);
  assert.equal(early('sources').line, 'This book is at step 2 of 6, Sources: 3 sources added, and the topics are not mapped yet.');

  const map = run({ kind: 'prepare', title: 'Map topics', fixesIssues: false });
  const mapping = early('mapping', { activeRun: map });
  assert.deepEqual([mapping.steps[1], mapping.next, mapping.need], ['> Map topics', 'See the job /books/b/run/r1', 'work']);
  const stopped = early('mapping');
  assert.deepEqual([stopped.line, stopped.next], ['This book is at step 2 of 6, Sources: 3 sources added, and the topics are not mapped yet.', 'Go to Sources /books/b/sources']);
  const again = early('sources', { topicsMapped: true, activeRun: map });
  assert.equal(again.steps[1], '> Map topics');
  const mapped = early('sources', { topicsMapped: true });
  assert.deepEqual([mapped.steps[2], mapped.next], ['> Not planned yet', 'Go to Outline /books/b/outline']);

  const planned = early('outline', {}, { sectionsWithoutSource: 12, sources: 1 }, { sections: 40 });
  assert.equal(planned.steps[2], '> Waits for your approval');
  assert.equal(planned.card, 'Step 3 of 6, Outline. The outline waits for your approval.');
  assert.deepEqual(planned.points, ['12 sections have no source material and need a choice', '1 source needs you']);

  // A new outline of a book that has an approved one waits too, and says which outline it is.
  assert.deepEqual(see(book({ stage: 'outline' }, { sectionsWithoutSource: 2 })).points, ['2 sections of the new outline have no source material and need a choice']);

  const writing = see(book({ stage: 'drafting', activeRun: run({ kind: 'generate', title: 'Writing the book', fixesIssues: false }) }, { sources: 4, toAnswer: 2 }, { drafted: 5 }));
  assert.deepEqual(writing.steps.slice(3), ['> Writing the book', '- 2 findings so far', '- After review']);
  assert.equal(writing.line, 'This book is at step 4 of 6, Write: writing the book, 5 of 76 sections written.');
  assert.equal(see(book({ stage: 'drafting' }, {}, { drafted: 5 })).line, 'This book is at step 4 of 6, Write: 5 of 76 sections are written.');
});

test('export: ready, changed since the last one, and done', () => {
  const ready = see(book());
  assert.deepEqual([ready.steps[4], ready.steps[5], ready.line, ready.next], ['✓ Every finding answered', '> Ready for the final export', 'This book is at step 6 of 6, Export: ready for the final export.', 'Go to Export /books/b/export']);
  const changed = see(book({ stage: 'export' }, { lastFinalExport: at(4), changedSinceExport: 1 }));
  assert.equal(changed.line, 'This book is at step 6 of 6, Export: changed in 1 place since 4 Dec.');
  assert.equal(see(book({ stage: 'export' }, { lastFinalExport: at(4), changedSinceExport: 5 })).steps[5], '> Changed in 5 places since 4 Dec');

  const done = see(book({ stage: 'export' }, { lastFinalExport: at(4) }));
  assert.deepEqual([done.steps[5], done.line, done.need], ['✓ Exported 4 Dec', 'All six steps of this book are done.', 'nothing']);
  // The book keeps the outline approved before, so only the Outline step changes.
  const edited = see(book({ stage: 'export' }, { lastFinalExport: at(4), outlineChanged: true }));
  assert.deepEqual(edited.steps, ['✓ Done', '✓ 45 sources', '- Changes not approved', '✓ 76 sections, 280 questions', '✓ Every finding answered', '✓ Exported 4 Dec']);
  assert.equal(edited.line, 'Five of the six steps of this book are done. One point is still open in Outline: the outline has changes that wait for your approval.');
  assert.deepEqual([edited.card, edited.next, edited.need], ['Five of the six steps are done. One point is still open in Outline.', 'Go to Outline /books/b/outline', 'you']);
  assert.equal(see(book({}, { outlineChanged: true })).line, ready.line, 'the next step stays open');

  const garbled = see(book({ stage: 'export' }, { lastFinalExport: at(26), garbledQuestions: 546, sources: 15 }));
  assert.equal(garbled.steps[5], '✓ Exported today');
  assert.equal(garbled.line, 'All six steps of this book are done. One point is still open in Write: 546 questions from past exams look garbled.');
  assert.equal(garbled.card, 'All six steps are done. One point is still open in Write.');
  assert.deepEqual([garbled.next, garbled.need], ['See the garbled questions /books/b/practice?need=garbled', 'you']);
  assert.equal(see(book({ stage: 'export' }, { garbledQuestions: 2, rewrites: 1 })).line, 'All six steps of this book are done. 2 points are still open in Write: 1 AI rewrite waits for you and 2 questions from past exams look garbled.');
});

test('a finding whose fix waits as a rewrite has no answer yet: Review stays open and leads to the rewrite', () => {
  const one = see(book({ stage: 'export' }, { proposed: 1, rewrites: 1, rewriteNodeId: 's7' }));
  assert.deepEqual(one.steps.slice(4), ['> 1 fix waits for your approval', '- Waits for Review']);
  assert.equal(one.line, 'This book is at step 5 of 6, Review: 1 fix waits for your approval.');
  assert.equal(one.card, 'Step 5 of 6, Review. 1 fix waits for your approval, and the final export waits for it.');
  assert.deepEqual([one.next, one.need, one.points], ['See the rewrite /books/b/manuscript/s7', 'you', ['1 AI rewrite waits for you']]);

  // Findings without any answer come first, and the sentence names both.
  const both = see(book({}, { toAnswer: 3, proposed: 2, rewrites: 1, rewriteNodeId: 's7' }));
  assert.equal(both.steps[4], '> 3 findings wait for your answer');
  assert.equal(both.card, 'Step 5 of 6, Review. 3 findings wait for your answer and 2 fixes wait for your approval, and the final export waits for them.');
  assert.equal(both.next, 'Answer the findings /books/b/review');
  // The rewrite is of a section that left the outline: the finding can still be answered in Review.
  assert.equal(see(book({}, { proposed: 1, rewriteNodeId: null })).next, 'Go to Review /books/b/review');
  assert.equal(see(book({ activeRun: run() }, { proposed: 1, beingFixed: 11, rewriteNodeId: 's7' })).card, 'Step 5 of 6, Review. 1 fix waits for your approval. The other 11 open findings are in the fix job.');
});

test('text edited after a review does not hold the export: every finding has its answer', () => {
  const s = see(book({ review: { at: at(3), clean: false } as unknown as ProjectSummary['review'] }));
  assert.equal(s.next, 'Go to Export /books/b/export');
});

test('the wait names the job that waits, also when a newer job runs and the book stands elsewhere', () => {
  const gate = { kind: 'other' as const, runId: 'old', taskId: 't', chapterId: null, chapterNumber: null, reason: 'Claude is not signed in.', since: at(26, 9, 5), job: { kind: 'regenerate' as const, title: 'Rewriting 1.1', fixesIssues: false } };
  const p = book({ activeRun: run({ id: 'new', kind: 'export', title: 'Exporting the book', fixesIssues: false }) }, { gate });
  const s = see(p);
  assert.equal(s.line, 'This book stopped at step 4 of 6, Write. Rewriting 1.1 has waited for you since today at 09:05. Claude is not signed in.');
  assert.equal(s.next, 'See the job /books/b/run/old');
  assert.equal(bookPath(p, now).at, 'export');
});

test('a paused job needs the author, and a job that waits for a usage limit does not', () => {
  const paused = see(book({ activeRun: run({ status: 'paused' }) }, { beingFixed: 11 }));
  assert.deepEqual([paused.need, paused.next], ['you', 'See the job /books/b/run/r1']);
  assert.equal(paused.line, 'This book is at step 5 of 6, Review: fixing 39 findings is paused.');
  assert.equal(paused.card, 'Step 5 of 6, Review. The job is paused, and nothing more happens until you resume it.');
  assert.equal(see(book({ activeRun: run({ status: 'paused' }) }, { beingFixed: 11, toAnswer: 7 })).next, 'Answer the 7 findings /books/b/review');
  // A job beside a finished book.
  const done = see(book({ stage: 'export', activeRun: run({ kind: 'research', status: 'paused', title: 'Looking for outside material', fixesIssues: false }) }, { lastFinalExport: at(4) }));
  assert.deepEqual([done.need, done.next, done.line], ['you', 'See the job /books/b/run/r1', 'All six steps of this book are done. Looking for outside material is paused.']);
  const limit = see(book({ activeRun: run({ waiting: { taskId: 't', reason: '', action: '', kind: 'quota', retryAt: at(27) } }) }, { beingFixed: 11 }));
  assert.equal(limit.need, 'work');
});

test('a summary without points still gets its path from the counts', () => {
  const { points: _none, ...old } = book({}, {}, { openIssues: 3 });
  assert.equal(see(old).line, 'This book is at step 5 of 6, Review: 3 findings wait for your answer.');
});

test('the line of the job counts, says what holds it, and goes away with the job', () => {
  assert.deepEqual(jobLine(run(), now), { title: 'Fixing 39 findings', count: '27 of 39', hold: '', tone: 'running' });
  assert.equal(jobLine(run({ status: 'paused' }), now)!.hold, 'paused');
  assert.equal(jobLine(run({ waiting: { taskId: 't', reason: '', action: '', kind: 'quota', retryAt: at(27, 1, 30) } }), now)!.hold, 'waits for the usage limit until tomorrow at 01:30');
  assert.equal(jobLine(run({ status: 'completed' })), null);
  assert.equal(jobLine(null), null);
  assert.equal(jobCount(run()), '27 of 39 fixed');
  assert.equal(jobCount(run({ progress: { unit: 'finding', total: 1, done: 0, now: 1, queued: 0, failed: 0 } })), '');
});

test('a job that has stopped is not said to run, and its findings are not said to be in work', () => {
  assert.equal(beingFixed(run(), now), 'being fixed by the job that runs now');
  const waiting = { taskId: 't', reason: '', action: '', retryAt: null };
  assert.equal(beingFixed(run({ status: 'waiting', waiting: { ...waiting, kind: 'author' } }), now), 'in the fix job, which waits for you');
  assert.equal(beingFixed(run({ status: 'paused' }), now), 'in the fix job, which is paused');
  assert.equal(beingFixed(run({ kind: 'generate' }), now), 'in a fix job that has not ended');
  assert.deepEqual([run(), run({ status: 'waiting' }), run({ status: 'waiting', waiting: { ...waiting, kind: 'quota' } })].map(waitsForAuthor), [false, true, false]);
  const gate = { kind: 'other' as const, runId: 'r1', taskId: 't', chapterId: null, chapterNumber: null, reason: '', since: at(26, 9, 5) };
  assert.equal(see(book({ activeRun: run({ status: 'waiting' }) }, { beingFixed: 1, gate })).steps[4], '> The fix job waits for you');
});

test('every screen of a book belongs to one step, and the page of a job to none', () => {
  assert.deepEqual(['/books/b/settings', '/books/b/sources/rs1/slides/3', '/books/b/manuscript/s1', '/books/b/practice', '/books/b/extras', '/books/b/preview/c1', '/books/b/review', '/books/b/run/r1', '/'].map(stepOfPath),
    ['setup', 'sources', 'write', 'write', 'write', 'write', 'review', null, null]);
});
