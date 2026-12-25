import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ROLES, roleRouteSchema, settingsSchema, type Settings } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { usageSummary } from '../repo/index.ts';
import { saveStockKeys } from '../figures/stock.ts';
import { deps } from './deps.ts';
import { HttpError } from '../server.ts';
import { parse } from './util.ts';

// Built from the field schemas: settingsSchema.partial() would fill in defaults and overwrite saved values.
const settingsPatchSchema = z.object({
  routes: z.partialRecord(z.enum(ROLES), roleRouteSchema).optional(),
  evidenceMode: settingsSchema.shape.evidenceMode.removeDefault().optional(),
  concurrency: settingsSchema.shape.concurrency.removeDefault().optional(),
});

export function registerSystemRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/health', async () => ({ ok: true as const, version: ctx.config.version, dataDir: ctx.config.dataDir }));

  app.post('/api/shutdown', async (_req, reply) => {
    reply.raw.once('finish', () => setTimeout(() => deps.shutdown(), 50));
    return { ok: true as const };
  });

  app.get('/api/settings', async () => ctx.settings());

  app.put('/api/settings', async (req) => {
    const patch = parse(settingsPatchSchema, req.body);
    const cur = ctx.settings();
    const next: Partial<Settings> = {};
    if (patch.routes) {
      next.routes = { ...cur.routes, ...patch.routes } as Settings['routes'];
    }
    if (patch.evidenceMode) next.evidenceMode = patch.evidenceMode;
    if (patch.concurrency) next.concurrency = { ...cur.concurrency, ...patch.concurrency };
    return ctx.saveSettings(next);
  });

  app.get('/api/connections', async (req) => {
    const fresh = parse(z.object({ fresh: z.literal('1').optional() }), req.query).fresh === '1';
    // A fresh check starts every CLI, so like a mutation it needs the header another site cannot send.
    if (fresh && req.headers['x-smartbuilder'] !== '1') throw new HttpError(403, 'csrf', 'Missing x-smartbuilder header.');
    return deps.getConnections(ctx, { fresh });
  });

  app.get('/api/usage', async (req) => usageSummary(ctx, parse(z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }), req.query).days));

  // Keys are write-only: the response says which are set, never what they are.
  app.put('/api/stock-keys', async (req) => {
    const key = z.string().trim().max(200).nullable().optional();
    const body = parse(z.object({ pixabay: key, pexels: key }), req.body);
    const next = saveStockKeys(ctx, body);
    return { pixabay: !!next.pixabay, pexels: !!next.pexels };
  });

  app.post('/api/connections/probe', async (req) => {
    const { role } = parse(z.object({ role: z.enum(ROLES) }), req.body);
    return deps.probeRole(ctx, role);
  });
}
