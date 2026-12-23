import { dropRepeatedLabels, proseLines } from './blocks.ts';
import { FORMULA_IN_LINK, type LintRule } from './lint.ts';
import { separateDisplayMath } from './displayMath.ts';
import { indentLists } from './listLayout.ts';
import { rewriteLatexNames, stripGeneratorMarkup } from './sanitize.ts';
import { maskMath } from './scan.ts';
import { unwrapFormulaBlocks, unwrapFormulaKeys } from './patch.ts';

/** Section text (source dialect, headings are ###) or the text of a question (statement, hint, solution: no headings). */
export type TextKind = 'section' | 'question';

export interface FormatOptions {
  kind?: TextKind;
  /** Formula keys another section already defines: a formula block with such a key loses its wrapper and keeps its math. */
  takenFormulaKeys?: Set<string>;
}

/**
 * The mechanical fixes for text a model wrote, in one place and in this order: tool-call markup goes, function names KaTeX
 * lacks are rewritten (`\cotan`), formula blocks that reuse another section's key are unwrapped, every heading of a section
 * becomes `###`, a link whose text is a formula reference becomes the reference, and lists
 * and display math get their layout (see `indentLists` and `separateDisplayMath`).
 *
 * It never changes a word, a number or the content of a formula (it only drops a bold label line that repeats the one just
 * above it), leaves code fences and ::: blocks alone, and gives the same
 * text again when it runs on its own output. The body of a box (`:::theorem` and the other kinds) is text like the rest and
 * is formatted; its opening line with the attributes and its closing ::: are left as they are. It is for text a model wrote: the author's own edits are only reported by the
 * lint. The compiler's `## pN | ...` headings are not source text, so they stay and the lint reports them. A question has
 * no headings, so it gets none changed.
 */
export function formatModelText(markdown: string, opts: FormatOptions = {}): string {
  let text = rewriteLatexNames(stripGeneratorMarkup(markdown));
  // An exercise has no numbered formulas, so a question loses every formula wrapper and a section only those of a key taken elsewhere.
  if (opts.kind === 'question') text = unwrapFormulaBlocks(text);
  else if (opts.takenFormulaKeys) text = unwrapFormulaKeys(text, opts.takenFormulaKeys);
  if (opts.kind !== 'question') text = headingsToThree(text);
  // The links go first: a label line can repeat the one above it only once its link is gone.
  // The formulas get blocks of their own first, so that the list pass sees the same paragraphs on a second run.
  return separateDisplayMath(indentLists(separateDisplayMath(dropRepeatedLabels(unlinkFormulaRefs(text)))));
}

/**
 * The formatter's fix for the given lint rules only. A fix the author asks for on chosen notes changes what those notes are
 * about: the rest of the text is the author's and stays as typed.
 */
export function formatForRules(markdown: string, rules: Iterable<string>, kind: TextKind = 'section'): string {
  const names = new Set([...rules].map((r) => r.replace(/^compile:/, '')));
  let text = markdown;
  if (kind !== 'question' && names.has('heading-level')) text = headingsToThree(text);
  if (kind === 'question' && names.has('formula-malformed')) text = unwrapFormulaBlocks(text);
  if (names.has('math-mixed') || names.has('math-blank-line')) text = separateDisplayMath(text, false);
  if (names.has('formula-in-link')) text = unlinkFormulaRefs(text);
  if (names.has('label-repeated')) text = dropRepeatedLabels(text);
  return text;
}

/**
 * A link whose text holds a formula reference (`[{{formula:@key}}](ref:section/…)`) becomes its text: the reference already
 * points at the formula, and the reader cannot show a reference inside a link. No word changes; only the link markup and its
 * target go. Code, ::: blocks and math are left alone.
 */
export function unlinkFormulaRefs(markdown: string): string {
  const lines = markdown.split('\n');
  const prose = proseLines(lines);
  let display = false;
  let changed = false;
  const out = lines.map((line, i) => {
    if (!prose[i]) return line;
    const { masked, inDisplay } = maskMath(line, display);
    display = inDisplay;
    let next = '';
    let from = 0;
    // The link is found on the masked line, so a bracket in math or code cannot start or end it; its text is copied from
    // the line itself, so math and code inside it stay.
    for (const m of masked.matchAll(FORMULA_IN_LINK)) {
      next += line.slice(from, m.index) + line.slice(m.index! + 1, m.index! + 1 + m[1].length);
      from = m.index! + m[0].length;
    }
    if (!from) return line;
    changed = true;
    return next + line.slice(from);
  });
  return changed ? out.join('\n') : markdown;
}

/** Every heading of a section is `###`. `## pN | Title` is the compiler's own heading, and headings in code, ::: blocks and display math are not headings. */
function headingsToThree(markdown: string): string {
  const lines = markdown.split('\n');
  const prose = proseLines(lines);
  let display = false;
  let changed = false;
  const out = lines.map((line, i) => {
    if (!prose[i]) return line;
    const startedInDisplay = display;
    display = maskMath(line, display).inDisplay;
    const m = !startedInDisplay && /^(#{1,6})(\s.*)$/.exec(line);
    if (!m || m[1] === '###' || /^## p\d+ \|/.test(line)) return line;
    changed = true;
    return `###${m[2]}`;
  });
  return changed ? out.join('\n') : markdown;
}

/**
 * Lint rules the formatter settles, by the kind of text. A finding of one of these rules is never sent to a model: the
 * formatter runs, the text is linted again, and what is gone is closed. `heading-level` of a section is handled except the
 * blocker "## pN | ..." (a compiler heading in the source), which needs the author's or a model's decision. In a question the formula-malformed note is about a numbered formula block, which has no place in an exercise. A
 * `formula-in-link` note loses the link and keeps the reference, in both kinds of text.
 */
export function formatterHandles(rule: string, severity: string, kind: TextKind): boolean {
  const name = rule.replace(/^compile:/, '') as LintRule;
  if (name === 'math-mixed' || name === 'math-blank-line' || name === 'label-repeated') return true;
  // A finding the unwrap cannot remove stays open with the formatter's reason (see unwrapFormulaBlocks).
  if (kind === 'question' && name === 'formula-malformed') return true;
  if (name === 'formula-in-link') return true;
  return kind === 'section' && name === 'heading-level' && severity !== 'blocker';
}
