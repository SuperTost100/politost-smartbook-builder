// The labels of a plot. A model writes them as plain text ("x_bar", "e^(-gamma t)", "v0", "CO2"), so the picture draws their
// indices and exponents, and Greek letters written by name become letters. SVG cannot hold KaTeX, so this covers only what
// fits on one line of text.

export interface LabelRun { text: string; kind: 'n' | 'sub' | 'sup' }

const GREEK: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', kappa: 'κ', lambda: 'λ', mu: 'μ',
  nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};
// As a command only: "chi" and "to" are words, "psi" is a unit of pressure.
const COMMANDS: Record<string, string> = {
  ...GREEK, chi: 'χ', psi: 'ψ', to: '→', infty: '∞', cdot: '·', times: '×', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', pm: '±', sqrt: '√',
};
const NAMES = new RegExp(`(?<!\\p{L})(?:${Object.keys(GREEK).join('|')})(?!\\p{L})`, 'gu');

const ELEMENT = '(?:H[efgos]?|Li|B[aehikr]?|C[adeflmnorsu]?|N[abdeiop]?|O[gs]?|F[elmr]?|M[cgnot]|A[cglmrstu]|S[bcegimnr]?|P[abdmortu]?|K[r]?|T[abcehilms]|V|Z[nr]|G[ade]|R[abefghnu]|Yb?|I[nr]?|Xe|L[aruv]|D[bsy]|E[rsu]|W|U)';
// Where a charge ends: "Cu2+/Cu", "2 Ag+", but not "SO4-x".
const END = '(?=$|[\\s,;:)\\]/])';
const START = '(?<![\\p{L}\\p{N}_^])(\\d*)';
const CHARGES: [RegExp, string][] = [
  // "SO42-" is SO₄ with charge 2−, "NH4+" is NH₄ with charge +, "Cu2+" is Cu with charge 2+.
  [new RegExp(`${START}((?:${ELEMENT}\\d?)*${ELEMENT}${ELEMENT}\\d)(\\d[+\\-−])${END}`, 'gu'), '$1$2^{$3}'],
  [new RegExp(`${START}((?:${ELEMENT}\\d{0,2}){2,})([+\\-−])${END}`, 'gu'), '$1$2^{$3}'],
  [new RegExp(`${START}((?=[A-Z][a-z])${ELEMENT})(\\d[+\\-−])${END}`, 'gu'), '$1$2^{$3}'],
  // "Cl-", "Na+" and "H+", but not "F+ 1", nor "V+" or "O2-", which can be a sign on the line.
  [new RegExp(`${START}((?=[A-Z][a-z])${ELEMENT}|[HFIK](?![+\\-−] +(?:\\d|\\((?!(?:s|l|g|aq)\\))|\\p{Lu}(?!\\p{L}))))([+\\-−])${END}`, 'gu'), '$1$2^{$3}'],
  [new RegExp(`(\\])()(\\d?[+\\-−])${END}`, 'gu'), '$1$2^{$3}'],
];

/** The text with its letters and signs, still with "_" and "^". */
function letters(text: string): string {
  const named = text
    .replace(/\$([^$]*)\$/g, '$1')
    .replace(/\\([A-Za-z]+)/g, (all, name: string) => (Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : all))
    .replace(NAMES, (name) => GREEK[name])
    // "Delta G" is one symbol, "Delta di Dirac" is not.
    .replace(/Δ (?=\p{Lu}(?!\p{L}))/gu, 'Δ')
    .replace(/(?<!\p{L})(?:sqrt|radice(?: di)?) ?(?=\()/gu, '√')
    .replace(/<=>/g, '⇌').replace(/<=/g, '≤').replace(/>=/g, '≥').replace(/>>/g, '≫').replace(/<</g, '≪')
    .replace(/(?<!\p{L})(\p{L})_(?:bar(?!\p{L})|\{bar\})/gu, '$1\u0304');
  return CHARGES.reduce((t, [re, to]) => t.replace(re, to), named);
}

const SUB = /^(?:\p{L}+\d*|\d+)(?:,\d+(?![\d.,]))?/u;
/** A sign, a number, letters. The sign of an ion follows the number ("Ca^2+"), where nothing else does: "x^2+2" is a sum. */
const SUP = /^(?:\d+[+\-−](?=$|[\s,;:)\]/])|[+\-−](?:\d+(?:[.,]\d+)?)?\p{L}*|\d+(?:[.,]\d+)?|\p{L}+|\*)/u;

/** What "_" or "^" at `at` raises or lowers, and how many characters it takes. Brackets around an exponent are not drawn. */
function script(text: string, at: number): { body: string; used: number } | null {
  const rest = text.slice(at + 1);
  const m = (text[at] === '_' ? SUB : SUP).exec(rest);
  const sign = text[at] === '^' && /^[+\-−]/.test(rest) ? rest[0] : '';
  const open = rest[sign.length];
  const close = open === '{' ? '}' : open === '(' && text[at] === '^' ? ')' : null;
  if (close) {
    let depth = 0;
    for (let i = sign.length; i < rest.length; i++) {
      if (rest[i] === open) depth++;
      else if (rest[i] === close && --depth === 0) {
        const inner = rest.slice(sign.length + 1, i);
        return inner.trim() ? { body: sign ? `${sign}(${inner})` : inner, used: i + 2 } : null;
      }
    }
    return null;
  }
  return m && m[0] ? { body: m[0], used: m[0].length + 1 } : null;
}

// "N/m2", "m3/s", "m/s2", "(m2)" and "10 m2" are units, so their digit stays on the line. "m2" elsewhere is a mass.
const UNIT = '(?<=\\p{L}\\/)[ms][23]|(?<=(?:^|\\s)\\()m[23](?:\\)|\\/(?:s|h|min|mol|kg)(?!\\p{L}))|(?<=\\d )m[23]|m[23]\\/(?:s|h|min|mol)(?![\\p{L}\\d])';
// "v0", "θ1", "v1,fin", then "H2O", "2 AsH3", then the 3 of "Al2(SO4)3" and the 0 of "[CO]0".
const INDEX = new RegExp(
  `(?<![\\p{L}\\p{N}_^])(?!${UNIT})\\p{L}\\d{1,2}(?:,\\p{L}{2,})?(?![\\p{L}\\p{N}]|[.,]\\d)`
  + `|(?<![\\p{L}_^])(?:${ELEMENT}\\d{0,2})+(?![\\p{L}\\p{N}]|[.,]\\d)`
  + `|(?<=\\((?:${ELEMENT}\\d{0,2}){1,6})\\)\\d{1,2}(?!\\d)|\\]\\d{1,2}(?!\\d)`, 'gu');

function indices(text: string): LabelRun[] {
  const out: LabelRun[] = [];
  let at = 0;
  for (const m of text.matchAll(INDEX)) {
    for (const d of m[0].matchAll(/\d+(?:,\p{L}+)?/gu)) {
      const start = m.index + d.index;
      out.push({ text: text.slice(at, start), kind: 'n' }, { text: d[0], kind: 'sub' });
      at = start + d[0].length;
    }
  }
  out.push({ text: text.slice(at), kind: 'n' });
  return out;
}

const RAISED: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻' };
/** An exponent inside an exponent, which a run cannot raise again: "-x^2" becomes "-x²". */
const nested = (body: string) => body.replace(/\^(?:\{(-?\d+)\}|(-?\d+))/g, (_, a?: string, b?: string) => [...(a ?? b)!].map((c) => RAISED[c]).join(''));

/** A label as runs on the line, below it and above it. */
export function labelRuns(label: string): LabelRun[] {
  const text = letters(label);
  const out: LabelRun[] = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '_' && text[i] !== '^') continue;
    const s = script(text, i);
    if (!s) continue;
    out.push(...indices(text.slice(from, i)), { text: text[i] === '^' ? nested(s.body).replace(/-/g, '−') : s.body, kind: text[i] === '_' ? 'sub' : 'sup' });
    from = i + s.used;
    i = from - 1;
  }
  out.push(...indices(text.slice(from)));
  return out.filter((r) => r.text);
}

const SCRIPT = 0.72;

/** Width of a string in a wide sans-serif font (DejaVu Sans), so a label also fits in the narrower ones. */
function width(text: string, size: number): number {
  let w = 0;
  for (const ch of text) {
    if (/\p{M}/u.test(ch)) continue;
    w += /[iljI.,;:'|()[\] ]/.test(ch) ? 0.36 : /[mwMW→≫≪]/.test(ch) ? 0.98 : /[+=<>≤≥≈−×∞]/.test(ch) ? 0.84 : /\p{Lu}/u.test(ch) ? 0.74 : 0.62;
  }
  return w * size;
}

/** Width of a label with its indices and exponents drawn smaller. */
export const labelWidth = (label: string, size: number): number =>
  labelRuns(label).reduce((w, r) => w + width(r.text, r.kind === 'n' ? size : size * SCRIPT), 0);

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const px = (n: number) => String(Math.round(n * 100) / 100);

/** A label as the content of an SVG <text>. Raised and lowered tspans work in every renderer, unlike baseline-shift. */
export function labelSvg(label: string, size: number): string {
  let shift = 0;
  return labelRuns(label).map((r) => {
    const target = r.kind === 'sub' ? size * 0.22 : r.kind === 'sup' ? -size * 0.38 : 0;
    const dy = target - shift;
    shift = target;
    const attrs = (dy ? ` dy="${px(dy)}"` : '') + (r.kind === 'n' ? '' : ` font-size="${px(size * SCRIPT)}"`);
    return attrs ? `<tspan${attrs}>${esc(r.text)}</tspan>` : esc(r.text);
  }).join('');
}
