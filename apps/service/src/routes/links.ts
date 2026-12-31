import { basename, extname } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { HttpError } from '../server.ts';
import { getLink, getResource, linksOfResource, listLinks, notReady, sourcesState, updateLink } from '../repo/index.ts';
import { scanLinks, scanUnscannedFiles } from '../extract/scan.ts';
import { acceptArchive, attachFile, chooseDocument, dropLinkSource, readLinks } from '../pipeline/links.ts';
import { idParam, parse, projectOf } from './util.ts';

const SUPPORTED = new Set(['.pdf', '.docx', '.pptx', '.md', '.markdown']);
/** A saved web page is one document, so one upload carries at most this much. */
const MAX_FILE_BYTES = 200 * 1024 * 1024;

export function registerLinkRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/projects/:id/links', async (req) => {
    const projectId = projectOf(ctx, req);
    await scanUnscannedFiles(ctx, projectId);
    return listLinks(ctx, projectId);
  });

  app.get('/api/projects/:id/sources/state', async (req) => {
    const projectId = projectOf(ctx, req);
    // Files read before links were found in them get their links here, so the counts of the first view are complete.
    await scanUnscannedFiles(ctx, projectId);
    return sourcesState(ctx, projectId);
  });

  app.post('/api/resources/:rid/links/scan', async (req) => {
    const r = getResource(ctx, idParam(req, 'rid'));
    if (r.status !== 'ready') throw notReady(r.status, 'its links cannot be found');
    if (!(await scanLinks(ctx, r.id))) throw new HttpError(409, 'no_links', 'Links are found only in PDF, Word and PowerPoint files, and not in a source read from a link.');
    return linksOfResource(ctx, r.id);
  });

  app.patch('/api/links/:lid', async (req) => {
    const patch = parse(z.object({ ticked: z.boolean().optional(), public: z.boolean().optional() }), req.body);
    let link = getLink(ctx, idParam(req, 'lid'));
    // An untick during a read would leave a link that is read and unticked, so it waits for the read to end.
    if (patch.ticked === false && link.state === 'reading') throw new HttpError(409, 'link_busy', 'The builder is reading this link right now.', 'Wait until it has finished, then try again.');
    if (patch.ticked === false && link.childId) dropLinkSource(ctx, link);
    // What the owner sets here is his choice, which the builder's defaults after a read, an upload or a repair keep.
    link = updateLink(ctx, link.id, {
      ...patch,
      ...(patch.ticked !== undefined ? { tickedByOwner: true } : {}),
      ...(patch.public !== undefined ? { publicByOwner: true } : {}),
    });
    return link;
  });

  app.post('/api/projects/:id/links/read', async (req) => {
    const projectId = projectOf(ctx, req);
    const ids = z.array(z.string().min(1)).max(500).optional();
    const body = parse(z.object({ linkIds: ids, resourceIds: ids }), req.body);
    return readLinks(ctx, projectId, body.linkIds, body.resourceIds);
  });

  app.post('/api/links/:lid/archive', async (req) => acceptArchive(ctx, idParam(req, 'lid')));

  app.post('/api/links/:lid/document', async (req) => {
    const body = parse(z.object({ choice: z.enum(['named', 'whole', 'none']) }), req.body);
    return chooseDocument(ctx, idParam(req, 'lid'), body.choice);
  });

  // multipart/form-data: one file, the author's saved copy of the linked page.
  app.post('/api/links/:lid/file', async (req) => {
    const link = getLink(ctx, idParam(req, 'lid'));
    if (!req.isMultipart()) throw new HttpError(400, 'invalid', 'Send the file as a form upload.', 'Choose the file with the upload button.');
    let file: { filename: string; bytes: Buffer } | null = null;
    for await (const part of req.parts({ limits: { fileSize: MAX_FILE_BYTES } })) {
      if (part.type === 'field') continue;
      const bytes = await part.toBuffer();
      if (part.file.truncated) throw new HttpError(413, 'too_large', `"${part.filename}" is larger than 200 MB.`, 'Save a smaller copy of the page and try again.');
      if (file) throw new HttpError(400, 'too_many_files', 'Add one file to a link.', 'Choose only the saved copy of this page.');
      file = { filename: basename((part.filename || 'file').replace(/\\/g, '/')), bytes };
    }
    if (!file) throw new HttpError(400, 'no_files', 'No file was received.', 'Choose the saved copy of the page.');
    if (!SUPPORTED.has(extname(file.filename).toLowerCase())) {
      throw new HttpError(400, 'unsupported_type', `"${file.filename}" is not a supported file type.`, 'Save the page as PDF and add that file.', file.filename);
    }
    if (!file.bytes.length) throw new HttpError(400, 'empty_file', `"${file.filename}" is empty.`, 'Check the file and add it again.', file.filename);
    return attachFile(ctx, link.id, file);
  });
}
