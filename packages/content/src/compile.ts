import './nodeDom.ts';
import { captionToPlain, latexToPlain } from './plaintext.ts';
import { isValidAssetPath, validateBundle, withChapterFrontmatter } from '@politost/content-core';
import type { Question } from '@smartbuilder/domain';
import type { BookInput, ChapterInput, CompiledBook, LintFinding } from './types.ts';
import { FORMULA_IN_LINK, formulaKeysIn, lintCompiled, lintQuestionText, lintSection, langOf, UNRESOLVED_MESSAGE, unresolvedFormulaRefLines } from './lint.ts';
import { boxOpening, hasBox, hasExampleSolution, lineRoles, type LineRole } from './blocks.ts';
import { lintGraph, lintKey } from './graphLint.ts';
import { dropUnclosedDisplay, maskMath, parseAttrs, scan, type FormulaBlock } from './scan.ts';

// ---------------------------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------------------------

const SECTION_LABELS = {
  it: { smartbook: 'Capitoli', formulario: 'Formulario', esercizi: 'Esercizi', esami: "Prove d'esame", ide: 'Laboratorio', grafici: 'Grafici & Calcoli', risposte: 'Soluzioni' },
  en: { smartbook: 'Chapters', formulario: 'Formulas', esercizi: 'Exercises', esami: 'Exams', ide: 'Lab', grafici: 'Graphs & Calculators', risposte: 'Solutions' },
} as const;

function labelsFor(language: string) {
  return SECTION_LABELS[langOf(language) ?? 'en'];
}

function introTitle(language: string): string {
  return langOf(language) === 'it' ? 'Introduzione' : 'Introduction';
}

const GENERATED_EXAM_PREFIX = { it: "**Esercizio in stile d'esame**", en: '**Exam-style exercise**' } as const;

// ---------------------------------------------------------------------------------------------
// Findings helper
// ---------------------------------------------------------------------------------------------

function finding(rule: string, severity: LintFinding['severity'], file: string, message: string, line?: number, quote?: string): LintFinding {
  const f: LintFinding = { rule, severity, message, file };
  if (line !== undefined) f.line = line;
  if (quote !== undefined) f.quote = quote.trim().replace(/\s+/g, ' ').slice(0, 200);
  return f;
}

// ---------------------------------------------------------------------------------------------
// Formula blocks
// ---------------------------------------------------------------------------------------------

interface ParsedFormula {
  key: string | undefined;
  label: string;
  /** The $$ ... $$ text as written. */
  body: string;
}

/** A block the compiler can emit, or null (malformed: it is dropped and the lint reports it). */
function parseFormulaBlock(fb: FormulaBlock): ParsedFormula | null {
  if (fb.openProblem || !fb.closed) return null;
  const label = (fb.attrs.label ?? '').trim();
  if (!label) return null;
  const body = fb.body.join('\n');
  const m = /\$\$([\s\S]*?)\$\$/.exec(body);
  if (!m || !m[1].trim()) return null;
  return { key: fb.attrs.key, label: label.replace(/[}"]/g, ''), body: m[0].trim() };
}

// ---------------------------------------------------------------------------------------------
// Numbering
// ---------------------------------------------------------------------------------------------

interface Unit {
  /** Section id (or chapter id for the introduction). */
  id: string;
  title: string;
  markdown: string;
  paragraph: number;
  /** Numbers assigned to the emitted formula blocks, in order. */
  formulaIds: string[];
  isIntro: boolean;
}

interface Numbering {
  units: Unit[];
}

function numberChapter(
  chapter: ChapterInput,
  number: number,
  language: string,
  formulaNumbers: Record<string, string>,
  sectionNumbers: Record<string, { chapter: number; paragraph: number }>,
  findings: LintFinding[],
): Numbering {
  const units: Unit[] = [];
  let paragraph = 0;
  let m = 0;
  const intro = chapter.intro ?? '';

  const make = (id: string, title: string, markdown: string, isIntro: boolean) => {
    paragraph++;
    const unit: Unit = { id, title: title.replace(/\s+/g, ' ').trim(), markdown, paragraph, formulaIds: [], isIntro };
    if (!unit.title) {
      findings.push(finding('book-structure', 'blocker', id, 'Section has no title.'));
      unit.title = isIntro ? introTitle(language) : `Sezione ${paragraph}`;
    }
    for (const fb of scan(dropUnclosedDisplay(markdown)).formulas) {
      const parsed = parseFormulaBlock(fb);
      if (!parsed) continue;
      m++;
      const fid = `${number}.${m}`;
      unit.formulaIds.push(fid);
      if (parsed.key !== undefined) {
        if (parsed.key in formulaNumbers) {
          findings.push(finding('formula-malformed', 'blocker', id, `Duplicate formula key "${parsed.key}" (already ${formulaNumbers[parsed.key]}).`, fb.line, `:::formula{${fb.attrText}}`));
        } else formulaNumbers[parsed.key] = fid;
      }
    }
    if (id in sectionNumbers && !isIntro) {
      findings.push(finding('book-structure', 'blocker', id, `Section id "${id}" is used more than once.`));
    }
    sectionNumbers[id] = { chapter: number, paragraph };
    units.push(unit);
  };

  if (intro.trim()) make(chapter.id, introTitle(language), intro, true);
  for (const s of chapter.sections) make(s.id, s.title, s.markdown, false);
  return { units };
}

// ---------------------------------------------------------------------------------------------
// Statement numbering
// ---------------------------------------------------------------------------------------------

export const STATEMENT_KINDS = {
  it: ['Esempio svolto', 'Errore tipico', 'Definizione', 'Teorema', 'Proposizione', 'Lemma', 'Corollario', 'Osservazione', 'Esempio', 'Esercizio'],
  en: ['Worked example', 'Common mistake', 'Definition', 'Theorem', 'Proposition', 'Lemma', 'Corollary', 'Remark', 'Example', 'Exercise'],
};
/** Kinds that count together with another one. */
const SHARED_COUNTER: Record<string, string> = { 'esempio svolto': 'esempio', 'worked example': 'example' };
const counterOf = (kind: string) => { const k = kind.toLowerCase().replace(/\s+/g, ' '); return SHARED_COUNTER[k] ?? k; };

/** The box each label stands for (content format 1.3). "Esercizio" has none and keeps its own counter. */
export const LABEL_BOX: Record<string, string> = {
  definizione: 'definition', definition: 'definition',
  teorema: 'theorem', theorem: 'theorem',
  proposizione: 'proposition', proposition: 'proposition',
  lemma: 'lemma',
  corollario: 'corollary', corollary: 'corollary',
  osservazione: 'remark', remark: 'remark',
  esempio: 'example', 'esempio svolto': 'example', example: 'example', 'worked example': 'example',
  'errore tipico': 'mistake', 'common mistake': 'mistake',
};
/** In box form proposition, corollary and lemma are theorems with a `kind`, and they share the theorems' numbering. */
const THEOREM_FAMILY = new Set(['theorem', 'proposition', 'corollary', 'lemma']);
const THEOREM_KIND = new Set(['proposition', 'corollary', 'lemma']);

function statementPatterns(language: string) {
  const lang = langOf(language);
  const kinds = (lang ? STATEMENT_KINDS[lang] : [...STATEMENT_KINDS.it, ...STATEMENT_KINDS.en]).map((k) => k.replace(/ /g, '[ \\t]+')).sort((a, b) => b.length - a.length).join('|');
  return {
    // 1 = what precedes (indent, list marker, quote), 2 = ** or *, 3 = kind, 4 = old number. Then "." and the closing mark, or " (name)".
    label: new RegExp(`^(\\s*(?:(?:[-*+]|\\d+[.)])\\s+)?(?:>\\s*)?)(\\*\\*|\\*)(${kinds})(?:[ \\t]+(\\d+(?:\\.\\d+){0,2}))?(?=\\.?(?:\\2|\\s*\\())`, 'i'),
    // 1 = kind, 2 = number.
    ref: new RegExp(`(?<![\\p{L}\\p{N}])(${kinds})\\s+(\\d+\\.\\d+(?:\\.\\d+)?)(?!\\d|\\.\\d)`, 'giu'),
  };
}

/**
 * Numbers the statements of a chapter's texts (introduction first, then sections) per kind: "**Teorema 8.1** (name)." becomes
 * "**Teorema 4.2** (name)." in chapter 4, and a box opening such as `:::theorem{title="name"}` gets its number as `id`
 * (`:::theorem{id="4.2" title="name"}`; an id written in the source is replaced, and a proof has none). Boxes and bold labels
 * count together. In a chapter that has a box, theorems, propositions, corollaries and lemmas share one numbering, as boxes
 * require; a chapter without boxes numbers each label on its own, as before boxes existed.
 * References to an old number ("Teorema 8.1", "teorema 8.1") follow their statement: the one of the same text wins, else the
 * nearest earlier text, else the first later one; an old number that no statement carries stays as written, and so does any
 * reference when the statement had no number in the source. Code, other ::: blocks and math are left alone.
 */
export function numberStatements(texts: string[], chapter: number, language: string): string[] {
  const { label, ref } = statementPatterns(language);
  const lines = texts.map((t) => t.split('\n'));
  const roles = lines.map((l) => lineRoles(l));
  const boxed = roles.some((r) => r.includes('box-open'));
  /** The statement kind references and old numbers are matched by. */
  const kindOf = (labelText: string) => (boxed ? LABEL_BOX[labelText.toLowerCase().replace(/\s+/g, ' ')] ?? counterOf(labelText) : counterOf(labelText));
  const counterKey = (kind: string) => (boxed && THEOREM_FAMILY.has(kind) ? 'theorem' : kind);
  const masked: string[][] = [];
  const labelEnd = new Map<string, number>();
  const edits: { line: number; start: number; end: number; text: string }[][] = texts.map(() => []);
  const renamed = new Map<string, { unit: number; to: string }[]>();
  const counters = new Map<string, number>();
  const next = (kind: string, old: string | undefined, unit: number) => {
    const key = counterKey(kind);
    const n = (counters.get(key) ?? 0) + 1;
    counters.set(key, n);
    const to = `${chapter}.${n}`;
    if (old?.includes('.')) renamed.set(`${kind}|${old}`, [...(renamed.get(`${kind}|${old}`) ?? []), { unit, to }]);
    return to;
  };
  lines.forEach((ls, u) => {
    const role = roles[u];
    let display = false;
    masked.push(ls.map((raw, i) => {
      if (role[i] === 'box-open') {
        const box = boxOpening(raw);
        // A box whose attributes do not parse keeps its line, and the lint reports it.
        if (box?.valid) {
          const rest = box.attrs.filter(([k]) => k !== 'id');
          const kind = box.name === 'theorem' ? rest.find(([k, v]) => k === 'kind' && THEOREM_KIND.has(v))?.[1] ?? 'theorem' : box.name;
          const id = box.name === 'proof' ? [] : [['id', next(kind, box.attrs.find(([k]) => k === 'id')?.[1], u)]];
          const attrs = [...id, ...rest].map(([k, v]) => `${k}="${v}"`).join(' ');
          edits[u].push({ line: i, start: 0, end: raw.length, text: `:::${box.name}${attrs ? `{${attrs}}` : ''}` });
        }
      }
      if (role[i] !== 'prose') { display = false; return ''; }
      const r = maskMath(raw, display);
      display = r.inDisplay;
      const m = !r.startedInDisplay && labelPosition(ls, role, i) ? label.exec(raw) : null;
      if (m) {
        const to = next(kindOf(m[3]), m[4], u);
        const at = m[1].length + m[2].length;
        edits[u].push({ line: i, start: at, end: m[0].length, text: `${m[3]} ${to}` });
        labelEnd.set(`${u}:${i}`, m[0].length);
      }
      return r.masked;
    }));
  });
  masked.forEach((ms, u) => ms.forEach((line, i) => {
    for (const m of line.matchAll(ref)) {
      if (m.index < (labelEnd.get(`${u}:${i}`) ?? 0)) continue;
      const cands = renamed.get(`${kindOf(m[1])}|${m[2]}`);
      const to = cands && (cands.find((c) => c.unit === u) ?? [...cands].reverse().find((c) => c.unit < u) ?? cands[0]).to;
      if (to && to !== m[2]) edits[u].push({ line: i, start: m.index + m[0].length - m[2].length, end: m.index + m[0].length, text: to });
    }
  }));
  return texts.map((t, u) => {
    if (!edits[u].length) return t;
    const ls = lines[u].slice();
    for (const e of edits[u].sort((a, b) => b.start - a.start)) ls[e.line] = ls[e.line].slice(0, e.start) + e.text + ls[e.line].slice(e.end);
    return ls.join('\n');
  });
}

/**
 * Whether line `i` of a text can open a statement label for numberStatements: a list item, the first line, or a line after a
 * blank line, a heading or a line that is not prose. A label that opens the body of a box repeats the box's own label: it
 * gets no number of its own, and the lint reports it. Elsewhere a bold "**Teorema 3.7.**" is a reference.
 */
function labelPosition(ls: string[], role: LineRole[], i: number): boolean {
  const item = /^\s*([-*+]|\d+[.)])\s/.test(ls[i]);
  // Blank lines between the opening line and the label do not change that the label opens the box body.
  let before = i - 1;
  while (before >= 0 && role[before] === 'prose' && !ls[before].trim()) before--;
  if (!item && before >= 0 && role[before] === 'box-open') return false;
  return item || i === 0 || role[i - 1] !== 'prose' || !ls[i - 1].trim() || /^#{1,6}\s/.test(ls[i - 1]);
}

/**
 * Every statement label with a number that numberStatements reads in a chapter's texts, as `kind|number` with the kind a box
 * of that label has (see statementNumberMentions). Mentions that are not declarations are references.
 */
export function statementNumberDeclarations(texts: string[], language: string): string[] {
  const { label } = statementPatterns(language);
  return texts.flatMap((t) => {
    const ls = t.split('\n');
    const role = lineRoles(ls);
    const out: string[] = [];
    let display = false;
    ls.forEach((raw, i) => {
      if (role[i] !== 'prose') { display = false; return; }
      const r = maskMath(raw, display);
      display = r.inDisplay;
      const m = !r.startedInDisplay && labelPosition(ls, role, i) ? label.exec(raw) : null;
      if (m?.[4]) out.push(`${mentionKind(m[3])}|${m[4]}`);
    });
    return out;
  });
}

const mentionKind = (word: string) => { const k = word.toLowerCase().replace(/\s+/g, ' '); return LABEL_BOX[k] ?? counterOf(k); };

/**
 * Every "Kind number" a chapter's texts write, labels included, as `kind|number` with the kind a box of that label has
 * ("Teorema 8.1" gives "theorem|8.1", "Esempio svolto 2.3" gives "example|2.3"): the keys numberStatements matches
 * references and old numbers by in a chapter with boxes. Math is not masked: a statement name does not appear inside math.
 */
export function statementNumberMentions(texts: string[], language: string): string[] {
  const { ref } = statementPatterns(language);
  return texts.flatMap((t) => [...t.matchAll(ref)].map((m) => `${mentionKind(m[1])}|${m[2]}`));
}

// ---------------------------------------------------------------------------------------------
// Reference resolution
// ---------------------------------------------------------------------------------------------

interface RefEnv {
  formulaNumbers: Record<string, string>;
  sectionNumbers: Record<string, { chapter: number; paragraph: number }>;
  knownFormulaIds: Set<string>;
  chapterNumber: number | null;
  /** In chapters a hover reference must target the same chapter; elsewhere it can target any. */
  hoverSameChapterOnly: boolean;
  file: string;
  findings: LintFinding[];
  /** Sections of chapters left out of this export: links to them become plain text. */
  omitted?: Set<string>;
}

const REF_TOKEN =
  /\{\{formula:(@?)([^}\s]*)\}\}|\[([^\]]*)\]\(ref:(formula|section|chapter)\/([^)\s]*)\)/g;

const WORD = /[\p{L}\p{N}]/u;

/**
 * Square brackets inside math (Italian intervals like ]a,b[ or [2,+\infty[) are written as \lbrack and \rbrack.
 * KaTeX renders them the same, but a raw "[" in math lets the Markdown link syntax later in the line
 * ("[label](ref:...)") swallow the math as link text, in this compiler and in the reader alike.
 * Optional arguments such as \sqrt[3]{x} keep their brackets.
 */
export function protectMathBrackets(line: string): string {
  return line.replace(/\$\$[^$]*\$\$|\$[^$\n]+\$/g, protectBrackets);
}

/**
 * Brackets in a piece of math become \lbrack and \rbrack, except the optional argument right after a command, as in
 * \sqrt[3]{x}, \xrightarrow[n\to\infty]{} or the \\[4pt] of an aligned block. Those are balanced, so no link can start
 * inside them.
 */
function protectBrackets(math: string): string {
  return math.replace(/(\\(?:[A-Za-z]+|\\))\[([^[\]]*)\]/g, '$1\u0000$2\u0001')
    .replace(/\[/g, '\\lbrack ').replace(/\]/g, '\\rbrack ')
    .replace(/\u0000/g, '[').replace(/\u0001/g, ']');
}

/**
 * The same for display math written over several lines ("$$", the formula, "$$", formula blocks too), which the
 * line-by-line pass misses because its inner lines carry no "$". Every "$$" is paired in order, one-line blocks
 * included, and fenced code is left as it is. Line breaks are kept, so line numbers don't move.
 */
export function protectDisplayMathBrackets(text: string): string {
  let fence: string | null = null;
  let inside = false;
  return text.split('\n').map((line) => {
    const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence !== null) {
      // Only a marker with nothing but spaces after it closes the fence ("~~~js" inside it is code).
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null;
      return line;
    }
    if (f && !inside) { fence = f[1]; return line; }
    // Inline code is kept as it is, and a "$$" inside it is not a delimiter. Elsewhere the pieces between "$$" alternate
    // between text and math, starting from the state the line opens in.
    return line.split(/(`[^`]*`)/).map((chunk, c) => {
      if (c % 2 === 1 && !inside) return chunk;
      const parts = chunk.split('$$');
      const out = parts.map((part, i) => (inside !== (i % 2 === 1) ? protectBrackets(part) : part)).join('$$');
      if (parts.length % 2 === 0) inside = !inside;
      return out;
    }).join('');
  }).join('\n');
}

/** A formula reference already reads "(n)"; parentheses written around it alone would show "((n))". */
const WRAPPED_FORMULA_REF = /\([ \t]*(\{\{formula:[\d.]+\}\}|\[\([\d.]+\)\]\(ref:formula\/[\d.]+\))[ \t]*\)/g;

function resolveRefs(line: string, lineNo: number, env: RefEnv): string {
  return resolveRefTokens(line, lineNo, env).replace(WRAPPED_FORMULA_REF, (full: string, ref: string, offset: number, all: string) => {
    // Keep the reader's spaces where the dropped parenthesis touched a word.
    const before = WORD.test(all[offset - 1] ?? '') ? ' ' : '';
    const after = WORD.test(all[offset + full.length] ?? '') ? ' ' : '';
    return `${before}${ref}${after}`;
  });
}

/**
 * The text of a link to anything but a `ref:` target, as a web address: `[text](https://…)`, with or without a title
 * (`[text](https://… "Title")`). A bracket escaped with a backslash opens no link.
 */
const OTHER_LINK_TEXT = /(?<!\\)\[((?:\\.|[^\][\\])*)\]\((?!ref:)[^)\s]+(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;

function resolveRefTokens(line: string, lineNo: number, env: RefEnv): string {
  line = protectMathBrackets(line);
  // Where the text of a web link runs: a reference there cannot become a link of its own, which would nest two links.
  const linkText = [...line.matchAll(OTHER_LINK_TEXT)].map((m) => [m.index + 1, m.index + 1 + m[1].length]);
  return line.replace(REF_TOKEN, (full, hoverAt: string | undefined, hoverKey: string | undefined, label: string | undefined, kind: string | undefined, target: string | undefined, offset: number) => {
    let out: string;
    if (hoverKey !== undefined) {
      const inLink = linkText.some(([from, to]) => offset >= from && offset < to);
      out = resolveFormula(hoverAt === '@', hoverKey, null, full, lineNo, env, inLink);
    } else if (kind === 'formula') {
      out = resolveFormula(target!.startsWith('@'), target!.replace(/^@/, ''), label ?? '', full, lineNo, env);
    } else if (kind === 'section') {
      const sec = env.sectionNumbers[target!];
      if (!sec && env.omitted?.has(target!)) {
        env.findings.push(finding('section-ref-omitted', 'minor', env.file, `ref:section/${target} points to a chapter that is not in this export; the link became plain text.`, lineNo, full));
        out = label || '';
      } else if (!sec) {
        env.findings.push(finding('section-ref-unknown', 'blocker', env.file, `ref:section/${target} points to a section that is not in the book.`, lineNo, full));
        out = label || '';
      } else out = `[${label}](ref:chapter/${sec.chapter}#p${sec.paragraph})`;
    } else {
      out = full;
    }
    const before = line[offset - 1];
    const after = line[offset + full.length];
    // The reader wants spaces around hover references and links that touch a word.
    if (before !== undefined && WORD.test(before) && /^[{[]/.test(out)) out = ` ${out}`;
    if (after !== undefined && WORD.test(after) && /[})]$/.test(out)) out = `${out} `;
    return out;
  });
}

function resolveFormula(byKey: boolean, key: string, label: string | null, full: string, lineNo: number, env: RefEnv, inLink = false): string {
  let id: string | undefined;
  if (byKey) {
    id = env.formulaNumbers[key];
    if (!id) {
      env.findings.push(finding('formula-ref-unknown', 'blocker', env.file, `No formula with key "${key}" exists in the book.`, lineNo, full));
      return label !== null ? label || key : `formula @${key}`;
    }
  } else {
    env.findings.push(finding('formula-ref-unknown', 'blocker', env.file, `Formula references must use the symbolic key (@key), not the number "${key}".`, lineNo, full));
    if (!env.knownFormulaIds.has(key)) return label !== null ? label || key : `formula ${key}`;
    id = key;
  }
  if (label !== null) return `[${label || `(${id})`}](ref:formula/${id})`;
  const sameChapter = env.chapterNumber !== null && id.startsWith(`${env.chapterNumber}.`);
  if (env.hoverSameChapterOnly && !sameChapter) {
    // The reader's validator only accepts hover references inside the same chapter; link instead. The label is "(id)",
    // as the reader shows a same-chapter chip, so text that writes "la formula" before the reference never doubles it.
    // In the text of a web link the number stays plain text, so the web address keeps its link.
    return inLink ? `(${id})` : `[(${id})](ref:formula/${id})`;
  }
  return `{{formula:${id}}}`;
}

// ---------------------------------------------------------------------------------------------
// Chapter body
// ---------------------------------------------------------------------------------------------

interface CompileEnv extends Omit<RefEnv, 'file' | 'chapterNumber'> {
  assets: Set<string> | null;
  /** Caption and alt kept on the asset record, by `assets/<filename>`. They win over the attributes written in the text. */
  assetMeta: Record<string, { caption?: string; alt?: string }> | null;
  language: string;
  /** Figures emitted so far per chapter number. */
  figureCounts: Map<number, number>;
}

/** `markdown` is the unit's text after statement numbering. */
function emitUnit(unit: Unit, number: number, env: CompileEnv, markdown: string): string {
  const sc = scan(protectDisplayMathBrackets(dropUnclosedDisplay(markdown)));
  const byIndex = new Map(sc.formulas.map((f) => [f.index, f]));
  const refEnv: RefEnv = { ...env, file: unit.id, chapterNumber: number };
  const out: string[] = [];
  let formulaCursor = 0;
  const lines = sc.lines;
  // Inside a fenced code block nothing is Markdown: a "# comment" is code, not a heading, and braces are not references.
  let codeFence: string | null = null;
  for (let i = 0; i < lines.length; ) {
    const l = lines[i];
    if (l.kind === 'code-fence') {
      const marker = l.raw.trim().slice(0, 3);
      if (codeFence === null) codeFence = marker;
      else if (marker === codeFence) codeFence = null;
      out.push(l.raw);
      i++;
      continue;
    }
    if (codeFence !== null && l.kind !== 'formula-open') {
      out.push(l.raw);
      i++;
      continue;
    }
    if (l.kind === 'formula-open') {
      const fb = byIndex.get(i);
      const parsed = fb ? parseFormulaBlock(fb) : null;
      if (fb && parsed) {
        const id = unit.formulaIds[formulaCursor++];
        out.push('', `:::formula{id="${id}" label="${parsed.label}"}`, parsed.body, ':::', '');
        i = fb.closeIndex + 1;
        continue;
      }
      // Malformed: drop the opening (and the body if it was a closed block); the lint reports it.
      i = fb && fb.closed ? fb.closeIndex + 1 : i + 1;
      continue;
    }
    if (l.kind === 'heading') {
      const text = l.raw.replace(/^#{1,6}\s+/, '').trim();
      out.push(text ? `### ${resolveRefs(text, l.n, refEnv)}` : '');
      i++;
      continue;
    }
    if (l.kind === 'image-open') {
      const attrs = parseAttrs(l.raw);
      const src = attrs.src;
      if (src && env.assets && !env.assets.has(src)) {
        env.findings.push(finding('image', 'blocker', unit.id, `Image "${src}" is not among the book's assets.`, l.n, l.raw));
      }
      // The asset record is canonical: the caption an author saved for a figure is what the export contains.
      const meta = src ? env.assetMeta?.[src] : undefined;
      const rawCaption = meta?.caption?.trim() ? meta.caption : (attrs.caption ?? '');
      const rawAlt = meta?.alt?.trim() ? meta.alt : (attrs.alt ?? '');
      // Captions and alt lose their LaTeX: the reader prints them as plain text.
      const caption = captionToPlain(rawCaption).replace(/^Fig\.\s*[\d.]+\s*[—-]\s*/, '');
      // Figures are numbered per chapter. A figure without a caption shows no "Fig." label, so it takes no number: the reader sees 1, 2, 3.
      const n = caption ? (env.figureCounts.get(number) ?? 0) + 1 : 0;
      if (caption) env.figureCounts.set(number, n);
      out.push('', `:::image{src="${src ?? ''}" alt="${latexToPlain(rawAlt)}"${caption ? ` caption="Fig. ${number}.${n} — ${caption}"` : ''}}`);
      i++;
      continue;
    }
    if (l.kind === 'image-close') {
      out.push(l.raw.trim(), '');
      i++;
      continue;
    }
    if (l.kind === 'text' || l.kind === 'list' || l.kind === 'table') {
      out.push(resolveRefs(l.raw, l.n, refEnv));
    } else {
      out.push(l.raw);
    }
    i++;
  }
  return out.join('\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

function chapterFileName(chapter: ChapterInput, number: number): string {
  return `${String(number).padStart(2, '0')}-${chapter.slug}.md`;
}

function emitChapter(chapter: ChapterInput, number: number, numbering: Numbering, env: CompileEnv): string {
  const parts: string[] = [];
  const texts = numberStatements(numbering.units.map((u) => u.markdown), number, env.language);
  for (const [i, unit] of numbering.units.entries()) {
    const body = emitUnit(unit, number, env, texts[i]);
    parts.push(`## p${unit.paragraph} | ${unit.title}\n\n${body}`.trimEnd());
  }
  const title = chapter.title.replace(/\s+/g, ' ').trim();
  return withChapterFrontmatter(parts.join('\n\n') + '\n', number, title);
}

/**
 * Numbers of every section (chapter introductions included, as the compiler numbers them) and every keyed formula of a
 * set of chapters. This is the compiler's own numbering pass, so previews and checks agree with the full book.
 */
export function numberChapters(
  chapters: ChapterInput[],
  language = 'it',
): { formulaNumbers: Record<string, string>; sectionNumbers: Record<string, { chapter: number; paragraph: number }> } {
  const formulaNumbers: Record<string, string> = {};
  const sectionNumbers: Record<string, { chapter: number; paragraph: number }> = {};
  for (const ch of [...chapters].sort((a, b) => a.number - b.number)) numberChapter(ch, ch.number, language, formulaNumbers, sectionNumbers, []);
  return { formulaNumbers, sectionNumbers };
}

/** Compile one chapter to reader Markdown, for preview. */
export function compileChapter(
  chapter: ChapterInput,
  knownSections?: Record<string, { chapter: number; paragraph: number }>,
  opts: { language?: string; knownFormulas?: Record<string, string>; assets?: Set<string>; assetMeta?: Record<string, { caption?: string; alt?: string }> } = {},
): {
  markdown: string;
  formulaNumbers: Record<string, string>;
  sectionNumbers: Record<string, { chapter: number; paragraph: number }>;
  findings: LintFinding[];
} {
  const language = opts.language ?? 'it';
  const findings: LintFinding[] = [];
  const formulaNumbers: Record<string, string> = {};
  const sectionNumbers: Record<string, { chapter: number; paragraph: number }> = {};
  const number = chapter.number;
  const numbering = numberChapter(chapter, number, language, formulaNumbers, sectionNumbers, findings);
  const allFormulas = { ...(opts.knownFormulas ?? {}), ...formulaNumbers };
  const env: CompileEnv = {
    figureCounts: new Map(),
    formulaNumbers: allFormulas,
    sectionNumbers: { ...(knownSections ?? {}), ...sectionNumbers },
    knownFormulaIds: new Set(Object.values(allFormulas)),
    hoverSameChapterOnly: true,
    findings,
    assets: opts.assets ?? null,
    assetMeta: opts.assetMeta ?? null,
    language,
  };
  const markdown = emitChapter(chapter, number, numbering, env);
  findings.push(...unresolvedFormulaRefs(`chapters/${chapterFileName(chapter, number)}`, markdown, numbering.units));
  return { markdown, formulaNumbers, sectionNumbers, findings };
}

/**
 * A symbolic formula reference (`{{formula:@key}}`) left in compiled text where the reader reads references: it shows as raw
 * text. The resolver turns every reference it reaches into a number or plain words, so one that is left was out of its
 * reach, as a reference written as the text of a link is. Whatever the cause, it is a blocker. In a chapter it is reported on
 * the section or introduction whose `## pN` paragraph holds it, so a review stores it there and a fix opens that text, and the
 * message says where it is in the compiled file.
 */
function unresolvedFormulaRefs(file: string, markdown: string, units: { id: string; paragraph: number; markdown: string }[] = []): LintFinding[] {
  const lines = markdown.split('\n');
  const byParagraph = new Map(units.map((u) => [u.paragraph, u]));
  // The references a section wrote as the text of an internal link: formula-in-link reports those, and the formatter fixes
  // them without a model. A second blocker on the same passage would send it to the writer after the formatter had run.
  const inLinks = new Map(units.map((u) => [u.id, new Set([...u.markdown.matchAll(FORMULA_IN_LINK)].flatMap((m) => formulaKeysIn(m[1])))]));
  return unresolvedFormulaRefLines(markdown).flatMap((u) => {
    let owner: { id: string } | undefined;
    for (let k = u.line - 1; k >= 0 && owner === undefined; k--) {
      const h = /^## p(\d+) \|/.exec(lines[k]);
      if (h) owner = byParagraph.get(Number(h[1]));
    }
    // A reference with no key to read ("{{formula:@vel-media" with no closing braces) is never explained by a link.
    if (owner && u.keys.length && u.keys.every((k) => inLinks.get(owner!.id)?.has(k))) return [];
    return [owner
      ? finding('formula-unresolved', 'blocker', owner.id, `${UNRESOLVED_MESSAGE} (${file}, line ${u.line})`, undefined, u.quote)
      : finding('formula-unresolved', 'blocker', file, UNRESOLVED_MESSAGE, u.line, u.quote)];
  });
}

// ---------------------------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------------------------

/**
 * Converts Markdown heading lines to bold lines, leaving fenced code (``` or ~~~) untouched: a "# comment" in a Python
 * solution is code, not a heading.
 */
export function headingsToBold(text: string): string {
  let fence: { char: string; len: number } | null = null;
  return text.split('\n').map((line) => {
    const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (f && f[1][0] === fence.char && f[1].length >= fence.len && !f[2].trim()) fence = null;
      return line;
    }
    if (f && !(f[1][0] === '`' && f[2].includes('`'))) {
      fence = { char: f[1][0], len: f[1].length };
      return line;
    }
    return line.replace(/^#{1,6}\s+(.+?)\s*#*\s*$/, '**$1**');
  }).join('\n');
}

const natural = new Intl.Collator('en', { numeric: true });
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function cleanInline(s: string): string {
  return s.replace(/\*/g, '').replace(/\s+/g, ' ').trim();
}

interface QuestionOut {
  q: Question;
  id: string;
  chapter: number | null;
}

function compileQuestions(
  kind: 'exercise' | 'exam',
  questions: Question[],
  chapterNumberById: Map<string, number>,
  language: string,
  env: CompileEnv,
  knownKeys: Set<string>,
  findings: LintFinding[],
): string {
  const items = questions.filter((q) => q.kind === kind);
  const chapterOf = (q: Question) => (q.chapterId ? chapterNumberById.get(q.chapterId) ?? null : null);
  const chap = (q: Question) => chapterOf(q) ?? Number.POSITIVE_INFINITY;
  if (kind === 'exercise') {
    items.sort((a, b) => chap(a) - chap(b) || natural.compare(a.id, b.id));
  } else {
    items.sort((a, b) => cmp(a.examDate ?? '9999', b.examDate ?? '9999') || chap(a) - chap(b) || natural.compare(a.number ?? '', b.number ?? '') || natural.compare(a.id, b.id));
  }

  const counters = new Map<string, number>();
  const nextN = (k: string) => {
    const n = (counters.get(k) ?? 0) + 1;
    counters.set(k, n);
    return n;
  };
  const used = new Set<string>();
  const outs: QuestionOut[] = items.map((q) => {
    const chapter = chapterOf(q);
    if (q.chapterId && chapter === null) {
      findings.push(finding('book-structure', 'minor', `question:${q.id}`, `Question refers to unknown chapter "${q.chapterId}".`));
    }
    let id: string;
    if (kind === 'exercise') id = `E${chapter ?? 0}.${nextN(`E${chapter ?? 0}`)}`;
    else {
      const year = /^(\d{4})/.exec(q.examDate ?? '')?.[1];
      id = year ? `X${year}-${nextN(`X${year}`)}` : `X${nextN('X')}`;
    }
    used.add(id);
    return { q, id, chapter };
  });

  const lang = langOf(language);
  const blocks = outs.map(({ q, id, chapter }) => {
    const file = `question:${q.id}`;
    const refEnv: RefEnv = { ...env, file, chapterNumber: chapter, hoverSameChapterOnly: false };
    const prep = (text: string, part: string): string => {
      // Headings would break the exercise card's own "## Domanda" structure; keep them as bold lines.
      const src = headingsToBold(text.replace(/\r\n?/g, '\n').trim());
      for (const f of lintQuestionText(src, { file, language, knownFormulaKeys: knownKeys, skipRules: ['formula-ref-unknown'] })) {
        findings.push({ ...f, message: `[${part}] ${f.message}` });
      }
      return protectDisplayMathBrackets(src)
        .split('\n')
        .map((line, idx) => resolveRefs(line, idx + 1, refEnv))
        .join('\n')
        .trim();
    };

    let statement = prep(q.statement, 'statement');
    if (kind === 'exam') {
      if (q.origin === 'generated') statement = `${GENERATED_EXAM_PREFIX[lang === 'it' ? 'it' : 'en']}\n\n${statement}`;
      else if (q.examGroup && cleanInline(q.examGroup)) statement = `**${cleanInline(q.examGroup)}**\n\n${statement}`;
    }
    const hint = prep(q.hint ?? '', 'hint');
    const solution = prep(q.solution ?? '', 'solution');

    const attrs = [`id="${id}"`];
    if (kind === 'exam') attrs.push('type="esame"');
    if (chapter !== null) attrs.push(`chapter="${chapter}"`);
    attrs.push(`difficulty="${q.difficulty}"`);
    const parts = [`:::exercise{${attrs.join(' ')}}`, '## Domanda', statement];
    if (hint && kind !== 'exam') parts.push('', ':::hint', hint, ':::'); // exams are practised as on the day: no hints
    if (solution) parts.push('', ':::solution', solution, ':::');
    parts.push(':::');
    return parts.join('\n');
  });

  const fm = `---\ntype: ${kind === 'exercise' ? 'esercizi' : 'esami'}\nprintable: true\n---\n`;
  return blocks.length ? `${fm}\n${blocks.join('\n\n')}\n` : fm;
}

// ---------------------------------------------------------------------------------------------
// Book
// ---------------------------------------------------------------------------------------------

/** Compile a whole book to reader files (smartbook.json, chapters/*.md, esercizi.md, esami.md, ide.json, grafici.json, assets/*). */
/** The reader prints a lab snippet's title and description as plain text, so `linspace` would show its backticks. */
function plainLabText(payload: Record<string, unknown>): Record<string, unknown> {
  const plain = (v: unknown) => (typeof v === 'string' ? v.replace(/`([^`\n]+)`/g, '$1') : v);
  return { ...payload, title: plain(payload.title), description: plain(payload.description) };
}

export function compileBook(input: BookInput): CompiledBook {
  const findings: LintFinding[] = [];
  const files: Record<string, string | Uint8Array> = {};
  const formulaNumbers: Record<string, string> = {};
  const sectionNumbers: Record<string, { chapter: number; paragraph: number }> = {};
  const { meta } = input;
  const language = meta.language;

  // Assets first: sources are checked against them.
  const assetNames = new Set<string>();
  const assetMeta: Record<string, { caption?: string; alt?: string }> = {};
  for (const a of input.assets) {
    const path = `assets/${a.filename}`;
    if (!isValidAssetPath(path)) {
      findings.push(finding('image', 'blocker', path, `Asset name "${a.filename}" is not allowed (use letters, digits, ".", "_", "-" and a .png/.jpg/.jpeg/.webp/.svg extension).`));
      continue;
    }
    if (assetNames.has(path)) findings.push(finding('image', 'minor', path, `Asset "${a.filename}" appears twice; the last one wins.`));
    assetNames.add(path);
    assetMeta[path] = { caption: a.caption, alt: a.alt };
    files[path] = a.bytes;
  }

  // Chapters in number order.
  const chapters = [...input.chapters].sort((a, b) => a.number - b.number);
  const seenNumbers = new Set<number>();
  for (const ch of chapters) {
    if (seenNumbers.has(ch.number)) findings.push(finding('book-structure', 'blocker', ch.id, `Chapter number ${ch.number} is used twice.`));
    seenNumbers.add(ch.number);
  }

  // Pass 1: numbering.
  const numberings = chapters.map((ch) => numberChapter(ch, ch.number, language, formulaNumbers, sectionNumbers, findings));
  const knownKeys = new Set(Object.keys(formulaNumbers));
  const knownFormulaIds = new Set(Object.values(formulaNumbers));
  // Every emitted formula id, including key-less ones, for numeric reference checks.
  for (const n of numberings) for (const u of n.units) for (const id of u.formulaIds) knownFormulaIds.add(id);

  // Pass 2: emit.
  const env: CompileEnv = {
    figureCounts: new Map(),
    formulaNumbers,
    sectionNumbers,
    knownFormulaIds,
    hoverSameChapterOnly: true,
    findings,
    assets: assetNames,
    assetMeta,
    language,
    omitted: new Set(input.omittedSectionIds ?? []),
  };
  const chapterMeta: { id: string; number: number; title: string; file: string; printable: boolean }[] = [];
  chapters.forEach((ch, idx) => {
    const file = chapterFileName(ch, ch.number);
    files[`chapters/${file}`] = emitChapter(ch, ch.number, numberings[idx], env);
    chapterMeta.push({ id: ch.slug, number: ch.number, title: ch.title.replace(/\s+/g, ' ').trim(), file, printable: true });
    // Source-dialect lints (reference problems are reported by the resolver above).
    for (const u of numberings[idx].units) {
      findings.push(...lintSection(u.markdown, { sectionId: u.id, language, knownFormulaKeys: knownKeys, skipRules: ['formula-ref-unknown'] }));
    }
  });

  const chapterNumberById = new Map(chapters.map((c) => [c.id, c.number]));
  const formulaCount = numberings.reduce((n, g) => n + g.units.reduce((m, u) => m + u.formulaIds.length, 0), 0);

  const wanted = input.sections;
  if (wanted.esercizi) files['esercizi.md'] = compileQuestions('exercise', input.questions, chapterNumberById, language, env, knownKeys, findings);
  if (wanted.esami) files['esami.md'] = compileQuestions('exam', input.questions, chapterNumberById, language, env, knownKeys, findings);

  const orderOf = (nodeId: string) => {
    const s = sectionNumbers[nodeId];
    return s ? s.chapter * 10000 + s.paragraph : Number.POSITIVE_INFINITY;
  };
  // An extra whose check failed does not ship. The author sees it here and fixes or deletes it in Extras.
  for (const e of input.enrichments) {
    if (e.status !== 'issue') continue;
    const title = typeof e.payload.title === 'string' ? e.payload.title : e.id;
    findings.push(finding('extra-excluded', 'major', e.kind === 'ide' ? 'ide.json' : 'grafici.json', `The ${e.kind === 'ide' ? 'lab example' : 'graph'} "${title}" failed its check and is left out of the export. Fix it in Extras or delete it.`, undefined, title));
  }
  // A graph drawn before the graph lint existed ships with what the lint finds now, reported here. A finding the author accepted is not.
  // A graph is stale when the independent checker last read an earlier revision of its section than the one exported.
  const sectionRevision = new Map(input.chapters.flatMap((c) => c.sections.map((s) => [s.id, s.revisionId] as const)));
  for (const e of input.enrichments) {
    if (e.kind !== 'graph' || e.status === 'issue') continue;
    const title = typeof e.payload.title === 'string' ? e.payload.title : e.id;
    for (const f of lintGraph(e.payload)) {
      if (e.lintAccepted.includes(lintKey(f))) continue;
      findings.push({ ...finding('graph-lint', 'minor', 'grafici.json', `The graph "${title}": ${f.code}${f.trace ? ` on "${f.trace}"` : ''}, ${f.detail}. Redraw it or fix it in Extras.`, undefined, title), enrichmentId: e.id });
    }
    const head = sectionRevision.get(e.nodeId);
    if (e.checkedRevisionId && head && head !== e.checkedRevisionId) {
      findings.push({ ...finding('graph-stale', 'minor', 'grafici.json', `The graph "${title}" was checked against an earlier text of its section. Check it again with check-graphs --stale, or redraw it.`, undefined, title), enrichmentId: e.id });
    }
  }
  const payloads = (kind: 'ide' | 'graph') =>
    input.enrichments
      .map((e, i) => ({ e, i }))
      .filter(({ e }) => e.kind === kind && e.status !== 'issue')
      .sort((a, b) => orderOf(a.e.nodeId) - orderOf(b.e.nodeId) || a.i - b.i)
      .map(({ e }) => e.payload);
  if (wanted.ide) files['ide.json'] = `${JSON.stringify(payloads('ide').map(plainLabText), null, 2)}\n`;
  if (wanted.grafici) files['grafici.json'] = `${JSON.stringify(payloads('graph'), null, 2)}\n`;

  const labels = labelsFor(language);
  const config: Record<string, unknown> = {
    id: meta.slug,
    title: meta.title,
    subject: meta.subject,
    access: 'public',
  };
  if (meta.authors.length) config.authors = meta.authors;
  config.version = meta.version;
  // A book with boxes is written for content format 1.3, and 1.5 when an example has its :::solution block; one without boxes
  // keeps 1.1, so its export does not change.
  const units = numberings.flatMap((n) => n.units);
  config.specVersion = units.some((u) => hasExampleSolution(u.markdown)) ? '1.5' : units.some((u) => hasBox(u.markdown)) ? '1.3' : '1.1';
  config.sections = {
    smartbook: { enabled: true, label: labels.smartbook },
    formulario: { enabled: formulaCount > 0, label: labels.formulario },
    esercizi: { enabled: wanted.esercizi, label: labels.esercizi },
    esami: { enabled: wanted.esami, label: labels.esami },
    ide: { enabled: wanted.ide, label: labels.ide },
    grafici: { enabled: wanted.grafici, label: labels.grafici },
    risposte: { enabled: false, label: labels.risposte },
  };
  config.chapters = chapterMeta;
  files['smartbook.json'] = `${JSON.stringify(config, null, 2)}\n`;

  chapters.forEach((ch, idx) => {
    const path = `chapters/${chapterFileName(ch, ch.number)}`;
    findings.push(...unresolvedFormulaRefs(path, files[path] as string, numberings[idx].units));
  });
  for (const path of ['esercizi.md', 'esami.md']) if (typeof files[path] === 'string') findings.push(...unresolvedFormulaRefs(path, files[path] as string));
  // Reader validators on the compiled output.
  findings.push(...runContentCore(config, files, assetNames, new Set(findings.map((f) => f.rule))));
  // Cross-chapter rules; per-text rules already ran on the sources.
  findings.push(...lintCompiled(files, { content: false, integrity: false, duplicates: true }));

  return { files, formulaNumbers, sectionNumbers, findings: dedupe(findings) };
}

function dedupe(findings: LintFinding[]): LintFinding[] {
  const seen = new Set<string>();
  return findings.filter((f) => {
    // Graphs of one title in different sections are told apart by their enrichment id.
    const k = `${f.rule}|${f.file}|${f.line ?? ''}|${f.message}|${f.enrichmentId ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---------------------------------------------------------------------------------------------
// content-core validation
// ---------------------------------------------------------------------------------------------

/** Core messages the builder's own rules already report with a blocker severity. */
const COVERED_BY_LINT: { re: RegExp; rule: string }[] = [
  { re: /LaTeX (display|inline) invalido/, rule: 'katex' },
  { re: /Formula shorthand non valida|non canoniche|apertur[ae]\/?e? :::formula|Blocco formula malformato/, rule: 'formula-malformed' },
  { re: /testo meta LLM/, rule: 'meta-leak' },
  { re: /asset mancante|percorso immagine non valido|senza attributo (src|alt)|immagini markdown/, rule: 'image' },
  { re: /riferimento hover|link ref:/, rule: 'formula-ref-unknown' },
  { re: /^Riga \d+: (?:apertura "|:::[a-z]+)/, rule: 'box' },
];

/**
 * jsdom parses an SVG in time that grows with the square of its nesting depth (10,000 levels take seconds and block the service),
 * and content-core parses every SVG asset. Real figures reach a depth of 21, so 200 refuses only files made to be deep.
 */
export const MAX_SVG_DEPTH = 200;

/**
 * The deepest element nesting of an SVG, read without parsing it. Comments, CDATA sections and processing instructions are
 * skipped, and a quoted attribute value may hold ">" or "/>". XML allows no "<" inside a tag, so every match stops at the next
 * "<" and the scan stays linear. Text that is not well-formed XML may count deeper than it is, which only refuses more.
 */
export function svgDepth(svg: string): number {
  // One pass, so whichever of the three opens first wins, as in XML: "<!--" inside CDATA is text, and "]]>" inside a comment too.
  const body = svg.replace(/<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<\?[\s\S]*?(?:\?>|$)/g, '');
  let depth = 0;
  let max = 0;
  for (const m of body.matchAll(/<(\/?)[A-Za-z_:][^\s<>/]*(?:"[^"<]*"|'[^'<]*'|[^"'<>])*?(\/?)>/g)) {
    if (m[1]) depth = Math.max(0, depth - 1);
    else if (!m[2]) max = Math.max(max, ++depth);
  }
  return max;
}

/** The SVG files among `files` nested deeper than MAX_SVG_DEPTH, which must not reach a parser. */
export function tooDeepSvgs(files: Record<string, string | Uint8Array>): string[] {
  const dec = new TextDecoder();
  return Object.entries(files)
    .filter(([p, v]) => p.toLowerCase().endsWith('.svg') && svgDepth(typeof v === 'string' ? v : dec.decode(v)) > MAX_SVG_DEPTH)
    .map(([p]) => p);
}

/** The validator's warnings about a question that any exercise can have, in the words of the other findings. */
const QUESTION_WARNINGS: Record<string, string> = { 'hint mancante': 'has no hint', 'solution mancante': 'has no solution', 'domanda vuota': 'has no text' };

/** A message of content-core as a finding says it: the file it names, as a path of the package, and what is wrong there. */
export function readValidatorMessage(msg: string): { file: string; message: string } {
  const m = /^([\w.-]+\.(?:md|json))(\[\d+\])?:\s*([\s\S]*)$/.exec(msg);
  if (!m) return { file: 'smartbook.json', message: msg };
  const file = /^(esercizi|esami)\.md$/.test(m[1]) || m[1].endsWith('.json') ? m[1] : `chapters/${m[1]}`;
  const message = m[2] ? `${m[2]} ${m[3]}` : m[3];
  const q = /^(esercizi|esami)\.md$/.test(file) ? /^(\S+): (.+)$/.exec(message) : null;
  const says = q && QUESTION_WARNINGS[q[2]];
  return { file, message: says ? `${file === 'esami.md' ? 'Exam question' : 'Exercise'} ${q[1]} ${says}.` : message };
}

function runContentCore(config: Record<string, unknown>, files: Record<string, string | Uint8Array>, assetNames: Set<string>, haveRules: Set<string>): LintFinding[] {
  const text = (p: string) => (typeof files[p] === 'string' ? (files[p] as string) : undefined);
  const chapterFiles: Record<string, string> = {};
  for (const [p, v] of Object.entries(files)) {
    if (p.startsWith('chapters/') && typeof v === 'string') chapterFiles[p.slice('chapters/'.length)] = v;
  }
  const assets: Record<string, Uint8Array> = {};
  for (const p of assetNames) assets[p] = files[p] as Uint8Array;
  // Checked before content-core parses the assets. A stored figure older than the intake check could be this deep.
  const deep = tooDeepSvgs(assets);
  if (deep.length) return deep.map((p) => finding('content-core', 'blocker', 'smartbook.json', `${p} nests elements more than ${MAX_SVG_DEPTH} levels deep: replace the figure.`));

  let result;
  const warn = console.warn;
  console.warn = () => {}; // KaTeX's strict-mode notices; real problems come back as errors
  try {
    result = validateBundle(
      config as unknown as Parameters<typeof validateBundle>[0],
      chapterFiles,
      assets,
      { eserciziRaw: text('esercizi.md'), esamiRaw: text('esami.md'), ideRaw: text('ide.json'), graficiRaw: text('grafici.json') },
    );
  } catch (e) {
    return [finding('content-core', 'blocker', 'smartbook.json', `Validator crashed: ${(e as Error).message}`)];
  } finally {
    console.warn = warn;
  }

  const out: LintFinding[] = [];
  const map = (msg: string, severity: LintFinding['severity']) => {
    const { file, message: rest } = readValidatorMessage(msg);
    const cover = COVERED_BY_LINT.find((c) => c.re.test(rest));
    if (cover && severity === 'blocker' && haveRules.has(cover.rule)) return; // reported (with positions) by the builder's own rule
    const line = /^Riga (\d+):/.exec(rest)?.[1];
    out.push(finding('content-core', severity, file, rest, line ? Number(line) : undefined));
  };
  for (const e of result.errors) map(e, 'blocker');
  for (const w of result.warnings) map(w, 'minor');
  return out;
}
