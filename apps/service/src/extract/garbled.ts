import type { QuestionPart } from '@smartbuilder/domain';

// Whether the formulas of a question survived the reading of its PDF. `classifyPage` (quality.ts) asks the same of a whole
// page, where one lost fraction bar among fifty lines means little. A question is short, and one broken formula makes it
// wrong for the reader: "f(x) = 1 / 2x2" on two lines, "e4x cos8 x", "lim" with "x→0" on the next line.
// Only text outside LaTeX is looked at: a formula between dollars was written by a model or by the author, not by a text layer.

/** Everything whose digits, symbols and line breaks are meant: LaTeX, code, descriptions of a figure, links and directives. */
const NOT_PROSE = [
  /```[\s\S]*?(?:```|$)/g, /`[^`\n]*`/g,
  /\$\$[\s\S]*?(?:\$\$|$)/g, /\\\[[\s\S]*?(?:\\\]|$)/g, /\\\([\s\S]*?(?:\\\)|$)/g, /(?<!\\)\$[^$]*(?:\$|$)/g,
  /\{\{[^}]*\}\}/g, /!?\[[^\]\n]*\]\([^)\n]*\)/g, /https?:\/\/\S+/g, /<[a-z/][^>\n]*>/gi, /&[a-z]+;/g,
];
/** `[figure: ...]` descriptions hold brackets and formulas of their own, so they are cut by counting brackets. */
const FIGURE = /\[\s*(?:figure|figura|immagine|grafico|graph|image|disegno|diagram|diagramma)\s*:/gi;

/** The name of a part at the start of a line: "**d1.**", "c2)". */
const PART_NAME = /^([\s*#(]*)[a-zA-Z]\d{1,2}[.)]/gm;

/** Stands for a formula that was cut out: an operand, so a line that ends or starts with one is not a loose fragment. */
const HOLE = '\u241F';

function withoutFigures(text: string): string {
  let out = '';
  let from = 0;
  for (const m of text.matchAll(FIGURE)) {
    if (m.index < from) continue;
    let depth = 0;
    let end = m.index;
    for (; end < text.length; end++) {
      if (text[end] === '[') depth++;
      else if (text[end] === ']' && --depth === 0) { end++; break; }
    }
    out += `${text.slice(from, m.index)}${HOLE}`;
    from = end;
  }
  return out + text.slice(from);
}

/** Characters a formula never holds in clean text: unknown or private-use glyphs, a stroke or an arrow that lost its letter, the letters a Mac symbol font turns into. */
const BROKEN_GLYPH = /[\uFFFD\uE000-\uF8FF\u0338\u20D0-\u20DC\u{F0000}-\u{10FFFD}]|\/∈|[¨˙ˆ˜¯]\s?\p{L}|(?:^|[\s(\]])[™æÆŒ](?=[\s\p{L}\d[]|$)|[+−-]\s?Œ/mu;
/** "= ≠x", "3≠1" and "(x) ≠1": a font whose minus is read as ≠. With both operands and a space on each side it is a real "not equal". */
const NOT_EQUAL_FOR_MINUS = /(?:^|[(=,|[/+·]\s*)≠|\d\s?≠\s?\d|\)\s≠\d/m;
/** What the text recognition of a scanned page makes of ∞, of → and of words in spaced letters. */
const SCANNED = /[-+*±~]\s?oo\b|-\+-|\br-\+|\blimire\b|[;,]\s?\+1[)[]|(?:(?<![\p{L}\d])\p{L} ){5}/u;

const FUNCTION = '(?:sin|cos|tan|cot|tg|sen|log|ln|exp|sinh|cosh|tanh|senh|arcsin|arccos|arctan|arctg|settsinh|settcosh)';
const ELEMENT = '(?:H|Li|Be|B|C|N|O|F|Na|Mg|Al|Si|P|S|Cl|K|Ca|Cr|Mn|Fe|Co|Ni|Cu|Zn|Br|Ag|Sn|I|Ba|Hg|Pb|Pt|Ti)';
/** An exponent or an index written after its base: "x2", "Φ1", "cos8 x", "3x4", "log2 2", ")3n", "|z|2", "an ≤ bn", "cm2", "10−5". */
const FLAT = new RegExp([
  `(?<![\\p{L}\\d])\\d*(?:[a-z]{1,2}|[α-ωΑ-Ω]|R)(?:\\s?[′'])?\\d+(?!\\p{L}{3,})`,
  `(?<!\\p{L})(?:cm|mm|km|dm)[23](?!\\d)`, `[·×]\\s?10−?[1-9]`,
  `(?<!\\p{L})${FUNCTION}\\s?[−-]?\\d+\\s*[\\p{L}|(]`, `(?<!\\p{L})\\d+${FUNCTION}(?!\\p{L})`, `(?<!\\p{L})nlog(?!\\p{L})`,
  `[\\p{L}\\d)]\\)(?:\\d|−?[nkxtm](?![\\p{L}\\d(]))`, `[\\p{L}\\d)]\\]\\d(?![\\d.]*\\s?,)`, `\\|(?=\\S)[^|\\n]{0,19}[^\\s|]\\|[\\da-z](?![\\p{L}|])`, `\\|[^|\\n]{1,20}[^\\s|−+=<>≤≥·(]\\|\\d`,
  // A chemical formula: two elements or more with an index among them.
  `(?<![\\p{L}\\d])\\d*(?=[A-Za-z()]*\\d)(?:\\(?${ELEMENT}\\d*\\)?\\d*){2,}(?!\\p{L})`,
  `[=≤≥<>+·]\\s?[abcsxy]n(?!\\p{L})`, `(?<!\\p{L})[abcsxy]n\\s?[=≤≥<>+·]`,
  // The n-th derivative, the inverse and the square of a function, and the class C with its order: "f (n)(0)", "f −1", "f 2", "C(1)".
  `(?<!\\p{L})[fg]\\s?\\([nk\\d]\\)\\s?\\(`, `(?<!\\p{L})[fg] (?:n\\s?\\(|−1(?!\\d)|[23](?![\\d.,]|\\svolt))`, `(?<!\\p{L})C\\s?\\((?:\\d|n|k|∞)\\)`,
  // The bar of a conjugate: "z · z" stays readable, "zz" does not.
  `(?<!\\p{L})([zw])\\1(?!\\p{L})`,
].join('|'), 'u');
/** An exponential whose exponent came down: "= ex", "xex dx", "e−x", "esinh x", "ρeiθ", "(x−3)ex". */
const FLAT_E = new RegExp(`(?:^|[=+−·(|,/)]\\s?)[a-z\\d]{0,3}e[xtyz](?![\\p{L}’'])|(?<!\\p{L})[a-z]?xe[xt](?!\\p{L})|\\p{L}?e−\\d*[a-z](?!\\p{L})|(?<!\\p{L})\\d*e\\d+[a-z](?!\\p{L})|(?<!\\p{L})[a-zρ]?e[−-]?i[θtxπ](?!\\p{L})|(?<!\\p{L})e${FUNCTION}(?!\\p{L})`, 'mu');
/** A root whose index or extent is lost: "3√x" (a cube root or three times a root), "√1 + x", a sign at the end of its line. */
const ROOT = /\d√|√\s*(?:$|\d*[a-z]?\s*[+−-]\s)|√\s*\n/m;
/** A sum, an integral or a limit whose bounds went to other places of the text. */
const BOUNDS = /[∫∑∏][^\n]{0,14}(?:\n|$)|(?:^|[\s=(])(?:sup|inf|max|min)\s*\n\s*\S{1,3}\s*(?:→|∈|=|\n)|\blim\s*(?:\n|$)|\blim[a-z]\w?\s?→|(?:^|\n)\s*[a-z]\w?\s?→\s?\S{1,6}\s*(?:\n|$)/;
/** Lines that hold only a piece of a formula: brackets, an operator, a power. The Italian words of one letter are not pieces. */
const LOOSE = /^(?:[(){}[\]|⎧⎨⎩⎪⎡⎢⎣⎤⎥⎦]+|[=+−·×/<>≤≥]|[−-]?(?:\d+\s?[a-zπ]?|[b-df-hj-np-zπ])\d*)$/u;

const LABEL = /^(?:[([]?(?:\d{1,2}|[a-zA-Z]\d?|[ivx]{1,4})[)\]]|(?:\d{1,2}|[a-hA-H]\d?|[ivx]{2,4})\.|[-•*☐□]|#+)\s*/u;
/** An operand at the end or at the start of a line. "a", "e", "i" and "o" are Italian words unless a formula leads to them. */
const ENDS_IN_OPERAND = /(?:(?:[=+−·×/<>≤≥(|,]|(?<!\d)-)\s?(?:\d*[a-zπ]|\d+)|(?:^|\s)(?:\d+|[b-df-hj-np-zπ])|\)|[a-z]\))$/u;
const STARTS_WITH_NUMBER = /^[−-]?\d+(?:[.,]\d+)?(?![\d.,]*\s?(?:cm|mm|kg|m|s|g|N|J|K|V|A|W|Hz|km|°)\b)/;
const STARTS_WITH_OPERAND = new RegExp(`^(?:[−-]?\\d+(?:[.,]\\d+)?(?!\\s?\\p{L}{3,})(?![\\d.,]*\\s?(?:cm|mm|kg|m|s|g|N|J|K|V|A|W|Hz|km|°)\\b)|[b-df-hj-np-zπ](?![\\p{L}’'])|${FUNCTION}(?!\\p{L})|√)`, 'u');
/** "x = π" with "2 quale delle seguenti" under it: after an operator the number of the next line is a denominator, whatever word follows it. */
const ENDS_AFTER_OPERATOR = /[=+−]\s?(?:π|\d+)$/;

/** Answers numbered with a digit alone on its line ("2", "3", "4" before each answer): the digit becomes the label of the next line, not a numerator. */
function joinNumberedAnswers(lines: string[]): string[] {
  const at: number[] = [];
  lines.forEach((l, i) => { if (/^\d$/.test(l) && (!at.length || Number(l) === Number(lines[at.at(-1)!]) + 1)) at.push(i); });
  if (at.length < 3) return lines;
  const labels = new Set(at);
  return lines.flatMap((l, i) => (labels.has(i) ? [] : labels.has(i - 1) ? [`${lines[i - 1]}) ${l}`] : [l]));
}

/** A formula taken apart by the line breaks: a fraction whose two parts sit on two lines, a system without its brace. */
function brokenAcrossLines(text: string): boolean {
  let lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  // The page number a page ends with is not part of the question.
  if (/^\d{1,3}$/.test(lines.at(-1) ?? '')) lines = lines.slice(0, -1);
  lines = joinNumberedAnswers(lines);
  return lines.some((line, i) => {
    const bare = line.replace(LABEL, '');
    if (!bare) return false;
    if (LOOSE.test(line)) return true;
    // A line that starts with a comma follows a formula that was an image in the PDF, unless LaTeX stands before it.
    if (/^[.,;](?:\s|$)/.test(line) && !lines[i - 1]?.endsWith(HOLE)) return true;
    const next = lines[i + 1];
    if (next === undefined || LABEL.test(next)) return false;
    return (ENDS_IN_OPERAND.test(bare) && STARTS_WITH_OPERAND.test(next)) || (ENDS_AFTER_OPERATOR.test(bare) && STARTS_WITH_NUMBER.test(next));
  });
}

/** Whether a text holds a formula that lost its layout or its characters, so the reader would show something else than what the source says. */
export function formulasLost(text: string): boolean {
  if (!text.trim()) return false;
  // "𝑥2": the letters an equation editor uses are read as plain ones.
  let prose = withoutFigures(text.replace(/[\u{1D400}-\u{1D7FF}]/gu, (c) => c.normalize('NFKC')));
  for (const re of NOT_PROSE) prose = prose.replace(re, HOLE);
  // "**d1.**" and "c2)" name a part of the question.
  prose = prose.replace(PART_NAME, '$1');
  return BROKEN_GLYPH.test(prose) || NOT_EQUAL_FOR_MINUS.test(prose) || SCANNED.test(prose) || FLAT.test(prose) || FLAT_E.test(prose) || ROOT.test(prose) || BOUNDS.test(prose) || brokenAcrossLines(prose);
}

/** The parts of a question whose text looks garbled. */
export const garbledParts = (q: Record<QuestionPart, string>): QuestionPart[] => (['statement', 'hint', 'solution'] as const).filter((k) => formulasLost(q[k]));
