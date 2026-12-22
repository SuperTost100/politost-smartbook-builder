import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, basename } from 'node:path';
import type { Asset } from '@smartbuilder/domain';
import { MAX_SVG_DEPTH, svgAssetErrors, svgDepth } from '@smartbuilder/content';
import { paths, resolveDataPath, toDataPath } from '../config.ts';
import type { AppContext } from '../context.ts';
import { json, newId, now } from '../db/db.ts';
import { badInput, notFound } from './errors.ts';
import type { Rec } from './util.ts';

const MIME: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

export function mapAsset(r: Rec): Asset {
  return {
    id: r.id, projectId: r.project_id, nodeId: r.node_id ?? null, filename: r.filename, mime: r.mime, origin: r.origin,
    spec: json(r.spec, null), caption: r.caption, alt: r.alt, checks: json(r.checks, []), createdAt: r.created_at,
  };
}

/** A name that is safe as a file name inside the package: no folders, ASCII letters, digits, dot, dash, underscore. */
export function safeFilename(name: string): string {
  const base = basename(name.replace(/\\/g, '/')).normalize('NFKD').replace(/[̀-ͯ]/g, '');
  const ext = extname(base).toLowerCase().replace(/[^.a-z0-9]/g, '');
  const stem = base.slice(0, base.length - extname(base).length).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80);
  return `${stem || 'figure'}${ext}`;
}

/**
 * Rejects SVG that could run code or load anything from outside the file: scripts, event-handler attributes,
 * javascript: URLs, links to anything but "#fragment", foreignObject, and embedded documents.
 */
export function assertSafeSvg(svg: string): void {
  const reject = (why: string, action = 'Export a plain drawing without scripts or external links and upload it again.') => badInput(`This SVG was refused because it ${why}.`, action);
  const plain = 'Export the drawing again as a plain SVG, without a DOCTYPE, links, animation or deep nesting, and upload it again.';
  if (!/<svg[\s>]/i.test(svg)) throw badInput('This file is not a valid SVG image.', 'Export the drawing as SVG again.');
  // XML allows almost any letter in an element name or its prefix ("<é:script>"), and real SVG files use none outside ASCII. Such a name is
  // refused outright, so the checks below only have to know ASCII names. The name ends at XML's own white space, not at JavaScript's "\s".
  for (const m of svg.matchAll(/<\/?([^ \t\r\n<>/]*)/g)) {
    if (!/^[!?]/.test(m[1]) && /[^\x00-\x7F]/.test(m[1])) throw reject('has an element name with characters outside ASCII');
  }
  // An element may carry a namespace prefix ("<s:script xmlns:s=...>") and a browser still runs it, so every name is matched with one.
  const tag = String.raw`<(?:[\w.-]+:)?`;
  if (new RegExp(`${tag}script`, 'i').test(svg)) throw reject('contains a script');
  if (new RegExp(`${tag}foreignObject`, 'i').test(svg)) throw reject('contains a foreignObject element');
  if (new RegExp(`${tag}(?:iframe|embed|object|link|meta|audio|video)[\\s/>]`, 'i').test(svg)) throw reject('embeds other content');
  if (/<!ENTITY/i.test(svg)) throw reject('declares custom entities');
  if (/javascript\s*:/i.test(svg)) throw reject('contains a javascript: link');
  // Every start tag. With names limited to ASCII above, a name starts with a letter, "_" or ":".
  const tags = svg.match(/<[a-zA-Z_:][^\s>/]*(?:"[^"]*"|'[^']*'|[^'">])*>/g) ?? [];
  for (const tag of tags) {
    const attrs = [...tag.matchAll(/([^\s=/"'<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)];
    for (const m of attrs) {
      const name = m[1].toLowerCase();
      const value = (m[2] ?? m[3] ?? m[4] ?? '').trim();
      if (name.startsWith('on')) throw reject('contains an event-handler attribute');
      if ((name === 'href' || name.endsWith(':href')) && !value.startsWith('#')) throw reject('links to something outside the file');
      if (/url\(\s*['"]?(?!#)/i.test(value) || /@import/i.test(value)) throw reject('loads something from outside the file');
    }
  }
  // Style elements are plain text between tags.
  for (const m of svg.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
    if (/@import|url\(\s*['"]?(?!#)/i.test(m[1])) throw reject('loads something from outside the file');
  }
  // The book format's own rules, which export applies: refused here too, so the author learns it now and not at export.
  // Before the parser below, whose time grows with the square of the depth (see MAX_SVG_DEPTH).
  if (svgDepth(svg) > MAX_SVG_DEPTH) throw reject(`nests elements more than ${MAX_SVG_DEPTH} levels deep`, plain);
  const [formatError] = svgAssetErrors('', Buffer.from(svg, 'utf8'));
  if (formatError) throw reject(svgFormatReason(formatError.trim()), plain);
}

/**
 * The book format's reasons are in Italian, the language of the reader's checks; the builder's screens are in English.
 * Each reason content-core 0.8.0 gives, as the end of "This SVG was refused because it …". One it adds later is shown as it is.
 */
const FORMAT_REASONS: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^ha un DOCTYPE/, () => 'has a DOCTYPE'],
  [/^ha un'istruzione <\?/, () => 'has a <?…?> instruction other than the XML declaration'],
  [/^non è XML ben formato/, () => 'is not well-formed XML'],
  [/^deve cominciare con <svg/, () => 'does not start with an <svg> element in the SVG namespace'],
  [/^ha un elemento <([^>]*)>/, (m) => `has ${/^[aeiou]/i.test(m[1]) ? 'an' : 'a'} <${m[1]}> element, which a book image cannot contain`],
  [/^ha un gestore di eventi \((.*)\)$/, (m) => `has an event handler (${m[1]})`],
  [/^ha un escape CSS \(\\\) in (.*)$/, (m) => `has a CSS escape (\\) in ${m[1]}`],
  [/^punta fuori dal file \((.*)\)$/, (m) => `points outside the file (${m[1]})`],
  [/^carica un foglio di stile o un'immagine \(@import o image-set\) in (.*)$/, (m) => `loads a style sheet or an image (@import or image-set) in ${m[1]}`],
];

export function svgFormatReason(italian: string): string {
  for (const [re, english] of FORMAT_REASONS) {
    const m = italian.match(re);
    if (m) return english(m);
  }
  return `breaks a rule of the book format ("${italian}")`;
}

export function assetPath(ctx: AppContext, r: { path: string; project_id: string }): string {
  return resolveDataPath(ctx.config, r.path);
}

export function listAssets(ctx: AppContext, projectId: string): Asset[] {
  return ctx.db.all<Rec>('SELECT * FROM assets WHERE project_id = ? ORDER BY rowid', projectId).map(mapAsset);
}

export function getAsset(ctx: AppContext, id: string): Asset {
  const r = ctx.db.get<Rec>('SELECT * FROM assets WHERE id = ?', id);
  if (!r) throw notFound('This figure');
  return mapAsset(r);
}

/** Absolute file path and mime of an asset, for serving. */
export function assetFile(ctx: AppContext, id: string): { path: string; mime: string; filename: string } {
  const r = ctx.db.get<Rec>('SELECT * FROM assets WHERE id = ?', id);
  if (!r) throw notFound('This figure');
  const path = assetPath(ctx, r as { path: string; project_id: string });
  if (!existsSync(path)) throw notFound('The file of this figure');
  return { path, mime: r.mime, filename: r.filename };
}

export interface NewAsset {
  filename: string;
  bytes: Uint8Array;
  origin: Asset['origin'];
  nodeId?: string | null;
  spec?: unknown;
  caption?: string;
  alt?: string;
  checks?: Asset['checks'];
}

/** Stores bytes under the project's assets folder. The file name is sanitized and made unique in the project. */
export function storeAsset(ctx: AppContext, projectId: string, input: NewAsset): Asset {
  const filename0 = safeFilename(input.filename);
  const ext = extname(filename0).toLowerCase();
  const mime = MIME[ext];
  if (!mime) throw badInput('Figures must be SVG, PNG, JPEG, WebP or GIF.', 'Convert the file and upload it again.');
  if (ext === '.svg') assertSafeSvg(Buffer.from(input.bytes).toString('utf8'));
  else if (!input.bytes.length) throw badInput('The file is empty.');

  const taken = new Set(ctx.db.all<Rec>('SELECT filename FROM assets WHERE project_id = ?', projectId).map((r) => r.filename as string));
  let filename = filename0;
  for (let n = 2; taken.has(filename); n++) filename = `${filename0.slice(0, filename0.length - ext.length)}-${n}${ext}`;

  const id = newId();
  const dir = paths.assets(ctx.config, projectId);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${id}${ext}`);
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, input.bytes);
  renameSync(tmp, path);
  try {
    ctx.db.insert('assets', {
      id, project_id: projectId, node_id: input.nodeId ?? null, filename, mime, path: toDataPath(ctx.config, path), origin: input.origin, spec: input.spec ?? null,
      caption: input.caption ?? '', alt: input.alt ?? '', checks: input.checks ?? [], created_at: now(),
    });
  } catch (err) {
    rmSync(path, { force: true });
    throw err;
  }
  ctx.events.emit('asset.updated', { assetId: id, nodeId: input.nodeId ?? null }, { projectId });
  return getAsset(ctx, id);
}

export function deleteAsset(ctx: AppContext, id: string): void {
  const r = ctx.db.get<Rec>('SELECT * FROM assets WHERE id = ?', id);
  if (!r) return;
  ctx.db.run('DELETE FROM assets WHERE id = ?', id);
  rmSync(assetPath(ctx, r as { path: string; project_id: string }), { force: true });
  ctx.events.emit('asset.updated', { assetId: id, nodeId: r.node_id ?? null, deleted: true }, { projectId: r.project_id });
}

export function readAssetBytes(ctx: AppContext, projectId: string): { filename: string; bytes: Uint8Array; caption: string; alt: string }[] {
  const out: { filename: string; bytes: Uint8Array; caption: string; alt: string }[] = [];
  for (const r of ctx.db.all<Rec>('SELECT * FROM assets WHERE project_id = ? ORDER BY rowid', projectId)) {
    const p = assetPath(ctx, r as { path: string; project_id: string });
    if (existsSync(p)) out.push({ filename: r.filename, bytes: readFileSync(p), caption: r.caption ?? '', alt: r.alt ?? '' });
  }
  return out;
}
