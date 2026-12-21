// Page text quality. The question is not "is there text" but "can a model trust this text":
// text layers from LaTeX and scanned notes lose fraction bars, roots, exponents and handwriting, and some fonts map
// their ligatures (fi, ff, fl, ti, tt, ft) to wrong characters, so words come out as "se%ori", "crea4ve" or "conEgurazione".
// `npm run eval:garbled` measures the check on a labelled set of real pages.
import type { PageQuality } from '@smartbuilder/domain';

export interface PageSignals {
  chars: number;
  fffd: number;
  overlay: number;
  detachedAccents: number;
  oddAccents: number;
  isolatedLines: number;
  danglingOps: number;
  macMath: number;
  exotic: number;
  implausibleRatio: number;
  wordsPerLine: number;
  lines: number;
  /** Words broken by a substituted glyph: "se%ori", "crea4ve", "h#ps", "conEgurazione", "sta.s.co". */
  substitutions: number;
  /** Weaker signs of the same, "Crea-ve" and "suzsso": they count only in a document that has clear ones. */
  fragments: number;
  /**
   * Words with a capital inside, by that capital: "conEgurazione" under lower, "FosEna" and "YouTube" under capital. A
   * capital that stands for a ligature in many words of the document makes the single ones on other pages count too.
   */
  flips: { lower: Record<string, number>; capital: Record<string, number> };
  /** Letters in lower-case words, and how many of them sit in the ligature pairs, for a document that lost one kind of ligature. */
  ligatures: { letters: number; fi: number; ti: number };
  /** The page reads as program code, where camelCase and symbols inside words are normal. */
  code: boolean;
  score: number;
}

const BULLET = /^[-–]$/u;
const OP_ALONE = /^[=+−\-<>≤≥→⇒⇔∈∪∩·×|∑∫]$/u;
const OP_TRAILING = /\s[=→⇒⇔≤≥<>+−]$/u;
const LABEL_LINE = /^(\(?[a-eA-E1-9]\)|\(?\d{1,2}[.)]|[a-z]\))$/u;
// Scripts that never appear in an Italian math text: OCR of handwriting produces them.
const EXOTIC = /[฀-๿　-鿿가-힯①-⓿㈀-㋿Ѐ-ӿ֐-׿؀-ۿ]/gu;

function plausibleWord(w: string): boolean {
  // Letters only, 4+ long: needs vowels in a believable ratio and no case flips inside.
  const v = (w.match(/[aeiouyàèéìòùáíóúAEIOUY]/g) ?? []).length;
  if (v === 0) return false;
  const ratio = v / w.length;
  if (ratio < 0.18 || ratio > 0.8) return false;
  if (/[a-zà-ÿ][A-ZÀ-Ý]/.test(w)) return false;
  if (/[^aeiouyàèéìòù]{5,}/i.test(w)) return false;
  return true;
}

export function pageSignals(text: string): PageSignals {
  const chars = text.replace(/\s+/gu, '').length;
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const fffd = (text.match(/�/gu) ?? []).length;
  const overlay = (text.match(/̸|(^|\s)[̀-⃒ͯ-⃓]/gu) ?? []).length;
  // "`e", "´e": harmless in Italian prose (repaired when stored) but a hint of a lossy encoding.
  const detachedAccents = (text.match(/[`´][aeiouAEIOU]/gu) ?? []).length;
  const oddAccents = (text.match(/[`´¨˜ˆ˙ˇ](?![aeiouAEIOU])/gu) ?? []).length;
  // A list marker on its own line before the item's words ("-" then "motori di ricerca,") is a slide's bullet, not a lost operator.
  const bullet = (i: number) => BULLET.test(lines[i]) && /^\p{L}/u.test(lines[i + 1] ?? '');
  const isolatedLines = lines.filter((l, i) => l.replace(/\s+/gu, '').length <= 2 && !LABEL_LINE.test(l) && !/^\d{1,3}$/u.test(l) && !bullet(i)).length;
  const danglingOps = lines.filter((l, i) => (OP_ALONE.test(l) || OP_TRAILING.test(l)) && !bullet(i)).length;
  const macMath = (text.match(/(^|\s)[æÆŒœ™”](?=\s|$)/gu) ?? []).length;
  const exotic = (text.match(EXOTIC) ?? []).length;
  const tokens = text.split(/\s+/u).filter(Boolean);
  const words = tokens.filter((w) => /^[\p{L}]{4,}$/u.test(w));
  const noisy = words.filter((w) => !plausibleWord(w)).length;
  const implausibleRatio = words.length >= 6 ? noisy / words.length : 0;
  const wordsPerLine = lines.length ? tokens.length / lines.length : 0;
  const code = looksLikeCode(lines);
  const glyphs = glyphSignals(tokens, code);

  let score = 0;
  score += Math.min(1, fffd * 0.5);
  score += Math.min(1, overlay * 0.5);
  score += Math.min(1, macMath * 0.34);
  score += Math.min(1, exotic * 0.5);
  score += Math.min(1, implausibleRatio / 0.12);
  score += Math.min(0.75, danglingOps * 0.25);
  score += Math.min(0.5, isolatedLines / 50);
  score += Math.min(0.3, detachedAccents * 0.03) + Math.min(0.5, oddAccents * 0.1);
  // Scanned notes: text comes out one fragment per line.
  if (lines.length >= 12 && wordsPerLine < 2.2) score += 1;
  // Stacked fractions and limits leave many short lines in an otherwise textual page.
  else if (lines.length >= 20 && wordsPerLine < 3) score += 0.3;
  // Encoded data printed as text (the base64 of a LaTeX source some PDFs embed): long runs mixing cases and digits.
  const blobs = tokens.filter((w) => w.length >= 16 && /^[A-Za-z0-9+/=">]+$/.test(w) && /[A-Z].*[A-Z].*[A-Z]/.test(w) && /[a-z].*[a-z].*[a-z]/.test(w) && /\d/.test(w)).length;
  if (blobs >= 2) score += 1;
  // Two broken words on one page are enough: clean prose, formulas and code don't break words this way.
  if (glyphs.substitutions >= 2) score += 1;
  return { chars, fffd, overlay, detachedAccents, oddAccents, isolatedLines, danglingOps, macMath, exotic, implausibleRatio, wordsPerLine, lines: lines.length, ...glyphs, code, score };
}

// ---------- substituted glyphs ----------

/** Lower-case Latin letters, accents included; the letters a ligature can sit between. */
const LOW = 'a-zà-öø-ÿ';
/** A word with a digit or symbol in place of a ligature: "se%ori", "crea4ve", "h#ps", "di8eriscono", "se)ori", "crea+va". */
const SUB_WORD = new RegExp(`^[A-Z]?[${LOW}]+(?:[0-9%#&)+][${LOW}]+)+$`, 'u');
const LETTER_RUN = new RegExp(`[A-Z${LOW}]+`, 'gu');

/**
 * Whether one of the symbols inside a word stands where a ligature was. The letters on each side have to look like
 * parts of a word, so that "e2x", "m1g", "a+ib" and "b)tale" in formulas don't count. The digit 2 never counts, because
 * names such as num2str and rgb2gray use it, and + counts only before a fragment of one or two letters ("crea+va", not
 * "sistema+ambiente"). On a page of code no digit counts, because identifiers such as utf8encode hold them.
 */
function substitutedWord(core: string, code: boolean): boolean {
  if (!SUB_WORD.test(core)) return false;
  const runs = [...core.matchAll(LETTER_RUN)];
  for (let i = 0; i < runs.length - 1; i++) {
    const left = runs[i][0].length;
    const right = runs[i + 1][0].length;
    const c = core[runs[i].index! + left];
    if (!code && /[013-9]/.test(c) && left >= 2 && right >= 2) return true;
    if (/[%#&]/.test(c) && right >= 2) return true;
    if (c === ')' && left >= 2 && right >= 2) return true;
    if (c === '+' && left >= 3 && right <= 2 && i === runs.length - 2) return true;
  }
  return false;
}
/** A word with an upper-case letter in place of a ligature: "conEgurazione", "superQcie", "inCuisce". */
const SUB_CASE = new RegExp(`^[${LOW}]{2,}([A-Z])[${LOW}]{2,}$`, 'u');
/** Single letters between dots inside a word: "ar.s.che", "sta.s.co". */
const SUB_DOTS = new RegExp(`^[${LOW}]{2,}\\.[${LOW}]\\.[${LOW}]{2,}$`, 'u');
/** The same with a capital first letter ("FosEna"), which names such as YouTube share. */
const SUB_CASE_CAPITAL = new RegExp(`^[A-Z][${LOW}]{2,}([A-Z])[${LOW}]{2,}$`, 'u');
/** "zs" and "zc" inside a word, which Italian and English never write: "suzsso", "ezcace" for suffisso, efficace. */
const SUB_PAIR = new RegExp(`[${LOW}]z[sc][${LOW}]`, 'u');
/** A hyphen before a fragment of one or two letters: "Crea-ve". */
const FRAGMENT = new RegExp(`^[A-Z]?[${LOW}]{3,}-([${LOW}]{1,2})$`, 'u');
/** Short words that do follow a hyphen in real compounds (log-in, add-on, set-up, rock-'n-roll). */
const COMPOUND_TAIL = new Set(['in', 'on', 'up', 'of', 'by', 'to', 'do', 'go', 'ex', 'il', 'la', 'le', 'lo', 'di', 'da', 'e', 'a', 'o', 'i', 'n', 's', 'y']);
const EDGE = /^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu;

/** Lines that read as code: assignments, calls and statement ends make up a good part of the page. */
function looksLikeCode(lines: string[]): boolean {
  if (lines.length < 4) return false;
  const codeLines = lines.filter((l) => /[;{}]\s*$|^\s*(function|def|end|for|if|while|return|import|%|#|\/\/)\b|\w\s*=\s*[\w(\[\-'"]|\w\(.*\)/u.test(l)).length;
  return codeLines / lines.length >= 0.3;
}

function glyphSignals(tokens: string[], code: boolean): Pick<PageSignals, 'substitutions' | 'fragments' | 'flips' | 'ligatures'> {
  let substitutions = 0;
  let fragments = 0;
  // A font that turns a ligature into a capital uses the same capital every time, while "dimImf dimKerf" in a formula
  // or camelCase names use different ones. Flips count as broken words only when one capital repeats on the page in
  // different words, because a name such as trainNetwork can be written twice.
  const flips: Record<string, number> = {};
  const flipWords: Record<string, Set<string>> = {};
  const capitalFlips: Record<string, number> = {};
  const words: string[] = [];
  for (const token of tokens) {
    // Addresses, mail addresses, math in italic letters and anything holding an opening bracket are not prose words.
    if (/:\/\/|@|www\.|[(\[{=_\\/]|[\u{1D400}-\u{1D7FF}\u0370-\u03FF]/u.test(token)) continue;
    const core = token.replace(EDGE, '');
    if (!core) continue;
    if (new RegExp(`^[${LOW}]{2,}$`, 'u').test(core)) words.push(core);
    const flip = code ? null : SUB_CASE.exec(core);
    const capitalFlip = code ? null : SUB_CASE_CAPITAL.exec(core);
    if (flip) {
      flips[flip[1]] = (flips[flip[1]] ?? 0) + 1;
      (flipWords[flip[1]] ??= new Set()).add(core);
    }
    else if (capitalFlip) capitalFlips[capitalFlip[1]] = (capitalFlips[capitalFlip[1]] ?? 0) + 1;
    // On a page of code, single letters between dots are member access ("obj.x.value"), like the digits of identifiers.
    else if (substitutedWord(core, code) || (!code && SUB_DOTS.test(core))) substitutions++;
    else {
      const f = FRAGMENT.exec(core);
      if ((f && !COMPOUND_TAIL.has(f[1])) || SUB_PAIR.test(core)) fragments++;
    }
  }
  for (const [c, n] of Object.entries(flips)) if (flipWords[c].size >= 2) substitutions += n;
  const joined = words.join(' ');
  const letters = joined.length - Math.max(0, words.length - 1);
  const count = (re: RegExp) => (joined.match(re) ?? []).length;
  return { substitutions, fragments, flips: { lower: flips, capital: capitalFlips }, ligatures: { letters, fi: count(/f[ifl]/gu), ti: count(/t[it]/gu) } };
}

/** How often the ligature pairs occur in Italian and English prose, per letter, kept low on purpose: measured 2 to 4 per thousand for fi, fl and ff, 13 to 30 for ti and tt. */
const LIGATURE_RATE = { fi: 0.0015, ti: 0.008 } as const;

/**
 * Qualities of all the pages of one document. A font that breaks ligatures breaks them on every page it is used on, so
 * a document with clear signs of it (broken words, or a ligature pair that its prose never contains) marks garbled
 * the pages with a single broken word, a hyphenated fragment, or prose long enough to need the missing pair.
 */
export function classifyPages(texts: string[]): { quality: PageQuality; signals: PageSignals }[] {
  const pages = texts.map((t) => classifyPage(t));
  const sum = (f: (s: PageSignals) => number) => pages.reduce((n, p) => n + f(p.signals), 0);
  const letters = sum((s) => s.ligatures.letters);
  // A pair is missing from the document when its prose should hold many of them and holds almost none.
  const missing = (Object.keys(LIGATURE_RATE) as (keyof typeof LIGATURE_RATE)[])
    .filter((k) => letters * LIGATURE_RATE[k] >= 15 && sum((s) => s.ligatures[k]) <= letters * LIGATURE_RATE[k] * 0.1);
  // Broken words have to be common in the document too: three of them in a 500-page textbook come from its formulas.
  const substitutions = sum((s) => s.substitutions);
  const broken = (substitutions >= 3 && substitutions >= texts.length * 0.1) || missing.length > 0;
  if (!broken) return pages;
  // The capitals this document puts in place of a ligature: seen inside at least three lower-case words.
  const glyphs = new Set<string>();
  const seen: Record<string, number> = {};
  for (const p of pages) for (const [c, n] of Object.entries(p.signals.flips.lower)) seen[c] = (seen[c] ?? 0) + n;
  for (const [c, n] of Object.entries(seen)) if (n >= 3) glyphs.add(c);
  return pages.map((p) => {
    if (p.quality !== 'good') return p;
    const s = p.signals;
    const flipped = [...Object.keys(s.flips.lower), ...Object.keys(s.flips.capital)].some((c) => glyphs.has(c));
    const lacks = missing.some((k) => s.ligatures.letters * LIGATURE_RATE[k] >= 2 && s.ligatures[k] === 0);
    return s.substitutions + s.fragments > 0 || flipped || lacks ? { quality: 'garbled' as const, signals: s } : p;
  });
}

export const EMPTY_BELOW = 40;
export const GARBLED_AT = 1;

export function classifyPage(text: string): { quality: PageQuality; signals: PageSignals } {
  const signals = pageSignals(text);
  if (signals.chars < EMPTY_BELOW) return { quality: 'empty', signals };
  return { quality: signals.score >= GARBLED_AT ? 'garbled' : 'good', signals };
}

/** Repair accents the PDF stores as a spacing mark before the vowel: "pi`u" -> "più", "Poich´e" -> "Poiché". */
export function repairAccents(text: string): string {
  const grave: Record<string, string> = { a: 'à', e: 'è', i: 'ì', o: 'ò', u: 'ù', A: 'À', E: 'È', I: 'Ì', O: 'Ò', U: 'Ù' };
  const acute: Record<string, string> = { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú' };
  return text
    .replace(/`([aeiouAEIOU])/gu, (_, c: string) => grave[c])
    .replace(/´([aeiouAEIOU])/gu, (_, c: string) => acute[c]);
}

/** Collapse the whitespace noise structured text carries (blank-only lines, trailing spaces, long runs of blank lines). */
export function cleanText(raw: string): string {
  return raw
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
