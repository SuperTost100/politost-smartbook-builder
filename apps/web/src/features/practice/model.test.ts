import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { QuestionTab } from '@smartbuilder/domain';
import { countLine, filterOf, filterTitle, keepTyped, questionLabel, tabLine, targetLine } from './model.ts';

test('an address without a filter shows the folded list, and an unknown value is no filter', () => {
  assert.equal(filterOf(new URLSearchParams('tab=exam&q=q1')), null);
  assert.equal(filterOf(new URLSearchParams('need=nothing&status=x&search=%20')), null);
  assert.equal(filterOf(new URLSearchParams('need=garbled&search=limite'))?.search, 'limite');
});

test('the heading names a need only when nothing else filters', () => {
  assert.equal(filterTitle({ need: 'garbled' }, 'exercise', 681), '681 exercises look garbled');
  assert.equal(filterTitle({ need: 'garbled' }, 'exam', 1), '1 exam question looks garbled');
  assert.equal(filterTitle({ need: 'garbled', search: 'x' }, 'exercise', 3), '3 exercises match the filters');
});

test('counts leave out what is zero and say when a target is met', () => {
  assert.equal(countLine(22, 10, 4), '22 questions in 4 topics, 10 drafts');
  assert.equal(countLine(5, 5), '5 questions, all drafts');
  assert.equal(countLine(0, 0, 1), 'no questions');
  assert.equal(targetLine({ target: { wanted: 6, inBook: 6 } }), 'target 6, met');
  assert.equal(targetLine({ target: { wanted: 6, inBook: 4 } }), 'target 6, 2 missing');
  assert.equal(tabLine({ verified: 108, drafts: 721, draftsAsFound: 720, withIssue: 0 } as QuestionTab), '108 verified, 720 drafts taken from your files as they were, 1 other draft');
});

test('a question is called by its number in the book, then by the one of its file', () => {
  assert.equal(questionLabel({ bookId: 'E3.2', number: '1', examGroup: 'Giugno' }), 'E3.2');
  assert.equal(questionLabel({ bookId: null, number: '1', examGroup: 'Giugno' }), 'Giugno, no. 1');
  assert.equal(questionLabel({ bookId: null, number: null, examGroup: null }), 'No number yet');
});

test('after a save the draft takes the saved text, except what was typed since it left', () => {
  const sent = { statement: 'a', solution: 'b', topicIds: ['t1'] };
  const saved = { statement: 'A', solution: 'B', topicIds: ['t1'] };
  assert.deepEqual(keepTyped(sent, sent, saved), saved);
  assert.deepEqual(keepTyped({ ...sent, solution: 'b, more', topicIds: ['t1', 't2'] }, sent, saved), { statement: 'A', solution: 'b, more', topicIds: ['t1', 't2'] });
});
