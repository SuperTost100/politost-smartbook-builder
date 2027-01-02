import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Db, newId, now } from '../db/db.ts';
import { Events } from '../events.ts';
import { Queue, TaskError, WaitForUser } from './queue.ts';

/** What a test started. A test that fails half-way never reaches its own stop(), and a timer left running keeps the whole test run alive. */
const started: (() => void)[] = [];
afterEach(() => { for (const stop of started.splice(0)) stop(); });

function newQueue(...args: ConstructorParameters<typeof Queue>) {
  const queue = new Queue(...args);
  started.push(() => void queue.stop());
  return queue;
}

function repeat(fn: () => void) {
  const timer = setInterval(fn, 10);
  started.push(() => clearInterval(timer));
  return timer;
}

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'sbq-'));
  const file = join(dir, 'db.sqlite');
  const db = new Db(file);
  const projectId = newId();
  db.insert('projects', { id: projectId, slug: 'p', title: 'P', subject: 'S', created_at: now(), updated_at: now() });
  const events = new Events(db);
  const queue = newQueue(db, events, () => 2);
  return { db, events, queue, projectId, file };
}

async function until(fn: () => boolean, ms = 5000) {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
}

test('runs dependencies in order and passes results', async () => {
  const { queue, projectId } = setup();
  const order: string[] = [];
  queue.register('a', async (t) => { order.push(t.task.key); return { value: t.task.key }; });
  queue.register('b', async (t) => { order.push(t.task.key); return { got: t.deps }; });
  const runId = queue.createRun(projectId, 'generate', [
    { kind: 'a', key: 'one', label: 'one' },
    { kind: 'a', key: 'two', label: 'two' },
    { kind: 'b', key: 'join', label: 'join', deps: ['one', 'two'] },
  ]);
  queue.start();
  await until(() => queue.runSummary(runId)!.status === 'completed');
  await queue.stop();
  assert.equal(order.at(-1), 'join');
  const join = queue.tasks(runId).find((t) => t.kind === 'b')!;
  assert.equal(join.state, 'succeeded');
});

test('retries temporary failures, then fails; quota waits keep attempts', async () => {
  const { queue, projectId, db } = setup();
  let calls = 0;
  queue.register('flaky', async () => { calls++; throw new TaskError('boom', 'temporary'); });
  queue.register('quota', async () => { throw new TaskError('limit', 'quota', undefined, 60_000); });
  const runId = queue.createRun(projectId, 'generate', [
    { kind: 'flaky', key: 'f', label: 'f', maxAttempts: 2 },
    { kind: 'quota', key: 'q', label: 'q' },
  ]);
  // Make backoff immediate for the test.
  const tick = repeat(() => db.run(`UPDATE tasks SET retry_at = 0 WHERE key = 'f' AND state = 'retry_wait'`));
  queue.start();
  await until(() => queue.tasks(runId).find((t) => t.kind === 'flaky')!.state === 'failed');
  await until(() => queue.tasks(runId).find((t) => t.kind === 'quota')!.state === 'retry_wait');
  clearInterval(tick);
  await queue.stop();
  assert.equal(calls, 2);
  const q = queue.tasks(runId).find((t) => t.kind === 'quota')!;
  assert.equal(q.attempts, 0);
  assert.equal(q.waitReason, 'limit');
});

test('gates wait for the author and dependents start after continue', async () => {
  const { queue, projectId } = setup();
  queue.register('gate', async () => { throw new WaitForUser('Review chapter 1', 'Press Continue'); });
  queue.register('work', async () => 'done');
  const runId = queue.createRun(projectId, 'generate', [
    { kind: 'gate', key: 'g', label: 'gate' },
    { kind: 'work', key: 'w', label: 'after gate', deps: ['g'] },
  ]);
  queue.start();
  await until(() => queue.runSummary(runId)!.status === 'waiting');
  assert.equal(queue.runSummary(runId)!.waiting?.reason, 'Review chapter 1');
  const gateId = queue.tasks(runId).find((t) => t.kind === 'gate')!.id;
  queue.resolve(gateId, 'continue');
  await until(() => queue.runSummary(runId)!.status === 'completed');
  await queue.stop();
});

test('a crash mid-task requeues the task on restart without repeating finished work', async () => {
  const { db, events, queue, projectId } = setup();
  let firstRuns = 0;
  queue.register('first', async () => { firstRuns++; return 1; });
  queue.register('slow', () => new Promise(() => {}));
  const runId = queue.createRun(projectId, 'generate', [
    { kind: 'first', key: 'a', label: 'a' },
    { kind: 'slow', key: 'b', label: 'b', deps: ['a'] },
  ]);
  queue.start();
  await until(() => queue.tasks(runId).find((t) => t.kind === 'slow')!.state === 'running');
  // Simulate a crash: drop the queue object without stopping it cleanly.
  await queue.stop();
  db.run(`UPDATE tasks SET state = 'running' WHERE key = 'b'`);
  const queue2 = newQueue(db, events, () => 2);
  let resumed = false;
  queue2.register('first', async () => { firstRuns++; return 1; });
  queue2.register('slow', async () => { resumed = true; return 2; });
  queue2.start();
  await until(() => queue2.runSummary(runId)!.status === 'completed');
  await queue2.stop();
  assert.equal(firstRuns, 1);
  assert.ok(resumed);
});

test('cancel stops running work and keeps committed results', async () => {
  const { queue, projectId } = setup();
  queue.register('quick', async () => 'ok');
  queue.register('hang', (t) => new Promise((_, reject) => t.signal.addEventListener('abort', () => reject(new Error('aborted')))));
  const runId = queue.createRun(projectId, 'generate', [
    { kind: 'quick', key: 'q', label: 'q' },
    { kind: 'hang', key: 'h', label: 'h', deps: ['q'] },
    { kind: 'quick', key: 'later', label: 'later', deps: ['h'] },
  ]);
  queue.start();
  await until(() => queue.tasks(runId).find((t) => t.kind === 'hang')!.state === 'running');
  queue.cancel(runId);
  await until(() => queue.runSummary(runId)!.status === 'cancelled');
  await queue.stop();
  const states = Object.fromEntries(queue.tasks(runId).map((t) => [t.label, t.state]));
  assert.deepEqual(states, { q: 'succeeded', h: 'cancelled', later: 'cancelled' });
});

test('pause lets running tasks finish and dispatches nothing new', async () => {
  const { queue, projectId } = setup();
  let release!: () => void;
  queue.register('hold', () => new Promise((r) => { release = () => r('ok'); }));
  queue.register('next', async () => 'ok');
  const runId = queue.createRun(projectId, 'generate', [
    { kind: 'hold', key: 'h', label: 'h' },
    { kind: 'next', key: 'n', label: 'n', deps: ['h'] },
  ]);
  queue.start();
  await until(() => queue.tasks(runId).find((t) => t.kind === 'hold')!.state === 'running');
  queue.pause(runId);
  assert.equal(queue.runSummary(runId)!.status, 'pausing');
  release();
  await until(() => queue.runSummary(runId)!.status === 'paused');
  assert.equal(queue.tasks(runId).find((t) => t.kind === 'next')!.state, 'queued');
  queue.resume(runId);
  await until(() => queue.runSummary(runId)!.status === 'completed');
  await queue.stop();
});

test('a failure blocks everything downstream, however deep: A -> B -> C fails the run', async () => {
  const { queue, projectId } = setup();
  queue.register('boom', async () => { throw new TaskError('no', 'fatal'); });
  queue.register('work', async () => 'ok');
  const runId = queue.createRun(projectId, 'generate', [
    { kind: 'boom', key: 'a', label: 'a' },
    { kind: 'work', key: 'b', label: 'b', deps: ['a'] },
    { kind: 'work', key: 'c', label: 'c', deps: ['b'] },
  ]);
  queue.start();
  await until(() => queue.runSummary(runId)!.status === 'failed');
  await queue.stop();
  const tasks = queue.tasks(runId);
  assert.deepEqual(tasks.map((t) => t.state), ['failed', 'cancelled', 'cancelled']);
  assert.equal(tasks[1].error?.message, 'Not run: an earlier task failed.');
  assert.ok(tasks[1].finishedAt);
});

test('a plain retry puts a blocked task back without its old finish time', async () => {
  const { queue, projectId } = setup();
  queue.register('boom', async () => { throw new TaskError('no', 'fatal'); });
  queue.register('work', async () => 'ok');
  const runId = queue.createRun(projectId, 'generate', [
    { kind: 'boom', key: 'a', label: 'a' },
    { kind: 'work', key: 'b', label: 'b', deps: ['a'] },
  ]);
  queue.start();
  await until(() => queue.runSummary(runId)!.status === 'failed');
  await queue.stop();
  queue.retry(runId);
  const b = queue.tasks(runId)[1];
  assert.equal(b.state, 'queued');
  assert.equal(b.finishedAt ?? null, null);
});

test('a task waiting to retry behind a failed task ends with the run', async () => {
  const { db, queue, projectId } = setup();
  queue.register('boom', async () => { throw new TaskError('no', 'fatal'); });
  queue.register('work', async () => 'ok');
  const runId = queue.createRun(projectId, 'generate', [
    { kind: 'boom', key: 'a', label: 'a' },
    { kind: 'work', key: 'b', label: 'b', deps: ['a'] },
  ]);
  db.run(`UPDATE tasks SET state = 'retry_wait', retry_at = ? WHERE key = 'b'`, Date.now() + 60_000);
  queue.start();
  await until(() => queue.runSummary(runId)!.status === 'failed');
  await queue.stop();
  const b = queue.tasks(runId)[1];
  assert.equal(b.state, 'cancelled');
  assert.equal(b.error?.message, 'Not run: an earlier task failed.');
});

test('retrying the failed task alone puts the tasks behind it back, and they run once it succeeds', async () => {
  const { queue, projectId } = setup();
  let healthy = false;
  queue.register('flaky', async () => { if (!healthy) throw new TaskError('no', 'fatal'); return 'ok'; });
  queue.register('work', async () => 'ok');
  const runId = queue.createRun(projectId, 'generate', [
    { kind: 'flaky', key: 'a', label: 'a' },
    { kind: 'work', key: 'b', label: 'b', deps: ['a'] },
  ]);
  queue.start();
  await until(() => queue.runSummary(runId)!.status === 'failed');
  assert.deepEqual(queue.tasks(runId).map((t) => t.state), ['failed', 'cancelled']);
  healthy = true;
  queue.retry(runId, [queue.tasks(runId)[0].id]);
  await until(() => queue.runSummary(runId)!.status === 'completed');
  await queue.stop();
  assert.deepEqual(queue.tasks(runId).map((t) => t.state), ['succeeded', 'succeeded']);
});

test('at startup, tasks that an earlier version left queued in a failed run end with it', async () => {
  const { queue, db, projectId } = setup();
  const failed = queue.createRun(projectId, 'generate', [{ kind: 'x', key: 'a', label: 'a' }, { kind: 'x', key: 'b', label: 'b' }]);
  db.run(`UPDATE tasks SET state = 'failed' WHERE run_id = ? AND key = 'a'`, failed);
  db.run(`UPDATE runs SET status = 'failed' WHERE id = ?`, failed);
  const other = queue.createRun(projectId, 'generate', [{ kind: 'x', key: 'c', label: 'c' }]);
  db.run(`UPDATE runs SET status = 'paused' WHERE id = ?`, other);
  queue.start();
  await queue.stop();
  assert.deepEqual(queue.tasks(failed).map((t) => t.state), ['failed', 'cancelled']);
  assert.deepEqual(queue.tasks(other).map((t) => t.state), ['queued']);
});

test('independent work keeps a run going while a deep chain is blocked by a failure', async () => {
  const { queue, projectId } = setup();
  let release!: () => void;
  queue.register('boom', async () => { throw new TaskError('no', 'fatal'); });
  queue.register('work', async () => 'ok');
  queue.register('hold', () => new Promise((r) => { release = () => r('ok'); }));
  const runId = queue.createRun(projectId, 'generate', [
    { kind: 'boom', key: 'a', label: 'a' },
    { kind: 'work', key: 'b', label: 'b', deps: ['a'] },
    { kind: 'work', key: 'c', label: 'c', deps: ['b'] },
    { kind: 'hold', key: 'h', label: 'h' },
  ]);
  queue.start();
  await until(() => queue.tasks(runId).find((t) => t.kind === 'hold')!.state === 'running');
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(queue.runSummary(runId)!.status, 'running');
  release();
  await until(() => queue.runSummary(runId)!.status === 'failed');
  await queue.stop();
});

test('a gate waiting two levels up makes the run wait for the author, not run forever', async () => {
  const { queue, projectId } = setup();
  queue.register('gate', async () => { throw new WaitForUser('Review', 'Press Continue'); });
  queue.register('work', async () => 'ok');
  const runId = queue.createRun(projectId, 'generate', [
    { kind: 'gate', key: 'g', label: 'g' },
    { kind: 'work', key: 'b', label: 'b', deps: ['g'] },
    { kind: 'work', key: 'c', label: 'c', deps: ['b'] },
  ]);
  queue.start();
  await until(() => queue.runSummary(runId)!.status === 'waiting');
  const gateId = queue.tasks(runId).find((t) => t.kind === 'gate')!.id;
  queue.resolve(gateId, 'skip');
  await until(() => queue.runSummary(runId)!.status === 'completed');
  await queue.stop();
});

test('a task the author skipped while it waited is a warning of the run, with the reason it waited; a skipped gate is not', async () => {
  const { queue, projectId } = setup();
  queue.register('gate', async () => { throw new WaitForUser('Review', 'Press Continue'); });
  queue.register('section.revise', async () => { throw new TaskError('Codex CLI is not installed.', 'auth', 'Install it.'); });
  const runId = queue.createRun(projectId, 'regenerate', [
    { kind: 'gate', key: 'g', label: 'g' },
    { kind: 'section.revise', key: 'f', label: 'Fix 4 issues', input: { nodeId: 's1', issueIds: ['a', 'b', 'c', 'd'] } },
  ]);
  queue.start();
  await until(() => queue.tasks(runId).every((t) => t.state === 'waiting_for_user'));
  for (const t of queue.tasks(runId)) queue.resolve(t.id, 'skip');
  await until(() => queue.runSummary(runId)!.status === 'completed');
  const fix = queue.tasks(runId).find((t) => t.kind === 'section.revise')!;
  assert.deepEqual(queue.runSummary(runId)!.warnings, [{ taskId: fix.id, label: 'Fix 4 issues', message: 'Skipped while it waited for you: Codex CLI is not installed. Its issues stay open.' }]);
  await queue.stop();
});

test("'later' retries without consuming attempts and shows no wait reason", async () => {
  const { queue, projectId, db } = setup();
  let calls = 0;
  queue.register('barrier', async () => { calls++; if (calls < 3) throw new TaskError('not yet', 'later'); return 'done'; });
  const runId = queue.createRun(projectId, 'generate', [{ kind: 'barrier', key: 'b', label: 'b', maxAttempts: 1 }]);
  queue.start();
  await until(() => calls === 1 && queue.tasks(runId)[0].state === 'retry_wait');
  assert.equal(queue.tasks(runId)[0].attempts, 0);
  assert.equal(queue.tasks(runId)[0].waitReason, null);
  assert.equal(queue.runSummary(runId)!.waiting, null);
  // Only now: a retry made due before the checks above could start before they see the task waiting.
  const tick = repeat(() => db.run(`UPDATE tasks SET retry_at = 0 WHERE state = 'retry_wait'`));
  await until(() => queue.runSummary(runId)!.status === 'completed');
  clearInterval(tick);
  await queue.stop();
  assert.equal(calls, 3);
});

test('runSummary tells an author wait from a quota wait and gives the retry time', async () => {
  const { queue, projectId, db } = setup();
  const runId = queue.createRun(projectId, 'generate', [{ kind: 'x', key: 'quota', label: 'q' }, { kind: 'x', key: 'gate', label: 'g' }]);
  const at = Date.parse('2030-01-01T10:00:00.000Z');
  // Park the tasks so the queue (not started) and the summary see a stable state.
  db.run(`UPDATE tasks SET state = 'retry_wait', retry_at = ?, wait_reason = 'Usage limit reached' WHERE key = 'quota'`, at);
  assert.deepEqual(queue.runSummary(runId)!.waiting, { taskId: queue.tasks(runId).find((t) => t.state === 'retry_wait')!.id, reason: 'Usage limit reached', action: '', kind: 'quota', retryAt: '2030-01-01T10:00:00.000Z' });

  db.run(`UPDATE tasks SET state = 'waiting_for_user', wait_reason = 'Your review', error = ? WHERE key = 'gate'`, JSON.stringify({ message: 'Your review', action: 'Press Continue' }));
  const w = queue.runSummary(runId)!.waiting!;
  assert.equal(w.kind, 'author', 'an author wait is shown first');
  assert.equal(w.retryAt, null);
  assert.equal(w.action, 'Press Continue');

  // A retry_wait without a reason (plain backoff) is not reported.
  db.run(`UPDATE tasks SET state = 'succeeded' WHERE key = 'gate'`);
  db.run(`UPDATE tasks SET wait_reason = NULL WHERE key = 'quota'`);
  assert.equal(queue.runSummary(runId)!.waiting, null);
});

test('no more than 12 tasks run at once across pools', async () => {
  const { db, projectId } = setup();
  const queue = newQueue(db, new Events(db), () => 10);
  let running = 0;
  let peak = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  queue.register('work', async () => { running++; peak = Math.max(peak, running); await gate; running--; return {}; });
  const tasks = ['a', 'b', 'c'].flatMap((pool) => Array.from({ length: 8 }, (_, i) => ({ kind: 'work', key: `${pool}${i}`, label: `${pool}${i}`, pool })));
  const runId = queue.createRun(projectId, 'generate', tasks);
  queue.start();
  await until(() => running === 12);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(peak, 12);
  release();
  await until(() => queue.runSummary(runId)!.status === 'completed');
  await queue.stop();
});

test("retry ignores task ids from another run", async () => {
  const { queue, projectId } = setup();
  queue.register('ok', async () => ({}));
  const a = queue.createRun(projectId, 'generate', [{ kind: 'ok', key: 'x', label: 'x' }]);
  const b = queue.createRun(projectId, 'generate', [{ kind: 'ok', key: 'y', label: 'y' }]);
  queue.start();
  await until(() => queue.runSummary(a)!.status === 'completed' && queue.runSummary(b)!.status === 'completed');
  const foreign = queue.tasks(b)[0].id;
  queue.retry(a, [foreign]);
  await until(() => queue.runSummary(a)!.status === 'completed');
  await queue.stop();
  assert.equal(queue.tasks(b)[0].state, 'succeeded');
});

test('a stopped queue does not tick again, so a wake-up scheduled before stop() never touches a closed database', async () => {
  const { db, queue, projectId } = setup();
  queue.register('a', async () => ({}));
  queue.start();
  queue.createRun(projectId, 'generate', [{ kind: 'a', key: 'one', label: 'one' }]);
  const late: unknown[] = [];
  const catcher = (e: unknown) => late.push(e);
  process.on('unhandledRejection', catcher);
  try {
    await queue.stop();
    db.close();
    queue.wake();
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setTimeout(r, 30));
  } finally {
    process.off('unhandledRejection', catcher);
  }
  assert.deepEqual(late, []);
});

test('retry pressed while a run is still cancelling puts the aborted task back in the queue, so the run finishes', async () => {
  const { queue, projectId } = setup();
  let healthy = false;
  let calls = 0;
  let release!: () => void;
  const unwound = new Promise<void>((r) => { release = r; });
  queue.register('flaky', async () => { if (!healthy) throw new TaskError('no', 'fatal'); return 'ok'; });
  // The first call stops only some time after the abort, like a handler waiting for a child process to exit.
  queue.register('hang', (t) => (++calls > 1 ? Promise.resolve('ok') : new Promise((_, reject) => t.signal.addEventListener('abort', () => void unwound.then(() => reject(new Error('aborted')))))));
  queue.register('work', async () => 'ok');
  const runId = queue.createRun(projectId, 'generate', [
    { kind: 'flaky', key: 'f', label: 'f' },
    { kind: 'hang', key: 'y', label: 'y' },
    { kind: 'work', key: 'z', label: 'z', deps: ['y'] },
  ]);
  queue.start();
  try {
    await until(() => {
      const s = Object.fromEntries(queue.tasks(runId).map((t) => [t.label, t.state]));
      return s.f === 'failed' && s.y === 'running';
    });
    queue.cancel(runId);
    assert.equal(queue.runSummary(runId)!.status, 'cancelling');
    healthy = true;
    queue.retry(runId);
    release();
    await until(() => queue.runSummary(runId)!.status !== 'running');
  } finally {
    await queue.stop();
  }
  assert.equal(queue.runSummary(runId)!.status, 'completed');
  assert.deepEqual(queue.tasks(runId).map((t) => [t.label, t.state, t.attempts]), [['f', 'succeeded', 1], ['y', 'succeeded', 1], ['z', 'succeeded', 1]]);
});

/** A run with a failed task f and a task y that stops only when `release` is called after its abort; z waits for y. */
function stoppingRun() {
  const { queue, projectId, db } = setup();
  const control = { healthy: false, calls: 0, release: () => {} };
  const unwound = new Promise<void>((r) => { control.release = r; });
  queue.register('flaky', async () => { if (!control.healthy) throw new TaskError('no', 'fatal'); return 'ok'; });
  queue.register('hang', (t) => (++control.calls > 1 ? Promise.resolve('ok') : new Promise((_, reject) => t.signal.addEventListener('abort', () => void unwound.then(() => reject(new Error('aborted')))))));
  queue.register('work', async () => 'ok');
  const runId = queue.createRun(projectId, 'generate', [
    { kind: 'flaky', key: 'f', label: 'f' },
    { kind: 'hang', key: 'y', label: 'y' },
    { kind: 'work', key: 'z', label: 'z', deps: ['y'] },
  ]);
  const state = (label: string) => queue.tasks(runId).find((t) => t.label === label)!.state;
  return { queue, db, runId, control, state, started: () => until(() => state('f') === 'failed' && state('y') === 'running') };
}

test('a retry of one task while another is still stopping after a cancel leaves the other cancelled', async () => {
  const { queue, runId, control, state, started } = stoppingRun();
  queue.start();
  try {
    await started();
    queue.cancel(runId);
    control.healthy = true;
    queue.retry(runId, [queue.tasks(runId).find((t) => t.label === 'f')!.id]);
    control.release();
    await until(() => state('y') !== 'running');
    await until(() => !['running', 'cancelling'].includes(queue.runSummary(runId)!.status));
  } finally {
    await queue.stop();
  }
  assert.equal(state('y'), 'cancelled');
  assert.equal(control.calls, 1, 'the handler the author did not pick did not run again');
});

test('a task picked by Retry while it stops after a cancel gets a fresh attempt budget', async () => {
  const { queue, db, runId, control, state, started } = stoppingRun();
  queue.start();
  try {
    await started();
    db.run(`UPDATE tasks SET attempts = max_attempts WHERE run_id = ? AND key = 'y'`, runId);
    queue.cancel(runId);
    queue.retry(runId);
    control.release();
    await until(() => state('y') !== 'running');
  } finally {
    await queue.stop();
  }
  const y = db.get<{ state: string; attempts: number }>(`SELECT state, attempts FROM tasks WHERE run_id = ? AND key = 'y'`, runId)!;
  assert.ok(y.state === 'queued' || y.state === 'succeeded', y.state);
  assert.ok(y.attempts <= 1, `attempts ${y.attempts}`);
});

test('a shutdown that overlaps a cancel keeps the task cancelled', async () => {
  const { queue, runId, control, state, started } = stoppingRun();
  queue.start();
  await started();
  queue.cancel(runId);
  await queue.stop();
  control.release();
  await until(() => state('y') !== 'running');
  assert.equal(state('y'), 'cancelled');
});

test('a second cancel after a retry keeps the stopping task cancelled', async () => {
  const { queue, runId, control, state, started } = stoppingRun();
  queue.start();
  try {
    await started();
    queue.cancel(runId);
    queue.retry(runId);
    queue.cancel(runId);
    control.release();
    await until(() => state('y') !== 'running');
    await until(() => !['running', 'cancelling'].includes(queue.runSummary(runId)!.status));
  } finally {
    await queue.stop();
  }
  assert.equal(state('y'), 'cancelled');
  assert.equal(queue.runSummary(runId)!.status, 'cancelled');
});

test('the outcome of a fix job stays what it was when the job ended, until the job runs again', async () => {
  const { queue, projectId, db } = setup();
  const issue = newId();
  db.insert('review_issues', { id: issue, project_id: projectId, source: 'review', severity: 'major', category: 'math', message: 'm', status: 'open', created_at: now() });
  const status = (to: string) => db.run('UPDATE review_issues SET status = ? WHERE id = ?', to, issue);
  let fixes = false;
  queue.register('section.revise', async () => { db.run('UPDATE review_issues SET status = ?, resolution = ? WHERE id = ?', fixes ? 'fixed' : 'open', fixes ? '' : 'The AI fix changed nothing.', issue); return {}; });
  const runId = queue.createRun(projectId, 'regenerate', [{ kind: 'section.revise', key: 'a', label: 'Fix', input: { nodeId: 's1', issueIds: [issue] } }]);
  const outcome = () => { const { done, failed } = queue.runSummary(runId)!.progress!; return { done, failed }; };
  const ended = () => until(() => queue.runSummary(runId)!.status === 'completed');
  queue.start();
  await ended();
  assert.deepEqual(outcome(), { done: 0, failed: 1 });
  status('fixed'); // by a later job, or by the author
  assert.deepEqual(outcome(), { done: 0, failed: 1 });

  // Retry opens the run again: the old outcome goes, and the new end is recorded.
  status('open');
  fixes = true;
  queue.retry(runId, [queue.tasks(runId)[0]!.id]);
  await ended();
  assert.deepEqual(outcome(), { done: 1, failed: 0 });
  status('open');
  assert.deepEqual(outcome(), { done: 1, failed: 0 });

  // A fix that joins the finished job does the same.
  const second = newId();
  db.insert('review_issues', { id: second, project_id: projectId, source: 'review', severity: 'major', category: 'math', message: 'm', status: 'open', created_at: now() });
  status('fixed');
  await queue.stop();
  queue.addTasks(runId, projectId, [{ kind: 'section.revise', key: 'b', label: 'Fix', input: { nodeId: 's1', issueIds: [second] } }]);
  assert.deepEqual(queue.runSummary(runId)!.progress, { unit: 'finding', total: 2, done: 1, now: 0, queued: 1, failed: 0 });
});

test('a fix job that was stopping when the service ended records its outcome at the next start', async () => {
  const { queue, projectId, db } = setup();
  const issue = newId();
  db.insert('review_issues', { id: issue, project_id: projectId, source: 'review', severity: 'major', category: 'math', message: 'm', status: 'open', resolution: 'The AI fix changed nothing.', created_at: now() });
  const runId = queue.createRun(projectId, 'regenerate', [{ kind: 'section.revise', key: 'a', label: 'Fix', input: { nodeId: 's1', issueIds: [issue] } }]);
  db.run(`UPDATE tasks SET state = 'succeeded' WHERE run_id = ?`, runId);
  db.run(`UPDATE runs SET status = 'cancelling' WHERE id = ?`, runId);
  queue.start();
  await queue.stop();
  db.run(`UPDATE review_issues SET status = 'fixed' WHERE id = ?`, issue);
  const run = queue.runSummary(runId)!;
  assert.deepEqual([run.status, run.progress!.done, run.progress!.failed], ['cancelled', 0, 1]);
});

// ---------- a fix that joins a job (Q5 of the redesign) ----------

/** A fix job whose tasks wait until the test lets them go. `overlap` is true once two tasks of one section ran together. */
function fixJob(pool = 4) {
  const s = setup();
  const queue = new Queue(s.db, s.events, () => pool);
  const order: string[] = [];
  const release = new Map<string, (how?: 'fail') => void>();
  const active = new Map<string, number>();
  const seen = { overlap: false };
  const handler = async (t: { task: { key: string; input: Record<string, unknown> } }) => {
    const subject = String(t.task.input.questionId ?? t.task.input.nodeId);
    active.set(subject, (active.get(subject) ?? 0) + 1);
    if (active.get(subject)! > 1) seen.overlap = true;
    order.push(t.task.key);
    const how = await new Promise<'fail' | undefined>((r) => release.set(t.task.key, r));
    active.set(subject, active.get(subject)! - 1);
    if (how === 'fail') throw new TaskError('no', 'fatal');
    return {};
  };
  for (const k of ['section.revise', 'question.revise', 'question.verify', 'figure.plot']) queue.register(k, handler);
  const fix = (key: string, nodeId: string, deps: string[] = []) => ({ kind: 'section.revise', key, label: key, input: { nodeId, issueIds: [key] }, deps });
  const state = (runId: string, key: string) => queue.tasks(runId).find((t) => t.label === key)!.state;
  const done = async (key: string, how?: 'fail') => { await until(() => release.has(key)); release.get(key)!(how); };
  const settle = () => new Promise((r) => setTimeout(r, 60));
  return { ...s, queue, order, release, seen, fix, state, done, settle };
}

test('a joined task of the same section waits for the one that runs, and another section starts at once', async () => {
  const j = fixJob();
  const runId = j.queue.createRun(j.projectId, 'regenerate', [j.fix('a', 's1')]);
  j.queue.start();
  await until(() => j.release.has('a'));
  assert.equal(j.queue.join(runId, j.projectId, [j.fix('b', 's1'), j.fix('c', 's2')]), true);
  await until(() => j.release.has('c'));
  await j.settle();
  assert.equal(j.state(runId, 'b'), 'queued');
  await j.done('a');
  await j.done('b');
  await j.done('c');
  await until(() => j.queue.runSummary(runId)!.status === 'completed');
  await j.queue.stop();
  assert.equal(j.seen.overlap, false);
});

test('a joined task runs after the check that follows the first fix, and a failure before it does not hold it', async () => {
  const j = fixJob();
  const q = (kind: string, key: string, deps: string[] = []) => ({ kind, key, label: key, input: { questionId: 'q1', issueIds: [key] }, deps });
  const runId = j.queue.createRun(j.projectId, 'regenerate', [q('question.revise', 'qfix1'), q('question.verify', 'check1', ['qfix1'])]);
  j.queue.start();
  await until(() => j.release.has('qfix1'));
  j.queue.join(runId, j.projectId, [q('question.revise', 'qfix2'), q('question.verify', 'check2', ['qfix2'])]);
  for (const key of ['qfix1', 'check1', 'qfix2', 'check2']) await j.done(key);
  await until(() => j.queue.runSummary(runId)!.status === 'completed');
  assert.deepEqual(j.order, ['qfix1', 'check1', 'qfix2', 'check2']);

  // The first fix fails, so its check never runs. The task that joined still does.
  const other = j.queue.createRun(j.projectId, 'regenerate', [q('question.revise', 'x1'), q('question.verify', 'xcheck1', ['x1'])]);
  await until(() => j.release.has('x1'));
  j.queue.join(other, j.projectId, [q('question.revise', 'x2')]);
  await j.done('x1', 'fail');
  await j.done('x2');
  await until(() => j.queue.runSummary(other)!.status === 'failed');
  await j.queue.stop();
  assert.equal(j.state(other, 'x2'), 'succeeded');
  assert.equal(j.state(other, 'xcheck1'), 'cancelled');
  assert.equal(j.seen.overlap, false);
});

test('work a fix queues for its section does not run next to a joined task', async () => {
  const j = fixJob();
  j.queue.register('section.first', async (t) => {
    await new Promise<void>((r) => j.release.set('first', () => r()));
    t.enqueue([{ ...j.fix('retry', 's1', [t.task.id]) }]);
    return {};
  });
  const runId = j.queue.createRun(j.projectId, 'regenerate', [{ kind: 'section.first', key: 'first', label: 'first', input: { nodeId: 's1', issueIds: ['i'] } }]);
  j.queue.start();
  await until(() => j.release.has('first'));
  j.queue.join(runId, j.projectId, [j.fix('joined', 's1')]);
  await j.done('first');
  await until(() => j.order.length === 1);
  await j.settle();
  assert.equal(j.order.length, 1);
  const [now] = j.order;
  await j.done(now!);
  await j.done(now === 'joined' ? 'retry' : 'joined');
  await until(() => j.queue.runSummary(runId)!.status === 'completed');
  await j.queue.stop();
  assert.equal(j.seen.overlap, false);
});

test('a job that is ending either takes the joined work or has ended, and nothing is lost or opened again', async () => {
  for (let round = 0; round < 25; round++) {
    const j = fixJob();
    const runId = j.queue.createRun(j.projectId, 'regenerate', [j.fix('a', 's1')]);
    j.queue.start();
    await until(() => j.release.has('a'));
    j.release.get('a')!();
    // Somewhere between the end of the last task and the settling of the job.
    for (let i = 0; i < round % 5; i++) await new Promise((r) => setImmediate(r));
    const joined = j.queue.join(runId, j.projectId, [j.fix('b', 's1')]);
    if (joined) {
      await j.done('b');
      await until(() => j.queue.runSummary(runId)!.status === 'completed');
      assert.equal(j.state(runId, 'b'), 'succeeded');
    } else {
      assert.equal(j.queue.runSummary(runId)!.status, 'completed');
      assert.equal(j.queue.tasks(runId).length, 1);
    }
    await j.queue.stop();
  }
  const j = fixJob();
  const runId = j.queue.createRun(j.projectId, 'regenerate', [j.fix('a', 's1')]);
  j.queue.start();
  await j.done('a');
  await until(() => j.queue.runSummary(runId)!.status === 'completed');
  assert.equal(j.queue.join(runId, j.projectId, [j.fix('b', 's1')]), false);
  assert.equal(j.queue.tasks(runId).length, 1);
  await j.queue.stop();
});

test('a paused job takes joined work and stays paused, and a cancelling one refuses it', async () => {
  const j = fixJob();
  const runId = j.queue.createRun(j.projectId, 'regenerate', [j.fix('a', 's1')]);
  j.queue.start();
  await until(() => j.release.has('a'));
  j.queue.pause(runId);
  assert.equal(j.queue.join(runId, j.projectId, [j.fix('b', 's2')]), true);
  assert.equal(j.queue.runSummary(runId)!.status, 'pausing');
  await j.done('a');
  await until(() => j.queue.runSummary(runId)!.status === 'paused');
  j.queue.join(runId, j.projectId, [j.fix('c', 's3')]);
  await j.settle();
  assert.equal(j.queue.runSummary(runId)!.status, 'paused');
  assert.deepEqual([j.state(runId, 'b'), j.state(runId, 'c')], ['queued', 'queued']);
  j.queue.resume(runId);
  await until(() => j.release.has('b') && j.release.has('c'));
  j.queue.cancel(runId);
  assert.equal(j.queue.join(runId, j.projectId, [j.fix('d', 's4')]), false);
  await j.done('b');
  await j.done('c');
  await until(() => j.queue.runSummary(runId)!.status === 'cancelled');
  await j.queue.stop();
});

test('an older fix job that is retried does not rewrite a section next to the newer one', async () => {
  const j = fixJob();
  const old = j.queue.createRun(j.projectId, 'regenerate', [j.fix('a', 's1')]);
  j.queue.start();
  await j.done('a', 'fail');
  await until(() => j.queue.runSummary(old)!.status === 'failed');
  j.release.delete('a');
  const next = j.queue.createRun(j.projectId, 'regenerate', [j.fix('b', 's1')]);
  await until(() => j.release.has('b'));
  j.queue.retry(old);
  await j.settle();
  assert.equal(j.state(old, 'a'), 'queued');
  await j.done('b');
  await j.done('a');
  await until(() => j.queue.runSummary(old)!.status === 'completed' && j.queue.runSummary(next)!.status === 'completed');
  await j.queue.stop();
  assert.equal(j.seen.overlap, false);
});

test('a task still working in a job that was stopping when the service ended is over at the next start, and nothing of the job waits', async () => {
  const { queue, projectId, db } = setup();
  const issue = newId();
  db.insert('review_issues', { id: issue, project_id: projectId, source: 'review', severity: 'major', category: 'math', message: 'm', status: 'open', created_at: now() });
  const runId = queue.createRun(projectId, 'regenerate', [{ kind: 'section.revise', key: 'a', label: 'Fix', input: { nodeId: 's1', issueIds: [issue] } }]);
  db.run(`UPDATE tasks SET state = 'running' WHERE run_id = ?`, runId);
  db.run(`UPDATE runs SET status = 'cancelling' WHERE id = ?`, runId);
  queue.start();
  await queue.stop();
  const task = db.get<{ state: string; finished_at: string | null }>('SELECT state, finished_at FROM tasks WHERE run_id = ?', runId)!;
  assert.deepEqual([task.state, !!task.finished_at], ['cancelled', true]);
  const run = queue.runSummary(runId)!;
  assert.deepEqual([run.status, run.progress!.now, run.progress!.queued], ['cancelled', 0, 0]);
});
