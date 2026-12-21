// Layer 4 metrics and the one word count every layer uses. All functions take normalised text (normalise.ts).

const DISPLAY = /\$\$[\s\S]*?\$\$/g;
const INLINE = /\$[^$\n]*\$/g;
const WORD = /[\p{L}\p{N}]+(?:[.,]\p{N}+)*/gu;
/** Stands for a formula in the sentence split; never a letter or a digit. */
const MATH = '\u0001';
const STATEMENT_LABEL = /^\*\*(?:Definizione|Teorema|Proposizione|Corollario|Lemma|Dimostrazione|Esempio|Errore tipico|Osservazione)\b[^*]*\*\*(?:\s*\([^)]*\))?\.?\s*/;
/** A run-in heading of a human text: a bold phrase that starts a paragraph and ends with a full stop. */
const RUN_IN = /^\*\*[^*]+\.\*\*\s*|^\*\*[^*]+\*\*\.\s*/;

/**
 * Words of a text: words of prose plus formulas, each formula ($…$ or $$…$$) counting as one word. Figure markers
 * count their caption's words. This is the length used everywhere: stuck points per 1,000 words, length ratios.
 */
export function countWords(text: string): number {
  let formulas = 0;
  const prose = stripCode(text).replace(DISPLAY, () => { formulas++; return ' '; }).replace(INLINE, () => { formulas++; return ' '; });
  return (prose.match(WORD)?.length ?? 0) + formulas;
}

const stripCode = (text: string) => text.replace(/```[\s\S]*?```/g, ' ');

export interface Sentence {
  /** Words of prose, maths left out. */
  words: number;
  letters: number;
  /** Formulas inside the sentence, each one word for the sentence's length. */
  formulas: number;
}

/**
 * Sentences of the prose. Code, headings, tables and figure markers go; statement labels and run-in headings go;
 * a display formula stays in its sentence as one formula, and its closing full stop (written inside the maths)
 * ends the sentence. A paragraph ends a sentence unless the next one carries on in lower case or with a formula.
 */
export function sentences(text: string): Sentence[] {
  const blocks = stripCode(text)
    .replace(DISPLAY, (m) => {
      const body = m.slice(2, -2).replace(/(?:\s|\\[;,!: ]|\\q?quad)+$/, '');
      const end = /[.,;:!?]$/.test(body) ? body.slice(-1) : '';
      return ` ${MATH}${end} `;
    })
    .replace(INLINE, MATH)
    .split(/\n\s*\n/);
  const paragraphs: string[] = [];
  for (const block of blocks) {
    for (const piece of splitItems(block)) {
      const p = piece.text.replace(STATEMENT_LABEL, '').replace(RUN_IN, '').trim();
      if (!p) continue;
      const last = paragraphs[paragraphs.length - 1];
      if (last !== undefined && !piece.item && !/[.!?]$/.test(last) && (/^[\p{Ll}]/u.test(p) || p.startsWith(MATH))) {
        paragraphs[paragraphs.length - 1] = `${last} ${p}`;
      } else {
        paragraphs.push(p);
      }
    }
  }
  const out: Sentence[] = [];
  for (const p of paragraphs) {
    // A sentence can end inside emphasis: "**Non dividere per zero!** Poi continua." is two.
    for (const s of p.split(/(?<=[.!?…][*_]*)\s+/)) {
      const words = s.match(WORD) ?? [];
      const formulas = s.split(MATH).length - 1;
      if (words.length === 0 && formulas === 0) continue;
      out.push({ words: words.length, letters: words.join('').replace(/[^\p{L}]/gu, '').length, formulas });
    }
  }
  return out;
}

/** A block's lines as prose pieces: list items apart, headings, tables and figure markers dropped. */
function splitItems(block: string): { text: string; item: boolean }[] {
  const pieces: { text: string; item: boolean }[] = [];
  let current: string[] = [];
  let item = false;
  const flush = () => {
    if (current.length) pieces.push({ text: current.join(' '), item });
    current = [];
    item = false;
  };
  for (const raw of block.split('\n')) {
    const line = raw.trim();
    if (!line || /^#{1,6}\s/.test(line) || line.startsWith('|') || /^\[Figura:/.test(line) || /^-{3,}$/.test(line)) {
      flush();
      continue;
    }
    if (/^([-*+]|\d+\.)\s/.test(line)) {
      flush();
      item = true;
      current.push(line.replace(/^([-*+]|\d+\.)\s+/, ''));
      continue;
    }
    current.push(line);
  }
  flush();
  return pieces;
}

/** Gulpease index: 89 + (300 × sentences − 10 × letters) / words, on the prose with maths, code and labels removed. */
export function gulpease(text: string): number | null {
  const s = sentences(text).filter((x) => x.words > 0);
  const words = s.reduce((n, x) => n + x.words, 0);
  if (words === 0) return null;
  const letters = s.reduce((n, x) => n + x.letters, 0);
  return 89 + (300 * s.length - 10 * letters) / words;
}

/** Share of sentences longer than 40 words, a formula counting as one word. */
export function longSentenceShare(text: string): number | null {
  const s = sentences(text);
  if (!s.length) return null;
  return s.filter((x) => x.words + x.formulas > 40).length / s.length;
}

/** Amendment 5, bar 3: sentences of fewer words than this are left out of the sentence shape. */
const SHAPE_MIN_WORDS = 3;
/** A sentence with fewer words than this counts as short. */
export const SHORT_SENTENCE_WORDS = 10;

/** Counts of one text for the sentence shape; an arm sums them over its items (metricsByArm). */
export interface SentenceShape { sentences: number; words: number; short: number }

/**
 * The sentence shape of amendment 5 (bar 3), measured as the protocol's own figures were: maths removed from the
 * normalised text, sentences split after ".", "!" or "?" and white space (a heading or label runs into the next
 * sentence), words as white-space tokens, and only sentences of at least 3 words.
 * shortcut: this split is cruder than sentences() above (a list dash counts as a word), kept because the bar's range was
 * set from numbers measured this way; a bar measured with sentences() would need a range set again.
 */
export function sentenceShape(text: string): SentenceShape {
  const prose = stripCode(text).replace(DISPLAY, ' ').replace(INLINE, ' ');
  const counts = prose.split(/(?<=[.!?])\s+/).map((s) => s.split(/\s+/).filter(Boolean).length).filter((n) => n >= SHAPE_MIN_WORDS);
  return { sentences: counts.length, words: counts.reduce((a, n) => a + n, 0), short: counts.filter((n) => n < SHORT_SENTENCE_WORDS).length };
}

/**
 * Amendment 8, bar 7: the sentences under 10 words, split as sentenceShape splits them, and how many of them are the label
 * normalise() gives a box ("**Teorema** (legge di Hess)." or "**Esempio.**").
 */
export function boxLabelShorts(text: string): { short: number; labels: number } {
  const prose = stripCode(text).replace(DISPLAY, ' ').replace(INLINE, ' ');
  const short = prose.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter((x) => {
    const n = x.split(/\s+/).filter(Boolean).length;
    return n >= SHAPE_MIN_WORDS && n < SHORT_SENTENCE_WORDS;
  });
  return { short: short.length, labels: short.filter((x) => /^\*\*[^*]+\*\*(?:\s*\(.*\))?\.$|^\*\*[^*]+\.\*\*$/.test(x)).length };
}

/** Worked examples: paragraphs or headings outside code that start with "Esempio" (bold or not, numbered or not). */
export function countExamples(text: string): number {
  return stripCode(text).split('\n').filter((line) => /^(?:#{1,6}\s+)?(?:\*\*)?Esempio\b/i.test(line.trim())).length;
}

export interface TextMetrics {
  words: number;
  gulpease: number | null;
  longSentences: number | null;
  examples: number;
  shape: SentenceShape;
}

export function textMetrics(text: string): TextMetrics {
  return { words: countWords(text), gulpease: gulpease(text), longSentences: longSentenceShare(text), examples: countExamples(text), shape: sentenceShape(text) };
}
