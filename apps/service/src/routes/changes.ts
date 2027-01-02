// What the AI changed, with Undo and Keep.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { decideChanges, listChanges } from '../repo/index.ts';
import { parse, projectOf } from './util.ts';

const id = z.string().min(1).max(100);

export function registerChangeRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/projects/:id/changes', async (req) => listChanges(ctx, projectOf(ctx, req), parse(z.object({
    state: z.enum(['new', 'kept', 'undone']).optional(), runId: id.optional(), nodeId: id.optional(), questionId: id.optional(), issueId: id.optional(),
    offset: z.coerce.number().int().min(0).optional(), limit: z.coerce.number().int().min(1).max(100).optional(),
  }), req.query)));

  app.post('/api/projects/:id/changes/decide', async (req) => decideChanges(ctx, projectOf(ctx, req), parse(z.object({
    action: z.enum(['undo', 'keep']), ids: z.array(id).max(1000).optional(), runId: id.optional(), until: z.iso.datetime().optional(),
  }).refine((b) => b.ids?.length || b.runId || b.until, { message: 'Name the changes, the job whose changes to decide, or how far back they go' }), req.body)));
}
