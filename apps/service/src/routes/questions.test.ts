import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import type { QuestionDetail, QuestionList, QuestionOverview } from '@smartbuilder/domain';
import { newId, now } from '../db/db.ts';
import { questionNeeds } from '../repo/index.ts';
import { projectBody, startApp, type TestApp } from './testkit.ts';

let t: TestApp;
let P: string;
beforeEach(async () => {
  t = await startApp();
  P = (await t.req('POST', '/api/projects', projectBody('domande'))).body.id;
  for (const [id, name, priority] of [['t-lim', 'Limiti', 'high'], ['t-der', 'Derivate', 'normal'], ['t-old', 'Serie di Fourier', 'normal']]) {
    t.ctx.db.insert('topics', { id, project_id: P, name, priority });
  }
  const outline = { chapters: [
    { id: 'c1', slug: 'limiti', title: 'Limiti', sections: [{ id: 's1', title: 'Limiti', topicIds: ['t-lim'] }] },
    { id: 'c2', slug: 'derivate', title: 'Derivate', sections: [{ id: 's2', title: 'Derivate', topicIds: ['t-der', 't-lim'] }] },
  ] };
  const rev = (await t.req('PUT', `/api/projects/${P}/outline`, { outline, baseRevId: null })).body;
  await t.req('POST', `/api/projects/${P}/outline/approve`, { revId: rev.id });
  t.ctx.db.insert('content_revisions', { id: newId(), project_id: P, node_id: 's1', kind: 'section', markdown: 'Testo.', origin: 'human', status: 'current', citations: {}, created_at: now() });
  t.ctx.db.insert('resources', { id: 'r1', project_id: P, kind: 'pdf', role: 'exams', filename: 'temi.pdf', sha256: 'x', size: 1, path: 'x', created_at: now() });
  for (const idx of [0, 1]) t.ctx.db.insert('pages', { resource_id: 'r1', idx, label: String(idx + 1), text: 'Testo', quality: 'good' });
});
afterEach(async () => { await t.close(); });

// Only the planned tasks are looked at here, so the queue does not start them.
const parkQueue = () => { (t.ctx.queue as unknown as { wake(): void }).wake = () => undefined; };

let n = 0;
function q(o: Record<string, unknown> = {}): string {
  const id = `q${String(++n).padStart(4, '0')}`;
  t.ctx.db.insert('questions', { id, project_id: P, kind: 'exercise', origin: 'generated', statement: 'Calcola $x^2$.', hint: '', solution: 'Vale $1$.', topic_ids: ['t-lim'], chapter_id: 'c1', status: 'verified', rev: 1, created_at: now(), updated_at: now(), ...o });
  return id;
}
const fromFile = (o: Record<string, unknown> = {}) => q({ origin: 'authentic', resource_id: 'r1', page_from: 0, page_to: 0, exam_group: 'Giugno', number: String(n), chapter_id: null, status: 'draft', ...o });
const overview = async () => (await t.req('GET', `/api/projects/${P}/questions/overview`)).body as QuestionOverview;
const list = async (query: string) => (await t.req('GET', `/api/projects/${P}/questions/list?${query}`)).body as QuestionList;
const detail = async (id: string, query = '') => (await t.req('GET', `/api/questions/${id}?${query}`)).body as QuestionDetail;
const readAgain = (body: unknown) => t.req('POST', `/api/projects/${P}/questions/read-again`, body);

test('overview: every question has one place, the target counts only what the book holds, and each reason is counted once', async () => {
  q(); q({ status: 'draft' });
  q({ chapter_id: 'c2', topic_ids: ['t-lim', 't-der'] }); // the first topic its own chapter treats
  fromFile({ statement: 'Sia f(x) = x2 + 1.' });
  fromFile({ topic_ids: ['gone'], solution: '' });
  fromFile({ topic_ids: ['t-old'] });
  q({ kind: 'exam' });
  const { exercise, exam } = await overview();
  assert.deepEqual([exercise.total, exercise.verified, exercise.drafts, exercise.inBook, exam.total], [6, 2, 4, 2, 1]);
  assert.deepEqual(exercise.needs, { garbled: 1, noSolution: 1, noTopic: 1, removedTopic: 1 });
  assert.deepEqual([exercise.garbledInBook, exercise.garbledFromFiles, exercise.draftsAsFound], [0, 1, 3]);
  assert.deepEqual(exercise.chapters.map((c) => [c.title, c.questions, c.topics.map((p) => [p.name, p.questions, p.drafts, p.target?.inBook])]),
    [['Limiti', 3, [['Limiti', 3, 2, 2]]], ['Derivate', 1, [['Derivate', 0, 0, 0], ['Limiti', 1, 0, 2]]]]);
  assert.ok(exercise.chapters[0]!.topics[0]!.target!.wanted > exercise.chapters[1]!.topics[0]!.target!.wanted, 'a topic often on the exam has its own target');
  assert.equal(exam.chapters[0]!.topics[0]!.target, null, 'exam practice has no target');
  assert.equal(exercise.noTopic.questions, 1);
  assert.deepEqual(exercise.removed.map((r) => [r.name, r.questions]), [['Serie di Fourier', 1]]);
  const placed = exercise.chapters.reduce((s, c) => s + c.questions, 0) + exercise.noTopic.questions + exercise.removed.reduce((s, r) => s + r.questions, 0);
  assert.equal(placed, exercise.total);
});

test('needs of a book follow the text: a corrected question is not garbled any more', async () => {
  const id = fromFile({ statement: 'Sia f(x) = x2 + 1.' });
  assert.equal(questionNeeds(t.ctx, P).garbled, 1);
  assert.equal((await t.req('PATCH', `/api/questions/${id}`, { rev: 1, statement: 'Sia $f(x) = x^2 + 1$.' })).status, 200);
  assert.deepEqual(questionNeeds(t.ctx, P), { garbled: 0, noSolution: 0, noTopic: 0, removedTopic: 0 });
});

test('list: 25 at a time, by place, by need and by search without accents', async () => {
  for (let i = 0; i < 30; i++) q();
  const bad = fromFile({ statement: 'La velocità vale x2.', solution: '' });
  const { exercise } = await overview();
  const place = exercise.chapters[0]!.topics[0]!.place;
  const first = await list(`kind=exercise&place=${encodeURIComponent(place)}`);
  assert.deepEqual([first.total, first.items.length], [31, 25]);
  assert.equal((await list(`kind=exercise&offset=25&place=${encodeURIComponent(place)}`)).items.length, 6);
  assert.equal(first.items[0]!.bookId, 'E1.1');
  const found = await list('search=VELOCITA');
  assert.deepEqual(found.items.map((i) => [i.id, i.bookId, i.needs]), [[bad, null, ['garbled', 'no-solution']]]);
  assert.deepEqual((await list('need=no-solution')).readAgain, { questions: 1, pages: 1, files: 1, inBook: 0 });
  assert.equal((await t.req('GET', `/api/projects/${P}/questions/list?need=wrong`)).status, 400);
});

test('one question: its neighbours in the filter, also after it left the filter', async () => {
  const ids = [1, 2, 3].map(() => fromFile({ statement: 'Vale x2.' }));
  fromFile({ kind: 'exam', statement: 'Vale x2.' }); // the other tab, so not a neighbour, also when the link names no tab
  const mid = await detail(ids[1]!, 'need=garbled');
  assert.deepEqual(mid.at, { index: 1, total: 3, previous: ids[0], next: ids[2] });
  assert.deepEqual([mid.garbled, mid.source?.filename, mid.source?.pages, mid.readAgain], [['statement'], 'temi.pdf', [{ idx: 0, label: '1' }], { possible: true, why: null, pages: 1 }]);
  await t.req('PATCH', `/api/questions/${ids[1]}`, { rev: 1, statement: 'Vale $x^2$.' });
  const after = await detail(ids[1]!, 'need=garbled');
  assert.deepEqual(after.at, { index: null, total: 2, previous: ids[0], next: ids[2] });
  assert.equal(after.readAgain.why, 'edited');
  assert.equal((await detail(q())).readAgain.why, 'no-page');
});

test('read again: skips the text the author edited and the hint-only ones, shares a call per paper, and is not started twice', async () => {
  parkQueue();
  const a = fromFile({ statement: 'Vale x2.', imported_at: now() });
  const b = fromFile({ statement: 'Vale x3.', chapter_id: 'c1' });
  const alone = fromFile({ statement: 'Vale x4.', exam_group: 'Luglio' });
  fromFile({ statement: 'Vale x5.', edited_at: now() });
  fromFile({ hint: 'Usa x2.' });
  q({ statement: 'Vale x6.' });
  assert.equal((await overview()).exercise.needs.garbled, 6);
  const run = await readAgain({ filter: { need: 'garbled' } });
  assert.equal(run.status, 200);
  assert.equal(run.body.title, 'Reading 3 questions again');
  const tasks = t.ctx.db.all<{ kind: string; input: string }>('SELECT kind, input FROM tasks WHERE run_id = ? ORDER BY rowid', run.body.id).map((x) => ({ kind: x.kind, input: JSON.parse(x.input) }));
  assert.deepEqual(tasks.filter((x) => x.kind === 'question.session').map((x) => [x.input.questionIds, x.input.again]), [[[a, b], true]]);
  assert.deepEqual(tasks.filter((x) => x.kind === 'question.import').map((x) => [x.input.questionId, x.input.again]), [[a, true], [b, true], [alone, true]]);
  assert.deepEqual(tasks.filter((x) => x.kind === 'question.verify').map((x) => x.input.questionId), [b], 'only the one in the book is checked');
  assert.equal((await readAgain({ questionIds: [a] })).body.id, run.body.id, 'a second click gets the job that reads it');
  assert.equal((await list('need=garbled')).readAgain.questions, 0);
  assert.equal((await overview()).exercise.busy.now + (await overview()).exercise.busy.queued, 3);
  const none = await readAgain({ questionIds: [q()] });
  assert.equal(none.status, 409);
  assert.equal((await readAgain({})).status, 400);
});

test('read again: a long paper is read in several calls', async () => {
  parkQueue();
  for (let i = 0; i < 30; i++) fromFile({ statement: 'Vale x2.' });
  const run = (await readAgain({ filter: { kind: 'exercise', need: 'garbled' } })).body;
  const sizes = t.ctx.db.all<{ input: string }>(`SELECT input FROM tasks WHERE run_id = ? AND kind = 'question.session' ORDER BY rowid`, run.id).map((x) => JSON.parse(x.input).questionIds.length);
  assert.deepEqual(sizes, [12, 12, 6]);
});

test('one question asked for from a book is refused when it belongs to another book', async () => {
  const id = q();
  const other = (await t.req('POST', '/api/projects', projectBody('altro'))).body.id;
  assert.equal((await t.req('GET', `/api/questions/${id}?project=${P}`)).status, 200);
  const refused = await t.req('GET', `/api/questions/${id}?project=${other}`);
  assert.deepEqual([refused.status, refused.body.error.code, refused.body.error.message], [404, 'not_found', 'This question is not in this book.']);
});

test('read again: progress counts every question once, and one in the book is done after its check', async () => {
  parkQueue();
  const plain = fromFile({ statement: 'Vale x2.' });
  const inBook = fromFile({ statement: 'Vale x3.', chapter_id: 'c1' });
  const alone = fromFile({ statement: 'Vale x4.', exam_group: 'Luglio' });
  const run = (await readAgain({ filter: { need: 'garbled' } })).body;
  const set = (key: string, state: string) => t.ctx.db.run('UPDATE tasks SET state = ? WHERE run_id = ? AND key = ?', state, run.id, key);
  const progress = async () => [(await t.req('GET', `/api/runs/${run.id}`)).body.progress, (await t.req('GET', `/api/runs/${run.id}/job`)).body.progress];
  const both = (done: number, now: number, queued: number, failed: number) => Array.from({ length: 2 }, () => ({ unit: 'question', total: 3, done, now, queued, failed }));
  assert.deepEqual(await progress(), both(0, 0, 3, 0));
  set(`import:${plain}`, 'succeeded'); set(`import:${inBook}`, 'succeeded'); set(`import:${alone}`, 'running');
  assert.deepEqual(await progress(), both(1, 1, 1, 0), 'the one in the book still waits for its check');
  set(`import:${alone}`, 'failed'); set(`verify:${inBook}`, 'running');
  assert.deepEqual(await progress(), both(1, 1, 0, 1));
  set(`verify:${inBook}`, 'succeeded');
  assert.deepEqual(await progress(), both(2, 0, 0, 1));
});

test('a question without a statement is neither verified nor put in the book', async () => {
  const empty = q({ statement: ' \n', chapter_id: null, status: 'draft' });
  for (const patch of [{ status: 'verified' }, { chapterId: 'c1' }, { statement: '', status: 'verified' }]) {
    const res = await t.req('PATCH', `/api/questions/${empty}`, { rev: 1, ...patch });
    assert.equal(res.status, 400, JSON.stringify(patch));
    assert.match(res.body.error.message, /no statement/);
  }
  assert.equal((await t.req('POST', `/api/projects/${P}/questions`, { statement: '', chapterId: 'c1' })).status, 400);
  // The chapter it is in already, sent back with a save, is no move into it.
  const old = q({ statement: '', status: 'draft' });
  assert.equal((await t.req('PATCH', `/api/questions/${old}`, { rev: 1, hint: 'Nota.', chapterId: 'c1' })).status, 200);
  assert.equal((await t.req('PATCH', `/api/questions/${empty}`, { rev: 1, statement: 'Calcola.', chapterId: 'c1', status: 'verified' })).status, 200);
});

test('a search for a number lists the question with exactly that number first', async () => {
  const ids = Array.from({ length: 21 }, () => q());
  const { items } = await list('search=e1.2');
  assert.deepEqual(items.map((i) => i.bookId), ['E1.2', 'E1.20', 'E1.21']);
  assert.equal(items[0]!.id, ids[1]);
});
