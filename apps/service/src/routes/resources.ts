import { extname, basename } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Resource, ResourceRole } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { HttpError } from '../server.ts';
import { ExtractError } from '../extract/errors.ts';
import {
  claimResource, deleteResource, getPage, getResource, getSourceIndex, leavePagesOut, listPages, listResources, notReady, runActive, sourceBusy, sourceStates, updateResource,
} from '../repo/index.ts';
import { computePriorities } from '../pipeline/prepare.ts';
import { workedOnQuestions } from '../pipeline/examSplit.ts';
import { deps } from './deps.ts';
import { idParam, intParam, parse, projectOf } from './util.ts';

const roleSchema = z.enum(['theory', 'exercises', 'exams', 'mixed']);
const SUPPORTED = new Set(['.pdf', '.docx', '.pptx', '.md', '.markdown']);
/** Files of one upload are held in memory until they are stored, so a request carries at most this much. */
const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;

/** storeResource returns the existing row for content the book already has, so the ids known before a store tell a duplicate apart. */
function knownResourceIds(ctx: AppContext, projectId: string): Set<string> {
  return new Set(ctx.db.all<{ id: string }>('SELECT id FROM resources WHERE project_id = ?', projectId).map((r) => r.id));
}

export function registerResourceRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/projects/:id/resources', async (req) => listResources(ctx, projectOf(ctx, req)));

  // multipart/form-data: file (repeatable) and role. Fields may come before or after the files.
  app.post('/api/projects/:id/resources', async (req) => {
    const projectId = projectOf(ctx, req);
    if (!req.isMultipart()) throw new HttpError(400, 'invalid', 'Send the files as a form upload.', 'Choose files with the upload button.');
    let roleRaw: string | undefined;
    const files: { filename: string; bytes: Buffer }[] = [];
    let total = 0;
    for await (const part of req.parts()) {
      if (part.type === 'field') {
        if (part.fieldname === 'role') roleRaw = String(part.value);
        continue;
      }
      const bytes = await part.toBuffer();
      if (part.file.truncated) throw new HttpError(413, 'too_large', `"${part.filename}" is too large.`, 'Split the file or reduce its size and try again.');
      total += bytes.length;
      if (total > MAX_UPLOAD_BYTES) throw new HttpError(413, 'too_large', 'These files add up to more than 1 GB.', 'Upload them in smaller groups.');
      if (part.filename) files.push({ filename: basename(part.filename.replace(/\\/g, '/')), bytes });
    }
    const role: ResourceRole = parse(roleSchema, roleRaw ?? 'mixed');
    if (!files.length) throw new HttpError(400, 'no_files', 'No file was received.', 'Choose at least one file.');
    const known = knownResourceIds(ctx, projectId);
    const stored: (Resource & { duplicate: boolean })[] = [];
    // A refused file does not keep the others out: they are added, and the answer says which ones were not.
    const refused: { filename: string; error: HttpError | ExtractError }[] = [];
    try {
      for (const f of files) {
        try {
          if (!SUPPORTED.has(extname(f.filename).toLowerCase())) {
            throw new HttpError(400, 'unsupported_type', `"${f.filename}" is not a supported file type.`, 'Use PDF, Word (.docx), PowerPoint (.pptx) or Markdown (.md) files.', f.filename);
          }
          if (!f.bytes.length) throw new HttpError(400, 'empty_file', `"${f.filename}" is empty.`, 'Check the file and upload it again.', f.filename);
          const id = await deps.storeResource(ctx, projectId, { filename: f.filename, bytes: f.bytes, role });
          claimResource(ctx, id);
          if (!stored.some((r) => r.id === id)) stored.push({ ...getResource(ctx, id), duplicate: known.has(id) });
        } catch (error) {
          if (!(error instanceof HttpError || error instanceof ExtractError)) throw error;
          refused.push({ filename: f.filename, error });
        }
      }
    } finally {
      // The stored files are read whatever happened to the others. A file already in the book is not read again. Reading stays
      // on this computer: nothing goes to a model or NotebookLM until the author asks.
      const fresh = stored.filter((r) => !r.duplicate).map((r) => r.id);
      if (fresh.length) deps.extractFiles(ctx, projectId, fresh);
    }
    if (refused.length) {
      const [{ error }] = refused;
      if (files.length === 1) throw error;
      const why = refused.map((r) => (r.error.message.startsWith(`"${r.filename}"`) ? r.error.message : `"${r.filename}": ${r.error.message}`)).join(' ');
      const added = stored.filter((r) => !r.duplicate).length;
      const already = stored.filter((r) => r.duplicate).map((r) => r.filename);
      const rest = `${added ? ` ${added === 1 ? '1 file was' : `${added} files were`} added.` : ''}${already.length ? ` Already in the book: ${already.join(', ')}.` : ''}`;
      throw new HttpError(error.status, error.code, `${refused.length === 1 ? '1 file was' : `${refused.length} files were`} not added. ${why}${rest}`);
    }
    return stored;
  });

  app.post('/api/projects/:id/resources/url', async (req) => {
    const projectId = projectOf(ctx, req);
    const body = parse(z.object({
      url: z.url().refine((u) => /^https?:\/\//i.test(u), 'Only http and https links are supported'),
      role: roleSchema.default('mixed'),
    }), req.body);
    const known = knownResourceIds(ctx, projectId);
    const id = await deps.storeResource(ctx, projectId, { url: body.url, role: body.role });
    claimResource(ctx, id);
    const duplicate = known.has(id);
    if (!duplicate) deps.extractFiles(ctx, projectId, [id]);
    return { ...getResource(ctx, id), duplicate };
  });

  app.patch('/api/resources/:rid', async (req) => {
    const patch = parse(z.object({ role: roleSchema.optional(), included: z.boolean().optional() }), req.body);
    const before = getResource(ctx, idParam(req, 'rid'));
    const r = updateResource(ctx, before.id, patch);
    // Exam frequency counts only included sources with a role that holds questions: recompute (local SQL only, no model call).
    if (r.included !== before.included || r.role !== before.role) computePriorities(ctx, r.projectId);
    ctx.events.emit('resource.state', { resourceId: r.id, included: r.included, role: r.role }, { projectId: r.projectId });
    return r;
  });

  // "Split with AI" on a source whose split looks wrong. Only when the author asks, and never over questions they already worked on.
  app.post('/api/resources/:rid/split', async (req) => {
    const r = getResource(ctx, idParam(req, 'rid'));
    if (r.role !== 'exams') throw new HttpError(409, 'not_an_exam', 'Only a source marked as Exams can be split this way.', 'Mark the source as Exams, then try again.');
    if (r.status !== 'ready') throw notReady(r.status, 'it cannot be split');
    if (workedOnQuestions(ctx, r.id)) throw new HttpError(409, 'questions_in_use', 'Some questions of this source were edited or checked already, and a new split would replace them.', 'Delete those questions first, or keep the split as it is.');
    return deps.startRun(ctx, r.projectId, 'prepare', { splitResourceId: r.id });
  });

  app.delete('/api/resources/:rid', async (req) => {
    const r = getResource(ctx, idParam(req, 'rid'));
    if (sourceBusy(ctx, r.id)) throw runActive('source');
    const questions = deleteResource(ctx, r.id);
    computePriorities(ctx, r.projectId);
    ctx.events.emit('resource.state', { resourceId: r.id, deleted: true }, { projectId: r.projectId });
    return { ok: true as const, ...questions };
  });

  // ---------- pages ----------

  app.get('/api/resources/:rid/pages', async (req) => listPages(ctx, getResource(ctx, idParam(req, 'rid')).id));

  app.post('/api/resources/:rid/pages/read', async (req) => {
    const body = parse(z.object({ pages: z.array(z.number().int().min(0)).max(5000).optional() }), req.body ?? {});
    return deps.readPages(ctx, getResource(ctx, idParam(req, 'rid')).id, body.pages);
  });

  app.post('/api/resources/:rid/pages/leave-out', async (req) => {
    const r = getResource(ctx, idParam(req, 'rid'));
    const body = parse(z.object({ pages: z.array(z.number().int().min(0)).max(5000).optional(), out: z.boolean() }), req.body);
    const state = sourceStates(ctx, r.projectId).find((s) => s.resourceId === r.id)!;
    const pages = body.pages ?? (body.out ? [...state.image, ...state.garbled, ...state.failed.map((p) => p.idx)] : state.leftOut);
    if (pages.some((p) => p >= state.pages)) throw new HttpError(404, 'not_found', 'This file does not have one of those pages.', 'Reload the page and try again.');
    leavePagesOut(ctx, r.id, pages, body.out);
    ctx.events.emit('resource.state', { resourceId: r.id }, { projectId: r.projectId });
    return { ok: true as const };
  });

  app.get('/api/resources/:rid/pages/:idx', async (req) => getPage(ctx, getResource(ctx, idParam(req, 'rid')).id, intParam(req, 'idx')));

  app.get('/api/resources/:rid/pages/:idx/image', async (req, reply) => {
    const rid = getResource(ctx, idParam(req, 'rid')).id;
    const idx = intParam(req, 'idx');
    getPage(ctx, rid, idx);
    const q = parse(z.object({ scale: z.coerce.number().min(0.25).max(4).optional(), highlight: z.string().max(1000).optional() }), req.query);
    const png = await deps.renderPageImage(ctx, rid, idx, { scale: q.scale, highlight: q.highlight || undefined });
    reply.header('content-type', 'image/png');
    reply.header('cache-control', q.highlight ? 'private, no-cache' : 'private, max-age=3600');
    return reply.send(png);
  });

  app.post('/api/resources/:rid/pages/:idx/transcribe', async (req) => {
    const rid = getResource(ctx, idParam(req, 'rid')).id;
    const idx = intParam(req, 'idx');
    getPage(ctx, rid, idx);
    return deps.transcribePage(ctx, rid, idx);
  });

  app.get('/api/resources/:rid/index', async (req, reply) => {
    const index = getSourceIndex(ctx, getResource(ctx, idParam(req, 'rid')).id);
    return reply.type('application/json').send(JSON.stringify(index));
  });
}
