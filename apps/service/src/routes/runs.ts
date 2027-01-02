import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { HttpError } from '../server.ts';
import { getRunSummary, getTask, jobPieces, jobView, listRuns, stopReading, usageForRun } from '../repo/index.ts';
import { deps } from './deps.ts';
import { idParam, parse, projectOf } from './util.ts';

const cancelling = () => new HttpError(409, 'run_cancelling', 'This run is stopping after a cancel.', 'Use Retry to run its unfinished tasks again.');

const kindSchema = z.enum(['prepare', 'plan', 'generate', 'review', 'export', 'regenerate', 'research', 'figures']);
const ids = z.array(z.string().min(1)).max(2000);

export function registerRunRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post('/api/projects/:id/runs', async (req) => {
    const projectId = projectOf(ctx, req);
    const body = parse(z.object({ kind: kindSchema, scope: z.object({ chapterIds: ids.optional(), nodeIds: ids.optional(), questionIds: ids.optional(), generatedQuestions: z.boolean().optional(), reviewMode: z.enum(['full', 'recheck']).optional(), sweep: z.boolean().optional(), missingOnly: z.boolean().optional() }).optional() }), req.body);
    return deps.startRun(ctx, projectId, body.kind, body.scope);
  });

  app.get('/api/projects/:id/runs', async (req) => listRuns(ctx, projectOf(ctx, req)));

  app.get('/api/runs/:runId', async (req) => {
    const run = getRunSummary(ctx, idParam(req, 'runId'));
    return { ...run, tasks: ctx.queue.tasks(run.id), usage: usageForRun(ctx, run.id) };
  });

  app.get('/api/runs/:runId/job', async (req) => jobView(ctx, idParam(req, 'runId')));

  app.get('/api/runs/:runId/pieces', async (req) => {
    const q = parse(z.object({ part: z.enum(['now', 'failed', 'next', 'done']), offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(100).default(25) }), req.query);
    return jobPieces(ctx, idParam(req, 'runId'), q.part, q.offset, q.limit);
  });

  app.post('/api/runs/:runId/pause', async (req) => {
    const run = getRunSummary(ctx, idParam(req, 'runId'));
    if (['completed', 'failed', 'cancelled'].includes(run.status)) throw new HttpError(409, 'run_finished', 'This run has already finished.', 'Start a new run if you want to continue.');
    // A pause would hide the cancel, and Resume after it would bring back only the task still stopping.
    if (run.status === 'cancelling') throw cancelling();
    ctx.queue.pause(run.id);
    return getRunSummary(ctx, run.id);
  });

  app.post('/api/runs/:runId/resume', async (req) => {
    const run = getRunSummary(ctx, idParam(req, 'runId'));
    if (['completed', 'cancelled'].includes(run.status)) throw new HttpError(409, 'run_finished', 'This run has already finished.', 'Start a new run if you want to continue.');
    // Resume would bring back only the task still stopping, not the ones the cancel already ended.
    if (run.status === 'cancelling') throw cancelling();
    ctx.queue.resume(run.id);
    return getRunSummary(ctx, run.id);
  });

  app.post('/api/runs/:runId/cancel', async (req) => {
    const run = getRunSummary(ctx, idParam(req, 'runId'));
    if (['completed', 'failed', 'cancelled'].includes(run.status)) throw new HttpError(409, 'run_finished', 'This run has already finished.');
    ctx.queue.cancel(run.id);
    stopReading(ctx, run.projectId);
    return getRunSummary(ctx, run.id);
  });

  app.post('/api/runs/:runId/retry', async (req) => {
    const run = getRunSummary(ctx, idParam(req, 'runId'));
    const { taskIds } = parse(z.object({ taskIds: ids.optional() }), req.body);
    ctx.queue.retry(run.id, taskIds);
    return getRunSummary(ctx, run.id);
  });

  app.post('/api/tasks/:taskId/resolve', async (req) => {
    const task = getTask(ctx, idParam(req, 'taskId'));
    const { decision } = parse(z.object({ decision: z.enum(['continue', 'skip']) }), req.body);
    if (task.state !== 'waiting_for_user') throw new HttpError(409, 'not_waiting', 'This step is not waiting for you any more.', 'Reload to see its current state.');
    ctx.queue.resolve(task.id, decision);
    return getTask(ctx, task.id);
  });
}
