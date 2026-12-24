// Chemical formulas written with plain digits ("MgCl2", "Zn2+", "PO4^3-"): in prose they become inline maths in the
// convention of the chemistry books ($\mathrm{MgCl_2}$, $\mathrm{Zn^{2+}}$, $\mathrm{PO_4^{3-}}$), and in the alt and caption
// of a figure, Unicode subscripts and superscripts (MgCl₂, Zn²⁺, PO₄³⁻).
// Only a chemistry book wants this: "P2" or "C1V1" mean something else in a physics or maths book. The caller decides.
import { lineRoles } from './blocks.ts';
import { scan } from './scan.ts';

const ELEMENTS = new Set(
  ('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh ' +
    'Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr ' +
    'Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og').split(' '),
);
/** Elements whose molecule is two atoms: "O2" is oxygen gas wherever it is written. */
const DIATOMIC = new Set(['H2', 'N2', 'O2', 'F2', 'Cl2', 'Br2', 'I2']);
/** Words of molecular orbital theory, where "B2" or "C2" is a molecule and not a label. */
const MO_CONTEXT = /\bMO\b|orbital[ei]\s+molecolar|ordine\s+di\s+legame|molecular\s+orbital|bond\s+order|paramagnet|diamagnet/i;
const SUB: Record<string, string> = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉' };
const SUP: Record<string, string> = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻' };
/** A quantity with index 1 ("C1", "P1V1"): the line numbers states, so "C2V2" or "P2" there are quantities too. */
const STATE_INDEX = /(?<!\p{L})([A-Z])1(?!\p{N})/gu;
/** The letters a line uses as indexed quantities: C and V in "C1V1 = C2V2", T in "A T1". */
const indexedLetters = (line: string) => new Set([...line.matchAll(STATE_INDEX)].map((m) => m[1]));
/** A count as chemists write it: never 1, never with a leading zero. */
const COUNT = /^(?:[2-9]|[1-9]\d+)$/;

/** `sub`: a count written with an underscore ("NH_4"), which is never a charge. */
type Piece = { t: 'el' | 'n' | 'open' | 'close' | 'bond'; v: string; sub?: boolean };

interface Formula {
  pieces: Piece[];
  /** "2+", "+", "3-". */
  charge?: string;
  /** "(g)", "(aq)". */
  phase?: string;
  /** Index after the formula. */
  end: number;
}

/** An arrow of a reaction: a line with one reads "+" between two species as "and", not as a charge. */
const REACTION = /→|⟶|⇌|⇄|⇆|->|<=>|\\(?:to|(?:long)?rightarrow|rightleftharpoons)\b/;
/** A letter, digit or underscore: what may not touch a formula on either side. */
const WORDISH = /[\p{L}\p{N}_]/u;

/** Reads the formula that starts at `i`, or null. Every symbol must be an element. `reaction`: the text has a reaction arrow. */
function readFormula(s: string, i: number, reaction: boolean): Formula | null {
  const pieces: Piece[] = [];
  let j = i;
  let depth = 0;
  for (;;) {
    const c = s[j];
    if ((c === '(' || c === '[') && /[A-Z]/.test(s[j + 1] ?? '')) {
      pieces.push({ t: 'open', v: c });
      depth++;
      j++;
      continue;
    }
    if ((c === ')' || c === ']') && depth > 0 && pieces.at(-1)?.t !== 'open') {
      pieces.push({ t: 'close', v: c });
      depth--;
      j++;
    } else if (c !== undefined && /[A-Z]/.test(c)) {
      const two = s.slice(j, j + 2);
      if (/^[A-Z][a-z]$/.test(two) && ELEMENTS.has(two)) { pieces.push({ t: 'el', v: two }); j += 2; }
      else if (ELEMENTS.has(c) && !/[a-z]/.test(s[j + 1] ?? '')) { pieces.push({ t: 'el', v: c }); j++; }
      else return null;
    } else if ((c === '=' || c === '≡') && /[A-Z]/.test(s[j + 1] ?? '') && depth === 0 && pieces.length) {
      pieces.push({ t: 'bond', v: c });
      j++;
      continue;
    } else break;
    // A count, also as a model writes TeX outside maths: "NH_4^+", "Hg_2^{2+}".
    const n = /^(?:_\{(\d+)\}|_(\d+)|(\d+))/.exec(s.slice(j));
    if (n) { pieces.push({ t: 'n', v: n[1] ?? n[2] ?? n[3], ...(n[3] ? {} : { sub: true }) }); j += n[0].length; }
  }
  if (depth !== 0 || !pieces.some((p) => p.t === 'el')) return null;
  const f: Formula = { pieces, end: j };
  const rest = s.slice(j);
  // The charge: "^{2-}", "^3-", "^+", a sign right after the formula ("NH4+", "Zn2+"), or " 2-" after a space ("SO4 2-").
  const m = /^\^\{(\d?[+-])\}/.exec(rest) ?? /^\^(\d?[+-])/.exec(rest) ?? /^([+-])/.exec(rest) ?? /^ (\d[+-])/.exec(rest);
  // In a reaction, a sign glued to one species and followed by the next one joins them: "CH4+ O2 → CO2+ H2O".
  const joins = m?.[0] === '+' && /^ +(?:\d+ *)?[A-Z([]/.test(rest.slice(1)) && reaction;
  if (m && !joins && !WORDISH.test(rest[m[0].length] ?? '') && !/^[+-]/.test(rest.slice(m[0].length))) {
    f.charge = m[1];
    f.end += m[0].length;
    // Digits before a bare sign: the charge of a lone element ("Zn2+"), the last digit of a longer count ("SO42-").
    const last = pieces.at(-1)!;
    if (m[0] === m[1] && m[1].length === 1 && last.t === 'n' && !last.sub) {
      const single = pieces.length === 2 && pieces[0].t === 'el';
      // After a bracketed complex the number is the complex's charge: "[Fe(CN)6]3-".
      const complex = pieces.at(-2)?.t === 'close' && pieces.at(-2)?.v === ']';
      if (single || complex) { f.charge = last.v + m[1]; pieces.pop(); }
      else if (last.v.length > 1) { f.charge = last.v.slice(-1) + m[1]; last.v = last.v.slice(0, -1); }
    }
  }
  const phase = /^\((?:s|l|g|aq)\)/.exec(s.slice(f.end));
  if (phase) { f.phase = phase[0]; f.end += phase[0].length; }
  return f;
}

/** Whether a read formula is one: element symbols with counts or a charge, and no count a chemist would not write. */
function isFormula(f: Formula, context: string): boolean {
  const counts = f.pieces.filter((p) => p.t === 'n').map((p) => p.v);
  if (!counts.every((n) => COUNT.test(n))) return false;
  if (f.charge && !/^(?:[2-9])?[+-]$/.test(f.charge)) return false;
  if (!counts.length && !f.charge) return false;
  // A group "(...)" carries a count or the charge, else its brackets are the sentence's own.
  const opens = f.pieces.findIndex((p) => p.t === 'open');
  if (opens === 0 && f.pieces.at(-1)?.t === 'close' && !f.charge) return false;
  const els = f.pieces.filter((p) => p.t === 'el');
  if (els.length === 1 && f.pieces.length === 2 && !f.charge && !f.phase) {
    const token = els[0].v + counts[0];
    return DIATOMIC.has(token) || (counts[0] === '2' && MO_CONTEXT.test(context));
  }
  // "C2V2" next to "C1V1" is a state, not a compound: held back when every symbol is a letter the line indexes. "H2O" next to "T1" is water.
  if (f.charge) return true;
  const indexed = indexedLetters(context);
  return !els.every((p) => indexed.has(p.v));
}

function render(f: Formula, plain: boolean): string {
  const sub = (n: string) => (plain ? [...n].map((c) => SUB[c]).join('') : n.length > 1 ? `_{${n}}` : `_${n}`);
  const body = f.pieces.map((p) => (p.t === 'n' ? sub(p.v) : p.t === 'bond' && p.v === '≡' && !plain ? '\\equiv ' : p.v)).join('');
  const charge = !f.charge ? '' : plain ? [...f.charge].map((c) => SUP[c]).join('') : f.charge.length > 1 ? `^{${f.charge}}` : `^${f.charge}`;
  return body + charge + (f.phase ?? '');
}

export interface ChemistryChange {
  /** 1-based line of the text. */
  line: number;
  before: string;
  after: string;
}

/**
 * The formulas of a line. `masked` is the line with what must not change blanked out, at the same offsets as `raw`.
 * A formula must not touch a letter, digit or underscore, nor a path, a backslash, a dollar sign or a hyphen before it.
 */
function replaceFormulas(raw: string, masked: string, plain: boolean, context: string): { text: string; found: { before: string; after: string }[] } {
  const found: { before: string; after: string }[] = [];
  // The arrow may also be in $...$, which `masked` blanks out as it does code and addresses.
  const reaction = REACTION.test(masked) || (raw.match(/\$[^$]*\$/g) ?? []).some((m) => REACTION.test(m));
  let out = '';
  let last = 0;
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i];
    if (!/[A-Z([\d]/.test(c)) continue;
    const prev = masked[i - 1] ?? ' ';
    if (WORDISH.test(prev) || /[\\$/@#&^{=.\-+]/.test(prev)) continue;
    // A coefficient ("2H+") is read with its formula; "1A", "3d5" and "2.3" are no formula.
    const coef = /^\d+(?=[A-Z([])/.exec(masked.slice(i))?.[0];
    if (/\d/.test(c) && !(coef && COUNT.test(coef))) continue;
    const f = readFormula(masked, i + (coef?.length ?? 0), reaction);
    if (!f || !isFormula(f, context)) continue;
    const next = masked[f.end] ?? ' ';
    // A period before a letter or digit ends no sentence: "CO2.svg" is a file name and "H2.5" a number.
    if (WORDISH.test(next) || /[\\$/^{(]/.test(next) || (next === '.' && WORDISH.test(masked[f.end + 1] ?? ''))) continue;
    const before = raw.slice(i, f.end);
    const after = plain ? `${coef ?? ''}${render(f, true)}` : `$${coef ? `${coef}\\,` : ''}\\mathrm{${render(f, false)}}$`;
    found.push({ before, after });
    out += raw.slice(last, i) + after;
    last = f.end;
    i = f.end - 1;
  }
  return { text: out + raw.slice(last), found };
}

/** A plain text, such as a figure's caption or alt text, with its formulas in Unicode: "SO4^2-" becomes "SO₄²⁻". */
export function chemistryPlain(text: string): { text: string; changes: { before: string; after: string }[] } {
  // A web address is no formula, and what is in $...$ is LaTeX already.
  const masked = text.replace(/\$[^$]*\$|\bhttps?:\/\/\S+|\bwww\.\S+/g, (m) => ' '.repeat(m.length));
  const r = replaceFormulas(text, masked, true, text);
  return { text: r.text, changes: r.found };
}

/**
 * A section's text with the formulas of its prose as inline maths and those of its figures' alt and caption in Unicode.
 * Maths, code, formula blocks, link targets, formula references, the attributes of other blocks (keys, file names, box
 * titles) and every other ::: line are left as they are.
 */
export function chemistryText(markdown: string): { text: string; changes: ChemistryChange[] } {
  const src = markdown.replace(/\r\n?/g, '\n').split('\n');
  const roles = lineRoles(src);
  const changes: ChemistryChange[] = [];
  for (const l of scan(markdown).lines) {
    const i = l.n - 1;
    if (l.kind === 'image-open' && roles[i] !== 'code') {
      src[i] = l.raw.replace(/\b(alt|caption)="([^"]*)"/g, (all, name: string, value: string) => {
        const r = chemistryPlain(value);
        for (const c of r.changes) changes.push({ line: l.n, ...c });
        return `${name}="${r.text}"`;
      });
      continue;
    }
    if (roles[i] !== 'prose' || !['text', 'list', 'heading', 'table'].includes(l.kind)) continue;
    const blank = (m: string) => ' '.repeat(m.length);
    // Link targets, formula references, web addresses and HTML stay as written.
    const masked = l.masked
      .replace(/\]\([^)]*\)/g, (m) => `]${blank(m.slice(1))}`)
      .replace(/\{\{[^}]*\}\}/g, blank)
      .replace(/\bhttps?:\/\/\S+|\bwww\.\S+|<(?!=>)[^>]*>/g, blank);
    const r = replaceFormulas(l.raw, masked, false, l.raw);
    for (const c of r.found) changes.push({ line: l.n, ...c });
    src[i] = r.text;
  }
  return { text: src.join('\n'), changes };
}

/** The file names (`x.svg` for `src="assets/x.svg"`) of the figures of a text, without the image lines inside code. */
export function figureFiles(markdown: string): string[] {
  const roles = lineRoles(markdown.replace(/\r\n?/g, '\n').split('\n'));
  const files = scan(markdown).lines.filter((l) => l.kind === 'image-open' && roles[l.n - 1] !== 'code').flatMap((l) => /\bsrc="assets\/([^"]+)"/.exec(l.raw)?.[1] ?? []);
  return [...new Set(files)];
}
