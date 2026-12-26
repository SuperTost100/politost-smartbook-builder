import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canRetryTask, retryableCount, runPill, runTitle } from './format.ts';

test('a review run is named for what it was started for', () => {
  assert.equal(runTitle({ kind: 'review', reviewScope: { mode: 'changed' } }), 'Reviewing');
  assert.equal(runTitle({ kind: 'review', reviewScope: { mode: 'sweep' } }), 'Reviewing and sweeping');
  assert.equal(runTitle({ kind: 'review', reviewScope: { mode: 'full' } }), 'Full review');
  assert.equal(runTitle({ kind: 'review', reviewScope: { mode: 'recheck' } }), 'Second opinion');
  assert.equal(runTitle({ kind: 'review', reviewScope: { exercises: 1 } }), 'Checking 1 exercise');
  assert.equal(runTitle({ kind: 'review', reviewScope: { exercises: 12 } }), 'Checking 12 exercises');
});

test('a run without a recorded scope keeps the name of its kind', () => {
  assert.equal(runTitle({ kind: 'review', reviewScope: null }), 'Reviewing');
  assert.equal(runTitle({ kind: 'review' }), 'Reviewing');
  assert.equal(runTitle({ kind: 'generate', reviewScope: null }), 'Drafting');
  assert.equal(runTitle({ kind: 'regenerate', fixesIssues: true }), 'Fixing issues');
  assert.equal(runTitle({ kind: 'regenerate', fixesIssues: false }), 'Regenerating');
  const run = { id: 'r', projectId: 'p', kind: 'regenerate', status: 'running', createdAt: '', finishedAt: null, counts: { running: 1, succeeded: 2 }, waiting: null, warnings: [] } as const;
  assert.equal(runPill({ ...run, warnings: [], fixesIssues: true }).text, 'Fixing 2/3', 'the pill and the Run screen use the same word');
  assert.equal(runPill({ ...run, warnings: [], fixesIssues: false }).text, 'Regenerating 2/3');
  assert.equal(runTitle({ kind: 'regenerate' }), 'Regenerating');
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
