// What the Sources screen shows, worked out from what the service returns: the counts of every file, the state of a page or a link, and the next action.
import type { PageLight, ProjectStage, Resource, ResourceLink, ResourceRole, RunSummary, SourceState } from '@smartbuilder/domain';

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

/** The page numbers of a sentence, in brackets. A long list is not read by anyone: the page map of the file shows which. */
export function inBrackets(nums: number[]): string {
  const text = numberRuns(nums);
  return text.split(', ').length > 12 ? '' : ` (${text})`;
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

// ---------- The first view: files and their counts ----------

/** A source with the counts the service gives for it. */
export interface Row { r: Resource; s: SourceState }

const noLinks = { total: 0, read: 0, reading: 0, toOpen: 0, choice: 0, failed: 0, notChosen: 0 };

/** The rows of the screen. A source added since the counts were read has none yet. */
export function rowsOf(resources: Resource[], states: SourceState[]): Row[] {
  const byId = new Map(states.map((s) => [s.resourceId, s]));
  return resources.map((r) => ({ r, s: byId.get(r.id) ?? { resourceId: r.id, pages: 0, read: 0, reading: 0, image: [], garbled: [], failed: [], leftOut: [], links: noLinks, needsYou: false } }));
}

/** Pages that wait for the AI reading: no text, or garbled text. */
export const unreadOf = (s: SourceState) => [...s.image, ...s.garbled].sort((a, b) => a - b);
/** Every page the author can still leave out: the ones that wait for the AI reading and the ones it could not read. */
export const leftToSettle = (s: SourceState) => [...unreadOf(s), ...s.failed.map((p) => p.idx)].sort((a, b) => a - b);

export const isExtracting = (r: Pick<Resource, 'status'>) => r.status === 'queued' || r.status === 'extracting';
export const isBusy = ({ r, s }: Row) => isExtracting(r) || s.reading > 0 || s.links.reading > 0;

const sum = <T>(list: T[], f: (x: T) => number) => list.reduce((n, x) => n + f(x), 0);

/** "3 slides" when every file is a deck, else "3 pages". */
export function pagesCount(n: number, rows: Row[]): string {
  return count(n, rows.length && rows.every((x) => x.r.slides) ? 'slide' : 'page');
}

/** "1 deck", "2 files", "1 deck and 3 files". */
export function filesPhrase(rows: Row[]): string {
  const decks = rows.filter((x) => x.r.slides).length;
  return listAnd([decks ? count(decks, 'deck') : '', rows.length - decks ? count(rows.length - decks, 'file') : '']);
}

/**
 * The counts at the top of the screen. `files` are the files of the book and `all` also holds the pages read from links,
 * which wait for the author like any file when their pages could not be read.
 */
export function totals(files: Row[], all: Row[]) {
  const book = files.filter((x) => inBook(x.r));
  const sources = all.filter((x) => inBook(x.r));
  const per = (f: (x: Row) => number) => ({ pages: sum(sources, f), files: sources.filter((x) => f(x) > 0).length });
  return {
    files: book.length,
    pages: sum(book, (x) => x.s.pages),
    read: { pages: sum(book, (x) => x.s.read), files: book.filter((x) => x.s.read > 0).length },
    unread: per((x) => x.s.image.length + x.s.garbled.length),
    failed: per((x) => x.s.failed.length),
    failedFiles: sources.filter((x) => x.r.status === 'failed').length,
    reading: sum(sources, (x) => x.s.reading),
    extracting: sources.filter((x) => isExtracting(x.r)).length,
    leftOut: sum(sources, (x) => x.s.leftOut.length),
    excluded: files.length - book.length,
    links: {
      total: sum(book, (x) => x.s.links.total), files: book.filter((x) => x.s.links.total > 0).length,
      read: sum(book, (x) => x.s.links.read), reading: sum(book, (x) => x.s.links.reading), toOpen: sum(book, (x) => x.s.links.toOpen),
      choice: sum(book, (x) => x.s.links.choice), failed: sum(book, (x) => x.s.links.failed), notChosen: sum(book, (x) => x.s.links.notChosen),
    },
  };
}
export type Totals = ReturnType<typeof totals>;

/** "31 read, 6 not chosen": only what happened to the links, in the order they need the author. */
export function linkCounts(l: Totals['links']): string {
  return [
    l.read ? `${l.read} read` : '', l.reading ? `${l.reading} being read` : '', l.toOpen ? `${l.toOpen} not opened yet` : '',
    l.choice ? `${l.choice} ${l.choice === 1 ? 'waits' : 'wait'} for your choice` : '', l.failed ? `${l.failed} could not be read` : '', l.notChosen ? `${l.notChosen} not chosen` : '',
  ].filter(Boolean).join(', ');
}

/** Where the book's reading stands, in one line: "26 of 27 slides read. 3 of 5 links read, 2 could not be read." */
export function readLine(t: Totals, files: Row[]): string {
  const book = files.filter((x) => inBook(x.r));
  const unit = book.length && book.every((x) => x.r.slides) ? 'slides' : 'pages';
  const l = t.links;
  return [
    t.pages ? `${t.read.pages} of ${t.pages} ${unit} read.` : '',
    l.total ? `${l.read} of ${count(l.total, 'link')} read${l.failed ? `, ${l.failed} could not be read` : ''}${l.notChosen ? `, ${l.notChosen} not chosen` : ''}.` : '',
    l.choice ? `${count(l.choice, 'document waits', 'documents wait')} for your choice.` : '',
  ].filter(Boolean).join(' ');
}

export const ROLE_ORDER: ResourceRole[] = ['theory', 'exercises', 'exams', 'mixed'];

/** The files of the book by role, in the order of the screen, and the ones left out of the book. Empty groups are dropped. */
export function groupFiles(files: Row[]): { key: ResourceRole | 'left-out'; rows: Row[] }[] {
  const groups = ROLE_ORDER.map((role) => ({ key: role as ResourceRole | 'left-out', rows: files.filter((x) => inBook(x.r) && x.r.role === role) }));
  groups.push({ key: 'left-out', rows: files.filter((x) => !inBook(x.r)) });
  return groups.filter((g) => g.rows.length);
}

/** The line of a group of files: "28 files, 1904 pages, 1 needs you", or "all read" when nothing is left. */
export function groupLine(rows: Row[], leftOut = false): string {
  const pages = sum(rows, (x) => x.s.pages);
  const needs = rows.filter((x) => x.s.needsYou).length;
  const busy = rows.filter(isBusy).length;
  const unread = sum(rows, (x) => x.s.pages - x.s.read);
  const state = leftOut ? ''
    : needs ? `${needs} ${needs === 1 ? 'needs' : 'need'} you`
    : busy ? `${busy} being read`
    : unread ? `${pagesCount(unread, rows)} not read`
    : pages ? 'all read' : '';
  return [count(rows.length, 'file'), pages ? pagesCount(pages, rows) : '', state].filter(Boolean).join(', ');
}

/** The line of one file, after its name: "64 pages, all read". */
export function fileLine({ r, s }: Row): string {
  if (isExtracting(r)) return 'reading the text on this computer';
  if (r.status === 'failed') return 'could not be read';
  const unit = unitOf(r);
  const unread = s.image.length + s.garbled.length;
  const state = !inBook(r) ? 'left out of the book'
    : s.reading ? `${s.reading} being read with AI`
    : unread ? `${unread} ${unread === 1 ? 'needs' : 'need'} AI reading`
    : s.failed.length ? `AI could not read ${s.failed.length}`
    : s.leftOut.length ? `${s.leftOut.length} left out`
    : s.pages && s.read === s.pages ? 'all read' : '';
  return [s.pages ? count(s.pages, unit) : '', state].filter(Boolean).join(', ');
}

/** Why the pages of a file wait for the AI reading, in one or two sentences. */
export function unreadSentences({ r, s }: Row): string[] {
  const unit = unitOf(r);
  const at = (idx: number[]) => inBrackets(idx.map((i) => i + 1));
  const out: string[] = [];
  if (s.image.length) out.push(`${count(s.image.length, `${unit} has`, `${unit}s have`)} no text${at(s.image)}: ${s.image.length === 1 ? 'it is an image, a table or a chart' : 'they are images, tables or charts'}.`);
  if (s.garbled.length) out.push(`${count(s.garbled.length, `${unit} has`, `${unit}s have`)} garbled text${at(s.garbled)}, because the ${textOrigin(r)} stores the letters wrongly.`);
  if (out.length && s.read) out.push(`The other ${s.read === 1 ? `${unit} is` : `${s.read} ${unit}s are`} read.`);
  return out;
}

/** Why pages could not be read with AI. One reason is said once; different reasons name their page. */
export function failedReasons(s: SourceState, unit: string): string[] {
  const reasons = [...new Set(s.failed.map((p) => p.error ?? 'The model gave no reason.'))];
  return reasons.length <= 1 ? reasons : s.failed.slice(0, 3).map((p) => `${unit === 'slide' ? 'Slide' : 'Page'} ${p.label}: ${p.error ?? 'no reason given.'}`);
}

/** The soonest time the builder retries a failed page by itself. */
export const nextRetry = (s: SourceState) => s.failed.map((p) => p.retryAt).filter((x): x is string => !!x).sort()[0] ?? null;

// ---------- The next action ----------

const ACTIVE_RUN: RunSummary['status'][] = ['running', 'pausing', 'paused', 'waiting', 'cancelling'];

export type Step = 'empty' | 'left-out' | 'mapping' | 'failed' | 'outdated' | 'mapped' | 'extracting' | 'reading' | 'unread' | 'map';

/**
 * What the block at the end offers. Once the topics are mapped it leads on, even with files that still need the author.
 * Before the first map, pages and links that are not read yet come first, so a new book does not miss them.
 */
export function nextStep(x: { files: number; included: number; extracting: number; reading: number; unread: number; topics: boolean; outdated: boolean; mapRun: RunSummary['status'] | null }): Step {
  if (!x.files) return 'empty';
  if (!x.included) return 'left-out';
  if (x.mapRun && ACTIVE_RUN.includes(x.mapRun)) return 'mapping';
  if (x.mapRun === 'failed' || x.mapRun === 'cancelled') return 'failed';
  if (x.topics) return x.outdated ? 'outdated' : 'mapped';
  if (x.extracting) return 'extracting';
  if (x.reading) return 'reading';
  return x.unread ? 'unread' : 'map';
}

/** The step a mapped book goes on to from here: the one it stands at. */
export function onward(stage: ProjectStage | undefined): { step: number; name: string; path: string } {
  if (stage === 'drafting') return { step: 4, name: 'Write', path: 'manuscript' };
  if (stage === 'review') return { step: 5, name: 'Review', path: 'review' };
  if (stage === 'export') return { step: 6, name: 'Export', path: 'export' };
  return { step: 3, name: 'Outline', path: 'outline' };
}

/** A program saved with a new book and never read: Map topics reads it too. */
export const programWaits = (p: { status: string; parsedAt: string | null; items: unknown[]; text: string; url: string | null } | null | undefined) =>
  !!p && p.status === 'idle' && !p.parsedAt && !p.items.length && !!(p.text.trim() || p.url);

/** What the toast says about files of a kind the builder does not read, by name. */
export function skippedText(names: string[]): string {
  const shown = names.slice(0, 5);
  const more = names.length - shown.length;
  return `Skipped ${count(names.length, 'file')}: ${listAnd([...shown, more ? `${more} more` : ''])}. Only PDF, DOCX, PPTX and Markdown are read.`;
}
