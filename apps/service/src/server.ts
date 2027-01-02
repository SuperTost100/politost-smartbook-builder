import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { constants } from 'node:zlib';
import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { paths } from './config.ts';
import type { AppContext } from './context.ts';
import { ExtractError } from './extract/errors.ts';
import { MCP_PATH, registerMcp } from './mcp/index.ts';
import { registerRoutes } from './routes/index.ts';

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly action?: string, readonly item?: string, readonly details?: unknown) {
    super(message);
  }
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const LOOPBACK_ADDRS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const COOKIE = 'smartbuilder_token';

export const lanToken = (ctx: AppContext): string => storedKey(paths.lanToken(ctx.config));

/** The key in `file`, made the first time it is asked for. */
function storedKey(file: string): string {
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  const token = randomBytes(24).toString('base64url');
  writeFileSync(file, token, { mode: 0o600 });
  return token;
}

function sameToken(a: string | undefined, b: string) {
  if (!a) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function buildServer(ctx: AppContext): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 20 * 1024 * 1024, trustProxy: false });
  await app.register(cookie);
  // Books are often opened from another computer over a slow link, and their JSON shrinks to a fifth. Brotli's default quality (11)
  // takes seconds on a long list; 4 takes milliseconds and is still smaller than gzip. The event stream hijacks its reply, so it is not touched.
  await app.register(compress, { encodings: ['br', 'gzip'], brotliOptions: { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } } });
  await app.register(multipart, { limits: { fileSize: 300 * 1024 * 1024, files: 20 } });
  const token = ctx.config.lan ? lanToken(ctx) : null;
  const mcpKey = storedKey(paths.mcpKey(ctx.config));

  // Access control. Loopback mode: only loopback connections with loopback Host headers (blocks DNS rebinding,
  // and other devices when --host binds a public interface without --lan).
  // LAN mode: every request needs the token cookie, set once by visiting /?token=...
  app.addHook('onRequest', async (req, reply) => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (!token) {
      if (!LOOPBACK_HOSTS.has(host) || !LOOPBACK_ADDRS.has(req.socket.remoteAddress ?? '')) {
        return deny(reply, 403, 'host_not_allowed', `Requests for host "${host}" are refused. Start with --lan to allow other devices.`);
      }
    }
    // Agents have a key of their own, in both modes: it opens /mcp and nothing else, and the access cookie does not open /mcp.
    if (req.routeOptions.url === MCP_PATH) {
      if (sameToken(/^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1], mcpKey)) return;
      return deny(reply, 401, 'key_required', 'This address needs the MCP key of the builder.');
    }
    if (token) {
      const q = (req.query as Record<string, string> | undefined)?.token;
      if (q && sameToken(q, token)) {
        reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'strict', maxAge: 60 * 60 * 24 * 365 });
        return reply.redirect('/');
      }
      if (!sameToken(req.cookies[COOKIE], token)) {
        return deny(reply, 401, 'token_required', 'Open the link printed by the start command to get access.');
      }
    }
    // CSRF: mutations need a custom header, which a cross-site form or image cannot send.
    if (req.url.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      if (req.headers['x-smartbuilder'] !== '1') return deny(reply, 403, 'csrf', 'Missing x-smartbuilder header.');
      const origin = req.headers.origin;
      if (origin && originHost(origin) !== req.headers.host) return deny(reply, 403, 'origin', 'Cross-origin request refused.');
    }
  });

  app.setErrorHandler((err: unknown, _req: FastifyRequest, reply: FastifyReply) => {
    if (err instanceof HttpError) {
      return reply.status(err.status).send({ error: { code: err.code, message: err.message, action: err.action, item: err.item, details: err.details } });
    }
    // A source problem the extractor described for the author (no page images, a page that does not exist) keeps its own status.
    if (err instanceof ExtractError) {
      return reply.status(err.status).send({ error: { code: err.code, message: err.message, action: err.action } });
    }
    const e = err as { statusCode?: number; validation?: unknown; message?: string; issues?: unknown };
    if (e.issues) return reply.status(400).send({ error: { code: 'invalid', message: 'The request is invalid.', item: JSON.stringify(e.issues).slice(0, 500) } });
    const status = e.statusCode && e.statusCode >= 400 ? e.statusCode : 500;
    if (status >= 500) console.error(err);
    return reply.status(status).send({ error: { code: status >= 500 ? 'internal' : 'bad_request', message: e.message ?? 'Unexpected error' } });
  });

  await registerRoutes(app, ctx);
  registerMcp(app, ctx, token ? { cookie: `${COOKIE}=${token}` } : {});

  if (existsSync(ctx.config.webDist)) {
    await app.register(fastifyStatic, {
      root: ctx.config.webDist, wildcard: false,
      // Vite puts a hash of the content in the name of every file in assets/, so a new build never reuses a name. The rest is asked for again.
      setHeaders: (reply, path) => { if (path.startsWith(join(ctx.config.webDist, 'assets') + sep)) reply.header('cache-control', 'public, max-age=31536000, immutable'); },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.status(404).send({ error: { code: 'not_found', message: 'Not found' } });
      return reply.sendFile('index.html');
    });
  }
  return app;
}

/** Host of an Origin header; null for "null" (sandboxed frames, file pages) and anything else that is not a URL. */
function originHost(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

function deny(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.status(status).send({ error: { code, message } });
}
