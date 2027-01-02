import { approvalHold } from '../pipeline/plan.ts';
import { onOutlineApproved } from '../pipeline/runs.ts';
import { examSessionTotal } from '../pipeline/exam.ts';
import { badInput } from '../repo/errors.ts';
import { HttpError } from '../server.ts';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { bookOptionsSchema, outlineSchema, projectInputSchema, type BookOptionsPatch } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import {
  approvalLoss, approveOutline, archiveProject, unarchiveProject, createProject, deleteProject, getProjectSummary, getTopic, latestOutlineRevision,
  getOutlineRevision, listOutlineHistory, listProjects, listTopics, lossText, removedNodes, saveOutline, updateProject, updateTopic,
} from '../repo/index.ts';
import { idParam, parse, projectOf } from './util.ts';

const fields = projectInputSchema.shape;
const optionsPatch = z.object({
  ...Object.fromEntries(Object.entries(bookOptionsSchema.shape).map(([k, v]) => [k, v instanceof z.ZodDefault ? v.removeDefault().optional() : v])),
  subjectArea: bookOptionsSchema.shape.subjectArea.nullable(),
}) as unknown as z.ZodType<BookOptionsPatch>;

// Defaults are removed so a patch only touches the fields it names.
const projectPatchSchema = z.object({
  title: fields.title.optional(),
  subject: fields.subject.optional(),
  slug: fields.slug.optional(),
  authors: fields.authors.removeDefault().optional(),
  language: fields.language.removeDefault().optional(),
  audience: fields.audience.removeDefault().optional(),
  goals: fields.goals.removeDefault().optional(),
  options: optionsPatch.optional(),
});

export function registerProjectRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/projects', async () => listProjects(ctx));

  app.post('/api/projects', async (req, reply) => {
    const project = createProject(ctx, parse(projectInputSchema, req.body));
    return reply.status(201).send(project);
  });

  app.get('/api/projects/:id', async (req) => getProjectSummary(ctx, idParam(req, 'id')));

  app.patch('/api/projects/:id', async (req) => updateProject(ctx, projectOf(ctx, req), parse(projectPatchSchema, req.body)));

  app.post('/api/projects/:id/archive', async (req) => archiveProject(ctx, idParam(req, 'id')));
  app.post('/api/projects/:id/unarchive', async (req) => unarchiveProject(ctx, idParam(req, 'id')));

  app.delete('/api/projects/:id', async (req) => {
    const { remoteNotebookKept } = deleteProject(ctx, idParam(req, 'id'));
    return { ok: true as const, remoteNotebookKept };
  });

  // ---------- topics ----------

  app.get('/api/projects/:id/topics', async (req) => listTopics(ctx, projectOf(ctx, req)));

  app.patch('/api/topics/:tid', async (req) => {
    const patch = parse(z.object({ name: z.string().min(1).max(200).optional(), priority: z.enum(['low', 'normal', 'high']).optional(), description: z.string().max(4000).optional() }), req.body);
    return updateTopic(ctx, getTopic(ctx, idParam(req, 'tid')).id, patch);
  });

  // ---------- outline ----------

  app.get('/api/projects/:id/outline', async (req) => {
    const id = projectOf(ctx, req);
    return { current: latestOutlineRevision(ctx, id), history: listOutlineHistory(ctx, id), examSessions: examSessionTotal(ctx, id) };
  });

  app.put('/api/projects/:id/outline', async (req) => {
    const id = projectOf(ctx, req);
    const body = parse(z.object({ outline: outlineSchema, baseRevId: z.string().nullable().default(null), typing: z.boolean().optional() }), req.body);
    const rev = saveOutline(ctx, id, { outline: body.outline, baseRevId: body.baseRevId, origin: 'human', typing: body.typing });
    ctx.events.emit('outline.created', { revId: rev.id, origin: 'human' }, { projectId: id });
    return rev;
  });

  app.post('/api/projects/:id/outline/approve', async (req) => {
    const id = projectOf(ctx, req);
    const { revId, confirmed } = parse(z.object({ revId: z.string().min(1), confirmed: z.array(z.string()).default([]) }), req.body);
    const rev = getOutlineRevision(ctx, id, revId);
    const hold = approvalHold(ctx, id, rev);
    if (hold) throw badInput(hold.message, hold.action);
    const loss = approvalLoss(ctx, id, rev);
    const text = lossText(loss);
    // By id, so a section written since the author read the list is asked about too.
    if (text && [...loss.leavesOut.map((n) => n.nodeId), ...loss.emptyChapters.map((c) => c.id)].some((x) => !confirmed.includes(x))) {
      throw new HttpError(409, 'confirm_approval', text.message, text.action, undefined, loss);
    }
    const approved = approveOutline(ctx, id, revId);
    onOutlineApproved(ctx, id);
    return approved;
  });

  app.get('/api/projects/:id/outline/removed', async (req) => removedNodes(ctx, projectOf(ctx, req)));
}
