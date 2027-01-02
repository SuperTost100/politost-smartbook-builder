import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canRetryTask, dayTime, onDay, retryableCount, runTitle, shortDay, waited } from './format.ts';

test('a job has the name the service gave it, and the name of its kind when it has none', () => {
  assert.equal(runTitle({ kind: 'regenerate', fixesIssues: true, title: 'Fixing 39 findings' }), 'Fixing 39 findings');
  assert.equal(runTitle({ kind: 'regenerate', fixesIssues: true }), 'Fixing findings');
  assert.equal(runTitle({ kind: 'generate' }), 'Writing the book');
});

test('days and times read as in a sentence, also across midnight and a new year', () => {
  const now = new Date(2027, 0, 1, 14, 40);
  const at = (...d: [number, number, number, number, number]) => new Date(...d).toISOString();
  assert.equal(dayTime(at(2027, 0, 1, 0, 5), now), 'today at 00:05');
  assert.equal(dayTime(at(2026, 11, 31, 23, 40), now), 'yesterday at 23:40');
  assert.equal(dayTime(at(2027, 0, 2, 9, 0), now), 'tomorrow at 09:00');
  assert.equal(shortDay(at(2026, 11, 4, 10, 0), now), '4 Dec 2026');
  assert.equal(onDay(at(2026, 11, 4, 10, 0), new Date(2026, 11, 24)), 'on 4 Dec');
  assert.equal(onDay(at(2027, 0, 1, 10, 0), now), 'today');
  assert.equal(waited(at(2026, 11, 31, 23, 40), now), '15 hours');
  assert.equal(waited(at(2027, 0, 1, 13, 39), now), '1 hour');
  assert.equal(waited(at(2026, 11, 29, 14, 0), now), '3 days');
  assert.equal(waited(at(2027, 0, 1, 14, 40), now), 'less than a minute');
});

test('a failed or completed run offers Retry for its cancelled tasks; a run the author cancelled does not', () => {
  const counts = { succeeded: 2, cancelled: 2 };
  assert.equal(retryableCount({ status: 'failed', counts }), 2);
  assert.equal(canRetryTask({ status: 'failed' }, { state: 'cancelled', error: null }), true);
  // A task that never ran because an earlier one failed waits for that one: Retry on it alone would do nothing.
  assert.equal(canRetryTask({ status: 'failed' }, { state: 'cancelled', error: { message: 'Not run: an earlier task failed.', blocked: true } }), false);
  assert.equal(retryableCount({ status: 'cancelled', counts }), 0);
  assert.equal(canRetryTask({ status: 'cancelled' }, { state: 'cancelled', error: null }), false);
  assert.equal(retryableCount({ status: 'completed', counts: { failed: 1, interrupted: 1, succeeded: 3 } }), 2);
  // A Retry of one task while another was still stopping after a cancel can end the run completed with that other one cancelled.
  assert.equal(retryableCount({ status: 'completed', counts: { succeeded: 2, cancelled: 1 } }), 1);
});
