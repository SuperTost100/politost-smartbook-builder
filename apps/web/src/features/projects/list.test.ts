import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookPoints, ProjectSummary } from '@smartbuilder/domain';
import { bookCounts, bookSummaryLine, groupBooks, shownPoints } from './list.ts';

const now = new Date(2026, 11, 26, 14, 58);
const at = (day: number, h = 10, min = 0) => new Date(2026, 11, day, h, min).toISOString();
const book = (id: string, more: Partial<Omit<ProjectSummary, 'points'>> = {}, points: Partial<BookPoints> = {}): ProjectSummary => ({
  id, slug: id, title: id, subject: 'S', authors: [], language: 'it', audience: '', goals: '', options: {} as ProjectSummary['options'], createdAt: at(1), updatedAt: at(2), archivedAt: null,
  stage: 'export', outlineRevId: 'o', activeRun: null, counts: { resources: 7, sections: 26, drafted: 26, questions: 88, openIssues: 0 }, ...more,
  points: { gate: null, toAnswer: 0, beingFixed: 0, groups: [], rewrites: 0, sources: 0, sectionsWithoutSource: 0, garbledQuestions: 0, textChanged: null, lastExport: null, lastFinalExport: at(4), changedSinceExport: 0, ...points },
});
const fixing: ProjectSummary['activeRun'] = { id: 'r', projectId: 'x', kind: 'regenerate', status: 'running', createdAt: at(26), finishedAt: null, counts: {}, waiting: null, warnings: [], fixesIssues: true, title: 'Fixing 3 findings', progress: { unit: 'finding', total: 3, done: 1, now: 1, queued: 1, failed: 0 } };
const ids = (l: { p: ProjectSummary }[]) => l.map((b) => b.p.id);

test('books that need the author come first: stopped, then with a job, then by the last change of the text', () => {
  const g = groupBooks([
    book('old', {}, { toAnswer: 2, textChanged: { at: at(3), by: 'ai' } }), book('done'), book('new', {}, { toAnswer: 1, textChanged: { at: at(20), by: 'author' } }),
    book('busy', { activeRun: fixing }, { toAnswer: 1, beingFixed: 2 }), book('only-job', { activeRun: fixing }, { beingFixed: 3 }),
    book('gate', {}, { gate: { kind: 'outline', runId: 'r', taskId: 't', chapterId: null, chapterNumber: null, reason: '', since: at(25) } }), book('away', { archivedAt: at(5) }, { toAnswer: 4 }),
  ], '', now);
  assert.deepEqual([ids(g.you), ids(g.work), ids(g.nothing), ids(g.archived), g.total], [['gate', 'busy', 'new', 'old'], ['only-job'], ['done'], ['away'], 6]);
});

test('Find a book reads the title and the subject, without accents and capitals', () => {
  const books = [book('a', { title: 'Elettricità e Magnetismo' }), book('b', { title: 'Fisica 1', subject: 'Meccanica' }), book('c', { title: 'Chimica', archivedAt: at(3) })];
  const found = (q: string) => { const g = groupBooks(books, q, now); return [...ids(g.you), ...ids(g.nothing), ...ids(g.archived)]; };
  assert.deepEqual([found('elettricita MAG'), found('mecc'), found('chimica'), found(' '), found('x1')], [['a'], ['b'], ['c'], ['a', 'b', 'c'], []]);
});

test('the counts of a card say who changed the text last, or when a finished book was exported', () => {
  const say = (p: ProjectSummary) => bookCounts(groupBooks([p], '', now).you[0] ?? groupBooks([p], '', now).work[0]!, now);
  assert.equal(say(book('b', {}, { toAnswer: 1, textChanged: { at: at(3), by: 'ai' } })), '7 sources, 26 sections, 88 questions, text last changed on 3 Dec by AI');
  assert.equal(say(book('b', { activeRun: fixing }, { beingFixed: 3, textChanged: { at: at(26, 9), by: 'ai', runId: 'r' } })), '7 sources, 26 sections, 88 questions, text last changed today by the fix job');
  // The change is older than the job that runs now, or nobody knows which job made it.
  for (const runId of ['before', undefined]) assert.match(say(book('b', { activeRun: fixing }, { beingFixed: 3, textChanged: { at: at(26, 9), by: 'ai', runId } })), /changed today by AI$/);
  assert.equal(say(book('b', {}, { garbledQuestions: 5 })), '7 sources, 26 sections, 88 questions, exported on 4 Dec');
  assert.equal(say(book('b', { stage: 'drafting', counts: { resources: 2, sections: 31, drafted: 5, questions: 0, openIssues: 0 } }, { textChanged: { at: at(25, 23, 40), by: 'author' } })), '2 sources, 31 sections planned, 5 written, text last changed yesterday by you');
  assert.equal(say(book('b', { stage: 'sources', outlineRevId: null, counts: { resources: 1, sections: 0, drafted: 0, questions: 0, openIssues: 0 } })), '1 source');
});

test('a book with nothing open has one line', () => {
  assert.equal(bookSummaryLine(groupBooks([book('b')], '', now).nothing[0]!, now), 'Exported on 4 Dec, 26 sections, 88 questions');
});

test('a card shows four points at most', () => {
  const points = Array.from({ length: 6 }, (_, i) => ({ step: 'review' as const, text: String(i), action: { label: '', to: '' } }));
  assert.deepEqual([shownPoints(points).shown.length, shownPoints(points).more, shownPoints(points.slice(0, 4)).shown.length, shownPoints(points.slice(0, 4)).more], [3, 3, 4, 0]);
});
