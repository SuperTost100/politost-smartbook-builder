// Texts that are not Markdown. The alt text of a figure is plain text. A caption and the name of a numbered formula are plain
// text that can hold formulas in $...$.

const SUP: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ', x: 'ˣ' };
const SUB: Record<string, string> = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎', a: 'ₐ', e: 'ₑ', h: 'ₕ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', o: 'ₒ', p: 'ₚ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ' };
const SYMBOLS: Record<string, string> = {
  to: '→', infty: '∞', cdot: '·', times: '×', le: '≤', leq: '≤', ge: '≥', geq: '≥', neq: '≠', ne: '≠', approx: '≈', sim: '∼',
  in: '∈', pm: '±', mp: '∓', Rightarrow: '⇒', iff: '⇔', forall: '∀', exists: '∃', ldots: '…', dots: '…', circ: '∘', partial: '∂',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', varepsilon: 'ε', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ',
  sigma: 'σ', tau: 'τ', varphi: 'φ', phi: 'φ', omega: 'ω', Delta: 'Δ', Sigma: 'Σ', Omega: 'Ω',
};
const SETS: Record<string, string> = { R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ' };

function script(body: string, map: Record<string, string>, mark: string) {
  const chars = [...body];
  return chars.every((c) => map[c]) ? chars.map((c) => map[c]).join('') : `${mark}${body.length > 1 ? `(${body})` : body}`;
}

function convertMath(tex: string): string {
  let s = tex;
  for (let i = 0; i < 4; i++) s = s.replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, (_, a, b) => `${/^\w+$/.test(a) ? a : `(${a})`}/${/^\w+$/.test(b) ? b : `(${b})`}`);
  s = s.replace(/\\sqrt\{([^{}]*)\}/g, '√($1)').replace(/\\mathbb\{(\w)\}/g, (_, c) => SETS[c] ?? c);
  s = s.replace(/\\(?:left|right|big|Big|bigl|bigr)\s*/g, '').replace(/\\[,;!: ]/g, ' ').replace(/\\(?:operatorname|mathrm|text)\{([^{}]*)\}/g, '$1');
  s = s.replace(/\\([A-Za-z]+)/g, (_, cmd) => SYMBOLS[cmd] ?? cmd);
  s = s.replace(/\^\{([^{}]*)\}|\^(\S)/g, (_, a, b) => script(a ?? b, SUP, '^'));
  s = s.replace(/_\{([^{}]*)\}|_(\S)/g, (_, a, b) => script(a ?? b, SUB, '_'));
  return s.replace(/[{}]/g, '').replace(/\s*([→⇒⇔])\s*/g, '$1').replace(/\s+/g, ' ').trim();
}

/** Turns "La funzione $\\frac{\\sin x}{x}$" into "La funzione sin x/x". Quotes become typographic so they cannot end an attribute. */
export function latexToPlain(text: string): string {
  return text
    .replace(/\$\$([\s\S]*?)\$\$|\$([^$]*)\$/g, (_, a, b) => convertMath(a ?? b))
    .replace(/"/g, '”')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Splits a text at its formulas: the odd parts are formulas in single dollars. "$x$$y$" holds two of them. */
const mathParts = (text: string) => text.split(/(\$\$[^$\n]+\$\$|\$[^$\n]+\$)/).map((part, i) => (i % 2 ? part.replace(/^\$\$|\$\$$/g, '$') : part));

/** What a command takes: a group, with two more inside it at most, or one letter or digit. */
const ARG = String.raw`\s*(?:\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}|[A-Za-z\d])`;
/** A command after "_" or "^", with its arguments: "_\theta", "_\mathrm{eff}", "_\frac{1}{2}", "_\mathbb R". */
const SCRIPT_COMMAND = new RegExp(String.raw`([_^])(\\(?:[dt]?(?:frac|binom)|overset|underset|stackrel)(?![A-Za-z])${ARG}${ARG}`
  + String.raw`|\\sqrt(?![A-Za-z])\s*(?:\[[^\]]*\])?${ARG}`
  + String.raw`|\\(?:math[a-z]+|text[a-z]*|operatorname|(?:wide)?(?:hat|tilde|check)|bar|vec|d?dot|acute|grave|breve|(?:over|under)(?:line|brace|(?:left|right)arrow)|boldsymbol|bm|pmb)(?![A-Za-z])${ARG}|\\[A-Za-z]+)`, 'g');

/**
 * A figure caption for the reader, which draws the formulas in $...$. They stay as they are, and in the words around them a
 * bare "E_n" or "n^2" becomes "Eₙ" or "n²", as in captionToPlain. A command after "_" or "^" gets braces: a reader from before
 * format 1.6 checks a caption with its backslashes doubled, and refuses the whole book over "$v_\theta$" but not "$v_{\theta}$".
 */
export function captionText(text: string): string {
  return mathParts(text)
    .map((part, i) => (i % 2 ? `$${part.slice(1, -1).trim().replace(SCRIPT_COMMAND, '$1{$2}')}$` : unicodeScripts(part)))
    .join('')
    .replace(/"/g, '”')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The name of a numbered formula: a caption without the braces that hold one symbol ("\mathbb{R}" is "\mathbb R"), because the
 * first "}" would end the attributes of the block. A longer exponent or subscript goes between \bgroup and \egroup, which KaTeX
 * reads as braces there ("x^{-\alpha}"), but not after a command: "\frac{a+b}{2}" keeps its braces, and the lint reports it.
 */
export function formulaLabel(text: string): string {
  return mathParts(captionText(text))
    .map((part, i) => (i % 2 ? part.replace(/(\\[A-Za-z]+)?\{(\\[A-Za-z]+|[^{}\\\s])\}/g, (_, cmd: string | undefined, one: string) => `${cmd ? `${cmd} ` : ''}${one}${one.startsWith('\\') ? ' ' : ''}`)
      .replace(/([_^])\{([^{}]*)\}/g, '$1\\bgroup $2\\egroup ') : part))
    .join('');
}

/** The first notation a reader would see raw in a caption or a formula name: "x_bar", "V^gamma", "x0", a LaTeX command or a lone "$". */
export function rawNotation(text: string): string | null {
  for (const [i, part] of mathParts(captionText(text)).entries()) {
    if (i % 2) continue;
    if (part.includes('$')) return '$';
    const words = part.split(/\s+/).filter((w) => !ADDRESS.test(w));
    const word = words.find((w) => RAW.test(w));
    if (word) return word;
    const plain = PLAIN_INDEX.exec(words.join(' ').replace(NAME, (m) => '-'.repeat(m.length)));
    if (plain) return plain[0];
  }
  return null;
}

/**
 * Caption text where only plain text fits: formulas lose their LaTeX, and a bare "E_n" or "n^2" (the way a model writes a caption) becomes "Eₙ" or "n²". A subscript whose letters Unicode has no form for
 * (b, c, d, f, g, q, w, y, z) stays as written, because a half-converted subscript reads worse. An exponent is
 * converted whole or not at all, so "e^-kt" stays and never becomes "e⁻kt".
 */
export function captionToPlain(text: string): string {
  return unicodeScripts(latexToPlain(text));
}

function unicodeScripts(text: string): string {
  return text
    .split(/(\s+)/)
    .map((word) => (ADDRESS.test(word) ? word : word
      .replace(/\^([+-]?\d+(?![\p{L}\p{N}]|[.,]\d)|[+-]?[nix](?![\p{L}\p{N}])|[+-](?![\p{L}\p{N}(]))/gu, (_, a: string) => [...a].map((c) => SUP[c]).join(''))
      .replace(SUBSCRIPT, (m, base: string, a: string) => ([...a].every((c) => SUB[c]) ? base + [...a].map((c) => SUB[c]).join('') : m))))
    .join('');
}

// A web address, also without its "https://", or a file name ("assets/plot_1.png", "(plot-x0.svg).") is never a formula.
const ADDRESS = /:\/\/|^\W*www\.|\.[a-z]{2,4}\W*$|^\W*[\w-]+(?:\.[\w-]+)*\.[a-z]{2,4}\//i;
// A subscript hangs on a symbol of one or two letters ("E_n", "ΔH_vap", "σ*_1s") or on a closing bracket ("[A]_0").
// A longer word before the underscore is a name, such as the user name in a photo credit ("Anna_123").
const SUBSCRIPT = /((?<!\p{L})\p{L}{1,2}\*?|[\])])_([0-9a-z]+)/gu;
// "x_bar", "1/x^alpha", "e^{-t}" and "\alpha", but not "un nome_file" or "Anna_123".
const RAW = /\S\^\S|(?<!\p{L})\p{L}{1,2}\*?_[\p{L}\p{N}{(]|[\])]_[\p{L}\p{N}{(]|\\[A-Za-z()[\]]/u;
// "x0", "γ1(u)", "m2/m1", "S5", "AX2E2", "omega" and "gamma = 3", but not "CC0", "SF₂" or "raggi gamma". "A4" is a paper size.
const PLAIN_INDEX = /(?<![\p{L}\p{N}])(?:(?!A\d)\p{L}\d(?![\p{L}\p{N}])|\p{Lu}\p{L}?\d+\p{Lu}|(?:phi|theta|omega)(?!\p{L})|(?:alpha|beta|gamma|delta|lambda|sigma)(?=\s*[=(]))/u;
// Names with the shape of an indexed symbol: "vitamina B6", "vitamine D3 e K2", "Figura B2", "motore V8", "H1N1", "il G7".
// Only the word in front tells "motore V8" from the voltage V8, or "il G7" from the conductance G7, so a name is one of these
// words and what follows it. A symbol with a number after it ("vitamina B6 e T1 = 3", but not "vitamina B6 = piridossina") is never part of the name.
const NAME = new RegExp(String.raw`(?<!\p{L})(?:[Vv]itamin[aei]?s?|[Ff]igur[ae]s?|[Ff]ig\.|[Tt]abell[ae]|[Tt]ab\.|[Tt]ables?|[Aa]ppendic[ei]|[Aa]ppendix|[Aa]llegat[oi]|[Mm]otor[ei]|[Ee]ngines?)`
  + String.raw` \p{Lu}\d(?!\s*[=<>]\s*[-+\d])(?:(?:, | e | ed | o | and | or )\p{Lu}\d(?!\s*[=<>]\s*[-+\d]))*(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])H\dN\d(?![\p{L}\p{N}])`
  + String.raw`|(?<=(?<!\p{L})(?:[Ii]l|[Dd]el|[Aa]l|[Dd]al|[Nn]el|[Ss]ul|[Tt]he|[Vv]ertice|[Ss]ummit) )G[78](?:(?: e | ed | o | and | or )G[78])*(?![\p{L}\p{N}]|\s*[-+*/·=(<>])`, 'gu');
