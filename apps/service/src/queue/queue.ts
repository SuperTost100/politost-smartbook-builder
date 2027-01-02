// Durable dependency-based task queue on SQLite.
//
// Guarantees:
//  - A task's result is committed in the same transaction that marks it succeeded.
//  - Dependents only start after every dependency succeeded (or was skipped).
//  - After a crash, tasks that were running are marked interrupted and requeued.
//  - Handlers must be idempotent with respect to their own committed side effects:
//    they check what already exists (by key or hash) before calling a provider again.
import { hostname } from 'node:os';
import type { JobProgress, RunStatus, RunSummary, TaskRow, TaskState } from '@smartbuilder/domain';
import { type Db, json, newId, now } from '../db/db.ts';
import type { Events } from '../events.ts';
import { describeJob, type KindCount } from './job.ts';

/**
 * 'later' is not a problem: the task is only waiting for other work (a barrier). It retries in a few seconds,
 * does not consume attempts and shows no wait reason.
 */
export type ErrorKind = 'temporary' | 'quota' | 'auth' | 'input' | 'fatal' | 'later';

const LATER_MS = 10_000;
/** The error stored on a task that never ran because the run failed before its turn. */
const BLOCKED = JSON.stringify({ message: 'Not run: an earlier task failed.', blocked: true });

/** Throw from a handler to control retry behaviour. */
export class TaskError extends Error {
  constructor(
    message: string,
    readonly kind: ErrorKind = 'temporary',
    /** What the author can do about it, in plain words. */
    readonly action?: string,
    /** For quota errors: when to try again. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

/** Throw to park the task until the author resolves it. */
export class WaitForUser extends Error {
  constructor(readonly reason: string, readonly action: string) {
    super(reason);
  }
}

export interface TaskSpec {
  kind: string;
  key: string;
  label: string;
  input?: Record<string, unknown>;
  /** Task ids or keys (same run) this task waits for. */
  deps?: string[];
  /** Concurrency pool, usually the provider name. */
  pool?: string;
  maxAttempts?: number;
  /** Queued task ids (same run) that must also wait for this task. */
  before?: string[];
}

/** The section or question a task of a fix job rewrites: two tasks with the same subject never run at the same time (see `mustWait`). */
const subjectOf = (projectId: string, input: string): string | null => {
  const i = json<{ nodeId?: unknown; questionId?: unknown }>(input, {});
  const id = typeof i.questionId === 'string' ? i.questionId : typeof i.nodeId === 'string' ? i.nodeId : null;
  return id && `${projectId}/${id}`;
};

export interface TaskContext {
  task: { id: string; runId: string; projectId: string; kind: string; key: string; label: string; input: Record<string, unknown>; attempts: number };
  signal: AbortSignal;
  /** Results of dependencies keyed by task key. */
  deps: Record<string, unknown>;
  enqueue(specs: TaskSpec[]): string[];
  progress(message: string, data?: Record<string, unknown>): void;
  setProvider(provider: string): void;
}

export type Handler = (ctx: TaskContext) => Promise<unknown>;

interface TaskRecord {
  id: string; run_id: string; project_id: string; kind: string; key: string; label: string; input: string; state: TaskState;
  pool: string; attempts: number; max_attempts: number; lease_until: number | null; retry_at: number | null;
}

const LEASE_MS = 90_000;
/** Tasks running at once across every pool. */
const MAX_RUNNING = 12;
const HEARTBEAT_MS = 20_000;
const TICK_MS = 400;
const ENDED: RunStatus[] = ['completed', 'failed', 'cancelled'];
/** A run that goes on again has no outcome yet (see `recordOutcome`). */
const WITHOUT_OUTCOME = `json_remove(snapshot, '$.outcome')`;

export class Queue {
  readonly workerId = `${hostname()}:${process.pid}:${Date.now()}`;
  private handlers = new Map<string, Handler>();
  private running = new Map<string, { abort: AbortController; pool: string; runId: string; kind: string; subject: string | null }>();
  private timer: NodeJS.Timeout | null = null;
  private heartbeat: NodeJS.Timeout | null = null;
  private ticking = false;
  /** Set by stop(): a wake-up already scheduled must not run a tick on a database that is about to close. */
  private stopped = false;
  /** Running tasks that a cancel aborted and that Retry or Resume then picked: they go back in the queue once they stop. */
  private requeueOnAbort = new Set<string>();

  constructor(
    private db: Db,
    private events: Events,
    private poolLimit: (pool: string) => number,
  ) {}

  register(kind: string, handler: Handler) {
    this.handlers.set(kind, handler);
  }

  start() {
    this.stopped = false;
    this.recover();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.heartbeat = setInterval(() => this.renewLeases(), HEARTBEAT_MS);
  }

  async stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    if (this.heartbeat) clearInterval(this.heartbeat);
    for (const r of this.running.values()) r.abort.abort(new Error('service stopping'));
  }

  // ---------- runs ----------

  createRun(projectId: string, kind: RunSummary['kind'], specs: TaskSpec[], snapshot: Record<string, unknown> = {}): string {
    const runId = newId();
    this.db.tx(() => {
      this.db.insert('runs', { id: runId, project_id: projectId, kind, status: 'running', snapshot, created_at: now() });
      this.addTasks(runId, projectId, specs);
    });
    this.events.emit('run.state', { status: 'running', kind }, { projectId, runId });
    this.wake();
    return runId;
  }

  /** Adds tasks to a run. Keys already present are ignored, which makes enqueue idempotent. */
  addTasks(runId: string, projectId: string, specs: TaskSpec[]): string[] {
    return this.db.tx(() => {
      const ids: string[] = [];
      for (const s of specs) {
        const existing = this.db.get<{ id: string }>('SELECT id FROM tasks WHERE run_id = ? AND key = ?', runId, s.key);
        if (existing) {
          ids.push(existing.id);
          continue;
        }
        const id = newId();
        this.db.insert('tasks', {
          id, run_id: runId, project_id: projectId, kind: s.kind, key: s.key, label: s.label, input: s.input ?? {},
          state: 'queued', pool: s.pool ?? 'local', max_attempts: s.maxAttempts ?? 3, created_at: now(),
        });
        for (const dep of s.deps ?? []) {
          const depRow = this.db.get<{ id: string }>('SELECT id FROM tasks WHERE run_id = ? AND (id = ? OR key = ?)', runId, dep, dep);
          if (!depRow) throw new Error(`Unknown dependency ${dep} for task ${s.key}`);
          this.db.run('INSERT OR IGNORE INTO task_deps (task_id, dep_id) VALUES (?, ?)', id, depRow.id);
        }
        for (const later of s.before ?? []) {
          const row = this.db.get<{ id: string }>(`SELECT id FROM tasks WHERE run_id = ? AND id = ? AND state = 'queued'`, runId, later);
          if (row) this.db.run('INSERT OR IGNORE INTO task_deps (task_id, dep_id) VALUES (?, ?)', row.id, id);
        }
        ids.push(id);
      }
      // A run that had finished becomes active again when new work arrives.
      this.db.run(`UPDATE runs SET status = 'running', finished_at = NULL, snapshot = ${WITHOUT_OUTCOME} WHERE id = ? AND status IN ('completed', 'failed')`, runId);
      return ids;
    });
  }

  /**
   * Adds tasks to a job that is still going, on the author's request: they run in it as if they had been there from the start.
   * A paused job stays paused. Returns false, and adds nothing, when the job has ended or is being cancelled: `addTasks` would
   * open an ended job again. The caller may be inside a transaction, so the status read here is the one the tasks are added to.
   */
  join(runId: string, projectId: string, specs: TaskSpec[]): boolean {
    const status = this.db.tx(() => {
      const run = this.db.get<{ status: RunStatus }>('SELECT status FROM runs WHERE id = ?', runId);
      if (!run || !['running', 'waiting', 'pausing', 'paused'].includes(run.status)) return null;
      this.addTasks(runId, projectId, specs.map((s) => ({ ...s, input: { ...s.input, joined: true } })));
      return run.status;
    });
    if (!status) return false;
    this.events.emit('run.state', { status }, { projectId, runId });
    this.wake();
    return true;
  }

  pause(runId: string) {
    this.setRunStatus(runId, this.countRunning(runId) ? 'pausing' : 'paused');
  }

  resume(runId: string) {
    this.pickStopping(runId);
    this.db.run(`UPDATE tasks SET state = 'queued', retry_at = NULL WHERE run_id = ? AND state IN ('interrupted')`, runId);
    this.setRunStatus(runId, 'running');
    this.wake();
  }

  cancel(runId: string) {
    this.db.run(`UPDATE tasks SET state = 'cancelled', finished_at = ? WHERE run_id = ? AND state IN ('queued', 'retry_wait', 'waiting_for_user', 'interrupted')`, now(), runId);
    for (const [taskId, r] of this.running) {
      if (r.runId !== runId) continue;
      // A later cancel wins over a Retry or Resume pressed while the task was still stopping.
      this.requeueOnAbort.delete(taskId);
      r.abort.abort(new Error('cancelled'));
    }
    this.setRunStatus(runId, this.countRunning(runId) ? 'cancelling' : 'cancelled');
  }

  /** Requeue failed (or the given) tasks; succeeded work is kept. */
  retry(runId: string, taskIds?: string[]) {
    this.pickStopping(runId, taskIds);
    this.db.tx(() => {
      const rows = taskIds?.length
        ? taskIds.map((id) => ({ id }))
        : this.db.all<{ id: string }>(`SELECT id FROM tasks WHERE run_id = ? AND state IN ('failed', 'cancelled', 'interrupted')`, runId);
      // Only this run's tasks: an id from another run must not be requeued under a run that stays finished.
      for (const r of rows) this.db.run(`UPDATE tasks SET state = 'queued', attempts = 0, error = NULL, finished_at = NULL, retry_at = NULL, wait_reason = NULL WHERE id = ? AND run_id = ? AND state != 'running'`, r.id, runId);
      // Tasks that never ran because a task they depend on failed wait for it again, so they run once it succeeds.
      this.db.run(`UPDATE tasks SET state = 'queued', error = NULL, finished_at = NULL WHERE run_id = ? AND state = 'cancelled' AND json_extract(error, '$.blocked') = 1`, runId);
      this.db.run(`UPDATE runs SET status = 'running', finished_at = NULL, snapshot = ${WITHOUT_OUTCOME} WHERE id = ?`, runId);
    });
    this.events.emit('run.state', { status: 'running' }, { runId, projectId: this.runProject(runId) });
    this.wake();
  }

  /** Marks this run's tasks that are still stopping after a cancel (all of them, or the given ones) to run again. */
  private pickStopping(runId: string, taskIds?: string[]) {
    for (const [id, r] of this.running) {
      if (r.runId === runId && r.abort.signal.aborted && (!taskIds?.length || taskIds.includes(id))) this.requeueOnAbort.add(id);
    }
  }

  /** Resolve a task waiting for the author. continue: gate passes or the task is retried. skip: mark skipped. */
  resolve(taskId: string, decision: 'continue' | 'skip') {
    const t = this.db.get<TaskRecord>('SELECT * FROM tasks WHERE id = ?', taskId);
    if (!t || t.state !== 'waiting_for_user') return;
    if (decision === 'skip') {
      this.finish(t, 'skipped', null, null);
    } else if (t.kind === 'gate') {
      this.finish(t, 'succeeded', { approved: true, at: now() }, null);
    } else {
      this.db.run(`UPDATE tasks SET state = 'queued', wait_reason = NULL, attempts = 0 WHERE id = ?`, taskId);
      this.emitTask(t, 'queued');
    }
    this.db.run(`UPDATE runs SET status = 'running' WHERE id = ? AND status = 'waiting'`, t.run_id);
    this.wake();
  }

  wake() {
    if (!this.stopped) setImmediate(() => { if (!this.stopped) void this.tick(); });
  }

  // ---------- read models ----------

  runSummary(runId: string): RunSummary | null {
    const r = this.db.get('SELECT * FROM runs WHERE id = ?', runId);
    if (!r) return null;
    const counts: Partial<Record<TaskState, number>> = {};
    const kinds = this.db.all<KindCount>('SELECT kind, state, COUNT(*) AS n FROM tasks WHERE run_id = ? GROUP BY kind, state', runId);
    for (const c of kinds) counts[c.state] = (counts[c.state] ?? 0) + c.n;
    const snapshot = json<{ nodeIds?: string[]; reviewScope?: NonNullable<RunSummary['reviewScope']>; outcome?: JobProgress }>(r.snapshot as string, {});
    // Read from the tasks, so runs started before this was recorded are named too: a fix task holds issue ids, a rewrite an instruction.
    const fixesIssues = r.kind === 'regenerate' && !!this.db.get(
      `SELECT 1 FROM tasks WHERE run_id = ? AND input LIKE '%"issueIds":%' AND NOT EXISTS (SELECT 1 FROM tasks WHERE run_id = ? AND input LIKE '%"instruction":%')`, runId, runId);
    // An author wait (gate, login) comes first; otherwise a provider limit that lifts by itself at retry_at.
    const w = this.db.get<{ id: string; state: TaskState; wait_reason: string; error: string | null; retry_at: number | null }>(
      `SELECT id, state, wait_reason, error, retry_at FROM tasks WHERE run_id = ? AND state IN ('waiting_for_user', 'retry_wait') AND wait_reason IS NOT NULL ORDER BY state DESC LIMIT 1`, runId);
    return {
      id: runId, projectId: r.project_id as string, kind: r.kind as RunSummary['kind'], status: r.status as RunStatus,
      createdAt: r.created_at as string, finishedAt: (r.finished_at as string) ?? null, counts,
      waiting: w ? {
        taskId: w.id, reason: w.wait_reason, action: json<{ action?: string }>(w.error, {}).action ?? '',
        kind: w.state === 'waiting_for_user' ? 'author' : 'quota', retryAt: w.state === 'retry_wait' && w.retry_at ? new Date(w.retry_at).toISOString() : null,
      } : null,
      reviewScope: snapshot.reviewScope ?? null,
      fixesIssues,
      ...describeJob(this.db, { id: runId, projectId: r.project_id as string, kind: r.kind as RunSummary['kind'], ended: ENDED.includes(r.status as RunStatus), snapshot, fixesIssues }, kinds),
      // A task's own warning, and a task the author skipped while it waited (a gate skipped is a choice, not trouble), with the reason it waited.
      warnings: this.db.all<{ id: string; kind: string; label: string; state: TaskState; input: string; result: string | null; wait_reason: string | null }>(
        `SELECT id, kind, label, state, input, result, wait_reason FROM tasks WHERE run_id = ? AND ((state = 'succeeded' AND result LIKE '%"warning":%') OR (state = 'skipped' AND kind != 'gate' AND wait_reason IS NOT NULL)) ORDER BY created_at, rowid`, runId)
        .flatMap((t) => {
          if (t.state === 'skipped') return [{ taskId: t.id, label: t.label, message: `Skipped while it waited for you: ${t.wait_reason}${json<{ issueIds?: unknown[] }>(t.input, {}).issueIds?.length ? ' Its issues stay open.' : ''}` }];
          const message = json<{ warning?: unknown }>(t.result, {}).warning;
          return typeof message === 'string' ? [{ taskId: t.id, label: t.label, message }] : [];
        }),
    };
  }

  tasks(runId: string): TaskRow[] {
    return this.db.all('SELECT * FROM tasks WHERE run_id = ? ORDER BY created_at, rowid', runId).map((t) => {
      const resourceId = json<{ resourceId?: unknown }>(t.input, {}).resourceId;
      const applied = json<{ applied?: unknown }>(t.result, {}).applied;
      return {
        id: t.id as string, runId, kind: t.kind as string, label: t.label as string, state: t.state as TaskState,
        attempts: Number(t.attempts), provider: (t.provider as string) ?? null, error: json(t.error, null),
        waitReason: (t.wait_reason as string) ?? null, resourceId: typeof resourceId === 'string' ? resourceId : null, applied: typeof applied === 'boolean' ? applied : null,
        startedAt: (t.started_at as string) ?? null, finishedAt: (t.finished_at as string) ?? null,
      };
    });
  }

  // ---------- engine ----------

  private recover() {
    this.db.tx(() => {
      const lost = this.db.all<TaskRecord>(`SELECT * FROM tasks WHERE state = 'running'`);
      for (const t of lost) {
        this.db.run(`UPDATE tasks SET state = 'interrupted', lease_owner = NULL, lease_until = NULL WHERE id = ?`, t.id);
        this.events.emit('task.state', { state: 'interrupted', label: t.label }, { projectId: t.project_id, runId: t.run_id, taskId: t.id });
      }
      // Interrupted tasks of active runs run again; their handlers skip work that was already committed.
      this.db.run(`UPDATE tasks SET state = 'queued' WHERE state = 'interrupted' AND run_id IN (SELECT id FROM runs WHERE status IN ('running', 'waiting'))`);
      // A run that failed for good never starts the tasks behind its failure (older versions left them queued).
      this.db.run(`UPDATE tasks SET state = 'cancelled', finished_at = ?, error = ? WHERE state = 'queued' AND run_id IN (SELECT id FROM runs WHERE status = 'failed')`, now(), BLOCKED);
      this.db.run(`UPDATE runs SET status = 'paused' WHERE status = 'pausing'`);
      const stopped = this.db.all<{ id: string }>(`SELECT id FROM runs WHERE status = 'cancelling'`);
      // Nothing of a job that was stopping starts again, so what it was still working on is over with it.
      this.db.run(`UPDATE tasks SET state = 'cancelled', finished_at = ? WHERE state = 'interrupted' AND run_id IN (SELECT id FROM runs WHERE status = 'cancelling')`, now());
      this.db.run(`UPDATE runs SET status = 'cancelled', finished_at = ? WHERE status = 'cancelling'`, now());
      for (const r of stopped) this.recordOutcome(r.id);
    });
  }

  private renewLeases() {
    const until = Date.now() + LEASE_MS;
    for (const id of this.running.keys()) this.db.run('UPDATE tasks SET lease_until = ? WHERE id = ? AND lease_owner = ?', until, id, this.workerId);
  }

  private countRunning(runId: string) {
    return [...this.running.values()].filter((r) => r.runId === runId).length;
  }

  private runProject(runId: string) {
    return (this.db.get<{ project_id: string }>('SELECT project_id FROM runs WHERE id = ?', runId)?.project_id) ?? null;
  }

  /**
   * Keeps how a fix job went when it ends. Its findings live on: a later job or the author can settle one that this job could
   * not fix, or open one that it fixed. A job that was already over keeps the outcome it has.
   */
  private recordOutcome(runId: string) {
    const run = this.runSummary(runId);
    if (run?.fixesIssues) this.db.run(`UPDATE runs SET snapshot = json_set(snapshot, '$.outcome', json(?)) WHERE id = ? AND json_extract(snapshot, '$.outcome') IS NULL`, JSON.stringify(run.progress), runId);
  }

  private setRunStatus(runId: string, status: RunStatus) {
    const ended = ENDED.includes(status);
    this.db.run(`UPDATE runs SET status = ?, finished_at = ?${ended ? '' : `, snapshot = ${WITHOUT_OUTCOME}`} WHERE id = ?`, status, ended ? now() : null, runId);
    if (ended) this.recordOutcome(runId);
    this.events.emit('run.state', { status }, { runId, projectId: this.runProject(runId) });
  }

  private poolBusy(pool: string) {
    let n = 0;
    for (const r of this.running.values()) if (r.pool === pool) n++;
    return n;
  }

  /**
   * A section or a question is never rewritten by two tasks of fix jobs at the same time, also when one of the jobs was
   * retried while another runs. A task that joined a job later (`join`) also waits for the earlier tasks of the same subject,
   * so the check after a fix reads the text of that fix. Dependencies cannot say this: a task behind a failed one never runs,
   * and the work a fix queues (its retry, a figure) does not exist yet when the other task joins. Earlier tasks that are
   * stuck behind a failure or wait for the author hold nobody back. Plots are drawn next to each other: each is its own file.
   */
  private mustWait(c: TaskRecord & { run_kind: string; seq: number }): boolean {
    if (c.run_kind !== 'regenerate') return false;
    const subject = subjectOf(c.project_id, c.input);
    if (!subject) return false;
    for (const r of this.running.values()) if (r.subject === subject && !(r.kind === 'figure.plot' && c.kind === 'figure.plot')) return true;
    if (!json<{ joined?: boolean }>(c.input, {}).joined) return false;
    const earlier = this.db.all<{ id: string; input: string }>(`SELECT id, input FROM tasks WHERE run_id = ? AND rowid < ? AND state IN ('queued', 'retry_wait')`, c.run_id, c.seq)
      .filter((t) => subjectOf(c.project_id, t.input) === subject);
    return earlier.length > 0 && this.runnable(c.run_id, ['waiting_for_user', 'failed', 'cancelled'], earlier.map((t) => t.id)) > 0;
  }

  private async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const t = Date.now();
      this.db.run(`UPDATE tasks SET state = 'queued' WHERE state = 'retry_wait' AND retry_at <= ?`, t);
      const candidates = this.db.all<TaskRecord & { run_kind: string; seq: number }>(`
        SELECT t.*, t.rowid AS seq, r.kind AS run_kind FROM tasks t JOIN runs r ON r.id = t.run_id
        WHERE t.state = 'queued' AND r.status = 'running'
          AND NOT EXISTS (
            SELECT 1 FROM task_deps d JOIN tasks dt ON dt.id = d.dep_id
            WHERE d.task_id = t.id AND dt.state NOT IN ('succeeded', 'skipped'))
        ORDER BY r.created_at, t.created_at, t.rowid LIMIT 200`);
      for (const c of candidates) {
        if (this.running.has(c.id)) continue;
        if (this.poolBusy(c.pool) >= this.poolLimit(c.pool)) continue;
        if (this.running.size >= MAX_RUNNING) break;
        if (this.mustWait(c)) continue;
        this.claim(c);
      }
      this.settleRuns();
    } finally {
      this.ticking = false;
    }
  }

  private claim(c: TaskRecord & { run_kind: string }) {
    const claimed = this.db.run(
      `UPDATE tasks SET state = 'running', lease_owner = ?, lease_until = ?, attempts = attempts + 1, started_at = ?, wait_reason = NULL WHERE id = ? AND state = 'queued'`,
      this.workerId, Date.now() + LEASE_MS, now(), c.id,
    );
    if (claimed.changes !== 1) return;
    const abort = new AbortController();
    this.running.set(c.id, { abort, pool: c.pool, runId: c.run_id, kind: c.kind, subject: c.run_kind === 'regenerate' ? subjectOf(c.project_id, c.input) : null });
    this.emitTask(c, 'running');
    void this.execute({ ...c, attempts: c.attempts + 1 }, abort);
  }

  private async execute(t: TaskRecord, abort: AbortController) {
    const handler = this.handlers.get(t.kind);
    const deps: Record<string, unknown> = {};
    for (const d of this.db.all<{ key: string; result: string | null }>(
      'SELECT dt.key, dt.result FROM task_deps d JOIN tasks dt ON dt.id = d.dep_id WHERE d.task_id = ?', t.id)) deps[d.key] = json(d.result, null);
    const ctx: TaskContext = {
      task: { id: t.id, runId: t.run_id, projectId: t.project_id, kind: t.kind, key: t.key, label: t.label, input: json(t.input, {}), attempts: t.attempts },
      signal: abort.signal,
      deps,
      enqueue: (specs) => this.addTasks(t.run_id, t.project_id, specs),
      progress: (message, data = {}) => this.events.emit('task.progress', { message, label: t.label, ...data }, { projectId: t.project_id, runId: t.run_id, taskId: t.id }),
      setProvider: (provider) => this.db.run('UPDATE tasks SET provider = ? WHERE id = ?', provider, t.id),
    };
    try {
      if (!handler) throw new TaskError(`No handler for task kind "${t.kind}"`, 'fatal');
      const result = await handler(ctx);
      if (abort.signal.aborted) throw abort.signal.reason ?? new Error('cancelled');
      this.finish(t, 'succeeded', result ?? null, null);
    } catch (err) {
      this.fail(t, err, abort.signal.aborted);
    } finally {
      this.running.delete(t.id);
      this.requeueOnAbort.delete(t.id);
      this.wake();
    }
  }

  private fail(t: TaskRecord, err: unknown, aborted: boolean) {
    if (aborted) {
      const run = this.db.get<{ status: RunStatus }>('SELECT status FROM runs WHERE id = ?', t.run_id);
      // The book was deleted while the task stopped: there is nothing left to record.
      if (!run) return;
      if (this.requeueOnAbort.has(t.id)) {
        // Retry or Resume picked it while a cancel was stopping it: it runs again with a fresh budget, as Retry gives a
        // task that was already cancelled.
        this.db.run(`UPDATE tasks SET state = 'queued', attempts = 0, error = NULL, retry_at = NULL, lease_owner = NULL, lease_until = NULL WHERE id = ?`, t.id);
        this.emitTask(t, 'queued');
        return;
      }
      // Only stop() and cancel() abort a task. A shutdown that overlaps a cancel keeps the cancel.
      if (this.stopped && run.status !== 'cancelling' && run.status !== 'cancelled') {
        // Service shutdown: leave it for recovery.
        this.db.run(`UPDATE tasks SET state = 'interrupted', lease_owner = NULL WHERE id = ?`, t.id);
        return;
      }
      this.finish(t, 'cancelled', null, { message: 'Cancelled' });
      return;
    }
    if (err instanceof WaitForUser) {
      this.db.run(`UPDATE tasks SET state = 'waiting_for_user', wait_reason = ?, error = ?, lease_owner = NULL WHERE id = ?`,
        err.reason, JSON.stringify({ message: err.reason, action: err.action }), t.id);
      this.emitTask(t, 'waiting_for_user', { reason: err.reason, action: err.action });
      return;
    }
    const te = err instanceof TaskError ? err : new TaskError(err instanceof Error ? err.message : String(err), 'temporary');
    if (te.kind === 'later') {
      const at = Date.now() + (te.retryAfterMs ?? LATER_MS);
      this.db.run(`UPDATE tasks SET state = 'retry_wait', retry_at = ?, attempts = attempts - 1, wait_reason = NULL, error = NULL, lease_owner = NULL WHERE id = ?`, at, t.id);
      this.emitTask(t, 'retry_wait', { retryAt: new Date(at).toISOString() });
      return;
    }
    const body = JSON.stringify({ message: te.message, action: te.action, kind: te.kind });
    if (te.kind === 'auth') {
      this.db.run(`UPDATE tasks SET state = 'waiting_for_user', wait_reason = ?, error = ?, lease_owner = NULL WHERE id = ?`, te.message, body, t.id);
      this.emitTask(t, 'waiting_for_user', { reason: te.message, action: te.action });
      return;
    }
    if (te.kind === 'quota') {
      // Quota waits don't consume attempts.
      const at = Date.now() + (te.retryAfterMs ?? 15 * 60_000);
      this.db.run(`UPDATE tasks SET state = 'retry_wait', retry_at = ?, attempts = attempts - 1, wait_reason = ?, error = ?, lease_owner = NULL WHERE id = ?`,
        at, te.message, body, t.id);
      this.emitTask(t, 'retry_wait', { reason: te.message, retryAt: new Date(at).toISOString() });
      return;
    }
    if (te.kind === 'temporary' && t.attempts < t.max_attempts) {
      const delay = Math.min(5 * 60_000, 2_000 * 2 ** t.attempts) * (0.75 + Math.random() * 0.5);
      this.db.run(`UPDATE tasks SET state = 'retry_wait', retry_at = ?, error = ?, lease_owner = NULL WHERE id = ?`, Date.now() + delay, body, t.id);
      this.emitTask(t, 'retry_wait', { error: te.message });
      return;
    }
    this.finish(t, 'failed', null, { message: te.message, action: te.action });
  }

  private finish(t: TaskRecord, state: TaskState, result: unknown, error: { message: string; action?: string } | null) {
    this.db.run(`UPDATE tasks SET state = ?, result = ?, error = ?, finished_at = ?, lease_owner = NULL, lease_until = NULL WHERE id = ?`,
      state, result === null ? null : JSON.stringify(result), error ? JSON.stringify(error) : null, now(), t.id);
    this.emitTask(t, state, error ? { error: error.message } : {});
  }

  private emitTask(t: Pick<TaskRecord, 'id' | 'run_id' | 'project_id' | 'label' | 'kind'>, state: TaskState, extra: Record<string, unknown> = {}) {
    this.events.emit('task.state', { state, label: t.label, kind: t.kind, ...extra }, { projectId: t.project_id, runId: t.run_id, taskId: t.id });
  }

  /** Derive run status from task states. */
  private settleRuns() {
    const runs = this.db.all<{ id: string; status: RunStatus }>(`SELECT id, status FROM runs WHERE status IN ('running', 'pausing', 'cancelling', 'waiting')`);
    for (const r of runs) {
      const busy = this.countRunning(r.id);
      if (r.status === 'pausing' && !busy) { this.setRunStatus(r.id, 'paused'); continue; }
      if (r.status === 'cancelling' && !busy) { this.setRunStatus(r.id, 'cancelled'); continue; }
      if (r.status !== 'running' && r.status !== 'waiting') continue;
      const c = Object.fromEntries(this.db.all<{ state: TaskState; n: number }>('SELECT state, COUNT(*) AS n FROM tasks WHERE run_id = ? GROUP BY state', r.id).map((x) => [x.state, x.n])) as Partial<Record<TaskState, number>>;
      const active = (c.queued ?? 0) + (c.running ?? 0) + (c.retry_wait ?? 0) + busy;
      const waiting = c.waiting_for_user ?? 0;
      // Work that can still happen without the author: not blocked, however far up the chain, by a failed or cancelled task
      // or by one that waits for the author.
      const runnable = this.runnable(r.id, ['waiting_for_user', 'failed', 'cancelled']);
      if (busy || runnable) {
        if (r.status === 'waiting') this.setRunStatus(r.id, 'running');
        continue;
      }
      if (waiting) {
        if (r.status === 'running') this.setRunStatus(r.id, 'waiting');
        continue;
      }
      // Nothing can run and nobody is asked: finished, or stuck behind failures for good.
      const failed = !(active === 0 && !c.failed);
      // Tasks stuck behind the failure end with the run instead of staying queued. Retry puts them back.
      // A task waiting to retry counts too: its timer would otherwise put it back in the queue of a run that has ended.
      if (failed) this.db.run(`UPDATE tasks SET state = 'cancelled', finished_at = ?, error = ?, retry_at = NULL, wait_reason = NULL WHERE run_id = ? AND state IN ('queued', 'retry_wait')`, now(), BLOCKED, r.id);
      this.setRunStatus(r.id, failed ? 'failed' : 'completed');
    }
  }

  /**
   * How many queued and retrying tasks, of the run or among `only`, no blocking task stands in the way of, directly or through other tasks.
   * A task is blocked when any task it depends on, at any depth, is in one of the blocking states.
   */
  private runnable(runId: string, blocking: TaskState[], only?: string[]): number {
    const marks = blocking.map(() => '?').join(',');
    return this.db.get<{ n: number }>(`
      WITH RECURSIVE blocked(id) AS (
        SELECT d.task_id FROM task_deps d JOIN tasks dt ON dt.id = d.dep_id WHERE dt.run_id = ? AND dt.state IN (${marks})
        UNION
        SELECT d.task_id FROM task_deps d JOIN blocked b ON d.dep_id = b.id
      )
      SELECT COUNT(*) AS n FROM tasks t WHERE t.run_id = ? AND t.state IN ('queued', 'retry_wait') AND t.id NOT IN (SELECT id FROM blocked)${only ? ` AND t.id IN (${only.map(() => '?').join(',')})` : ''}`,
    runId, ...blocking, runId, ...(only ?? []))?.n ?? 0;
  }
}
