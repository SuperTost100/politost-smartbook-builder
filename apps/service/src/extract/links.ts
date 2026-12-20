// Links in a file's pages: the addresses found in link annotations and in the page text, the default tick, and the
// helpers that read what a linked page offers. Pure functions: the PDF worker, the repo and the link reader use them.
// Nothing here opens a network connection or calls a model.
import { decodeEntities } from './html.ts';

export type LinkOrigin = 'annotation' | 'text';

/** One link of one page, as discovery finds it. */
export interface FoundLink {
  origin: LinkOrigin;
  /** The address to open, or null when the printed text is not a valid address (garbled glyphs, a broken scheme). */
  address: string | null;
  /** The address as the page text prints it. Empty for an annotation whose address is not printed on the page. */
  printed: string;
  /** The words an annotation covers. Empty for an address found only in the text. */
  anchor: string;
}

/** Normalised form of a valid http(s) address: no fragment, host in lower case. Null when it is not a valid address. */
export function normalizeAddress(raw: string): string | null {
  const s = raw.trim();
  if (!/^https?:\/\//i.test(s)) return null;
  // Every character of a printed address is printable ASCII. A broken ligature or a stray glyph is not.
  if (!/^[\x21-\x7e]+$/.test(s)) return null;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.username || u.password) return null;
  const labels = u.hostname.split('.');
  if (labels.length < 2 || !labels.every((l) => /^[a-z0-9-]+$/.test(l) && !l.startsWith('-') && !l.endsWith('-'))) return null;
  if (!/^[a-z]{2,}$/.test(labels[labels.length - 1])) return null;
  u.hash = '';
  return u.href;
}

/** The key two links of one page are the same link by: the address without a trailing slash, or the printed text when the address is unreadable. */
export function linkKey(l: Pick<FoundLink, 'address' | 'printed'>): string {
  return l.address ? l.address.replace(/\/$/, '') : `printed:${l.printed}`;
}

// A scheme of 2 to 7 characters starting with h before "://" also catches garbled ones such as "h#ps://", and "www." an
// address printed without one.
const ADDRESS_START = /(?:(?<![a-z0-9])h[a-z0-9#%.]{1,6}:\/\/|(?<![a-z0-9.])www\.)/gi;
const ADDRESS_CHAR = /[^\s<>"'«»“”‘’]/;
// A period or a bracket at the end of a line closes a sentence, so only these characters carry an address onto the next line.
const CONTINUES = /[-/_?=&#%~]$/;
const CONTINUATION = /^[A-Za-z0-9\-._~/?#=&%+]+$/;

/** Strips punctuation that ends a sentence or closes a bracket around an address, and a printed ellipsis. */
function trimAddress(s: string): string {
  let out = s.replace(/(?:\.\.\.|…)+$/, '');
  for (;;) {
    const last = out.slice(-1);
    if (/[.,;:!?\]»"'’”]/.test(last)) out = out.slice(0, -1);
    else if (last === ')' && (out.match(/\(/g)?.length ?? 0) < (out.match(/\)/g)?.length ?? 0)) out = out.slice(0, -1);
    else break;
  }
  return out.replace(/\/+$/, (m) => (m.length > 1 ? '/' : m));
}

/**
 * Addresses printed in a page's text, in reading order. An address that breaks at the end of a line after a character that
 * cannot end it (a slash, a hyphen) continues on the next line when that line starts with address characters only.
 */
export function printedAddresses(text: string): string[] {
  const lines = text.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let taken = 0;
    for (const m of line.matchAll(ADDRESS_START)) {
      const start = m.index!;
      // A match inside an address already taken ("www." after "https://") is part of it.
      if (start < taken) continue;
      let end = start + m[0].length;
      while (end < line.length && ADDRESS_CHAR.test(line[end])) end++;
      taken = end;
      let addr = line.slice(start, end);
      let j = i;
      while (end === line.length && CONTINUES.test(addr) && j + 1 < lines.length) {
        const next = lines[j + 1].trim().split(/\s+/)[0] ?? '';
        if (!next || !CONTINUATION.test(next)) break;
        addr += next;
        j++;
        if (lines[j].trim() !== next) break;
      }
      addr = trimAddress(addr);
      if (addr.length > m[0].length + 3) out.push(addr);
    }
  }
  return out;
}

/** The address a printed one stands for: "www." gets https, anything else is normalised or null. */
export function addressOfPrinted(printed: string): string | null {
  return normalizeAddress(/^www\./i.test(printed) ? `https://${printed}` : printed);
}

/**
 * The links of one page: annotations first, then printed addresses, one entry per address. A printed address that an
 * annotation already has is merged into it. On a page whose text layer is garbled a printed address cannot be trusted
 * even when it parses (a glyph can turn into a digit), so it is unreadable until the slide image is read.
 */
export function pageLinks(annotations: { uri: string; anchor: string }[], text: string, garbled: boolean): FoundLink[] {
  const out: FoundLink[] = [];
  const byKey = new Map<string, FoundLink>();
  for (const a of annotations) {
    const mail = /^mailto:/i.test(a.uri) ? a.uri.trim() : null;
    const address = mail ?? normalizeAddress(a.uri);
    if (!address) continue;
    const key = linkKey({ address, printed: '' });
    const seen = byKey.get(key);
    // One link drawn over two lines is two annotations with the same address.
    if (seen) { seen.anchor = joinAnchor(seen.anchor, a.anchor); continue; }
    const l: FoundLink = { origin: 'annotation', address, printed: '', anchor: clean(a.anchor) };
    byKey.set(key, l);
    out.push(l);
  }
  for (const printed of printedAddresses(text)) {
    const parsed = addressOfPrinted(printed);
    const address = garbled ? null : parsed;
    const annotated = parsed ? byKey.get(linkKey({ address: parsed, printed })) : undefined;
    if (annotated) { annotated.printed ||= printed; continue; }
    const key = linkKey({ address, printed });
    if (byKey.has(key)) continue;
    const l: FoundLink = { origin: 'text', address, printed, anchor: '' };
    byKey.set(key, l);
    out.push(l);
  }
  return out;
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 300);
const joinAnchor = (a: string, b: string) => clean(`${a} ${b}`);

// ---------- default tick ----------

const SOCIAL = ['facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'linkedin.com', 'tiktok.com', 'youtube.com', 'youtu.be', 'vimeo.com', 'threads.net', 'pinterest.com', 'reddit.com', 't.me', 'telegram.me', 'whatsapp.com', 'wa.me'];
const LOGIN_HOST = /(^|\.)(webeep|aunicalogin|login|sso|idp|auth|accounts?|moodle|elearning|e-learning|teams\.microsoft|zoom)\./i;
const LOGIN_PATH = /(^|\/)(login|log-in|signin|sign-in|sso|saml|oauth2?|auth|accedi|cas\/login)(\/|\.|$|\?)/i;
const PERSON_PATH = /^\/(~[^/]+|people|persone|docenti|docente|staff|personale|rubrica|faculty|homepage)(\/|$)/i;

const hostIs = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

const VIDEO = ['youtube.com', 'youtu.be', 'vimeo.com', 'tiktok.com'];

/** True when an address leads to a video site, whose page holds a player and the site's own menus, not what the video says. */
export function isVideoSite(address: string): boolean {
  try {
    const host = new URL(address).hostname.replace(/^www\./, '');
    return VIDEO.some((d) => hostIs(host, d));
  } catch {
    return false;
  }
}

/** True when an address leads to a login form or a course platform that needs one. */
export function looksLikeLogin(address: string): boolean {
  try {
    const u = new URL(address);
    return LOGIN_HOST.test(`${u.hostname}.`) || LOGIN_PATH.test(u.pathname);
  } catch {
    return false;
  }
}

/**
 * Whether a found link is ticked before the owner looks, with the reason in one sentence. A deterministic rule, no model:
 * mail addresses, social networks and video sites, login pages and course platforms, home pages and personal pages are not
 * ticked. Of the rest, an address printed on the page is ticked, because a lecturer prints an address for students to
 * open, and a link hidden behind words is not, because that is how a slide cites its sources.
 */
export function defaultTick(l: Pick<FoundLink, 'origin' | 'address' | 'printed' | 'anchor'>): { ticked: boolean; guess: string; needsLogin: boolean } {
  const printedOnPage = l.origin === 'text' || !!l.printed || /:\/\/|www\./i.test(l.anchor);
  if (!l.address) {
    return printedOnPage
      ? { ticked: true, guess: 'The builder\'s guess: study material, because the slide prints the address for students to open.', needsLogin: false }
      : { ticked: false, guess: 'The address could not be read.', needsLogin: false };
  }
  if (/^mailto:/i.test(l.address)) return { ticked: false, guess: 'The builder\'s guess: a mail address, not a page to read.', needsLogin: false };
  const u = new URL(l.address);
  const host = u.hostname.replace(/^www\./, '');
  if (SOCIAL.some((d) => hostIs(host, d))) return { ticked: false, guess: 'The builder\'s guess: a social network or a video site, which has no text to read.', needsLogin: false };
  if (looksLikeLogin(l.address)) return { ticked: false, guess: 'The builder\'s guess: a login page or a course platform, which the builder cannot open.', needsLogin: true };
  if ((u.pathname === '/' || u.pathname === '') && !u.search) return { ticked: false, guess: 'The builder\'s guess: the home page of a site, not a page about a topic.', needsLogin: false };
  if (PERSON_PATH.test(u.pathname)) return { ticked: false, guess: 'The builder\'s guess: a personal page, such as the lecturer\'s.', needsLogin: false };
  if (!printedOnPage) return { ticked: false, guess: 'The builder\'s guess: a citation of a source, not study material, because the address hides behind words of the slide.', needsLogin: false };
  return { ticked: true, guess: 'The builder\'s guess: study material, because the slide prints the address for students to open.', needsLogin: false };
}

// ---------- garbled addresses ----------

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

const withoutScheme = (s: string) => s.replace(/^[^:/]{0,10}:\/\//, '').replace(/^www\./i, '').toLowerCase();

/**
 * The valid address in a transcript of the page image that the garbled printed one stands for: the closest by edit
 * distance, accepted when at most 30 % of its characters differ. Null when the transcript has none close enough.
 */
export function repairFromTranscript(printed: string, transcript: string): string | null {
  const target = withoutScheme(printed).slice(0, 500);
  let best: { address: string; ratio: number } | null = null;
  for (const candidate of printedAddresses(transcript)) {
    const address = addressOfPrinted(candidate);
    if (!address) continue;
    const other = withoutScheme(candidate).slice(0, 500);
    const ratio = editDistance(target, other) / Math.max(target.length, other.length, 1);
    if (!best || ratio < best.ratio) best = { address, ratio };
  }
  return best && best.ratio <= 0.3 ? best.address : null;
}

// ---------- what a linked page offers ----------

/** Parts of a document a slide names to study, such as "paragrafo 3.5 p. 158": the part number and its printed page. */
export interface NamedPart { number: string; printedPage: number }

const NAMED = /(?:paragrafo|paragrafi|par\.|capitolo|cap\.|sezione|section|chapter|§)\s*(\d{1,3}(?:\.\d{1,3}){0,3})[^\d\n]{0,12}?\b(?:p|pp|pag|pagg|page|pages|pagina)\.?\s*(\d{1,4})/gi;

export function namedParts(text: string): NamedPart[] {
  const out: NamedPart[] = [];
  for (const m of text.matchAll(NAMED)) {
    if (!out.some((p) => p.number === m[1])) out.push({ number: m[1], printedPage: Number(m[2]) });
  }
  return out;
}

/** Words of a page's own prose: paragraphs of at least 25 words. Menus, buttons, headings and short teasers do not count. */
export function proseWords(markdown: string): number {
  return markdown.split(/\n\s*\n/).map((b) => b.trim())
    .filter((b) => !/^(#|[-*] |\||>|\d+\. )/.test(b))
    .map((b) => b.split(/\s+/).filter(Boolean).length)
    .filter((n) => n >= 25)
    .reduce((a, b) => a + b, 0);
}

/** Below this many words of prose a page with a password field is a login form rather than a page that also has one. */
export const LOGIN_MAX_WORDS = 100;

/**
 * True when a fetched page is a login form: by its address, or by a password field on a page with little prose. Many
 * sites put a member login form in the header of every page, so a password field alone does not make a login page.
 */
export function isLoginPage(finalUrl: string, html: string, markdown: string): boolean {
  if (looksLikeLogin(finalUrl)) return true;
  // The tag is read up to 300 characters, so a body of unclosed "<input" cannot make the search slow.
  return proseWords(markdown) < LOGIN_MAX_WORDS && /<input\b[^>]{0,300}?\btype\s*=\s*["']?password/i.test(html);
}

/** Below this many words of prose a page that offers a document on its own site is a cover for that document. */
export const COVER_MAX_WORDS = 300;

const DOWNLOAD_WORDS = /scarica|download|leggi|report|rapporto|documento|document/i;

/**
 * The document a cover page offers: a PDF on the page's own site, linked from a page with little prose of its own. The
 * link whose text says download comes first. Null when the page is not a cover. The scan reads each character of the
 * page a bounded number of times: a tag it has read is skipped, and the closing ">" is found once for any run of "<a"
 * before it, so broken markup cannot make this slow.
 */
export function coverOffer(html: string, markdown: string, pageUrl: string): { url: string; fileName: string; linkText: string; coverWords: number } | null {
  const words = proseWords(markdown);
  if (words >= COVER_MAX_WORDS) return null;
  const base = new URL(pageUrl);
  const site = base.hostname.replace(/^www\./, '');
  // Only ASCII letters are folded: toLowerCase() can change the length of other letters, and the offsets must fit `html`.
  const lower = html.replace(/[A-Z]+/g, (m) => m.toLowerCase());
  const found: { url: string; text: string }[] = [];
  let close = -1;
  for (let from = 0; found.length < 200;) {
    const at = lower.indexOf('<a', from);
    if (at < 0) break;
    if (close < at) close = lower.indexOf('>', at);
    if (close < 0) break;
    if (!/[\s>]/.test(lower[at + 2] ?? '')) { from = at + 2; continue; }
    // An "<a" inside this tag is part of its attributes, so the next search starts after the tag.
    from = close + 1;
    const tag = html.slice(at, close + 1);
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    if (!href) continue;
    let url: URL;
    try { url = new URL(decodeEntities(href[1] ?? href[2]), base); } catch { continue; }
    if (!/\.pdf$/i.test(url.pathname) || !/^https?:$/.test(url.protocol)) continue;
    const host = url.hostname.replace(/^www\./, '');
    if (host !== site && !host.endsWith(`.${site}`) && !site.endsWith(`.${host}`)) continue;
    // Only the first 2000 characters after the tag can be the link text, so the search for "</a" stops there too.
    const end = lower.slice(close + 1, close + 2004).indexOf('</a');
    const inner = end < 0 ? '' : html.slice(close + 1, close + 1 + Math.min(end, 2000));
    url.hash = '';
    found.push({ url: url.href, text: inner.replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim() });
  }
  if (!found.length) return null;
  const pick = found.find((f) => DOWNLOAD_WORDS.test(f.text)) ?? found[0];
  let fileName = '';
  try { fileName = decodeURIComponent(new URL(pick.url).pathname.split('/').pop() ?? ''); } catch { fileName = pick.url; }
  const linkText = pick.text || found.find((f) => f.url === pick.url && f.text)?.text || '';
  return { url: pick.url, fileName, linkText: linkText.slice(0, 200), coverWords: words };
}
