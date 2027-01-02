// Course program and alignment with the book.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { examFormatSchema, programInputSchema, programItemSchema } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { applyBlocker, checkBlocker, examGuideRun, restoreRemoved } from '../pipeline/align.ts';
import { programFingerprint, referencedProgramKeys, reserveNewKeys } from '../pipeline/program.ts';
import { activeRun } from '../pipeline/runs.ts';
import { deleteProgram, getProgram, getReport, latestReport, saveProgramInput, saveProgramItems, setProgramStatus } from '../repo/index.ts';
import { HttpError } from '../server.ts';
import { deps } from './deps.ts';
import { parse, projectOf } from './util.ts';

const MAX_ITEMS = 400;

/**
 * A running reading would overwrite a new input or the author's edits with items from the old text. A cancelling one
 * still counts until its task exits (activeRun leaves it out so a new reading starts a run of its own). Map topics can
 * read the program too, so its unfinished reading counts as well.
 */
const readingBlocker = (ctx: AppContext, id: string) => (activeRun(ctx, id, 'program')
  || ctx.db.get(`SELECT id FROM runs WHERE project_id = ? AND kind = 'program' AND status = 'cancelling' LIMIT 1`, id)
  || ctx.db.get(`SELECT id FROM tasks WHERE project_id = ? AND kind = 'program.parse' AND state NOT IN ('succeeded', 'failed', 'cancelled', 'skipped') LIMIT 1`, id))
  ? new HttpError(409, 'program_running', 'The program is being read right now.', 'Wait for the reading to finish, then try again.')
  : null;

/**
 * A save marked `existing` edits the program the author was looking at. It can arrive after that program was removed,
 * from the same Setup screen or another window, and must not create it again.
 */
const removedBlocker = (ctx: AppContext, id: string, existing?: boolean) => (existing && !getProgram(ctx, id)
  ? new HttpError(409, 'program_removed', 'The course program was removed, so this was not saved.', 'To add the program again, save its text once more.')
  : null);

/**
 * A save carries what its edit was typed over (`base`). When the stored program is no longer that, another window saved it
 * meanwhile, and writing would replace text the author never saw. Reading the program (a job) leaves the pasted text and
 * address alone, so it never refuses a save of them.
 */
const changedError = () => new HttpError(409, 'program_changed', 'The course program was saved somewhere else, so this was not saved.', 'Load the other version, or save yours over it.');

const itemsBody = z.object({ items: z.array(programItemSchema).max(MAX_ITEMS), examFormat: examFormatSchema });

export function registerProgramRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/projects/:id/program', async (req) => getProgram(ctx, projectOf(ctx, req)));

  app.put('/api/projects/:id/program', async (req) => {
    const id = projectOf(ctx, req);
    const { read, existing, base, ...input } = parse(programInputSchema.extend({ read: z.boolean().default(true), existing: z.boolean().optional(), base: programInputSchema.optional() }), req.body);
    if (!input.text.trim() && !input.url) throw new HttpError(400, 'invalid', 'There is no program to read.', 'Paste the program text or give the address of the course guide.');
    const blocked = readingBlocker(ctx, id) ?? removedBlocker(ctx, id, existing);
    if (blocked) throw blocked;
    const stored = getProgram(ctx, id);
    const holds = (v: typeof input) => !!stored && stored.text === v.text && stored.url === v.url;
    if (stored && base && !holds(base) && !holds(input)) throw changedError();
    saveProgramInput(ctx, id, { text: input.text, url: input.url }, read);
    if (!read) return { program: getProgram(ctx, id)!, run: null };
    try {
      const run = deps.startRun(ctx, id, 'program');
      return { program: getProgram(ctx, id)!, run };
    } catch (err) {
      setProgramStatus(ctx, id, 'failed', err instanceof Error ? err.message : String(err));
      throw err;
    }
  });

  app.put('/api/projects/:id/program/items', async (req) => {
    const id = projectOf(ctx, req);
    const { existing, base, ...body } = parse(itemsBody.extend({ existing: z.boolean().optional(), base: itemsBody.optional() }), req.body);
    const blocked = readingBlocker(ctx, id) ?? removedBlocker(ctx, id, existing);
    if (blocked) throw blocked;
    const twice = body.items.find((it, i) => body.items.findIndex((x) => x.key === it.key) !== i);
    if (twice) throw new HttpError(400, 'invalid', `Two program items use the key "${twice.key}".`, 'Give every item its own key.', twice.key);
    const stored = getProgram(ctx, id);
    if (stored && base && programFingerprint(base) !== programFingerprint(stored) && programFingerprint(body) !== programFingerprint(stored)) throw changedError();
    return saveProgramItems(ctx, id, { ...body, items: reserveNewKeys(body.items, stored?.items ?? [], referencedProgramKeys(ctx, id)) });
  });

  app.delete('/api/projects/:id/program', async (req) => {
    deleteProgram(ctx, projectOf(ctx, req));
    return { ok: true as const };
  });

  app.get('/api/projects/:id/alignment', async (req) => latestReport(ctx, projectOf(ctx, req)));

  app.post('/api/projects/:id/alignment/check', async (req) => {
    const id = projectOf(ctx, req);
    const blocked = checkBlocker(ctx, id);
    if (blocked) throw blocked;
    return deps.startRun(ctx, id, 'align');
  });

  app.post('/api/projects/:id/alignment/apply', async (req) => {
    const id = projectOf(ctx, req);
    const body = parse(z.object({ reportId: z.string().min(1), findings: z.array(z.number().int().min(0)).max(2000).optional() }), req.body);
    const report = getReport(ctx, id, body.reportId);
    const blocked = applyBlocker(ctx, id, report);
    if (blocked) throw blocked;
    const picked = body.findings?.length ? body.findings : report.findings.map((_, i) => i);
    if (picked.some((i) => i >= report.findings.length)) throw new HttpError(400, 'invalid', 'A selected finding is not in the report.', 'Reload the report and select again.');
    // Order problems are only reported: Align book does not reorder.
    if (!picked.some((i) => report.findings[i].kind !== 'order')) throw new HttpError(400, 'nothing_to_apply', 'The selected findings cannot be applied.', 'Order problems are reported only. Fix them in the Outline tab.');
    return deps.startRun(ctx, id, 'align', { align: { reportId: report.id, findings: body.findings ?? [] } });
  });

  // Writes the exam guides again, adds the missing ones and reviews their chapters. Maintenance call with no button yet.
  app.post('/api/projects/:id/exam-guides', async (req) => {
    const id = projectOf(ctx, req);
    const body = parse(z.object({ chapterIds: z.array(z.string().min(1)).max(500).optional(), removeSmall: z.boolean().optional(), dryRun: z.boolean().optional() }), req.body ?? {});
    return examGuideRun(ctx, id, body);
  });

  app.post('/api/projects/:id/alignment/restore', async (req) => {
    const id = projectOf(ctx, req);
    const body = parse(z.object({ reportId: z.string().min(1), nodeId: z.string().min(1) }), req.body);
    return restoreRemoved(ctx, id, body.reportId, body.nodeId);
  });
}
