import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { ResourceKind } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { newId, now } from '../db/db.ts';
import { paths, toDataPath } from '../config.ts';
import { ExtractError } from './errors.ts';
import { PDF_TYPES, safeFetch, type FetchedPage, type SafeFetchOptions } from './safe-fetch.ts';
import { htmlToMarkdownInWorker } from './html-runner.ts';

const ROLES = ['theory', 'exercises', 'exams', 'mixed'];

const UNSUPPORTED =
  'This file type is not supported. Upload a PDF, a Word (.docx) or PowerPoint (.pptx) file, or a Markdown (.md) file.';

/** Names of the entries in a ZIP central directory, or null when the bytes are not a ZIP. */
export function zipEntryNames(buf: Buffer): string[] | null {
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) return null;
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const names: string[] = [];
  for (let i = 0; i < count && off + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const n = buf.readUInt16LE(off + 28), x = buf.readUInt16LE(off + 30), c = buf.readUInt16LE(off + 32);
    names.push(buf.toString('utf8', off + 46, off + 46 + n));
    off += 46 + n + x + c;
  }
  return names;
}

/** Why the bytes are no source: a file named as one of the supported types is damaged, and any other is of a type the builder does not read. */
function unreadable(filename: string): ExtractError {
  const ext = /\.(pdf|docx|pptx)$/i.exec(filename)?.[0] ?? '';
  const type = { '.pdf': 'PDF', '.docx': 'Word file', '.pptx': 'PowerPoint file' }[ext.toLowerCase()];
  return new ExtractError(type
    ? `This file is not a ${type} the builder can read, although its name ends in ${ext}. It may be damaged or only partly downloaded. Open it, save it again and add the new copy.`
    : UNSUPPORTED);
}

/** Decide the resource kind from content, never from the extension alone. Throws ExtractError for anything unsupported. */
export function detectKind(filename: string, bytes: Buffer): ResourceKind {
  if (!bytes.length) throw new ExtractError('The file is empty.');
  if (bytes.subarray(0, 1024).includes('%PDF-')) return 'pdf';
  const zip = zipEntryNames(bytes);
  if (zip) {
    if (zip.includes('[Content_Types].xml') && zip.some((n) => n.startsWith('word/'))) return 'docx';
    if (zip.includes('[Content_Types].xml') && zip.some((n) => n.startsWith('ppt/'))) return 'pptx';
    if (zip.some((n) => n.startsWith('xl/'))) throw new ExtractError('Excel files are not supported. Export the sheet as PDF and upload that.');
    throw unreadable(filename);
  }
  if (/\.(md|markdown)$/i.test(filename)) {
    if (!isUtf8Text(bytes)) throw new ExtractError('This Markdown file is not valid UTF-8 text. Save it as UTF-8 and upload it again.');
    return 'md';
  }
  throw unreadable(filename);
}

function isUtf8Text(bytes: Buffer): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

function cleanName(name: string): string {
  const base = basename(name.replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (base || 'file').slice(0, 200);
}

/** Write via a temp file in the same directory, then rename, so a crash never leaves a half-written resource. */
export function writeAtomic(file: string, data: Buffer | string) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    writeFileSync(tmp, data);
    renameSync(tmp, file);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

const EXT: Record<ResourceKind, string> = { pdf: 'pdf', docx: 'docx', pptx: 'pptx', md: 'md', url: 'html' };

/** Largest PDF read from a web address: reports and books behind a link are often bigger than a web page. */
export const MAX_LINKED_PDF_BYTES = 50 * 1024 * 1024;

export type StoreInput =
  | { filename: string; bytes: Buffer; role: string }
  | { url: string; role: string }
  /** A page already fetched (a link read from a slide), stored under `url` without fetching it again. */
  | { url: string; page: FetchedPage; role: string };

/**
 * True when fetched bytes are a PDF: the signature opens the body, after an optional UTF-8 byte order mark and
 * whitespace. A web page that only mentions the signature in its text stays a page.
 */
export function isPdfBytes(b: Buffer): boolean {
  let i = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
  while (i < b.length && i < 1024 && (b[i] === 0x20 || (b[i] >= 0x09 && b[i] <= 0x0d))) i++;
  return b.subarray(i, i + 5).toString('latin1') === '%PDF-';
}

/** File name for a PDF read from an address: the last part of its path, or the host. */
function pdfName(finalUrl: string): string {
  const u = new URL(finalUrl);
  let last = '';
  try { last = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? ''); } catch { last = ''; }
  return /\.pdf$/i.test(last) ? last : `${last || u.hostname}.pdf`;
}

export async function storeResource(
  ctx: AppContext,
  projectId: string,
  input: StoreInput,
  /**
   * `fetch` is for tests (local fixture servers); routes never pass it. `fromLink` marks a source this call creates as read
   * from a link. A source that already exists keeps its mark, so one the author added meanwhile stays theirs.
   */
  opts: { fetch?: Pick<SafeFetchOptions, 'allowPrivate' | 'signal' | 'maxBytes' | 'timeoutMs'>; fromLink?: boolean } = {},
): Promise<string> {
  if (!ROLES.includes(input.role)) throw new ExtractError(`Unknown source role "${input.role}". Use theory, exercises, exams or mixed.`);
  if (!ctx.db.get('SELECT 1 FROM projects WHERE id = ?', projectId)) throw new ExtractError('That book was not found.', 404, 'not_found');

  let kind: ResourceKind;
  let bytes: Buffer;
  let filename: string;
  let url: string | null = null;
  const meta: Record<string, unknown> = {};
  let derived: string | null = null;

  if ('url' in input) {
    const page = 'page' in input ? input.page : await safeFetch(input.url, { maxBytes: MAX_LINKED_PDF_BYTES, ...opts.fetch, types: PDF_TYPES });
    bytes = page.body;
    url = input.url.trim();
    Object.assign(meta, { fetchedAt: now(), finalUrl: page.finalUrl, contentType: page.contentType, redirects: page.redirects });
    if (isPdfBytes(bytes)) {
      // A PDF behind an address is read like an uploaded PDF, whatever type the server declared.
      kind = 'pdf';
      filename = cleanName(pdfName(page.finalUrl));
    } else {
      if (!/^text\//i.test(page.contentType)) throw new ExtractError('That address leads to a file that is neither a web page nor a PDF.', 400, 'url_type', 'Download the file and upload it instead.');
      kind = 'url';
      const isHtml = /html/i.test(page.contentType);
      const text = bytes.toString('utf8');
      const conv = isHtml ? await htmlToMarkdownInWorker(text, { signal: opts.fetch?.signal }) : { title: '', markdown: text.trim() };
      if (!conv.markdown.trim()) throw new ExtractError('That page has no readable text.', 400, 'url_empty', 'Open it in a browser. If it needs a login, save it as PDF and upload that.');
      derived = conv.markdown;
      filename = cleanName(conv.title || new URL(page.finalUrl).hostname);
      meta.title = conv.title;
    }
  } else {
    bytes = input.bytes;
    filename = cleanName(input.filename);
    kind = detectKind(filename, bytes);
  }
  // Fetching and converting a page wait, and the book may have been deleted meanwhile: its folder must not come back.
  if (!ctx.db.get('SELECT 1 FROM projects WHERE id = ?', projectId)) throw new ExtractError('That book was not found.', 404, 'not_found');

  const hash = sha256(bytes);
  const existing = ctx.db.get<{ id: string }>('SELECT id FROM resources WHERE project_id = ? AND sha256 = ?', projectId, hash);
  if (existing) return existing.id;

  const dir = paths.resources(ctx.config, projectId);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${hash}.${EXT[kind]}`);
  if (!existsSync(file)) writeAtomic(file, bytes);
  if (derived !== null) {
    const mdFile = join(dir, `${hash}.md`);
    writeAtomic(mdFile, derived);
    meta.derivedFile = `${hash}.md`;
  }

  const id = newId();
  try {
    ctx.db.insert('resources', {
      id, project_id: projectId, kind, role: input.role, filename, url, sha256: hash, size: bytes.length, path: toDataPath(ctx.config, file),
      included: 1, status: 'queued', error: null, page_count: 0, meta, from_link: opts.fromLink ? 1 : 0, created_at: now(),
    });
  } catch (err) {
    // Lost a race with a concurrent upload of the same bytes.
    const again = ctx.db.get<{ id: string }>('SELECT id FROM resources WHERE project_id = ? AND sha256 = ?', projectId, hash);
    if (again) return again.id;
    throw err;
  }
  return id;
}
