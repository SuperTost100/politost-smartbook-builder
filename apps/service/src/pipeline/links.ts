// Reading the links found in a file, only after the author asks. Each link is opened once, without following the links
// inside it: a cover page that offers a document is the one exception, and the document waits for the author's choice.
// Every outside request goes through safeFetch. Work runs in the background, one link at a time per book; the link's
// state in the database is what the screens show, and a restart turns an unfinished reading into a failure to retry.
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { LinkOffer, ResourceLink } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { transcribePage } from '../evidence/index.ts';
import { ExtractError } from '../extract/errors.ts';
import { extractResource } from '../extract/extract.ts';
import { htmlToMarkdownInWorker } from '../extract/html-runner.ts';
import { coverOffer, isLoginPage, isVideoSite, looksLikeLogin, namedParts, repairFromTranscript } from '../extract/links.ts';
import { rangePages } from '../extract/excerpt.ts';
import { selectInWorker, subsetInWorker } from '../extract/pdf-runner.ts';
import { HttpStatusError, PDF_TYPES, safeFetch, type FetchedPage, type SafeFetchOptions } from '../extract/safe-fetch.ts';
import { detectKind, isPdfBytes, MAX_LINKED_PDF_BYTES, storeResource, writeAtomic, type StoreInput } from '../extract/store.ts';
import { HttpError } from '../server.ts';
import { releaseLinkSource } from '../repo/resources.ts';
import {
  findLink, getLink, linkDetails, linkFilesDir, linkWithAddress, listLinks, repairLinksOnPage, updateLink, type LinkDetails, type LinkPatch,
} from '../repo/links.ts';
import { computePriorities } from './prepare.ts';

/** Collaborators that tests replace: the network and the vision model. */
export const linkDeps = {
  fetch: (url: string, opts: SafeFetchOptions): Promise<FetchedPage> => safeFetch(url, opts),
  transcribePage: (ctx: AppContext, resourceId: string, idx: number) => transcribePage(ctx, resourceId, idx),
};

const LINK_ROLE = 'theory';
const PAGE_OPTS: SafeFetchOptions = { types: PDF_TYPES, maxBytes: MAX_LINKED_PDF_BYTES };
const SAVE_AS_PDF = 'Open the page in your browser, save it as PDF and add the file to this link.';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

// ---------- background work ----------

const chains = new Map<string, Promise<void>>();

/** Runs link work one job at a time per book, after the jobs already waiting. */
function enqueue(projectId: string, job: () => Promise<void>): void {
  const next = (chains.get(projectId) ?? Promise.resolve()).then(job).catch(() => undefined);
  chains.set(projectId, next);
  void next.then(() => { if (chains.get(projectId) === next) chains.delete(projectId); });
}

/** Resolves when the book has no link work left (tests, and a caller that wants to wait). */
export async function linksIdle(projectId: string): Promise<void> {
  while (chains.has(projectId)) await chains.get(projectId);
}

/**
 * True while the link is there and still reading. Work that awaited something checks it before it stores a result,
 * because the owner can remove the file the link is in meanwhile.
 */
const alive = (ctx: AppContext, id: string) => findLink(ctx, id)?.state === 'reading';

/** Stores the outcome of a reading, unless the link went or changed meanwhile. */
function settle(ctx: AppContext, id: string, patch: LinkPatch): void {
  if (alive(ctx, id)) updateLink(ctx, id, patch);
}

/**
 * Marks the link as reading, then runs the job. An error the job throws becomes a failed state with its message; a link
 * that kept its earlier source through the failure (a replacement that could not be read) keeps its earlier state, with
 * the reason. A link removed while its job ran leaves no files behind.
 */
function start(ctx: AppContext, link: ResourceLink, job: (link: ResourceLink) => Promise<void>, onError?: (err: unknown) => void): ResourceLink {
  const marked = updateLink(ctx, link.id, { state: 'reading', reason: null });
  enqueue(link.projectId, async () => {
    const current = findLink(ctx, link.id);
    if (!current || current.state !== 'reading') return;
    try {
      await job(current);
    } catch (err) {
      if (!alive(ctx, link.id)) return;
      if (onError) onError(err);
      else if (link.childId && findLink(ctx, link.id)?.childId === link.childId) {
        updateLink(ctx, link.id, { state: link.state, reason: `The new source could not be read, so the earlier one stays: ${message(err)}` });
      } else updateLink(ctx, link.id, { state: 'failed', reason: message(err) });
    } finally {
      if (!findLink(ctx, link.id)) rmSync(join(linkFilesDir(ctx, link.projectId), link.id), { recursive: true, force: true });
    }
  });
  return marked;
}

function assertIdle(link: ResourceLink) {
  if (link.state === 'reading') throw new HttpError(409, 'link_busy', 'The builder is reading this link right now.', 'Wait until it has finished, then try again.');
}

// ---------- the source read from a link ----------

/** Removes a source a link created once no link uses it, unless the owner added the same content himself. */
function releaseSource(ctx: AppContext, projectId: string, id: string): void {
  if (!releaseLinkSource(ctx, id)) return;
  computePriorities(ctx, projectId);
  ctx.events.emit('resource.state', { resourceId: id, deleted: true }, { projectId });
}

/** Unties the link from its source, which goes if the link created it and nothing else uses it. The link goes back to found. */
export function dropLinkSource(ctx: AppContext, link: ResourceLink): void {
  updateLink(ctx, link.id, { childId: null, state: 'found', reason: null, readFrom: null, defaults: { public: false } });
  if (link.childId) releaseSource(ctx, link.projectId, link.childId);
}

/**
 * Stores what was read from a link as a source tied to it and extracts it on this computer (no model). A source the
 * link had before is replaced only once the new one is ready: if the new one cannot be read, the link keeps the earlier
 * source and the error goes to the caller. Unless the owner chose otherwise, the link is ticked, and the source is public
 * when the builder read it itself, or when the owner uploaded it for an address that did not ask for a login.
 */
async function storeLinkSource(
  ctx: AppContext, link: ResourceLink, input: StoreInput, readFrom: NonNullable<ResourceLink['readFrom']>, httpStatus: number | null,
  details?: Partial<LinkDetails>,
): Promise<void> {
  if (!alive(ctx, link.id)) return;
  // Marked when the row is created, not from a list taken before: the page is converted in between, and a copy the
  // author adds meanwhile must stay theirs.
  const childId = await storeResource(ctx, link.projectId, input, { fromLink: true });
  if (!alive(ctx, link.id)) return releaseSource(ctx, link.projectId, childId);
  const previous = getLink(ctx, link.id).childId;
  // Tied before extraction, so the extraction knows this is a linked source and does not look for links inside it.
  updateLink(ctx, link.id, { childId });
  const row = ctx.db.get<{ status: string }>('SELECT status FROM resources WHERE id = ?', childId);
  if (row?.status !== 'ready') {
    try {
      await extractResource(ctx, childId, new AbortController().signal);
    } catch (err) {
      if (findLink(ctx, link.id)) {
        const kept = previous && ctx.db.get('SELECT 1 FROM resources WHERE id = ?', previous) ? previous : null;
        updateLink(ctx, link.id, { childId: kept });
      }
      releaseSource(ctx, link.projectId, childId);
      throw err;
    }
  }
  if (!alive(ctx, link.id)) return releaseSource(ctx, link.projectId, childId);
  ctx.events.emit('resource.state', { resourceId: childId, status: 'ready' }, { projectId: link.projectId });
  updateLink(ctx, link.id, {
    state: 'read', reason: null, readFrom, httpStatus, details,
    defaults: { ticked: true, public: readFrom === 'upload' ? !link.needsLogin : true },
  });
  if (previous && previous !== childId) releaseSource(ctx, link.projectId, previous);
}

// ---------- reading ----------

/**
 * Starts reading links. Without ids: every ticked link that is found, unreadable or failed, or with `resourceIds` the
 * ticked links of those files that are not opened yet. With link ids: those links, ticked on the way, in any state but
 * reading and read. Returns the links that started.
 */
export function readLinks(ctx: AppContext, projectId: string, linkIds?: string[], resourceIds?: string[]): ResourceLink[] {
  const chosen = linkIds
    ? linkIds.map((id) => {
      const l = getLink(ctx, id);
      if (l.projectId !== projectId) throw new HttpError(404, 'not_found', 'This link was not found in this book.', 'Reload the page.');
      return l;
    }).filter((l) => l.state !== 'reading' && l.state !== 'read')
    : listLinks(ctx, projectId).filter((l) => l.ticked && (l.state === 'found' || l.state === 'unreadable' || (l.state === 'failed' && !resourceIds))
      && (!resourceIds || resourceIds.includes(l.resourceId)));
  // Links the owner picks are ticked by his choice; the others are ticked already.
  return chosen.map((l) => start(ctx, updateLink(ctx, l.id, linkIds ? { ticked: true, tickedByOwner: true } : {}), (current) => readOne(ctx, current)));
}

async function readOne(ctx: AppContext, link: ResourceLink): Promise<void> {
  if (!link.address) {
    const repaired = await repairAddress(ctx, link);
    if (!repaired) return;
    link = repaired;
  }
  const address = link.address!;
  if (/^mailto:/i.test(address)) {
    settle(ctx, link.id, { state: 'failed', reason: 'This is a mail address, not a page to read.' });
    return;
  }
  const VIDEO = 'This is a video, and the builder reads only text. If the video matters, add its transcript or your notes on it as a new source.';
  if (isVideoSite(address)) {
    settle(ctx, link.id, { state: 'failed', reason: VIDEO });
    return;
  }
  let page: FetchedPage;
  try {
    page = await linkDeps.fetch(address, PAGE_OPTS);
  } catch (err) {
    await recordFailure(ctx, link, err);
    return;
  }
  if (!alive(ctx, link.id)) return;
  // A short or institutional address can lead to a video site.
  if (isVideoSite(page.finalUrl)) {
    settle(ctx, link.id, { state: 'failed', httpStatus: page.status, reason: VIDEO });
    return;
  }
  if (isPdfBytes(page.body)) return storeLinkSource(ctx, link, { url: address, page, role: LINK_ROLE }, 'page', page.status);
  if (!/^text\//i.test(page.contentType)) {
    settle(ctx, link.id, { state: 'failed', httpStatus: page.status, reason: 'The link leads to a file that is neither a web page nor a PDF. Download it and add the file to this link.' });
    return;
  }
  const isHtml = /html/i.test(page.contentType);
  const text = page.body.toString('utf8');
  const md = isHtml ? (await htmlToMarkdownInWorker(text)).markdown : text.trim();
  // The conversion waits for a worker, and the book or the link may have been deleted meanwhile.
  if (!alive(ctx, link.id)) return;
  // A cover page can carry the site's member login form too, so the document it offers comes before that form.
  const cover = isHtml && md.trim() && !looksLikeLogin(page.finalUrl) ? coverOffer(text, md, page.finalUrl) : null;
  if (!cover && isLoginPage(page.finalUrl, isHtml ? text : '', md)) {
    settle(ctx, link.id, { state: 'blocked', needsLogin: true, httpStatus: page.status, reason: `The page asks for a login. ${SAVE_AS_PDF}` });
    return;
  }
  if (!md.trim()) {
    const why = page.status === 202
      ? 'The site answered without a page (status 202), which is how some sites turn away automated readers.'
      : 'The page has no text the builder can read: the site builds it with scripts or turns away automated readers.';
    settle(ctx, link.id, { state: 'blocked', httpStatus: page.status, reason: `${why} ${SAVE_AS_PDF}` });
    return;
  }
  if (cover) return offerDocument(ctx, link, page, cover);
  return storeLinkSource(ctx, link, { url: address, page, role: LINK_ROLE }, 'page', page.status);
}

/**
 * The address of a link whose printed text is garbled, read from the page image: from the transcript the vision model
 * already made, or from a new one. Returns the repaired link, or null after recording why it could not be read.
 */
async function repairAddress(ctx: AppContext, link: ResourceLink): Promise<ResourceLink | null> {
  const page = () => ctx.db.get<{ transcript: string | null }>('SELECT transcript FROM pages WHERE resource_id = ? AND idx = ?', link.resourceId, link.page);
  const had = page()?.transcript;
  if (had) repairLinksOnPage(ctx, link.resourceId, link.page, had);
  // transcribePage repairs the page's links itself once the transcript is stored.
  else await linkDeps.transcribePage(ctx, link.resourceId, link.page);
  const after = findLink(ctx, link.id);
  if (!after) {
    // The repaired address is another link of the same page, which took this row's place: the reading goes on there.
    const transcript = page()?.transcript;
    const address = transcript ? repairFromTranscript(link.printed, transcript) : null;
    const twin = address ? linkWithAddress(ctx, link.resourceId, link.page, address) : null;
    if (twin && twin.state !== 'reading' && twin.state !== 'read') start(ctx, updateLink(ctx, twin.id, { ticked: true }), (current) => readOne(ctx, current));
    return null;
  }
  if (after.address) return after;
  // Failed, not unreadable again: the screens then show the reason and offer the saved PDF, and reading the link again
  // would only read the same transcript.
  settle(ctx, link.id, {
    state: 'failed',
    reason: 'The address is garbled in the PDF text, and the slide image read by the AI model does not show it clearly either. Add the page by hand, or save it as PDF and add the file to this link.',
  });
  return null;
}

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

async function recordFailure(ctx: AppContext, link: ResourceLink, err: unknown): Promise<void> {
  const status = err instanceof HttpStatusError ? err.httpStatus : null;
  if (status === 404 || status === 410) {
    const archive = await lookupArchive(link.address!).catch(() => null);
    settle(ctx, link.id, {
      state: 'dead', httpStatus: status, details: { archive },
      reason: archive
        ? `The page no longer exists (error ${status}). The Internet Archive has a copy from ${DATE.format(new Date(archive.capturedAt))}, which the builder reads only if you accept it.`
        : `The page no longer exists (error ${status}), and the Internet Archive has no copy of it.`,
    });
  } else if (status === 401) {
    settle(ctx, link.id, { state: 'blocked', httpStatus: status, needsLogin: true, reason: `The page asks for a login (error 401). ${SAVE_AS_PDF}` });
  } else if (status === 403) {
    settle(ctx, link.id, { state: 'blocked', httpStatus: status, reason: `The site refused the builder (error 403), which is how sites turn away automated readers. ${SAVE_AS_PDF}` });
  } else if (status === 429) {
    settle(ctx, link.id, { state: 'failed', httpStatus: status, reason: 'The site asked the builder to slow down (error 429). Read the link again in a few minutes.' });
  } else if (status) {
    settle(ctx, link.id, { state: 'failed', httpStatus: status, reason: `The site answered with error ${status}. Read the link again later, or save the page as PDF and add the file to this link.` });
  } else {
    // Timeouts, unknown hosts, refused addresses, files too large: safeFetch's message says which.
    settle(ctx, link.id, { state: 'failed', httpStatus: null, reason: message(err) });
  }
}

/** The Internet Archive's closest copy of an address, or null. Only the availability API is asked here. */
export async function lookupArchive(address: string): Promise<{ url: string; capturedAt: string } | null> {
  const res = await linkDeps.fetch(`https://archive.org/wayback/available?url=${encodeURIComponent(address)}`, { types: ['application/json'], maxBytes: 1024 * 1024 });
  const closest = (JSON.parse(res.body.toString('utf8')) as { archived_snapshots?: { closest?: { available?: boolean; status?: string; timestamp?: string } } })
    .archived_snapshots?.closest;
  const ts = closest?.timestamp ?? '';
  if (!closest?.available || !/^2\d\d$/.test(String(closest.status)) || !/^\d{14}$/.test(ts)) return null;
  const capturedAt = `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}T${ts.slice(8, 10)}:${ts.slice(10, 12)}:${ts.slice(12, 14)}Z`;
  return { url: `https://web.archive.org/web/${ts}/${address}`, capturedAt };
}

// ---------- archived copies ----------

/** Reads the archived copy of a dead link, which the author accepted. */
export function acceptArchive(ctx: AppContext, linkId: string): ResourceLink {
  const link = getLink(ctx, linkId);
  assertIdle(link);
  const ts = /\/web\/(\d{14})\//.exec(link.archive?.url ?? '')?.[1];
  if (link.state !== 'dead' || !link.archive || !ts) throw new HttpError(409, 'no_archive', 'This link has no archived copy to read.', 'Read the link first: a page that no longer exists is looked up in the Internet Archive.');
  const archive = link.archive;
  return start(ctx, link, async (current) => {
    // The id_ form serves the page as it was saved, without the archive's toolbar.
    const page = await linkDeps.fetch(`https://web.archive.org/web/${ts}id_/${current.address}`, PAGE_OPTS);
    if (!isPdfBytes(page.body) && !(await htmlToMarkdownInWorker(page.body.toString('utf8'))).markdown.trim()) throw new ExtractError('The archived copy has no text the builder can read.');
    await storeLinkSource(ctx, current, { url: archive.url, page, role: LINK_ROLE }, 'archive', current.httpStatus);
  }, (err) => updateLink(ctx, linkId, { state: 'dead', reason: `The archived copy could not be read: ${message(err)}` }));
}

// ---------- cover pages ----------

/** The text of the page a link is on, with its transcript when the vision model read it, for the parts it names. */
function pageText(ctx: AppContext, link: ResourceLink): string {
  const p = ctx.db.get<{ text: string; transcript: string | null }>('SELECT text, transcript FROM pages WHERE resource_id = ? AND idx = ?', link.resourceId, link.page);
  return [p?.transcript ?? '', p?.text ?? ''].join('\n');
}

/**
 * The page is a cover for a document. The document is downloaded and the pages of the parts the slide names are found,
 * on this computer, so the author can choose knowing what each choice reads. Nothing is a source until the choice.
 */
async function offerDocument(ctx: AppContext, link: ResourceLink, page: FetchedPage, found: NonNullable<ReturnType<typeof coverOffer>>): Promise<void> {
  const dir = join(linkFilesDir(ctx, link.projectId), link.id);
  mkdirSync(dir, { recursive: true });
  writeAtomic(join(dir, 'cover.html'), page.body);
  const offer: LinkOffer = { ...found, pageCount: null, parts: [], namedPages: 0, choice: null, error: null };
  let offset = 1;
  try {
    const doc = await linkDeps.fetch(found.url, PAGE_OPTS);
    if (!isPdfBytes(doc.body)) throw new ExtractError('The document the page offers is not a PDF.');
    writeAtomic(join(dir, 'document.pdf'), doc.body);
    const selection = await selectInWorker(join(dir, 'document.pdf'), namedParts(pageText(ctx, link)));
    offer.pageCount = selection.pageCount;
    offer.parts = selection.ranges;
    offer.namedPages = rangePages(selection.ranges).length;
    offset = selection.offset;
  } catch (err) {
    offer.error = `The document could not be downloaded: ${message(err)}`;
  }
  // A link removed meanwhile has its folder removed by start.
  settle(ctx, link.id, {
    state: 'offered', reason: null, httpStatus: page.status, readFrom: null,
    details: { offer, offset, cover: { finalUrl: page.finalUrl, contentType: page.contentType, status: page.status } },
  });
}

/**
 * The author's choice for the document a cover page offers: only the pages the slide names, the whole document, or none
 * (only the cover page is read). Choosing again replaces the source of the earlier choice.
 */
export function chooseDocument(ctx: AppContext, linkId: string, choice: 'named' | 'whole' | 'none'): ResourceLink {
  const link = getLink(ctx, linkId);
  assertIdle(link);
  const d = linkDetails(ctx, linkId);
  const offer = d.offer;
  if (!offer || !d.cover || (link.state !== 'offered' && link.state !== 'read')) {
    throw new HttpError(409, 'no_offer', 'This link does not offer a document.', 'Read the link first.');
  }
  if (choice !== 'none' && offer.pageCount === null) throw new HttpError(409, 'no_document', offer.error ?? 'The document could not be downloaded.', 'Choose to read only the cover page, or read the link again.');
  if (choice === 'named' && !offer.parts.length) throw new HttpError(409, 'no_parts', 'The slide names no part of this document.', 'Read the whole document, or only the cover page.');
  const dir = join(linkFilesDir(ctx, link.projectId), link.id);
  const cover = d.cover;
  // Stored with the new source, so a choice that fails, or a link removed meanwhile, keeps the earlier choice.
  const chosen = { offer: { ...offer, choice } };
  return start(ctx, link, async (current) => {
    if (choice === 'none') {
      const page: FetchedPage = { finalUrl: cover.finalUrl, status: cover.status, contentType: cover.contentType, body: readFileSync(join(dir, 'cover.html')), redirects: [] };
      await storeLinkSource(ctx, current, { url: current.address!, page, role: LINK_ROLE }, 'cover', cover.status, chosen);
    } else if (choice === 'whole') {
      await storeLinkSource(ctx, current, { filename: offer.fileName || 'document.pdf', bytes: readFileSync(join(dir, 'document.pdf')), role: LINK_ROLE }, 'document', current.httpStatus, chosen);
    } else {
      const pages = rangePages(offer.parts);
      await subsetInWorker(join(dir, 'document.pdf'), pages, d.offset ?? 1, join(dir, 'named.pdf'));
      const base = (offer.fileName || 'document').replace(/\.pdf$/i, '');
      const filename = `${base}, ${offer.parts.map((p) => p.number).join(', ')}.pdf`;
      await storeLinkSource(ctx, current, { filename, bytes: readFileSync(join(dir, 'named.pdf')), role: LINK_ROLE }, 'document', current.httpStatus, chosen);
    }
  }, (err) => updateLink(ctx, linkId, { state: link.state === 'read' ? 'read' : 'offered', reason: `The choice could not be applied: ${message(err)}` }));
}

// ---------- the author's own copy ----------

/**
 * Ties a file the author saved (a page that blocks automated readers, or asks for a login) to the link, as its source.
 * The file type is checked before the work starts, so a wrong file is refused at once.
 */
export function attachFile(ctx: AppContext, linkId: string, file: { filename: string; bytes: Buffer }): ResourceLink {
  const link = getLink(ctx, linkId);
  assertIdle(link);
  detectKind(file.filename, file.bytes);
  return start(ctx, link, (current) => storeLinkSource(ctx, current, { filename: file.filename, bytes: file.bytes, role: LINK_ROLE }, 'upload', current.httpStatus));
}
