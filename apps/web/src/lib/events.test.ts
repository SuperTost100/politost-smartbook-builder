import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { eventKeys, refreshKeys } from './events.ts';

test('a task that succeeded refreshes the topics, so a finished Map topics shows them without a reload', () => {
  const done = JSON.stringify({ type: 'task.state', data: { state: 'succeeded', kind: 'topics.map' } });
  assert.ok(eventKeys('task.state', done).includes('topics'));
  const running = JSON.stringify({ type: 'task.state', data: { state: 'running', kind: 'topics.map' } });
  assert.ok(!eventKeys('task.state', running).includes('topics'));
});

test('a task that ends refreshes the issues it was fixing, also when it failed and its run goes on', () => {
  const keys = (state: string) => eventKeys('task.state', JSON.stringify({ type: 'task.state', data: { state, kind: 'section.revise' } }));
  for (const state of ['succeeded', 'failed', 'cancelled', 'skipped']) {
    assert.ok(keys(state).includes('issues') && keys(state).includes('section'), state);
  }
  assert.ok(!keys('running').includes('issues'));
});

test('a task that writes a section refreshes the chapter list when it starts, and the check of a question does not', () => {
  const keys = (kind: string, state: string) => eventKeys('task.state', JSON.stringify({ type: 'task.state', data: { state, kind } }));
  assert.ok(keys('section.revise', 'running').includes('contents') && keys('section.revise', 'running').includes('section'));
  assert.ok(keys('chapter.intro', 'succeeded').includes('contents'));
  assert.ok(!keys('question.verify', 'running').includes('contents') && !keys('question.verify', 'succeeded').includes('contents'));
});

test('an event whose data has no type is read by its name', () => {
  assert.deepEqual(eventKeys('task.progress', 'not json'), ['run']);
  assert.deepEqual(eventKeys('message', 'not json'), []);
});

test('events that arrive during a download wait for it, then the list is read once more', async () => {
  // Audit of 26 December 2026: during a fix run every event started the lists over, and the old downloads went on beside the new ones.
  const qc = new QueryClient();
  let running = 0; let most = 0; let calls = 0;
  const finish: (() => void)[] = [];
  const observer = new QueryObserver(qc, { queryKey: ['questions', 'p1'], queryFn: async () => {
    calls++; running++; most = Math.max(most, running);
    await new Promise<void>((r) => finish.push(r));
    running--;
    return calls;
  } });
  const stop = observer.subscribe(() => {});
  const settle = () => new Promise((r) => setTimeout(r, 5));
  await settle();
  // Another book's list under the same key is idle, so it does not wait for this download.
  qc.setQueryData(['questions', 'p2'], 1);
  let pending = refreshKeys(qc, [['questions'], ['topics']]);
  assert.equal(qc.getQueryState(['questions', 'p2'])!.isInvalidated, true);
  // A new event names the list again while it waits, and a reconnect names everything: still one more read, not three.
  pending = refreshKeys(qc, [...pending, ['questions'], []]);
  assert.deepEqual(pending, [['questions', 'p1']]);
  pending = [...pending, ['questions'], []];
  finish[0](); await settle();
  assert.deepEqual(refreshKeys(qc, pending), [], 'the change that came during the download is read after it');
  await settle(); finish[1](); await settle();
  assert.deepEqual([calls, most], [2, 1]);
  stop(); qc.clear();
});

test('a task that fixes findings and ends refreshes their lists and the open one, and no other task does', () => {
  const keys = (kind: string, state: string) => eventKeys('task.state', JSON.stringify({ type: 'task.state', data: { state, kind } }));
  const shown = (k: string[]) => k.includes('finding-list') && k.includes('finding');
  // When its run goes on, a task that failed changes neither a finding nor the run, so this event is the only news.
  for (const kind of ['section.revise', 'section.figures', 'question.revise', 'figure.plot', 'enrich.graph']) {
    for (const state of ['succeeded', 'failed', 'cancelled', 'skipped']) assert.ok(shown(keys(kind, state)), `${kind} ${state}`);
    assert.ok(!keys(kind, 'running').includes('finding-list') && !keys(kind, 'retry_wait').includes('finding-list'), kind);
  }
  // A check or the writing of a book ends tasks by the hundred, and they hold no finding.
  for (const kind of ['question.verify', 'section.draft', 'chapter.review']) assert.ok(!keys(kind, 'succeeded').includes('finding-list'), kind);
});

test('a saved section refreshes the finding lists, because the text rules are read again on it', () => {
  assert.ok(eventKeys('content.saved', JSON.stringify({ type: 'content.saved', data: { nodeId: 's1' } })).includes('finding-list'));
});
