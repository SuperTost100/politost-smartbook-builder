import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventKeys } from './events.ts';

test('a task that succeeded refreshes the topics, so a finished Map topics shows them without a reload', () => {
  const done = JSON.stringify({ type: 'task.state', data: { state: 'succeeded', kind: 'topics.map' } });
  assert.ok(eventKeys('task.state', done).includes('topics'));
  const running = JSON.stringify({ type: 'task.state', data: { state: 'running', kind: 'topics.map' } });
  assert.ok(!eventKeys('task.state', running).includes('topics'));
});

test('an event whose data has no type is read by its name', () => {
  assert.deepEqual(eventKeys('task.progress', 'not json'), ['run']);
  assert.deepEqual(eventKeys('message', 'not json'), []);
});
