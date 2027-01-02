import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookPlace, JobPiece, JobProgress, RunSummary } from '@smartbuilder/domain';
import {
  controlsLine, countsLine, findingsLine, headline, jobState, minutesText, nextStep, paceLine, partLine, pieceName, resolvedText, stopQuestion, textLink, waitingGroups, whenText, whichRun,
} from './jobText.ts';

const run = (over: Partial<RunSummary> = {}): RunSummary => ({ id: 'r1', projectId: 'p1', kind: 'regenerate', status: 'running', createdAt: '2026-12-31T14:20:00', finishedAt: null, counts: {}, waiting: null, warnings: [], ...over });
const progress = (over: Partial<JobProgress> = {}): JobProgress => ({ unit: 'finding', total: 39, done: 27, now: 3, queued: 8, failed: 1, ...over });
const place = (over: Partial<BookPlace>): BookPlace => ({ kind: 'section', number: '7.2', title: 'Flip-flop D', nodeId: 's1', questionId: null, ...over });

test('the job of an address without one: the newest that has not ended, else the newest', () => {
  const at = (id: string, status: RunSummary['status'], createdAt: string) => ({ id, status, createdAt });
  assert.equal(whichRun([at('a', 'completed', '3'), at('b', 'paused', '1'), at('c', 'running', '2')]), 'c');
  assert.equal(whichRun([at('a', 'completed', '1'), at('b', 'cancelled', '2')]), 'b');
  assert.equal(whichRun([]), undefined);
});

test('the headline and the line under the bar have the noun, the verb and the number right', () => {
  assert.equal(headline(progress(), 'regenerate'), '27 of 39 findings fixed');
  assert.equal(headline(progress({ total: 1, done: 0 }), 'regenerate'), '0 of 1 finding fixed');
  assert.equal(headline(progress({ unit: 'section', total: 12, done: 4 }), 'generate'), '4 of 12 sections written');
  assert.equal(headline(progress({ unit: 'section', total: 2, done: 1 }), 'figures'), '1 of 2 sections done');
  assert.equal(headline(progress({ unit: 'step', total: 0, done: 0 }), 'export'), 'Nothing to count yet');
  assert.equal(countsLine({ progress: progress(), run: run() }), '3 being fixed now, 8 in the queue, 1 could not be fixed.');
  // Nothing is in a queue that no one works through: what is left waits with the job.
  assert.equal(countsLine({ progress: progress({ now: 0, queued: 1, failed: 0 }), run: run({ status: 'waiting' }) }), '1 waits for you.');
  assert.equal(countsLine({ progress: progress({ done: 38, now: 0, queued: 0 }), run: run({ status: 'completed' }) }), '1 could not be fixed.');
  assert.equal(countsLine({ progress: progress({ done: 27, failed: 0, now: 0, queued: 0 }), run: run({ status: 'cancelled' }) }), '12 not fixed.');
  assert.equal(countsLine({ progress: progress({ done: 39, now: 0, queued: 0, failed: 0 }), run: run({ status: 'completed' }) }), '');
});

test('the pace sentence shows only when the service can judge what is left', () => {
  assert.equal(paceLine({ progress: progress(), run: run(), pace: { worked: 41, left: 17 } }), '27 findings were fixed in the first 41 minutes, so about 17 minutes are left at this pace.');
  assert.equal(paceLine({ progress: progress({ done: 1 }), run: run(), pace: { worked: 0.4, left: 0.6 } }), '1 finding was fixed in the first minute, so about 1 minute is left at this pace.');
  assert.equal(paceLine({ progress: progress(), run: run(), pace: { worked: 41, left: null } }), '');
  assert.equal(minutesText(125), '2 hours and 5 minutes');
  assert.equal(minutesText(120), '2 hours');
});

test('dates say today and yesterday, and name the year only when it is another one', () => {
  const now = new Date('2026-12-31T18:00:00');
  assert.equal(whenText('2026-12-31T14:20:00', now), 'today at 14:20');
  assert.equal(whenText('2026-12-30T09:05:00', now), 'yesterday at 09:05');
  assert.equal(whenText('2027-01-01T00:10:00', now), 'tomorrow at 00:10');
  assert.equal(whenText('2026-12-12T18:00:00', now), 'on 12 Dec at 18:00');
  assert.equal(whenText('2025-03-02T08:00:00', now), 'on 2 Mar 2025 at 08:00');
  assert.equal(whenText('not a date', now), '');
});

test('the state has one word for each status, and a provider limit is named', () => {
  assert.equal(jobState(run()).label, 'AI working');
  assert.equal(jobState(run({ status: 'cancelling' })).label, 'Stopping');
  assert.equal(jobState(run({ status: 'completed', warnings: [{ taskId: 't', label: 'l', message: 'm' }] })).label, 'Done with warnings');
  const quota = { taskId: 't', reason: '', action: '', kind: 'quota' as const, retryAt: null };
  assert.equal(jobState(run({ waiting: quota })).label, 'Waits for a provider limit');
  assert.equal(jobState(run({ waiting: quota }), true).label, 'AI working');
  assert.equal(jobState(run({ status: 'paused', waiting: quota })).label, 'Paused');
});

test('Stop says what it really does, with the findings it gives back', () => {
  assert.equal(stopQuestion(8), 'Queued work is dropped, what is in work now is stopped too, finished work is kept, and the 8 findings that are left go back to Review.');
  assert.equal(stopQuestion(0), 'Queued work is dropped, what is in work now is stopped too, finished work is kept.');
  assert.match(controlsLine({ progress: progress(), held: 1, run: run() }), /^Pause finishes .* gives the 1 finding that is left back to Review\./);
  assert.doesNotMatch(controlsLine({ progress: progress(), held: 1, run: run({ status: 'paused' }) }), /Pause/);
});

test('steps that wait for the same reason come together, and a refused Continue is said', () => {
  const piece = (id: string, reason: string | null, action: string | null = 'Press Continue.') => ({ id, reason, action, waitingTaskId: id }) as JobPiece;
  const groups = waitingGroups([piece('a', 'No Codex.'), piece('b', 'Sign in.'), piece('c', 'No Codex.'), piece('d', 'No Codex.', 'Other.'), piece('e', null, null), piece('f', null, null)]);
  assert.deepEqual(groups.map((g) => g.map((p) => p.id)), [['a', 'c'], ['b'], ['d'], ['e'], ['f']]);

  assert.equal(resolvedText('continue', 1, 0), 'Continuing');
  assert.equal(resolvedText('continue', 14, 0), 'Continuing 14 steps');
  assert.equal(resolvedText('skip', 1, 0), 'Skipped');
  assert.equal(resolvedText('continue', 14, 5, 'Not waiting any more.'), '9 steps continue. 5 of 14 did not: Not waiting any more.');
  assert.equal(resolvedText('continue', 2, 1, 'Gone.'), '1 step continues. 1 of 2 did not: Gone.');
  assert.equal(resolvedText('continue', 3, 3, 'No answer.'), '3 of 3 did not: No answer.');
  assert.equal(resolvedText('continue', 1, 1, 'No answer.'), 'No answer.');
});

test('a piece has a name, a place to open and its findings in words', () => {
  assert.deepEqual(pieceName({ place: place({}), title: '' }), { name: '7.2 Flip-flop D', where: '' });
  assert.deepEqual(pieceName({ place: place({ kind: 'exercise', number: 'E5.1', title: 'Mappe', questionId: 'q' }), title: '' }), { name: 'Exercise E5.1', where: 'In Mappe.' });
  assert.deepEqual(pieceName({ place: null, title: 'esami.pdf' }), { name: 'esami.pdf', where: '' });
  const f = (id: string, label: string) => ({ id, label, status: 'open' as const });
  assert.equal(textLink('p1', { place: place({}), findings: [f('i1', 'A')] }), '/books/p1/manuscript/s1?issue=i1');
  assert.equal(textLink('p1', { place: place({}), findings: [f('i1', 'A'), f('i2', 'B')] }), '/books/p1/manuscript/s1');
  assert.equal(textLink('p1', { place: place({ kind: 'exam', questionId: 'q2' }), findings: [] }), '/books/p1/practice?tab=exam&q=q2');
  assert.equal(textLink('p1', { place: null, findings: [] }), null);
  assert.equal(findingsLine([f('1', 'Missing hypothesis'), f('2', 'Language mistake'), f('3', 'Missing hypothesis')]), '3 findings: Missing hypothesis (2); Language mistake');
  assert.equal(partLine({ progress: progress(), run: run() }, 'next', { total: 5, findings: 8 }), '8 findings in 5 sections and exercises');
  assert.equal(partLine({ progress: progress(), run: run() }, 'done', { total: 1, findings: 1 }), '1 finding fixed in 1 section or exercise');
  // A job that writes a book counts sections in its headline, and its pieces also hold exercises and other steps.
  const book = { progress: progress({ unit: 'section' }), run: run({ kind: 'generate' }) };
  assert.equal(partLine(book, 'next', { total: 336, findings: 0 }), '336 steps');
  assert.equal(partLine(book, 'done', { total: 1, findings: 0 }), '1 step');
  assert.equal(partLine(book, 'done', { total: 2, findings: 0, kinds: { file: 2 } }), '2 files');
  assert.equal(partLine(book, 'done', { total: 8, findings: 0, kinds: { section: 5, chapter: 1, step: 2 } }), '1 chapter, 5 sections and 2 other steps');
});

test('the block at the end names the next step of each kind of job', () => {
  const step = (r: Partial<RunSummary>, p: Partial<JobProgress> = {}, toAnswer = 7, marked = true) => nextStep({ run: run(r), progress: progress(p), toAnswer }, marked);
  assert.deepEqual(step({}), { title: 'The job goes on by itself.', text: 'Meanwhile 7 findings wait for your answer in Review.', more: '', go: { to: 'review', label: 'Go to Review' } });
  assert.equal(step({ status: 'completed' }, { done: 38 }).title, 'The job is done: 38 findings fixed, 1 could not be fixed.');
  assert.match(step({ status: 'cancelled' }, { done: 27, failed: 0 }).text, /^12 findings are not fixed and wait in Review\. 27 findings stay fixed, with Undo\.$/);
  // A job from before changes were recorded, or one whose changes are all decided, offers no Undo.
  assert.equal(step({ status: 'completed' }, { done: 38 }, 7, false).text, '');
  assert.match(step({ status: 'cancelled' }, { done: 27, failed: 0 }, 7, false).text, /27 findings stay fixed\.$/);
  const unit = { unit: 'section' as const, total: 12, done: 12, failed: 0 };
  assert.equal(step({ status: 'completed', kind: 'generate' }, unit).go.to, 'manuscript');
  assert.equal(step({ status: 'completed', kind: 'prepare' }, unit).go.to, 'outline');
  assert.equal(step({ status: 'completed', kind: 'review' }, unit).go.to, 'review');
  assert.equal(step({ status: 'failed', kind: 'generate' }, { ...unit, done: 9 }).text, '3 of 12 sections are not done. Finished work is kept.');
  assert.equal(step({ kind: 'generate' }, unit, 0).go.to, 'manuscript');
});
