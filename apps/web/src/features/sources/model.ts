// What the Sources screen shows about each page and link, worked out from what the service returns.
import type { PageLight, Resource, ResourceLink, RunSummary } from '@smartbuilder/domain';

/**
 * read: the text of the file is usable. ai: read with AI. garbled: the text layer stores the letters wrongly.
 * image: the page has no text, so it needs AI reading. reading: queued or being read with AI. failed: the AI reading failed.
 */
export type PageState = 'read' | 'ai' | 'garbled' | 'image' | 'reading' | 'failed';

export function pageState(p: Pick<PageLight, 'quality' | 'transcribed' | 'reading'>): PageState {
  if (p.reading?.state === 'queued' || p.reading?.state === 'reading') return 'reading';
  if (p.reading?.state === 'failed') return 'failed';
  if (p.transcribed) return 'ai';
  if (p.quality === 'garbled') return 'garbled';
  if (p.quality === 'empty') return 'image';
  return 'read';
}

/** Pages the read button takes: not read yet and never tried. A failed page has its own Retry. */
export const waitsForReading = (s: PageState) => s === 'garbled' || s === 'image';
export const isRead = (s: PageState) => s === 'read' || s === 'ai';
/**
 * The page has text the builder uses: a transcript, or a text layer that is not garbled. A failed reading with AI does not
 * take that text away, so a page can have it and show its failure and Retry at the same time.
 */
export const hasText = (p: Pick<PageLight, 'quality' | 'transcribed'>) => p.transcribed || p.quality === 'good';

/** The runs use the source: the service's verdict, which also leaves out a linked page of a deck left out. */
export const inBook = (r: Pick<Resource, 'included' | 'inBook'>) => r.inBook ?? r.included;

/** A source only a link created: it shows under its link, not as a file of its own. */
export const ownedByLink = (r: Pick<Resource, 'linkedFrom' | 'fromLink'>) => !!r.linkedFrom && r.fromLink === true;

/**
 * The sources read from a file's links that go when the file is deleted, as the service decides it: each one a link
 * created and no link of another file still uses. A file the author added himself stays.
 */
export function goesWithFile<R extends Pick<Resource, 'id' | 'fromLink'>>(fileId: string, links: Pick<ResourceLink, 'resourceId' | 'childId'>[], resources: R[]): R[] {
  const mine = new Set(links.filter((l) => l.resourceId === fileId && l.childId).map((l) => l.childId!));
  const elsewhere = new Set(links.filter((l) => l.resourceId !== fileId && l.childId).map((l) => l.childId!));
  return resources.filter((r) => mine.has(r.id) && !elsewhere.has(r.id) && r.fromLink === true);
}

/** 1-based numbers as the shortest list a person reads: "1, 3 to 5, 9". Runs of three or more become a range. */
export function numberRuns(nums: number[]): string {
  const sorted = [...new Set(nums)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (sorted[j + 1] === sorted[j] + 1) j++;
    if (j - i >= 2) { out.push(`${sorted[i]} to ${sorted[j]}`); i = j; } else out.push(String(sorted[i]));
  }
  return out.join(', ');
}

/** "a", "a and b", "a, b and c". */
export function listAnd(parts: string[]): string {
  const p = parts.filter(Boolean);
  return p.length <= 1 ? (p[0] ?? '') : `${p.slice(0, -1).join(', ')} and ${p.at(-1)}`;
}

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "slide" for a deck, "page" for any other file. */
export const unitOf = (r: Pick<Resource, 'slides'>) => (r.slides ? 'slide' : 'page');

/** Pages to read and their unit, summed over files: "15 slides", "15 slides and 4 pages". */
export function pagesPhrase(groups: { slides?: boolean; n: number }[]): string {
  const slides = groups.filter((g) => g.slides).reduce((s, g) => s + g.n, 0);
  const pages = groups.filter((g) => !g.slides).reduce((s, g) => s + g.n, 0);
  return listAnd([slides ? count(slides, 'slide') : '', pages ? count(pages, 'page') : '']);
}

/**
 * How a link row looks. choose: a tick box, before reading or for a link ticked again. not-chosen: left unticked after
 * the other links were read. left-out: a link that could not be read and that the author left out.
 */
export type LinkView = 'choose' | 'not-chosen' | 'left-out' | 'reading' | 'read' | 'offered' | 'blocked' | 'dead' | 'failed';

/** Links of a file were read once any of them left the found state. */
/** Where the link sits on its slide, as the row names it. Words that are themselves an address were printed, not hidden. */
export function linkPlace(l: ResourceLink, unit: string): string {
  const anchor = l.anchor?.trim();
  if (anchor && !/^(?:https?:\/\/|www\.)\S+$/i.test(anchor)) return `Behind the words "${anchor}"`;
  return l.origin === 'text' || anchor ? `Printed on the ${unit}` : `A link on the ${unit}`;
}

/** The models a button sends to: each role's first model, then the fallbacks a run moves to when those cannot answer. */
export function modelsPhrase(routes: { primary: string | null; fallback: string | null }[]): string {
  const primaries = [...new Set(routes.map((r) => r.primary).filter((x): x is string => !!x))];
  const fallbacks = [...new Set(routes.map((r) => r.fallback).filter((x): x is string => !!x && !primaries.includes(x)))];
  if (!fallbacks.length) return listAnd(primaries);
  return `${listAnd(primaries)}, or ${listAnd(fallbacks)} when ${primaries.length > 1 ? 'they' : 'it'} cannot answer`;
}

/** What an unfinished run is doing, as the screen that started it says it: only a running one moves, and a waiting one says why. */
export function runState(name: string, run: Pick<RunSummary, 'status' | 'waiting'>): { title: string; detail?: string; moving: boolean } {
  if (run.status === 'waiting') {
    const detail = [run.waiting?.reason, run.waiting?.action].filter(Boolean).join(' ');
    // A provider's limit resets by itself, so there is nothing for the author to do.
    const title = `${name} is waiting for ${run.waiting?.kind === 'quota' ? 'quota' : 'you'}.`;
    return detail ? { title, detail, moving: false } : { title, moving: false };
  }
  if (run.status === 'pausing') return { title: `${name} is pausing.`, detail: 'The tasks under way finish first.', moving: true };
  if (run.status === 'paused') return { title: `${name} is paused.`, moving: false };
  if (run.status === 'cancelling') return { title: `${name} is stopping.`, moving: false };
  return { title: `${name} is running.`, moving: true };
}

export const readingStarted = (links: ResourceLink[]) => links.some((l) => l.state !== 'found' && l.state !== 'unreadable');

export function linkView(l: ResourceLink, started: boolean): LinkView {
  switch (l.state) {
    case 'reading': case 'read': case 'offered': return l.state;
    case 'found': case 'unreadable': return l.ticked || !started ? 'choose' : 'not-chosen';
    default: return l.ticked ? l.state : 'left-out';
  }
}

/** A mail address found on a slide: there is no page to read again or to add as a file. */
export const isMail = (l: Pick<ResourceLink, 'address'>) => /^mailto:/i.test(l.address ?? '');

/** Where the text of a source comes from, as the screens name it. */
export const textOrigin = (r: Pick<Resource, 'kind'>) => (r.kind === 'pdf' ? 'PDF' : r.kind === 'url' ? 'web page' : 'file');

/**
 * The number a screen gives a page: its printed label when that is a page number ("12", "xii"), else its place in the file.
 * The label of a page read from the web or from Markdown is its heading.
 */
export const pageNumber = (label: string | undefined, num: number) => (label && /^(?:\d+|[ivxlcdm]+)$/i.test(label) ? label : String(num));

/** What still has to happen before Map topics is offered: "every slide is read and every ticked link is read or unticked". */
export function beforeMapTopics(pages: { slides?: boolean }[], links: number): string {
  const unit = pages.every((p) => p.slides) ? 'slide' : pages.some((p) => p.slides) ? 'slide and page' : 'page';
  return listAnd([pages.length ? `every ${unit} is read` : '', links ? 'every ticked link is read or unticked' : '']);
}

/** Links the read button opens: ticked and not read yet. */
export const waitsToOpen = (l: ResourceLink) => l.ticked && (l.state === 'found' || l.state === 'unreadable');

/** "the archived copy of 11 March 2023". */
export function longDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** "14:30", or "14:30 on 16 December" when it is not today. */
export function retryTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === now.toDateString() ? time : `${time} on ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`;
}

/** The host and path of an address, without the scheme, as the rows print it. */
export const shortAddress = (url: string) => url.replace(/^https?:\/\//i, '').replace(/\/$/, '');

/** The first sentence of a link's reason: the cause, without the advice the service appends, which the row writes as its own line. */
export const causeOf = (reason: string) => reason.match(/^.+?[.!?](?=\s+[A-Z]|$)/)?.[0] ?? reason;
