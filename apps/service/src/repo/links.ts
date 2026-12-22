import { join } from 'node:path';
import type { LinkOffer, LinkReadFrom, LinkState, ResourceLink } from '@smartbuilder/domain';
import { paths } from '../config.ts';
import type { AppContext } from '../context.ts';
import { json, newId, now } from '../db/db.ts';
import { defaultTick, linkKey, repairFromTranscript, type FoundLink } from '../extract/links.ts';
import { notFound } from './errors.ts';
import { bool, type Rec } from './util.ts';

// ---------- links found in files ----------

/** What a link row keeps besides its columns. */
export interface LinkDetails {
  archive?: { url: string; capturedAt: string } | null;
  offer?: LinkOffer | null;
  /** The address was garbled and was read from the page image. */
  repaired?: boolean;
  /** offered links: the cover page as fetched, kept so "none" stores it without fetching it again. */
  cover?: { finalUrl: string; contentType: string; status: number } | null;
  /** offered links: printed page number minus page index of the document, for the labels of the named pages. */
  offset?: number;
}

const LINK_SQL = `
  SELECT l.*, COALESCE(p.label, CAST(l.page + 1 AS TEXT)) AS page_label
  FROM resource_links l LEFT JOIN pages p ON p.resource_id = l.resource_id AND p.idx = l.page`;

const UNREADABLE = 'The address is garbled in the PDF text. Reading this link first reads it from the slide image.';

export function mapLink(r: Rec): ResourceLink {
  const d = json<LinkDetails>(r.details, {});
  const state = r.state as LinkState;
  const readFrom = (r.read_from ?? null) as LinkReadFrom | null;
  const isPublic = bool(r.public);
  const shown = readFrom === 'archive' ? d.archive?.url : readFrom === 'document' ? d.offer?.url : r.address;
  return {
    id: r.id, projectId: r.project_id, resourceId: r.resource_id, page: Number(r.page), pageLabel: String(r.page_label ?? Number(r.page) + 1),
    origin: r.origin, address: r.address ?? null, printed: r.printed, anchor: r.anchor, ticked: bool(r.ticked), guess: r.guess,
    state, reason: r.reason ?? null, httpStatus: r.http_status === null || r.http_status === undefined ? null : Number(r.http_status),
    repaired: !!d.repaired, archive: d.archive ?? null, offer: d.offer ?? null, childId: r.child_id ?? null, readFrom,
    needsLogin: bool(r.needs_login), public: isPublic,
    publicUrl: isPublic && state === 'read' && r.child_id && shown ? shown : null,
    updatedAt: r.updated_at,
  };
}

export function listLinks(ctx: AppContext, projectId: string): ResourceLink[] {
  return ctx.db.all<Rec>(
    `${LINK_SQL} JOIN resources r ON r.id = l.resource_id WHERE l.project_id = ? ORDER BY r.created_at, r.rowid, l.page, l.position`, projectId,
  ).map(mapLink);
}

export function linksOfResource(ctx: AppContext, resourceId: string): ResourceLink[] {
  return ctx.db.all<Rec>(`${LINK_SQL} WHERE l.resource_id = ? ORDER BY l.page, l.position`, resourceId).map(mapLink);
}

export function findLink(ctx: AppContext, id: string): ResourceLink | null {
  const r = ctx.db.get<Rec>(`${LINK_SQL} WHERE l.id = ?`, id);
  return r ? mapLink(r) : null;
}

export function getLink(ctx: AppContext, id: string): ResourceLink {
  const l = findLink(ctx, id);
  if (!l) throw notFound('This link');
  return l;
}

export function linkDetails(ctx: AppContext, id: string): LinkDetails {
  return json<LinkDetails>(ctx.db.get<{ details: string }>('SELECT details FROM resource_links WHERE id = ?', id)?.details, {});
}

export interface LinkPatch {
  address?: string | null;
  ticked?: boolean;
  guess?: string;
  state?: LinkState;
  reason?: string | null;
  httpStatus?: number | null;
  needsLogin?: boolean;
  public?: boolean;
  childId?: string | null;
  readFrom?: LinkReadFrom | null;
  /** The owner set ticked or public himself, so `defaults` no longer change them. */
  tickedByOwner?: boolean;
  publicByOwner?: boolean;
  /** The builder's own values, applied only where the owner has not chosen: guess goes with ticked. */
  defaults?: { ticked?: boolean; guess?: string; public?: boolean };
  /** Merged into the stored details; a key set to undefined is left as it is. */
  details?: Partial<LinkDetails>;
}

const COLUMNS: Record<Exclude<keyof LinkPatch, 'details' | 'defaults'>, string> = {
  address: 'address', ticked: 'ticked', guess: 'guess', state: 'state', reason: 'reason', httpStatus: 'http_status',
  needsLogin: 'needs_login', public: 'public', childId: 'child_id', readFrom: 'read_from', tickedByOwner: 'ticked_by_owner',
  publicByOwner: 'public_by_owner',
};

/** Updates a link and tells the screens. Returns the link as stored. */
export function updateLink(ctx: AppContext, id: string, patch: LinkPatch): ResourceLink {
  const values: Record<string, unknown> = { updated_at: now() };
  for (const [k, col] of Object.entries(COLUMNS)) {
    const v = patch[k as keyof typeof COLUMNS];
    if (v !== undefined) values[col] = v;
  }
  if (patch.defaults) {
    const owner = ctx.db.get<{ t: number; p: number }>('SELECT ticked_by_owner AS t, public_by_owner AS p FROM resource_links WHERE id = ?', id);
    const { ticked, guess, public: isPublic } = patch.defaults;
    if (owner && !owner.t && ticked !== undefined) values.ticked = ticked;
    if (owner && !owner.t && guess !== undefined) values.guess = guess;
    if (owner && !owner.p && isPublic !== undefined) values.public = isPublic;
  }
  if (patch.details) {
    const merged = { ...linkDetails(ctx, id) };
    for (const [k, v] of Object.entries(patch.details)) if (v !== undefined) (merged as Record<string, unknown>)[k] = v;
    values.details = merged;
  }
  ctx.db.update('resource_links', id, values);
  const link = getLink(ctx, id);
  ctx.events.emit('link.state', { linkId: id, resourceId: link.resourceId, state: link.state }, { projectId: link.projectId });
  return link;
}

/**
 * Stores the links a scan found in one file. A link already stored keeps its tick, state and source, and only its
 * discovery fields are refreshed; a new one gets the default tick. Links the scan no longer finds go, unless a source
 * was read from them. Idempotent, so adding the same file twice or scanning it again never duplicates a link.
 */
export function saveFoundLinks(ctx: AppContext, resourceId: string, pages: { page: number; links: FoundLink[] }[]): void {
  const res = ctx.db.get<{ project_id: string; meta: string }>('SELECT project_id, meta FROM resources WHERE id = ?', resourceId);
  if (!res) return;
  ctx.db.tx(() => {
    const existing = new Map(ctx.db.all<{ id: string; page: number; key: string; child_id: string | null; state: string }>(
      'SELECT id, page, key, child_id, state FROM resource_links WHERE resource_id = ?', resourceId,
    ).map((r) => [`${r.page}\n${r.key}`, r]));
    const kept = new Set<string>();
    const stamp = now();
    for (const p of pages) {
      p.links.forEach((l, position) => {
        const key = linkKey(l);
        const old = existing.get(`${p.page}\n${key}`);
        if (old) {
          kept.add(old.id);
          ctx.db.update('resource_links', old.id, { origin: l.origin, printed: l.printed, anchor: l.anchor, position, updated_at: stamp });
          return;
        }
        const tick = defaultTick(l);
        const id = newId();
        kept.add(id);
        ctx.db.insert('resource_links', {
          id, project_id: res.project_id, resource_id: resourceId, page: p.page, key, origin: l.origin, address: l.address,
          printed: l.printed, anchor: l.anchor, ticked: tick.ticked, guess: tick.guess, state: l.address ? 'found' : 'unreadable',
          reason: l.address ? null : UNREADABLE, needs_login: tick.needsLogin, public: 0, details: {}, position, created_at: stamp, updated_at: stamp,
        });
      });
    }
    for (const old of existing.values()) {
      if (!kept.has(old.id) && !old.child_id && old.state !== 'reading') ctx.db.run('DELETE FROM resource_links WHERE id = ?', old.id);
    }
    const meta = json<Record<string, unknown>>(res.meta, {});
    ctx.db.update('resources', resourceId, { meta: { ...meta, linksScannedAt: stamp } });
  });
  ctx.events.emit('link.state', { resourceId, scanned: true }, { projectId: res.project_id });
}

/** The link of a page that has this address, ignoring a trailing slash, or null. */
export function linkWithAddress(ctx: AppContext, resourceId: string, idx: number, address: string): ResourceLink | null {
  const r = ctx.db.get<{ id: string }>(
    'SELECT id FROM resource_links WHERE resource_id = ? AND page = ? AND address IS NOT NULL AND rtrim(address, \'/\') = ?', resourceId, idx, address.replace(/\/$/, ''));
  return r ? findLink(ctx, r.id) : null;
}

/**
 * Repairs the unreadable addresses of one page from a transcript of its image, so they become normal links. Called after
 * the vision model read the page. A repaired address that another link of the page already has is that link, so the
 * unreadable row goes. A link the owner has not ticked or unticked himself, and that has no source yet, gets the default
 * tick of its repaired address. Returns how many links were repaired.
 */
export function repairLinksOnPage(ctx: AppContext, resourceId: string, idx: number, transcript: string): number {
  const rows = ctx.db.all<{ id: string; origin: FoundLink['origin']; printed: string; anchor: string; state: string; child_id: string | null; project_id: string }>(
    'SELECT id, origin, printed, anchor, state, child_id, project_id FROM resource_links WHERE resource_id = ? AND page = ? AND address IS NULL', resourceId, idx);
  let repaired = 0;
  for (const r of rows) {
    const address = repairFromTranscript(r.printed, transcript);
    if (!address) continue;
    repaired++;
    const twin = r.child_id ? null : linkWithAddress(ctx, resourceId, idx, address);
    if (twin) {
      // What the owner chose on the unreadable row stays his choice on the link that remains.
      ctx.db.run(
        `UPDATE resource_links SET
           ticked = CASE WHEN o.ticked_by_owner = 1 THEN o.ticked ELSE resource_links.ticked END,
           ticked_by_owner = max(resource_links.ticked_by_owner, o.ticked_by_owner),
           public = CASE WHEN o.public_by_owner = 1 THEN o.public ELSE resource_links.public END,
           public_by_owner = max(resource_links.public_by_owner, o.public_by_owner)
         FROM (SELECT ticked, ticked_by_owner, public, public_by_owner FROM resource_links WHERE id = ?) AS o
         WHERE resource_links.id = ?`, r.id, twin.id);
      ctx.db.run('DELETE FROM resource_links WHERE id = ?', r.id);
      ctx.events.emit('link.state', { linkId: r.id, resourceId, deleted: true }, { projectId: r.project_id });
      continue;
    }
    const tick = defaultTick({ origin: r.origin, address, printed: r.printed, anchor: r.anchor });
    updateLink(ctx, r.id, {
      address, needsLogin: tick.needsLogin, details: { repaired: true },
      ...(r.child_id ? {} : { defaults: { ticked: tick.ticked, guess: tick.guess } }),
      // A link that failed because its address could not be read becomes a normal link too. One being read keeps its state.
      ...(r.state === 'unreadable' || r.state === 'failed' ? { state: 'found' as const, reason: null } : {}),
    });
  }
  return repaired;
}

/**
 * Link readings run in the service process, so when the service starts none is running: each link left as reading
 * becomes a failure to retry. Only the service calls this, after it took the data folder's lock, because a diagnostic
 * command that opens the same data while the service runs would fail readings that are still going on.
 */
export function failInterruptedReadings(ctx: AppContext): void {
  ctx.db.run(`UPDATE resource_links SET state = 'failed', reason = ?, updated_at = ? WHERE state = 'reading'`, 'The builder stopped while reading this link. Read it again.', now());
}

/** True when the resource was read from a link. Links inside such a resource are not followed. */
export function isLinkChild(ctx: AppContext, resourceId: string): boolean {
  return !!ctx.db.get('SELECT 1 FROM resource_links WHERE child_id = ?', resourceId);
}

/** The address and title the references show for each resource read from a public link, keyed by resource id. */
export function publicLinkSources(ctx: AppContext, projectId: string): Map<string, { url: string; title: string }> {
  const out = new Map<string, { url: string; title: string }>();
  const rows = ctx.db.all<Rec>(`${LINK_SQL} WHERE l.project_id = ? AND l.child_id IS NOT NULL AND l.public = 1 AND l.state = 'read' ORDER BY l.created_at`, projectId);
  const titles = new Map(ctx.db.all<{ id: string; filename: string }>('SELECT id, filename FROM resources WHERE project_id = ?', projectId).map((r) => [r.id, r.filename]));
  for (const r of rows) {
    const link = mapLink(r);
    if (link.publicUrl && link.childId && !out.has(link.childId)) out.set(link.childId, { url: link.publicUrl, title: titles.get(link.childId) ?? link.publicUrl });
  }
  return out;
}

/** Folder for the files a link keeps while it waits for the author (a cover page, the document it offers). */
export const linkFilesDir = (ctx: AppContext, projectId: string) => join(paths.resources(ctx.config, projectId), 'links');
