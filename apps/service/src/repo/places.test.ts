import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { bookQuestionIds } from '@smartbuilder/content/questionIds';
import type { AppContext } from '../context.ts';
import { newId, now } from '../db/db.ts';
import { makeCtx, seedProject } from '../llm/testkit.ts';
import { buildContents } from '../routes/views.ts';
import { bookPlaces, listQuestions } from './index.ts';

let kit: ReturnType<typeof makeCtx>;
let ctx: AppContext;
beforeEach(() => { kit = makeCtx(); ctx = kit.ctx; seedProject(ctx); });
afterEach(() => kit.cleanup());

const chapter = (id: string, title: string, sections: string[]) => ({ id, slug: id, title, objectives: [], prerequisites: [], sections: sections.map((s) => ({ id: s, title: `Sezione ${s}`, objectives: [], topicIds: [], depth: 'standard', subsections: [] })) });
const outline = (...chapters: ReturnType<typeof chapter>[]) => ctx.db.insert('outline_revisions', { id: newId(), project_id: 'p1', outline: { chapters, exclusions: [], notation: '' }, origin: 'human', note: '', created_at: now() });
const text = (nodeId: string, markdown: string, status = 'current') => ctx.db.insert('content_revisions', { id: newId(), project_id: 'p1', node_id: nodeId, kind: 'section', markdown, origin: 'human', status, citations: {}, created_at: now() });
const question = (id: string, o: Record<string, unknown> = {}) => ctx.db.insert('questions', { id, project_id: 'p1', kind: 'exercise', origin: 'generated', statement: 'Calcola.', hint: '', solution: '1', difficulty: 'medio', topic_ids: [], status: 'draft', checks: [], rev: 1, chapter_id: 'c1', created_at: now(), updated_at: now(), ...o });

test('sections, introductions and questions have the numbers of the book, and the questions those of bookQuestionIds', () => {
  outline(chapter('c1', 'Limiti', ['s1', 's2']), chapter('c2', 'Derivate', ['s3']), chapter('c3', 'Integrali', ['s4']));
  text('s1', 'vecchio', 'superseded');
  text('s2', 'Testo.');
  text('c2', 'Introduzione.');
  // No text in chapter 3: only characters that JavaScript trims, and a proposal.
  text('s4', ' \n\t\u00a0\u2003\ufeff');
  text('s4', 'Proposta.', 'proposal');
  question('q10'); question('q2'); question('q3', { statement: '\n\u00a0 ' }); question('q4', { chapter_id: 'c2' }); question('q5', { chapter_id: 'c3' }); question('q6', { chapter_id: null }); question('q7', { chapter_id: 'gone' });
  question('x1', { kind: 'exam', exam_date: '2023-06-20', number: '2' }); question('x2', { kind: 'exam', exam_date: '2023-06-20', number: '1', chapter_id: 'c2' }); question('x3', { kind: 'exam', number: '1' });

  const places = bookPlaces(ctx, 'p1');
  assert.deepEqual(places.node('s2'), { kind: 'section', number: '1.2', title: 'Sezione s2', nodeId: 's2', questionId: null });
  assert.deepEqual(places.node('c2'), { kind: 'intro', number: '2', title: 'Derivate', nodeId: 'c2', questionId: null });
  assert.equal(places.node('gone'), null);
  assert.equal(places.question('gone'), null);

  const all = listQuestions(ctx, 'p1');
  const ids = bookQuestionIds(buildContents(ctx, 'p1').chapters, all);
  assert.deepEqual(Object.fromEntries(all.map((q) => [q.id, places.question(q.id)!.number])), Object.fromEntries(all.map((q) => [q.id, ids.get(q.id) ?? null])));
  assert.deepEqual(places.question('q2'), { kind: 'exercise', number: 'E1.1', title: 'Limiti', nodeId: 'c1', questionId: 'q2' });
  assert.deepEqual(['q10', 'q3', 'q4', 'q5', 'q6'].map((id) => places.question(id)!.number), ['E1.2', null, 'E2.1', null, null]);
  assert.deepEqual([places.question('x2')!.number, places.question('x2')!.kind, places.question('q6')!.title], ['X2023-2', 'exam', '']);

  const mixed: [string | null, string | null][] = [['gone', null], ['c1', 'q3'], ['s3', null], ['c1', 'x1'], ['c1', 'q10'], ['c2', null], ['s2', null], ['c1', 'q2'], ['c1', null], [null, 'q6'], ['s1', null], ['c2', 'q4']];
  assert.deepEqual(mixed.sort((a, b) => places.order(...a) - places.order(...b)).map(([n, q]) => q ?? n),
    ['c1', 's1', 's2', 'q2', 'q10', 'x1', 'q3', 'c2', 's3', 'q4', 'gone', 'q6']);
});

test('the numbers of the questions are not worked out for a caller that needs only sections', () => {
  outline(chapter('c1', 'Limiti', ['s1']));
  text('s1', 'Testo.');
  question('q1');
  const places = bookPlaces(ctx, 'p1');
  const read = ctx.db.all;
  let queries = 0;
  ctx.db.all = ((...a: Parameters<typeof read>) => { queries++; return read.apply(ctx.db, a); }) as typeof read;
  places.node('s1');
  places.order('s1', null);
  assert.equal(queries, 0);
  assert.equal(places.question('q1')!.number, 'E1.1');
  places.order('c1', 'q1');
  assert.equal(queries, 2, 'and once only');
});

test('a book with no outline has no places', () => {
  question('q1');
  const places = bookPlaces(ctx, 'p1');
  assert.equal(places.node('s1'), null);
  assert.deepEqual(places.question('q1'), { kind: 'exercise', number: null, title: '', nodeId: 'c1', questionId: 'q1' });
});
