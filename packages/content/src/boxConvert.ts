// Converting the bold-label statements of text written before boxes existed ("**Definizione 1.1** (palla). Siano …") into
// box blocks (":::definition{id="1.1" title="palla"}" … ":::"). Finding the labels, writing the boxes and undoing them are
// done here, in code. Where a statement ends is decided by the caller (see apps/service/src/pipeline/boxConvert.ts).
import { validateChapter, type BoxName } from '@politost/content-core';
import { boxIdKey, boxOpening, hasExampleSolution, lineRoles, splitBlockSpans, type BlockSpan } from './blocks.ts';
import { LABEL_BOX, STATEMENT_KINDS, statementNumberDeclarations, statementNumberMentions } from './compile.ts';
import { langOf } from './lint.ts';

export type TheoremKind = 'proposition' | 'corollary' | 'lemma';
/** What a statement becomes: the box and, for a theorem, its kind. */
export interface StatementBox { box: BoxName; kind?: TheoremKind }
type Lang = 'it' | 'en';

/** The word each box gets back when it is undone, so a converted text can be compared with the original. */
const CANON: Record<Lang, Record<string, string>> = {
  it: { definition: 'Definizione', theorem: 'Teorema', proposition: 'Proposizione', corollary: 'Corollario', lemma: 'Lemma', proof: 'Dimostrazione', example: 'Esempio', mistake: 'Errore tipico', remark: 'Osservazione' },
  en: { definition: 'Definition', theorem: 'Theorem', proposition: 'Proposition', corollary: 'Corollary', lemma: 'Lemma', proof: 'Proof', example: 'Example', mistake: 'Common mistake', remark: 'Remark' },
};
const PROOF_WORDS: Record<Lang, string[]> = { it: ['Dimostrazione', 'Dim'], en: ['Proof'] };
/** The words after "Dimostrazione" that mark a proof the exam asks for, and the title its box gets (prompts.ts proofMark). */
const EXAM_MARK: Record<Lang, { re: RegExp; title: string }> = {
  it: { re: /^[ \t]+richiesta[ \t]+all['’]esame/i, title: "richiesta all'esame" },
  en: { re: /^[ \t]+asked[ \t]+at[ \t]+the[ \t]+exam/i, title: 'asked at the exam' },
};
/** Labels that open a paragraph but are not one of the six statements: they stay bold, and a statement ends before them. */
const OTHER_LABELS: Record<Lang, { words: string[]; reason: string }[]> = {
  it: [
    { words: ['Esercizio'], reason: 'an exercise label, which has no box' },
    { words: ['Metodo', "Cosa chiede l'esame", "Che cosa chiede l'esame"], reason: 'not a statement label' },
    { words: ['Esempi svolti', 'Esempi', 'Errori tipici', 'Errori comuni', 'Osservazioni', 'Definizioni', 'Teoremi', 'Esercizi'], reason: 'a plural heading of a list' },
  ],
  en: [
    { words: ['Exercise'], reason: 'an exercise label, which has no box' },
    { words: ['Method', 'What the exam asks'], reason: 'not a statement label' },
    { words: ['Worked examples', 'Examples', 'Common mistakes', 'Remarks', 'Definitions', 'Theorems', 'Exercises'], reason: 'a plural heading of a list' },
  ],
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[ \\t]+').replace(/'/g, "['’]");
const byLength = (a: string, b: string) => b.length - a.length;

interface LabelTable {
  lang: Lang;
  /** Label word (lower case, single spaces) to box. */
  boxes: Map<string, StatementBox | 'proof'>;
  /** Other label word (lower case) to the reason it is skipped. */
  others: Map<string, string>;
  /** 1 = prefix (indent, list marker, quote), 2 = ** or *, 3 = word, 4 = number. */
  head: RegExp;
  /** A label written inside a line, with its full stop inside the bold: "… **Esempio.** …". */
  inline: RegExp;
}

const tables = new Map<Lang, LabelTable>();
function tableFor(language: string): LabelTable {
  const lang: Lang = langOf(language) ?? 'it';
  const cached = tables.get(lang);
  if (cached) return cached;
  const boxes = new Map<string, StatementBox | 'proof'>();
  for (const word of STATEMENT_KINDS[lang]) {
    const to = LABEL_BOX[word.toLowerCase()];
    if (!to) continue;
    boxes.set(word.toLowerCase(), to === 'proposition' || to === 'corollary' || to === 'lemma' ? { box: 'theorem', kind: to } : { box: to as BoxName });
  }
  for (const word of PROOF_WORDS[lang]) boxes.set(word.toLowerCase(), 'proof');
  const others = new Map<string, string>();
  for (const group of OTHER_LABELS[lang]) for (const word of group.words) others.set(word.toLowerCase().replace(/’/g, "'"), group.reason);
  const words = [...STATEMENT_KINDS[lang], ...PROOF_WORDS[lang], ...OTHER_LABELS[lang].flatMap((g) => g.words)].sort(byLength).map(esc).join('|');
  const table: LabelTable = {
    lang, boxes, others,
    head: new RegExp(`^(\\s*(?:(?:[-*+]|\\d+[.)])\\s+)?(?:>\\s*)?)(\\*\\*|\\*)(${words})(?![\\p{L}\\p{N}])(?:[ \\t]+(\\d+(?:\\.\\d+){0,2}))?`, 'iu'),
    inline: new RegExp(`(\\*\\*|\\*)(${words})(?:[ \\t]+\\d+(?:\\.\\d+){0,2})?(?:[ \\t]*\\([^()\\n]*\\))?\\.\\1`, 'giu'),
  };
  tables.set(lang, table);
  return table;
}

/** The text of a parenthesis that opens at `at`, with nested parentheses, and the offset after it; null when it does not close on the line. */
function parenthesis(line: string, at: number): { text: string; end: number } | null {
  let depth = 0;
  for (let i = at; i < line.length; i++) {
    if (line[i] === '(') depth++;
    else if (line[i] === ')' && --depth === 0) return { text: line.slice(at + 1, i), end: i + 1 };
  }
  return null;
}

/** A label at the start of a line, as read from its text. */
export interface ParsedLabel {
  /** What precedes the label: indent, list marker or quote mark. Empty for a label that opens a paragraph. */
  prefix: string;
  /** The label word as written ("Esempio svolto", "Dim"). */
  word: string;
  /** The statement it stands for; null for another label (Metodo, Esercizio, a plural heading). */
  to: StatementBox | null;
  /** Why another label is not converted. */
  otherReason?: string;
  number?: string;
  /** The parenthesis after the label, as written. */
  title?: string;
  /** A proof the exam asks for ("**Dimostrazione richiesta all'esame.**"). */
  examMark: boolean;
  /** "**Errore tipico:**" or "**Errore tipico 9.1**:": a colon after the label. */
  colon: boolean;
  /**
   * The text after the label goes on with the label's own sentence ("**Errore tipico** è applicare …"): no full stop, colon
   * or parenthesis after the label, and the text starts in lowercase. As a box it would start in the middle of a sentence.
   */
  subject: boolean;
  /** Offset in the line where the text after the label starts (after the spaces that follow it). */
  end: number;
}

/**
 * Reads a label at the start of a line in the forms the compiler numbers (compile.ts statementPatterns), bold or italic:
 * "**Teorema** (di Weierstrass). …", "**Definizione 1.1** (palla). …", "**Teorema (integrazione per sostituzione).** …",
 * "**Esempio svolto.** …", "*Dimostrazione.* …", "**Dimostrazione richiesta all'esame.**", "**Errore tipico 9.1**: …". Also
 * a label with a qualifier inside the marks, which becomes its title: "**Esempio svolto in ambiente acido.**",
 * "**Teorema di Rolle.**". Null when the line does not open with a label word in bold or italic followed by a number, a
 * parenthesis, a qualifier, a full stop, a colon or the closing mark.
 */
export function parseLabel(line: string, language: string): ParsedLabel | null {
  const t = tableFor(language);
  const m = t.head.exec(line);
  if (!m) return null;
  const [, prefix, mark, word, number] = m;
  const key = word.toLowerCase().replace(/[ \t]+/g, ' ').replace(/’/g, "'");
  const to = t.boxes.get(key);
  let i = m[0].length;
  let examMark = false;
  let title: string | undefined;
  let colon = false;
  if (to === 'proof' && number === undefined) {
    const exam = EXAM_MARK[t.lang].re.exec(line.slice(i));
    if (exam) { examMark = true; i += exam[0].length; }
  }
  // "Dim." is the short word: its full stop is part of it, and another full stop may follow ("**Dim.**", "*Dim.*").
  if (key === 'dim') {
    if (line[i] !== '.') return null;
    i++;
  }
  const skipSpaces = (k: number) => { while (line[k] === ' ' || line[k] === '\t') k++; return k; };
  const readTitle = () => {
    const k = skipSpaces(i);
    if (line[k] !== '(') return;
    const p = parenthesis(line, k);
    if (!p) return;
    title = p.text;
    i = p.end;
  };
  const readStop = () => {
    if (line[i] === '.') i++;
    else if (line[i] === ':') { colon = true; i++; }
  };
  let subject = false;
  if (line.startsWith(mark, i) && !(mark === '*' && line[i + 1] === '*')) {
    // Closed right after the word or number: "**Teorema** (di Weierstrass).", "**Esempio**.", "**Teorema**".
    i += mark.length;
    const bare = i;
    readTitle();
    readStop();
    subject = i === bare && /^[ \t]+\p{Ll}/u.test(line.slice(i));
  } else {
    // The title or the full stop inside the marks: "**Teorema (x).**", "**Esempio svolto.**", "**Teorema (x)**.", or a
    // qualifier that ends with the full stop: "**Osservazione chiave.**".
    const qualifier = new RegExp(`^[ \\t]+(\\p{Ll}[^*()\\n]*?)(?=\\.${mark.replace(/\*/g, '\\*')})`, 'u').exec(line.slice(i));
    if (qualifier && !examMark) { title = qualifier[1]; i += qualifier[0].length; }
    readTitle();
    const before = i;
    readStop();
    if (title === undefined && i === before && !examMark && key !== 'dim') return null;
    if (!line.startsWith(mark, i)) return null;
    i += mark.length;
    if (!colon) readStop();
  }
  if (i < line.length && line[i] !== ' ' && line[i] !== '\t') return null;
  const end = skipSpaces(i);
  const box = to === 'proof' ? { box: 'proof' as const } : to ?? null;
  const otherReason = box ? undefined : t.others.get(key);
  if (examMark) title = EXAM_MARK[t.lang].title;
  return { prefix, word, to: box, ...(otherReason ? { otherReason } : {}), ...(number ? { number } : {}), ...(title !== undefined && title.trim() ? { title: title.trim() } : {}), examMark, colon, subject, end };
}

/** A title as a box attribute value: no double quote (content-core's grammar), so quotes become « and ». */
export function titleValue(title: string): string {
  let open = true;
  return title.replace(/"/g, () => { const q = open ? '«' : '»'; open = !open; return q; }).replace(/\s+/g, ' ');
}

/** A statement found in a section, from its label to the furthest block it can reach. */
export interface FoundStatement {
  to: StatementBox;
  word: string;
  number?: string;
  title?: string;
  examMark: boolean;
  /** Index of the label's block in `blocks`. */
  block: number;
  /** Line of the label. */
  line: number;
  /** The first block the statement can end at: the next one when the label stands alone in its block. */
  minEnd: number;
  /** The last block the statement can include: the one before the next label, heading, figure or other ::: block, or the last one. */
  limit: number;
  /** What sits after `limit`: "a heading", "the next label", "a figure", "the end of the section". */
  limitReason: string;
  /**
   * A line "**Dimostrazione richiesta all'esame.**" alone before this proof (or before the theorem it proves): the proof
   * takes it as its title, and the lines from `line` up to `until` (its blank lines included) go.
   */
  mark?: { line: number; until: number };
}

/** A label the conversion leaves as it is, and why. */
export interface SkippedLabel {
  line: number;
  /** The start of the line, for the report. */
  text: string;
  reason: string;
}

export interface FoundStatements {
  blocks: BlockSpan[];
  statements: FoundStatement[];
  skipped: SkippedLabel[];
}

const snippet = (line: string) => (line.length > 70 ? `${line.slice(0, 70)}…` : line).trim();

/**
 * The statements of a section that can become boxes, and every other label with the reason it stays. A statement opens a
 * paragraph with the label of a definition, theorem (proposition, corollary, lemma), proof, example, typical mistake or
 * remark. A label in a list item, a quote, a table or the middle of a paragraph stays, and so does a label inside a box or
 * another ::: block, and a label with no text after it before the next block that ends it.
 */
export function findStatements(markdown: string, language: string): FoundStatements {
  const t = tableFor(language);
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const roles = lineRoles(lines);
  const blocks = splitBlockSpans(markdown);
  const statements: FoundStatement[] = [];
  const skipped: SkippedLabel[] = [];
  const skip = (line: number, reason: string) => skipped.push({ line, text: snippet(lines[line]), reason });
  /** Lines inside a box that is already written. */
  const inBox = new Set<number>();
  let open = -1;
  roles.forEach((r, i) => {
    if (r === 'box-open') open = i;
    else if (r === 'box-close') open = -1;
    else if (open >= 0) inBox.add(i);
  });

  const stopper = (b: BlockSpan) => stopReason(b, lines, language);

  for (const [bi, b] of blocks.entries()) {
    if (b.kind === 'heading' || b.kind === 'formula' || b.kind === 'image' || b.kind === 'math') continue;
    const table = b.text.trimStart().startsWith('|');
    for (let i = b.start; i <= b.end; i++) {
      const line = lines[i];
      if (roles[i] !== 'prose' && roles[i] !== 'block') continue;
      const label = parseLabel(line, language);
      const first = i === b.start;
      if (label) {
        if (roles[i] === 'block') skip(i, 'inside a ::: block');
        else if (inBox.has(i)) skip(i, 'already inside a box');
        else if (label.prefix.includes('>')) skip(i, 'in a quote');
        else if (label.prefix.trim()) skip(i, 'in a list item');
        else if (label.prefix) skip(i, 'indented');
        else if (!first) skip(i, 'in the middle of a paragraph');
        else if (!label.to) skip(i, label.otherReason ?? 'not a statement label');
        else if (label.subject) skip(i, 'the label is part of its sentence, so the box would start in the middle of it');
        else if (label.title && statementNumberMentions([label.title], language).length) skip(i, 'its title cites a statement by number, which the compiler does not renumber in a box title');
        else {
          let limit = bi;
          let limitReason = 'the end of the section';
          for (let j = bi + 1; j < blocks.length; j++) {
            const stop = stopper(blocks[j]);
            if (stop) { limitReason = stop; break; }
            limit = j;
          }
          const alone = !line.slice(label.end).trim() && b.end === i;
          // A label alone on its line can end no earlier than the first block of text after it; a figure is not text.
          let minEnd = alone ? bi + 1 : bi;
          while (minEnd <= limit && blocks[minEnd].kind === 'image') minEnd++;
          statements.push({ to: label.to, word: label.word, ...(label.number ? { number: label.number } : {}), ...(label.title !== undefined ? { title: label.title } : {}), examMark: label.examMark, block: bi, line: i, minEnd, limit, limitReason });
        }
      }
      // Labels written inside the line ("… **Esempio.** …"), past a label already read at its start.
      const from = label ? label.end : 0;
      for (const m of line.slice(from).matchAll(t.inline)) {
        if (from + m.index === 0 && label) continue;
        if (roles[i] === 'block') skip(i, 'inside a ::: block');
        else skip(i, table ? 'in a table' : inBox.has(i) ? 'already inside a box' : 'in the middle of a paragraph');
      }
    }
  }
  // A label alone with no text after it before the block that ends it would be an empty box. An exam mark in that place
  // ("**Dimostrazione richiesta all'esame.**" and then "*Dimostrazione.*", or the theorem and then its proof) belongs to
  // the proof that follows.
  const kept: FoundStatement[] = [];
  for (const [k, s] of statements.entries()) {
    if (s.minEnd <= s.limit) { kept.push(s); continue; }
    const next = statements[k + 1];
    const after = statements[k + 2];
    // The proof must have text of its own: a mark moved onto a proof that is then skipped would vanish from the report.
    const bare = (p: FoundStatement | undefined) => p && p.to.box === 'proof' && p.title === undefined && !p.examMark && !p.mark && p.minEnd <= p.limit;
    const proof = s.examMark && next?.block === s.block + 1
      ? bare(next) ? next : next.to.box === 'theorem' && bare(after) && after!.block === next.limit + 1 ? after : undefined
      : undefined;
    if (proof) {
      proof.examMark = true;
      proof.title = EXAM_MARK[t.lang].title;
      proof.mark = { line: s.line, until: blocks[s.block + 1].start };
    } else skip(s.line, s.examMark ? 'an exam mark with no proof right after it' : `no text after the label before ${s.limitReason}`);
  }
  return { blocks, statements: kept, skipped };
}

/** An end-of-proof sign at the end of a block: ∎, □, ■, or $\square$, $\blacksquare$, $\Box$, $\qed$, also inside display math. */
const PROOF_END = /(?:∎|□|■|\\(?:square|blacksquare|Box|qed)\b)[\s.]*(?:\$\$?)?[\s.]*$/;

/**
 * The end code can decide without a model, or null: a statement with one allowed end (see allowedEnd), and a proof that
 * closes with an end-of-proof sign (the first allowed end that ends with one).
 */
export function codeEnd(found: FoundStatements, s: FoundStatement): number | null {
  const ends = Array.from({ length: s.limit - s.minEnd + 1 }, (_, k) => s.minEnd + k).filter((j) => allowedEnd(found, s, j));
  if (ends.length <= 1) return ends[0] ?? settleEnd(found, s, s.minEnd);
  if (s.to.box === 'proof') return ends.find((j) => PROOF_END.test(found.blocks[j].text.trimEnd())) ?? null;
  return null;
}

/**
 * A block a statement cannot reach into, and how the report names it: a heading, a box, another ::: block, a table, code or
 * the next label. A figure is not one: a statement can go on after its figure, and the figure is then written after the box
 * (see writeBoxes), because the builder's figure tools address a figure as a block of its own.
 */
export function stopReason(b: BlockSpan, lines: string[], language: string): string | null {
  if (b.kind === 'heading') return 'a heading';
  if (b.kind === 'box') return 'a box';
  if (b.kind === 'other') return 'a ::: block';
  if (b.text.trimStart().startsWith('|')) return 'a table';
  if (/^\s*(`{3,}|~{3,})/.test(b.text)) return 'a code block';
  if (tableFor(language).head.test(lines[b.start]) && parseLabel(lines[b.start], language)) return 'the next label';
  return null;
}

const isFigure = (b: BlockSpan | undefined) => b?.kind === 'image';
const isDisplay = (b: BlockSpan) => b.kind === 'math' || b.kind === 'formula';
/** A block of text whose last line ends with a colon that announces what follows. The closing ::: of a formula is not one. */
const endsWithColon = (b: BlockSpan) => !isDisplay(b) && /:\s*$/.test(b.text.split('\n').filter((l) => l.trim() && !/^\s*:::/.test(l)).at(-1) ?? '');
/** A block that goes on with the sentence of the block before it: it starts with a lowercase letter ("e le coordinate …", "dove …"). */
const continuesSentence = (b: BlockSpan) => /^\p{Ll}/u.test(b.text.trimStart());

/**
 * Whether block `j` can be the last block of the statement: inside its reach, not a figure, and not in the middle of a
 * sentence. A sentence runs across a display formula or a formula block, so the end cannot fall before a block of text that
 * starts in lowercase, after a block that ends with a colon, between a sentence with no full stop and its formula, or
 * between a formula and the lowercase text that goes on after it. Figures are skipped.
 */
export function allowedEnd(found: FoundStatements, s: FoundStatement, j: number): boolean {
  if (j < s.minEnd || j > s.limit || isFigure(found.blocks[j])) return false;
  const next = (from: number, skip: (b: BlockSpan) => boolean) => { let k = from; while (k <= s.limit && skip(found.blocks[k])) k++; return k <= s.limit ? found.blocks[k] : undefined; };
  const after = next(j + 1, isFigure);
  if (!after) return true;
  const here = found.blocks[j];
  if (continuesSentence(after) || endsWithColon(here)) return false;
  if (isDisplay(after)) {
    // "Il punto ha velocità" and then its formula: a sentence without its full stop goes on into the formula.
    if (!isDisplay(here) && !/[.!?][»”"')\]]*\s*$/.test(here.text.trimEnd())) return false;
    // The formula and then "e le coordinate …": the sentence goes on after the formula.
    const text = next(found.blocks.indexOf(after) + 1, (b) => isFigure(b) || isDisplay(b));
    if (text && continuesSentence(text)) return false;
  }
  return true;
}

/** The first allowed end at or after `j`, or the last one before it when there is none after (see allowedEnd). */
export function settleEnd(found: FoundStatements, s: FoundStatement, j: number): number {
  for (let k = Math.max(j, s.minEnd); k <= s.limit; k++) if (allowedEnd(found, s, k)) return k;
  for (let k = Math.min(j, s.limit); k >= s.minEnd; k--) if (allowedEnd(found, s, k)) return k;
  return s.minEnd;
}

/**
 * What the model reads to decide where a statement ends: the label in its normal form (`**Word number** (title).`, as
 * unwriteBoxes gives it back) with the text after it, then each block up to the statement's reach, figures left out, and
 * the block after the reach for context (a following statement in normal form, whether label or box). `map` gives, for each
 * block shown, its index in `found.blocks`. A box undone with unwriteBoxes gives the same blocks as its label had before
 * conversion, wherever its figures went and whether the statements after it were converted, so a decision cached for the
 * label holds for the box.
 */
export function statementWindow(markdown: string, language: string, found: FoundStatements, s: FoundStatement): { blocks: string[]; map: number[]; after?: string; reason: string } {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const block = found.blocks[s.block];
  const label = parseLabel(lines[s.line], language);
  const head = [canonicalLabel(s.to, s.to.box === 'proof' ? undefined : s.number, s.title, language), bodyStart(lines[s.line].slice(label?.end ?? 0), !!label?.colon)].filter((x) => x.trim());
  const restOfBlock = lines.slice(s.line + 1, block.end + 1);
  const blocks: string[] = [];
  const map: number[] = [];
  if (s.minEnd > s.block) {
    blocks.push([...head, found.blocks[s.minEnd].text].join('\n'));
    map.push(s.minEnd);
  } else {
    blocks.push([...head, ...restOfBlock].join('\n'));
    map.push(s.block);
  }
  for (let j = map[0] + 1; j <= s.limit; j++) {
    if (isFigure(found.blocks[j])) continue;
    blocks.push(found.blocks[j].text);
    map.push(j);
  }
  const next = found.blocks[s.limit + 1];
  if (!next) return { blocks, map, reason: s.limitReason };
  // The next statement is shown the same whether it is still a label or already a box: its label in normal form and its
  // first block of text.
  const box = next.kind === 'box';
  const text = box ? unwriteBoxes(next.text, language).split(/\n\s*\n/)[0] : next.text;
  const first = parseLabel(text.split('\n')[0], language);
  if (!box && !first?.to) return { blocks, map, after: text, reason: s.limitReason };
  const rest = text.split('\n');
  const normal = first?.to ? [canonicalLabel(first.to, first.to.box === 'proof' ? undefined : first.number, first.title, language), bodyStart(rest[0].slice(first.end), first.colon), ...rest.slice(1)].filter((x) => x.trim()).join('\n') : text;
  return { blocks, map, after: normal, reason: 'the next statement' };
}

/** A statement and the last block it takes. */
export interface StatementEnd {
  statement: FoundStatement;
  /** The opening line to write instead of boxOpeningFor: the line a box had before it was undone to be decided again. */
  opening?: string;
  /** Index in `blocks`, from `statement.block` to `statement.limit`. */
  end: number;
}

/**
 * Clears the old number of each statement that no text of the chapter refers to, so it does not become a source id: two
 * boxes of one kind with the same id are an error (a "Proposizione 8.1" and a "Teorema 8.1" are both :::theorem), and
 * the compiler numbers the boxes anyway. A number that a reference uses ("per il Teorema 8.1") stays, so the reference
 * follows its statement. `chapterTexts` are the texts of the whole chapter, the section's own included.
 */
export function dropUnusedNumbers(statements: FoundStatement[], chapterTexts: string[], language: string): void {
  const mentions = new Map<string, number>();
  for (const k of statementNumberMentions(chapterTexts, language)) mentions.set(k, (mentions.get(k) ?? 0) + 1);
  const key = (s: FoundStatement) => `${s.to.kind ?? s.to.box}|${s.number}`;
  // Every label of the chapter the compiler reads as one, with a number, is one mention of it; any other mention is a reference.
  const labels = new Map<string, number>();
  for (const k of statementNumberDeclarations(chapterTexts, language)) labels.set(k, (labels.get(k) ?? 0) + 1);
  for (const s of statements) if (s.number && (mentions.get(key(s)) ?? 0) <= (labels.get(key(s)) ?? 0)) delete s.number;
}

/**
 * The statements whose box would repeat the id of an earlier box of the same kind in the section, or of a box it already has:
 * they stay bold labels, and the rest of the section is converted. Call after dropUnusedNumbers. Kinds are told apart as
 * the compiler tells references apart: a "Proposizione 8.1" and a "Teorema 8.1" both become :::theorem with id 8.1, and
 * each reference follows its own box.
 */
export function splitRepeatedIds(found: FoundStatements, lines: string[], taken: string[] = []): FoundStatement[] {
  // The boxes the section already has count too, and so do the ids in `taken` (`kind|number`): boxes undone to be decided again.
  const seen = new Set<string>([...taken, ...lines.flatMap((l) => boxIdKey(l) ?? [])]);
  const kept: FoundStatement[] = [];
  for (const s of found.statements) {
    const id = s.number && s.to.box !== 'proof' ? `${s.to.kind ?? s.to.box}|${s.number}` : null;
    if (id && seen.has(id)) {
      found.skipped.push({ line: s.line, text: snippet(lines[s.line]), reason: `its number ${s.number} would repeat the id of another ${s.to.kind ?? s.to.box} of the section, and a reference uses it` });
      continue;
    }
    if (id) seen.add(id);
    kept.push(s);
  }
  return kept;
}

/** The opening line of a statement's box. The old number becomes the source id, which the compiler replaces and which references follow. */
export function boxOpeningFor(s: Pick<FoundStatement, 'to' | 'number' | 'title'>): string {
  const attrs: string[] = [];
  if (s.number && s.to.box !== 'proof') attrs.push(`id="${s.number}"`);
  if (s.to.kind) attrs.push(`kind="${s.to.kind}"`);
  if (s.title) attrs.push(`title="${titleValue(s.title)}"`);
  return `:::${s.to.box}${attrs.length ? `{${attrs.join(' ')}}` : ''}`;
}

/**
 * Writes the boxes: the label line loses its label (word, number, title and full stop) and gets the opening line above it,
 * a label alone on its line is replaced by the opening line together with the blank lines after it, and a ":::" line
 * follows the last line of the statement's last block. Everything else stays byte for byte. Ends must not overlap.
 */
export function writeBoxes(markdown: string, language: string, found: FoundStatements, ends: StatementEnd[]): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const before = new Map<number, string[]>();
  const after = new Map<number, string>();
  const replace = new Map<number, string | null>();
  const sorted = [...ends].sort((a, b) => a.statement.block - b.statement.block);
  sorted.forEach((e, k) => {
    const s = e.statement;
    if (e.end < s.minEnd || e.end > s.limit) throw new Error(`The end of the statement at line ${s.line + 1} is outside its blocks.`);
    if (k > 0 && sorted[k - 1].end >= s.block) throw new Error(`Two statements overlap at line ${s.line + 1}.`);
    if (isFigure(found.blocks[e.end])) throw new Error(`The statement at line ${s.line + 1} cannot end with a figure.`);
    const label = parseLabel(lines[s.line], language);
    if (!label?.to) throw new Error(`Line ${s.line + 1} has no statement label.`);
    const rest = bodyStart(lines[s.line].slice(label.end), label.colon);
    const block = found.blocks[s.block];
    const opening = e.opening ?? boxOpeningFor(s);
    if (rest.trim()) {
      replace.set(s.line, rest);
      before.set(s.line, [opening]);
    } else {
      // The label alone: its line goes, with the blank lines up to the text after it.
      replace.set(s.line, opening);
      const next = s.line === block.end ? found.blocks[s.block + 1]?.start ?? lines.length : s.line + 1;
      for (let k = s.line + 1; k < next; k++) replace.set(k, null);
    }
    // A figure inside the statement is written right after the box, with the blank lines that followed it.
    const figures = found.blocks.slice(s.block + 1, e.end).filter(isFigure);
    for (const f of figures) {
      const next = found.blocks[found.blocks.indexOf(f) + 1].start;
      for (let k = f.start; k < next; k++) replace.set(k, null);
    }
    after.set(found.blocks[e.end].end, [':::', ...figures.flatMap((f) => ['', f.text])].join('\n'));
    if (s.mark) for (let k = s.mark.line; k < s.mark.until; k++) replace.set(k, null);
  });
  const out: string[] = [];
  lines.forEach((line, i) => {
    out.push(...(before.get(i) ?? []));
    const r = replace.has(i) ? replace.get(i) : line;
    if (r !== null && r !== undefined) out.push(r);
    const close = after.get(i);
    if (close) out.push(close);
  });
  return out.join('\n');
}

/**
 * Lowercase words that are units, symbols or function names rather than the first word of a sentence. A capital would change
 * them (`kg` is not `Kg`, `sin` is not `Sin`). Words with a capital inside (`pH`, `kPa`, `mL`) never qualify anyway.
 * shortcut: a fixed list, so a rare lowercase unit not in it gets a capital; extend the list when one shows up.
 */
const NOT_A_WORD = new Set([
  'g', 'kg', 'mg', 'µg', 'm', 'km', 'cm', 'mm', 'µm', 'nm', 's', 'ms', 'µs', 'ns', 'min', 'h', 'l', 'ml', 'dl', 'cl', 'mol', 'mmol',
  'rad', 'sr', 'cd', 'lm', 'lx', 'eq', 'cal', 'kcal', 'atm', 'bar', 'mbar', 'ppm', 'ppb',
  'sin', 'cos', 'tan', 'cot', 'sen', 'tg', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'exp', 'ln', 'log', 'lim', 'max', 'sup', 'inf', 'det', 'dim', 'ker', 'mod',
]);

/**
 * The text after a label, as the first line of the box body. After a colon ("**Errore tipico:** confondere …") it went on in
 * lowercase, which reads wrong as the start of a box, so an ordinary first word gets a capital: an elided article or
 * preposition ("l’integrale"), or letters only, all lowercase, and not a unit, symbol or function name. A single letter qualifies only as a vowel, because "x" or "n" is a symbol and
 * "e", "è", "a" are words. labelNormalForm and statementWindow do the same, so undoing the box still gives the label normal
 * form back.
 */
export function bodyStart(rest: string, colon: boolean): string {
  if (!colon) return rest;
  // An elided article or preposition ("l’integrale", "dell'area", "un'idea") is a word, whatever the letters before the apostrophe.
  if (/^\p{Ll}+['’]\p{L}/u.test(rest)) return rest[0].toLocaleUpperCase() + rest.slice(1);
  const word = /^\p{Ll}+(?![\p{L}\p{N}_$\\^{])/u.exec(rest)?.[0];
  if (!word || NOT_A_WORD.has(word) || (word.length === 1 && !/[aeiouàèéìòù]/.test(word))) return rest;
  return word[0].toLocaleUpperCase() + rest.slice(1);
}

/** The label a box is undone to: `**Word id** (title).` alone on its line. */
export function canonicalLabel(to: StatementBox, number: string | undefined, title: string | undefined, language: string): string {
  const lang = tableFor(language).lang;
  const word = CANON[lang][to.kind ?? to.box];
  return `**${word}${number ? ` ${number}` : ''}**${title ? ` (${titleValue(title)})` : ''}.`;
}

/**
 * The text with every box written back as a bold label: the opening line becomes `**Word id** (title).` on its own line, the
 * closing ":::" goes, and the body stays as it is. The inverse of writeBoxes up to the label normal form (labelNormalForm).
 */
export function unwriteBoxes(markdown: string, language: string, only?: Set<number>): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const roles = lineRoles(lines);
  const out: string[] = [];
  let open = -1;
  lines.forEach((line, i) => {
    if (roles[i] === 'box-open') open = i;
    const undo = !only || only.has(open);
    if (roles[i] === 'box-close') {
      open = -1;
      if (!undo) out.push(line);
      return;
    }
    if (roles[i] !== 'box-open' || !undo) { out.push(line); return; }
    const b = boxOpening(line);
    const attr = (k: string) => b?.attrs.find(([key]) => key === k)?.[1];
    const kind = attr('kind');
    const to: StatementBox = b ? { box: b.name, ...(b.name === 'theorem' && (kind === 'proposition' || kind === 'corollary' || kind === 'lemma') ? { kind } : {}) } : { box: 'remark' };
    out.push(canonicalLabel(to, b?.name === 'proof' ? undefined : attr('id'), attr('title'), language));
  });
  return out.join('\n');
}

/** Why a box written before this version is decided again: a figure cut it, or it ends in the middle of a sentence. */
export type RedecideReason = 'figure' | 'sentence';

/**
 * The boxes of a text whose end the current rules would decide again, by the line of their opening. A box is cut by a figure
 * when figures follow it and then text that is not the next label, heading or box: its statement may go on after the
 * figure. Otherwise it ends in the middle of a sentence when the next block starts in lowercase, or its last line ends with a
 * colon. Either can only grow: see the service's planConversion.
 */
export function boxesToRedecide(markdown: string, language: string): Map<number, RedecideReason> {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks = splitBlockSpans(markdown);
  const out = new Map<number, RedecideReason>();
  blocks.forEach((b, i) => {
    // An example that ends with its :::solution was written as a box, with its end in place: there is nothing to decide.
    if (b.kind !== 'box' || hasExampleSolution(b.text)) return;
    let k = i + 1;
    while (isFigure(blocks[k])) k++;
    const next = blocks[k];
    if (!next || stopReason(next, lines, language)) return;
    // The last line of text: the closing ::: of a formula block inside the box is not a colon.
    const body = b.text.split('\n').slice(1, -1).filter((l) => l.trim() && !/^\s*:::/.test(l) && !/^\s*\$\$\s*$/.test(l));
    // A figure in between makes it a question for the model even when the text goes on in lowercase: code would only finish
    // the sentence, and the box, still followed by its figure and text, would be asked about on the next run.
    if (k > i + 1) out.set(b.start, 'figure');
    else if (continuesSentence(next) || /:\s*$/.test(body.at(-1) ?? '')) out.set(b.start, 'sentence');
  });
  return out;
}

/**
 * The normal form of the label lines of a text, which unwriteBoxes gives back after writeBoxes: each statement's label
 * becomes `**Word number** (title).` alone on its line (the canonical word of its box, "Esempio" for "Esempio svolto",
 * "Dimostrazione" with the title "richiesta all'esame" for the exam's proof, quotes in the title as « », the number only
 * when the statement still has one after dropUnusedNumbers, a separate exam-mark line removed), the text after the
 * label moves to the next line, and blank lines between a label alone on its line and the text after it go.
 */
export function labelNormalForm(markdown: string, language: string, statements: FoundStatement[]): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const at = new Map(statements.map((s) => [s.line, s]));
  const marks = new Set(statements.flatMap((s) => (s.mark ? Array.from({ length: s.mark.until - s.mark.line }, (_, k) => s.mark!.line + k) : [])));
  const out: string[] = [];
  let dropBlank = false;
  lines.forEach((line, i) => {
    if (marks.has(i)) return;
    if (dropBlank && !line.trim()) return;
    dropBlank = false;
    const s = at.get(i);
    const label = s && parseLabel(line, language);
    if (!s || !label) { out.push(line); return; }
    out.push(canonicalLabel(s.to, s.to.box === 'proof' ? undefined : s.number, s.title, language));
    const rest = bodyStart(line.slice(label.end), label.colon);
    if (rest.trim()) out.push(rest);
    else dropBlank = true;
  });
  return out.join('\n');
}

/**
 * What content-core's chapter validation says about a compiled chapter: its errors and warnings without their line numbers,
 * which move when boxes add lines, so two versions of a chapter can be compared.
 */
export function chapterProblems(compiled: string, chapterNumber: number): string[] {
  const r = validateChapter(compiled, chapterNumber);
  return [...r.errors, ...r.warnings].map((m) => m.replace(/Riga \d+(?::\d+)?:?\s*/g, '').replace(/alla riga \d+/g, 'alla riga'));
}
