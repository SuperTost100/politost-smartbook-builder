import katex from 'katex';
import { BOX_NAMES, isValidAssetPath, parseChapterMarkdown, validateChapter } from '@politost/content-core';
import { digitCommas } from './decimalComma.ts';
import type { LintFinding } from './types.ts';
import { boxIdKey, boxOpening, lineRoles, repeatedLabelLines, splitBlocks } from './blocks.ts';
import { GENERATOR_MARKUP } from './sanitize.ts';
import { extractMath, isTableSeparator, parseAttrs, scan, type LineKind, type Scan, type ScannedLine } from './scan.ts';

// ---------------------------------------------------------------------------------------------
// Rule ids (stable, used by the UI)
// ---------------------------------------------------------------------------------------------

export const LINT_RULES = [
  'formula-malformed',
  'meta-leak',
  'bold-unpaired',
  'formula-ref-unknown',
  'colon-dangling',
  'unicode-math',
  'code-fence',
  'math-mixed',
  'math-blank-line',
  'katex',
  'heading-level',
  'image',
  'table',
  'language-drift',
  'empty-section',
  'duplicate-ide',
  'duplicate-graph',
  'section-ref-unknown',
  'exercise-fence',
  'placeholder',
  'difficulty-decoration',
  'literal-escape',
  'stray-digit-wrap',
  'ref-scheme',
  'foreign-script',
  'prose-tilde',
  'list-start',
  'decimal-comma',
  'double-period',
  'duplicate-exercise',
  'same-data-exercise',
  'box',
  'box-cut',
  'box-indented',
  'fence-stray',
  'formula-in-link',
  'formula-unresolved',
  'image-plain-text',
  'exam-stats',
  'label-repeated',
  'proof-repeated',
  'box-heading',
  'sentence-long',
  'example-handwave',
] as const;
export type LintRule = (typeof LINT_RULES)[number];

export interface LintSectionOptions {
  sectionId: string;
  language: string;
  /** Book-wide set of formula keys. Without it, @key refs are not checked against the book. */
  knownFormulaKeys?: Set<string>;
  /** Rule ids to skip (used by the compiler, which reports reference problems itself). */
  skipRules?: string[];
  /** The section's role in the outline. The exam-stats rule runs only on a chapter's closing 'exam-guide' section. */
  role?: 'content' | 'exam-guide';
}

/** Quality lints on source-dialect Markdown for one section. language: book language code. */
export function lintSection(markdown: string, opts: LintSectionOptions): LintFinding[] {
  return lintText(markdown, {
    file: opts.sectionId,
    mode: 'source',
    language: opts.language,
    knownKeys: opts.knownFormulaKeys,
    skip: new Set(opts.skipRules ?? []),
    examGuide: opts.role === 'exam-guide',
  });
}

/** Lints for one part (statement, hint or solution) of a question written in source dialect. */
export function lintQuestionText(markdown: string, opts: { file: string; language: string; knownFormulaKeys?: Set<string>; skipRules?: string[] }): LintFinding[] {
  return lintText(markdown, { file: opts.file, mode: 'question', language: opts.language, knownKeys: opts.knownFormulaKeys, skip: new Set(opts.skipRules ?? []) });
}

/**
 * Difficulty marks a writer copies into an exercise: star runs, "(**)", "(facile)", "Difficoltà: ★★". Matched at the start of a
 * line after an optional list marker. A single "*" (a bullet) and "**word" (bold) never match.
 */
const DECORATION_BODY = String.raw`(?:[★☆⭐]+|\(\s*\*{1,5}\s*\)|\[\s*\*{1,5}\s*\]|\*{2,5}(?=\s)|[(\[]\s*(?:difficolt[àa]\s*:?\s*)?(?:facile|medio|media|difficile|easy|medium|hard|difficult)\s*[)\]]|difficolt[àa]\s*:\s*(?:[★☆⭐]+|\*{1,5}(?!\*)|facile|medio|media|difficile))[ \t:.\-–—]*`;
const DECORATION_LINE = new RegExp(String.raw`^(\s*(?:[-*+]\s+|\d+[.)]\s+)?)${DECORATION_BODY}`, 'i');

/** The text without difficulty decoration at the start of each line. */
export function stripDifficultyDecoration(text: string): string {
  // Lines inside a display formula are math: "(*)" there is an equation tag, not a difficulty mark.
  const math = new Set(scan(text).lines.filter((l) => l.kind === 'math' || l.kind === 'formula-body').map((l) => l.n));
  return text.replace(/\r\n?/g, '\n').split('\n').map((line, i) => {
    const m = math.has(i + 1) ? null : DECORATION_LINE.exec(line);
    return m ? m[1] + line.slice(m[0].length) : line;
  }).join('\n');
}

/** Removes the last "**" of every prose line that has an odd number of them (the bold-unpaired rule), outside math and inline code. */
export function dropUnpairedBold(markdown: string): string {
  const src = markdown.replace(/\r\n?/g, '\n').split('\n');
  for (const l of scan(markdown).lines) {
    if (!['text', 'list', 'heading', 'table'].includes(l.kind)) continue;
    const at = [...l.masked.matchAll(/\*\*/g)].map((m) => m.index!);
    if (at.length % 2 === 0) continue;
    const i = at[at.length - 1];
    src[l.n - 1] = src[l.n - 1].slice(0, i) + src[l.n - 1].slice(i + 2);
  }
  return src.join('\n');
}

// ---------------------------------------------------------------------------------------------
// Text rules
// ---------------------------------------------------------------------------------------------

type Mode = 'source' | 'chapter' | 'exercises' | 'question';

interface TextLintOptions {
  file: string;
  mode: Mode;
  language?: string;
  knownKeys?: Set<string>;
  skip?: Set<string>;
  /** The text is a chapter's exam guide: the exam-stats rule applies. */
  examGuide?: boolean;
}

const SEVERITY: Record<string, LintFinding['severity']> = {
  'formula-malformed': 'blocker',
  katex: 'blocker',
  'formula-ref-unknown': 'blocker',
  'formula-in-link': 'blocker',
  'formula-unresolved': 'blocker',
  'section-ref-unknown': 'blocker',
  'meta-leak': 'blocker',
  'code-fence': 'blocker',
  image: 'blocker',
  'exercise-fence': 'blocker',
  placeholder: 'blocker',
  'literal-escape': 'blocker',
  'stray-digit-wrap': 'blocker',
  'ref-scheme': 'blocker',
  box: 'blocker',
  'foreign-script': 'major',
  'prose-tilde': 'major',
  'list-start': 'major',
  'decimal-comma': 'major',
  'colon-dangling': 'major',
  'unicode-math': 'major',
  'bold-unpaired': 'major',
  'difficulty-decoration': 'major',
  'image-plain-text': 'major',
  'box-cut': 'major',
  'box-indented': 'major',
  'fence-stray': 'major',
  'language-drift': 'major',
  'duplicate-ide': 'major',
  'duplicate-graph': 'major',
  'heading-level': 'minor',
  'math-mixed': 'minor',
  'math-blank-line': 'minor',
  table: 'minor',
  'empty-section': 'minor',
  'double-period': 'minor',
  'duplicate-exercise': 'minor',
  'same-data-exercise': 'minor',
  'exam-stats': 'major',
  'label-repeated': 'major',
  'proof-repeated': 'major',
  'box-heading': 'major',
  'sentence-long': 'minor',
  'example-handwave': 'minor',
};

function quoteOf(s: string, max = 200): string {
  const t = s.trim().replace(/\s+/g, ' ');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function mk(rule: LintRule, file: string, message: string, line?: number, quote?: string, severity?: LintFinding['severity']): LintFinding {
  const f: LintFinding = { rule, severity: severity ?? SEVERITY[rule] ?? 'minor', message, file };
  if (line !== undefined) f.line = line;
  if (quote !== undefined) f.quote = quoteOf(quote);
  return f;
}

export function langOf(language: string | undefined): 'it' | 'en' | null {
  const l = (language ?? '').trim().toLowerCase();
  if (/^(it|ita)/.test(l)) return 'it';
  if (/^(en|eng)/.test(l)) return 'en';
  return null;
}

const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const NUMERIC_ID_RE = /^\d+\.\d+$/;

// -- meta leak ---------------------------------------------------------------------------------

interface MetaPattern {
  test: (line: string) => boolean;
  why: string;
}
const re = (r: RegExp) => (line: string) => r.test(line);

const META_PATTERNS: MetaPattern[] = [
  { test: re(/(Riepilogo|Sintesi|Sommario|Riassunto)\s+del\s+lavoro\s+svolto/i), why: 'summary of the work done' },
  { test: re(/\b(Il testo sorgente è stato|Ho riscritto|Sono stati inseriti \d+ blocchi)/i), why: 'commentary on the rewrite' },
  { test: re(/\bNON includere\b/), why: 'prompt instruction leaked' },
  { test: re(/\btesto sorgente\b/i), why: 'mentions the "source text"' },
  { test: re(/\b(?:il|questo|quel)\s+(?:testo|paragrafo|contenuto|brano)\s+(?:sorgente|originale|originario|di partenza)\s+(?:è stato|è stata|sono stati)\b/i), why: 'commentary on the rewrite' },
  { test: re(/\bho\s+(?:riscritto|riformulato|rielaborato|riadattato|parafrasato|rispettato i vincoli|strutturato il)\b/i), why: 'first-person commentary on the rewrite' },
  { test: re(/^\s*(?:\*\*)?Ecco(?:\s+qui|\s+di seguito)?\s+(?:la|una|il|un|lo)?\s*(?:nuov[oa]\s+|rielaborat[oa]\s+|riscritt[oa]\s+|riformulat[oa]\s+|corrett[oa]\s+)?(?:versione|testo|paragrafo|riscrittura|rielaborazione|bozza)\b/i), why: 'chat-style lead-in' },
  { test: (l) => /\bcome richiesto\b/i.test(l) && /\b(ho|abbiamo|versione|testo|paragraf\w*|prompt|istruzion\w*)\b/i.test(l), why: '"come richiesto" about the writing task' },
  { test: re(/\bin questa versione\b[^.\n]*\b(?:ho|abbiamo|è stato|sono stati|sono state|rispetto|originale|sorgente)\b/i), why: 'commentary on the version' },
  { test: re(/\b(?:testo|paragrafo|contenuto|versione|spiegazione)\b[^.\n]{0,60}\b(?:riformulat|riscritt|rielaborat|riadattat|parafrasat)\w*/i), why: 'commentary on the rewrite' },
  { test: re(/^\s*(?:\*\*)?(?:Certo|Certamente|Va bene|Perfetto)[!,.]\s+(?:ecco|ho|di seguito)\b/i), why: 'chat-style lead-in' },
  { test: re(/^\s*(?:\*\*)?(?:Here(?:'s| is| are)|Below is|Sure[,!]|Certainly[,!]|Of course[,!])\s[^.\n]{0,80}\b(?:rewritten|revised|rewrite|rephrased|version|text|paragraph|draft)\b/i), why: 'chat-style lead-in' },
  { test: (l) => /\bas requested\b/i.test(l) && /\b(I|I've|here|below|version|text|paragraph|rewritten|revised|draft)\b/i.test(l), why: '"as requested" about the writing task' },
  { test: re(/\bI(?:'ve| have)\s+(?:rewritten|rephrased|revised|reformulated|kept|added|inserted|followed|preserved|removed|corrected)\b|\bI\s+(?:rewrote|rephrased|reformulated|revised)\b/), why: 'first-person commentary on the rewrite' },
  { test: re(/\bin this (?:version|rewrite|revision)\b/i), why: 'commentary on the version' },
  { test: re(/\bsource text\b|\boriginal text (?:has|was) been\b/i), why: 'mentions the "source text"' },
  { test: re(/^\s*(?:\*\*)?(?:Note|Nota)(?:\*\*)?\s*:\s*(?:I\b|I'|this (?:version|text|rewrite)|the (?:source|original) text|ho\b|il testo|questa versione|le formule numerate|i blocchi)/i), why: 'note addressed to the user' },
  { test: re(/\bvincoli strutturali dello Smartbook\b|\bil paragrafo inizia con l'intestazione\b/i), why: 'commentary on the format rules' },
  // The writer talking to the reader about the author's notes ("non riportato nelle note"): the reader has no notes, and a gap is for the alignment check.
  // The nouns name the author's material. A bare "fonti" or "materiale" is physics (voltage sources, a conductor's material), so neither counts alone.
  // "fonti" and the English "sources" and "material" count only when they are said to state or contain something, or are cited ("secondo", "according to"): "the given sources are ideal" is a circuit.
  { test: re(/\b(?:riportat|present|contenut|citat|trattat|inclus|indicat|menzionat|fornit|coper)\w*(?:\s+\w+){0,3}\s+(?:nelle|dalle|nei|dai|negli|dagli|nel|dal)\s+(?:note|appunti|dispense|evidenze|evidenza|materiale\s+(?:fornito|didattico|del\s+corso)|materiali\s+(?:forniti|didattici|del\s+corso))\b(?!\s+(?:a\s+pi[eè]|a\s+margine|di\s+(?:pagina|chiusura)))/i), why: 'tells the reader what its sources contain' },
  { test: re(/\b(?:materiale|materiali|evidenza|evidenze|appunti|note)\s+(?:fornit[oaie]|a\s+disposizione)\b|\bsecondo\s+(?:le\s+)?fonti\s+(?:fornite|a\s+disposizione)\b|\bfonti\s+(?:fornite|a\s+disposizione)\s+non\s+(?:riportano|indicano|specificano|menzionano|contengono|trattano|dicono|danno|forniscono)\b|\b(?:secondo|dalle|nelle|negli)\s+(?:le\s+)?(?:note|appunti)\s+(?:del\s+corso|fornit\w+)\b/i), why: 'tells the reader what its sources contain' },
  { test: re(/\b(?:the|these)\s+(?:provided|supplied|given|course)\s+(?:notes|evidence)\b|\baccording\s+to\s+(?:the|these)\s+(?:provided|supplied|given|course)\s+(?:materials?|sources)\b|\b(?:the|these)\s+(?:provided|supplied|given|course)\s+(?:materials?|sources)\s+(?:(?:do(?:es)?\s+not|don't|doesn't|never)\s+)?(?:state|say|mention|cover|contain|define|give|report|list|specify|include)\b|(?:\bnot|n't)\s+(?:\w+\s+){0,2}(?:covered|included|mentioned|stated|given|provided|reported|contained|present)\s+in\s+the\s+(?:(?:course|provided|supplied)\s+)?(?:notes|material|materials|evidence)\b/i), why: 'tells the reader what its sources contain' },
];

const META_INLINE_CODE = /`[^`]*(?:## p\d+|:::formula|:::exercise|\{\{formula)[^`]*`/;

/** A LaTeX command that starts with n or t, at the start of the text: a backslash followed by it is no escaped line break or tab. */
export const LATEX_COMMAND_N_T = /^\\(?:nu|neq?|nabla|ni|notin|not|nless|ngtr|nleq|ngeq|nmid|nparallel|nsim|ncong|nexists|nrightarrow|nleftarrow|text(?:bf|it|rm|sf|tt|normal|up)?|tau|theta|times|to|top|tan|tanh|tilde|therefore|triangle\w*|tag|tbinom|tfrac)(?![A-Za-z])/;

// -- exam statistics and archive talk ----------------------------------------------------------

// The exam guide says how often the exam asks a chapter with one word the builder computes. A count of sessions, a share of
// them, or a sentence about the exam papers the author collected tells the reader about the archive, not about the exam.
// Dated examples ("Esame del 13 giugno 2025, esercizio 1") and exercise numbers are fine: no pattern counts those.
const NUM_IT = String.raw`(?:\d+|due|tre|quattro|cinque|sei|sette|otto|nove|dieci|undici|dodici|tredici|quattordici|quindici|sedici|diciassette|diciotto|diciannove|(?:vent|trent|quarant|cinquant|sessant|settant|ottant|novant)\p{L}*|cento)`;
const NUM_EN = String.raw`(?:\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:-\p{L}+)?|hundred)`;
/** Sessions and their synonyms: what a count of the archive counts. "prove" is left out: "le due prove" is the exam format. */
const SESSIONS_IT = String.raw`(?:sessioni|sessione|tracce|traccia|appelli|appello|temi\s+d['’]esame|tema\s+d['’]esame|esami|esame)`;
/** What a sentence about the archive talks about: its sessions, papers and questions. */
const PAPERS_IT = String.raw`(?:sessioni|sessione|tracce|traccia|testi|testo|enunciati|enunciato|domande|domanda|quesiti|quesito|esercizi|prove|temi|esami|appelli|argomenti)`;
const PAPERS_EN = String.raw`(?:sessions|session|papers|paper|texts|text|statements|questions|exercises|exams|sittings)`;
const W = String.raw`[\p{L}'’]+`;
const B = String.raw`(?<![\p{L}\d])`;
const E = String.raw`(?![\p{L}\d])`;
const rx = (s: string) => new RegExp(s, 'iu');

const EXAM_STATS_IT: { re: RegExp; why: string }[] = [
  // Counts: "20 delle 83 sessioni", "14 di queste 20 sessioni", "18 sessioni d'esame su 83", "tre volte su dieci", "3 su 4 sessioni".
  { re: rx(`${B}${NUM_IT}\\s+(?:delle|degli|dei|di\\s+queste|di\\s+questi)\\s+${NUM_IT}\\s+(?:${W}\\s+)?(?:${SESSIONS_IT}|esercizi|domande|quesiti|prove)${E}`), why: 'counts sessions' },
  { re: rx(`${B}${NUM_IT}\\s+(?:${SESSIONS_IT}|esercizi|domande|quesiti|volte|casi)\\s+(?:${W}\\s+){0,3}?su\\s+${NUM_IT}${E}`), why: 'counts sessions' },
  { re: rx(`${B}${NUM_IT}\\s+su\\s+${NUM_IT}\\s+(?:${SESSIONS_IT}|prove)${E}`), why: 'counts sessions' },
  // "in 13 sessioni", "Due sessioni (3 luglio 2017 ...)", "in una sola sessione", "entrambe le sessioni", "tutte e quattro le sessioni".
  { re: rx(`${B}(?:${NUM_IT}|una\\s+sola|un\\s+solo|una\\s+volta\\s+sola|entramb[ei](?:\\s+(?:le|gli|i))?|tutt[ei]\\s+e\\s+${NUM_IT}(?:\\s+(?:le|gli|i))?)\\s+${SESSIONS_IT}${E}(?!\\s+(?:all['’]anno|per\\s+anno|ogni\\s+anno|per\\s+sessione|(?:dello\\s+scritto\\s+|della\\s+prova\\s+|dell['’]esame\\s+)?del(?:l['’]|\\s+)\\d))`), why: 'counts sessions' },
  { re: rx(`${B}(?:in\\s+|a\\s+)?(?:tutt[ei]\\s+(?:le|gli|i)\\s+(?:sessioni|tracce|appelli|temi\\s+d['’]esame|esami)|ogni\\s+(?:sessione|traccia))${E}`), why: 'gives the share of sessions ("in every session")' },
  { re: rx(`${B}\\d+(?:[.,]\\d+)?\\s*(?:%|per\\s*cento)\\s+(?:delle|degli|dei)\\s+(?:sessioni|tracce|temi|appelli|esami|prove|casi|volte|esercizi|domande)${E}`), why: 'gives a percentage of sessions' },
  { re: rx(`${B}(?:metà|terzo|quarto|maggior\\s+parte|maggioranza|minoranza)\\s+(?:delle|degli|dei)\\s+(?:sessioni|tracce|temi|appelli|esami|prove)${E}`), why: 'gives a share of sessions' },
  // Not "compare una sola volta": an element appears once in a formula.
  { re: rx(`${B}(?:emers\\p{L}*|vist[oaie]|appars\\p{L}*|uscit\\p{L}*|chiest[oaie])\\s+(?:${W}\\s+)?(?:una\\s+sola\\s+volta|una\\s+volta\\s+sola|solo\\s+una\\s+volta)${E}`), why: 'counts how many times something came up' },
  { re: rx(`${B}(?:tipi|tipo|casi|caso|domande|domanda|esercizi|esercizio|quesiti|quesito|richieste|richiesta)[\\s,]+(?:${W}[\\s,]+){0,5}?(?:compai\\p{L}*|compar\\p{L}*|citat\\p{L}*|vist\\p{L}*|emers\\p{L}*|appars\\p{L}*)\\s+(?:invece\\s+)?(?:una\\s+sola\\s+volta|una\\s+volta\\s+sola|solo\\s+una\\s+volta)${E}`), why: 'counts how many times something came up' },
  { re: rx(`(?:^|[.!?]\\s+)(?:una\\s+sola\\s+volta|una\\s+volta\\s+sola|solo\\s+una\\s+volta|una\\s+volta)[,\\s]+(?:invece[,\\s]+)?(?:(?:${W}\\s+)?ha\\s+(?:richiest|chiest|propost)|si\\s+è\\s+(?:vist|chiest|propost)|(?:è|sono)\\s+(?:stat|compars|uscit|appars))\\p{L}*`), why: 'counts how many times something came up' },
  { re: rx(`${B}(?:un\\s+solo|un\\s+unico|l['’]unic[oa])\\s+(?:caso|esempio|testo|quesito|esercizio|domanda)\\s+(?:a\\s+disposizione|disponibile)${E}|${B}con\\s+(?:una\\s+sola|un\\s+solo)\\s+(?:domanda|esercizio|quesito|caso)\\s+(?:a\\s+disposizione|disponibile|non\\s+si\\s+pu)`), why: 'counts the exam questions available' },
  // "Nella sola sessione del 2024": only one session. "In entrambe il compito era lo stesso": both sessions.
  { re: rx(`${B}(?:nella|in\\s+una|la|una)\\s+sola\\s+${SESSIONS_IT}${E}|(?:^|[.!?:]\\s+)in\\s+entramb[ei][\\s,]+(?:il|lo|l['’]|un|una|si|c['’]è|compar\\p{L}*|è|era|viene|chiede)${E}`), why: 'counts sessions' },
  { re: rx(`${B}(?:sessioni|tracce|temi|appelli|esami)\\s+vist[ei]${E}|${B}le\\s+altre\\s+(?:sessioni\\s+|tracce\\s+)?non\\s+(?:mostrano|propongono|chiedono|contengono)${E}|${B}dalle\\s+tracce\\s+emerg\\p{L}*|${B}documentat\\p{L}*\\s+qui${E}|${B}non\\s+(?:è|sono)\\s+documentat\\p{L}*`), why: 'describes the exam papers the book was made from' },
  // The archive and what the author has: "nell'archivio", "le sessioni elencate", "i testi disponibili", "che ho a disposizione".
  { re: rx(`${B}archivi[oa]?${E}`), why: 'mentions the archive' },
  { re: rx(`${B}(?:richieste|parte|parti|domande|testo|testi)\\s+visibil\\p{L}*`), why: 'talks about what the exam papers show' },
  { re: rx(`${B}${PAPERS_IT}\\s+(?:${W}\\s+){0,2}?(?:disponibil\\p{L}*|a\\s+disposizione|elencat\\p{L}*|analizzat\\p{L}*|esaminat\\p{L}*|raccolt\\p{L}*|caricat\\p{L}*|documentat\\p{L}*|vist[ei]\\s+(?:qui|finora|dall\\p{L}*)|qui\\s+(?:riportat|elencat|esaminat|analizzat)\\p{L}*|riportat\\p{L}*\\s+qui)${E}`), why: 'describes the exam papers the book was made from' },
  { re: rx(`${B}(?:ho|abbiamo|avevo|avevamo)\\s+(?:a\\s+disposizione|(?:i|gli|le)\\s+(?:suoi\\s+|loro\\s+)?(?:testi|enunciati|tracce|soluzioni)|raccolto|esaminato|analizzato)${E}`), why: 'says what the author has' },
  { re: rx(`${B}(?:testo|testi)\\s+che\\s+(?:ho|abbiamo)${E}`), why: 'says what the author has' },
  { re: rx(`${B}ciò\\s+che\\s+(?:i\\s+testi|il\\s+testo|le\\s+tracce|gli\\s+enunciati)\\s+mostr\\p{L}*|${B}i\\s+testi\\s+mostrano${E}|${B}quest[ie]\\s+testi${E}|${B}testi\\s+complet\\p{L}*|${B}parte\\s+visibile${E}`), why: 'talks about what the exam papers show' },
  { re: rx(`${B}(?:testo|testi|enunciat\\p{L}*|tracc\\p{L}*|domand\\p{L}*|quesit\\p{L}*)\\s+(?:${W}\\s+){0,6}?(?:troncat\\p{L}*|incomplet\\p{L}*|si\\s+interromp\\p{L}*|riportat\\p{L}*\\s+solo\\s+in\\s+parte|non\\s+riport\\p{L}*\\s+per\\s+intero)`), why: 'says an exam text is incomplete' },
  { re: rx(`${B}(?:nell|dall|dell)['’]elenco${E}|${B}elenco\\s+(?:delle|degli|dei)\\s+(?:domande|argomenti|sessioni|quesiti|esercizi|temi|prove)${E}`), why: 'mentions the list of questions' },
  // A tag, not a chemistry label: "compare solo come etichetta", "l'etichetta del teorema fondamentale".
  { re: rx(`${B}come\\s+etichett\\p{L}*|${B}etichett\\p{L}*\\s+(?:del|della|dei|degli|delle)\\s+(?:teorem\\p{L}*|capitol\\p{L}*|argoment\\p{L}*|tem[ai])${E}|${B}argomenti\\s+(?:indicati|associati)${E}|${B}riport\\p{L}*\\s+tra\\s+gli\\s+argomenti${E}|${B}tra\\s+i\\s+suoi\\s+argomenti${E}|${B}tra\\s+gli\\s+argomenti\\s+(?:dell['’]\\p{L}+|compar\\p{L}*|c['’]è|figur\\p{L}*)|${B}etichett\\p{L}*\\s+di\\s+argoment\\p{L}*|${B}tra\\s+queste\\s+etichett\\p{L}*|${B}l[ae]\\s+etichett[ae]\\s+indic\\p{L}*|${B}l['’]etichetta\\s+indica${E}`), why: 'mentions how the questions were tagged' },
  { re: rx(`${B}quest[ao]\\s+analisi${E}(?!\\s+(?:del|della|dello|dei|delle|di)${E})|${B}su\\s+cui\\s+si\\s+basa\\s+(?:questo\\s+libro|il\\s+libro|questa\\s+sezione)${E}`), why: 'talks about the analysis behind the section' },
  { re: rx(`${B}questa\\s+sezione\\s+(?:non\\s+)?(?:dice|descrive|copre|riporta|considera|include)${E}`), why: 'talks about what the section covers' },
  { re: rx(`\\+\\s*soluzion\\p{L}*|${B}d_esame${E}`), why: 'names an exam by its file' },
];

// An English guide writes the exam format with the same words as the archive ("two papers of 90 minutes", "in all exams you
// may use a calculator", "the text is provided in English"), so the counts need a verb of the archive or a number of
// sessions, and the format's own phrases are left out.
/** After a count of sessions: the exam's calendar ("five sessions a year"), not the archive. */
const PER_YEAR_EN = String.raw`(?!\s+(?:a|per|each|every)\s+(?:year|academic\s+year|session|semester))`;
const EXAM_STATS_EN: { re: RegExp; why: string }[] = [
  { re: rx(`${B}${NUM_EN}\\s+(?:of\\s+the|out\\s+of\\s+(?:the\\s+)?)\\s*${NUM_EN}\\s+(?:past\\s+)?(?:exam\\s+)?(?:sessions|exams|papers|sittings)${E}`), why: 'counts sessions' },
  { re: rx(`${B}${NUM_EN}\\s+(?:times|cases|sessions|papers|exams|sittings)\\s+(?:out\\s+of|in)\\s+${NUM_EN}${E}`), why: 'counts sessions' },
  { re: rx(`${B}(?:in|across)\\s+(?:${NUM_EN}|both|all|every|a\\s+single|one|only\\s+one)\\s+(?:of\\s+the\\s+)?(?:past\\s+)?(?:exam\\s+)?(?:sessions?|sittings?)${E}${PER_YEAR_EN}|${B}both\\s+(?:past\\s+)?(?:exam\\s+)?(?:sessions|sittings)${E}`), why: 'counts sessions' },
  // "in two papers" counts past papers; "split in two papers" is the format.
  { re: rx(`(?<!(?:split|divided|organi[sz]ed|held)\\s+)${B}(?:in|across)\\s+(?:${NUM_EN}|a\\s+single|one|only\\s+one)\\s+(?:of\\s+the\\s+)?(?:past\\s+)?(?:exam\\s+)?papers?${E}`), why: 'counts sessions' },
  // "past" makes any quantifier a count of the archive: "in both past papers", "in all past exams".
  { re: rx(`${B}(?:in|across|of)\\s+(?:${NUM_EN}|both|all|every|a\\s+single|one|only\\s+one)\\s+(?:of\\s+the\\s+)?past\\s+(?:exam\\s+)?(?:papers?|exams?|sessions?|sittings?)${E}`), why: 'counts sessions' },
  // "It came up in all exams" counts; "Calculators are allowed in all exams" and "In every exam you must" are the format.
  { re: rx(`(?<!(?:allowed|permitted|forbidden|banned|required|needed|used)\\s+)${B}(?:in|across)\\s+(?:${NUM_EN}|all|every|a\\s+single|one|only\\s+one)\\s+(?:of\\s+the\\s+)?(?:past\\s+)?exams?${E}(?![,\\s]+(?:you|students|candidates|calculators?|notes|books?|the\\s+formula|a\\s+formula)${E})`), why: 'counts sessions' },
  { re: rx(`${B}\\d+(?:\\.\\d+)?\\s*(?:%|per\\s*cent|percent)\\s+of\\s+(?:the\\s+)?(?:past\\s+)?(?:exam\\s+)?(?:sessions|exams|papers|cases|times)${E}`), why: 'gives a percentage of sessions' },
  { re: rx(`${B}(?:half|a\\s+third|a\\s+quarter|most|the\\s+majority)\\s+of\\s+(?:the\\s+)?(?:past\\s+)?(?:exam\\s+)?(?:sessions|papers|sittings)${E}`), why: 'gives a share of sessions' },
  { re: rx(`${B}(?:came\\s+up|appeared|was\\s+(?:asked|set|seen)|showed\\s+up|turned\\s+up)\\s+(?:only\\s+|just\\s+)?(?:once|twice)${E}`), why: 'counts how many times something came up' },
  { re: rx(`${B}archives?${E}|${B}available\\s+to\\s+(?:me|us)${E}|${B}(?:I|we)\\s+have\\s+(?:the\\s+)?(?:texts?|papers|statements|access)${E}|${B}the\\s+texts\\s+show${E}|${B}in\\s+the\\s+list\\s+of\\s+(?:past\\s+)?(?:exams?|questions|sessions|papers)${E}`), why: 'mentions the archive' },
  // "the questions provided", "the papers I have collected"; not "the text is provided in English", which is the format.
  { re: rx(`${B}${PAPERS_EN}\\s+(?:(?:I|we)\\s+(?:have\\s+|had\\s+)?)?(?:available|listed|provided|supplied|examined|analy[sz]ed|collected|at\\s+(?:my|our)\\s+disposal)${E}`), why: 'describes the exam papers the book was made from' },
  { re: rx(`${B}(?:texts?|statements?|questions?|papers?)\\s+(?:[\\p{L}\\d'’]+\\s+){0,6}?(?:(?:is|are|was|were)\\s+)?(?:cut\\s+short|truncated|incomplete|breaks\\s+off)${E}`), why: 'says an exam text is incomplete' },
  { re: rx(`${B}tagged\\s+(?:as|with|under)${E}|${B}the\\s+(?:topic\\s+)?tags?${E}`), why: 'mentions how the questions were tagged' },
  { re: rx(`${B}this\\s+section\\s+(?:does\\s+not\\s+|doesn['’]t\\s+)?(?:covers?|describes?|reports?|includes?|considers?)${E}`), why: 'talks about what the section covers' },
  { re: rx(`\\+\\s*solutions?${E}`), why: 'names an exam by its file' },
];

/**
 * Why a prose line of an exam guide reports archive statistics, or null. Runs on the masked line: math cannot match. The
 * patterns are those of the book's language; a book in another language gets both sets.
 */
export function examStatsReason(masked: string, language?: string): string | null {
  const lang = langOf(language);
  const patterns = lang === 'it' ? EXAM_STATS_IT : lang === 'en' ? EXAM_STATS_EN : [...EXAM_STATS_IT, ...EXAM_STATS_EN];
  return patterns.find((p) => p.re.test(masked))?.why ?? null;
}

// -- prose readability and example handwaves ---------------------------------------------------

const MAX_PROSE_SENTENCE_WORDS = 45;
const SENTENCE_CLOSERS = new Set([')', ']', '"', "'", '»', '”', '*', '_']);
/** Common Italian and English abbreviations whose trailing period does not end a sentence. */
// "no" is left out: it ends ordinary sentences ("the answer is no."), and Italian writes "n." for a number.
const ABBREV = /\b(?:fig|tab|cap|sez|pag|pp|p|n|nr|es|ecc|cfr|vol|eq|ex|sec|ch|vs|prof|dr)$/i;

/**
 * Splits a prose paragraph (one or more consecutive text lines) into sentences and returns those with more than
 * MAX_PROSE_SENTENCE_WORDS words outside math and inline code. Line numbers are 1-based.
 */
function longProseSentences(run: ScannedLine[]): { line: number; words: number; quote: string }[] {
  const raw = run.map((l) => l.raw).join('\n');
  const masked = run.map((l) => l.masked).join('\n').replace(/\{\{[^}\n]*\}\}|\]\([^)\n]*\)/g, (m) => ' '.repeat(m.length));
  // Character offset of the start of each line in `raw` (same length as `masked`).
  const lineStarts: number[] = [];
  let off = 0;
  for (const l of run) {
    lineStarts.push(off);
    off += l.raw.length + 1;
  }
  const lineOf = (pos: number) => {
    let idx = 0;
    for (let k = 1; k < lineStarts.length; k++) if (lineStarts[k] <= pos) idx = k;
    return run[idx].n;
  };
  const out: { line: number; words: number; quote: string }[] = [];
  let start = 0;
  const check = (end: number) => {
    const slice = raw.slice(start, end);
    const lead = slice.length - slice.trimStart().length;
    const body = slice.trim();
    const maskSlice = masked.slice(start, end);
    const count = (maskSlice.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? []).length;
    if (body && count > MAX_PROSE_SENTENCE_WORDS) out.push({ line: lineOf(start + lead), words: count, quote: body });
    start = end;
  };
  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i];
    if (!'.!?…'.includes(ch)) continue;
    if (ch === '.' && ABBREV.test(masked.slice(Math.max(0, i - 10), i))) continue;
    let j = i + 1;
    while (j < masked.length && ('.!?…'.includes(masked[j]) || SENTENCE_CLOSERS.has(masked[j]))) j++;
    if (j < masked.length && !/\s/.test(masked[j])) { i = j - 1; continue; }
    // Skip real white space only: masked math or code is blank in `masked`, and a sentence may start with it ("$f$ è continua").
    let k = j;
    while (k < raw.length && /\s/.test(raw[k])) k++;
    if (k < masked.length && /\p{Ll}/u.test(masked[k])) { i = j - 1; continue; }
    check(j);
    i = j - 1;
  }
  check(masked.length);
  return out;
}

const EXAMPLE_HANDWAVE: RegExp[] = [
  // Italian
  rx(`${B}procedendo\\s+(?:in\\s+modo\\s+|in\\s+maniera\\s+)?analog[oa]?(?:mente)?${E}`),
  rx(`${B}analogamente\\s+(?:si\\s+(?:ottiene|ottengono|trova|trovano|ricava|ricavano|calcola|calcolano|verifica|dimostra|procede|ha|hanno)|per${E})`),
  rx(`${B}(?:in\\s+modo\\s+analogo|in\\s+maniera\\s+analoga|allo\\s+stesso\\s+modo)\\s+si\\s+(?:ottiene|ottengono|trova|trovano|ricava|ricavano|calcola|calcolano|verifica|dimostra|procede|ha|hanno)${E}`),
  rx(`${B}con\\s+(?:calcoli|passaggi|conti|ragionamenti)\\s+analoghi${E}`),
  rx(`${B}con\\s+(?:un\\s+)?(?:calcolo|procedimento|ragionamento|passaggio)\\s+analogo${E}`),
  rx(`${B}si\\s+(?:verifica|vede|controlla|dimostra|ricava|ottiene|calcola|trova|deduce)\\s+(?:facilmente|immediatamente|subito|agevolmente)${E}`),
  rx(`${B}(?:è|risulta)\\s+(?:facile|immediato|banale|ovvio|semplice)\\s+(?:verificare|vedere|controllare|dimostrare|ricavare|ottenere|calcolare|trovare|notare)${E}`),
  rx(`${B}gi[àa]\\s+bilanciat[oaie]${E}`),
  rx(`${B}(?:omettiamo|omettendo|tralasciamo|tralasciando|saltiamo|saltando)\\s+(?:i\\s+(?:calcoli|passaggi|conti|dettagli)|il\\s+calcolo|la\\s+verifica)${E}`),
  rx(`${B}si\\s+(?:omettono|tralasciano)\\s+i\\s+(?:calcoli|passaggi|conti|dettagli)${E}`),
  rx(`${B}(?:lasciamo|lasciato|lasciati|lasciata|lasciate)\\s+(?:come\\s+esercizio\\s+)?al\\s+lettore${E}`),
  rx(`${B}basta\\s+sostituire${E}`),
  // English
  rx(`${B}(?:proceeding|working)\\s+(?:similarly|analogously|in\\s+a\\s+similar\\s+(?:way|manner)|in\\s+an\\s+analogous\\s+(?:way|manner))${E}`),
  rx(`${B}(?:similarly|analogously)[,\\s]+(?:we\\s+(?:obtain|get|find|have|deduce|compute|calculate)|one\\s+(?:obtains|gets|finds)|for${E})`),
  rx(`${B}(?:by|with)\\s+(?:similar|analogous)\\s+(?:calculations?|computations?|steps?|reasoning)${E}`),
  rx(`${B}(?:it\\s+is\\s+)?(?:easy|easily|straightforward|trivial|immediate|readily)\\s+(?:to\\s+)?(?:verify|verified|check|checked|see|seen|show|shown|obtain|obtained|compute|computed|calculate|calculated)${E}`),
  rx(`${B}already\\s+balanced${E}`),
  rx(`${B}(?:we\\s+omit|omitting|skipping)\\s+the\\s+(?:calculations?|computations?|algebra|steps?|details)${E}`),
  rx(`${B}(?:left|we\\s+leave\\s+(?:it|this|the\\s+(?:rest|details|calculations?)))\\s+(?:as\\s+an\\s+exercise\\s+)?(?:to|for)\\s+the\\s+reader${E}`),
  rx(`${B}(?:simply|just)\\s+substitute${E}`),
];

function exampleHandwaveMatch(masked: string): string | null {
  for (const re of EXAMPLE_HANDWAVE) {
    const m = re.exec(masked);
    if (m) return m[0];
  }
  return null;
}

// -- unicode math ------------------------------------------------------------------------------

/** The characters the unicode-math rule flags in prose. Exported so that the repair guard in patch.ts reads the same set. */
export const UNICODE_MATH =
  /[Ͱ-Ͽἀ-῿←-⇿∀-⋿⟀-⟯⦀-⧿⨀-⫿⃐-⃿ℂℏℑℓℕℚℜℝℤℵ×÷±]/gu;
const UNIT_SYMBOLS = new Set(['Ω', 'μ', 'Ω', 'µ']);

function unicodeMathChars(masked: string): string[] {
  const found = new Set<string>();
  for (const m of masked.matchAll(UNICODE_MATH)) {
    const ch = m[0];
    const idx = m.index ?? 0;
    const before = masked.slice(0, idx).replace(/\s+$/, '');
    if (UNIT_SYMBOLS.has(ch) && /\d\s*[kKMGTmnpf]?$/.test(before)) continue; // "10 Ω", "4,7 kΩ", "5 μm"
    // chemical/biological names such as "α-elica", "β-carotene"
    if (/[Ͱ-Ͽ]/.test(ch) && /^-\p{L}/u.test(masked.slice(idx + ch.length, idx + ch.length + 2))) continue;
    found.add(ch);
  }
  return [...found];
}

// -- language drift ----------------------------------------------------------------------------

const EN_STOP = new Set(
  'the of and to is that for with are this by be it from which or we if then where when has have not you will each an was were can but they their there these those into than such its also our your do does'.split(' '),
);
const IT_STOP = new Set(
  'il lo gli le di del della dello dei degli delle che per un una uno con è sono da non si come al alla ai nel nella nei nelle più ma anche quindi quando dove questo questa questi queste essere ha hanno può possono se'.split(' '),
);

function stopRatios(text: string): { words: number; en: number; it: number } {
  const words = text.toLowerCase().match(/[\p{L}']+/gu) ?? [];
  let en = 0;
  let it = 0;
  for (const w of words) {
    if (EN_STOP.has(w)) en++;
    if (IT_STOP.has(w)) it++;
  }
  return { words: words.length, en: en / Math.max(1, words.length), it: it / Math.max(1, words.length) };
}

// -- katex -------------------------------------------------------------------------------------

const katexCache = new Map<string, string | null>();
/** Same call content-core's validateChapter makes, minus the console noise of strict "warn". */
export function katexError(tex: string, display: boolean): string | null {
  const key = `${display ? 'D' : 'I'}:${tex}`;
  const hit = katexCache.get(key);
  if (hit !== undefined) return hit;
  let err: string | null = null;
  const warn = console.warn;
  console.warn = () => {}; // KaTeX warns about glyphs without metrics even when it does not throw
  try {
    katex.renderToString(tex, { throwOnError: true, displayMode: display, strict: 'ignore' });
  } catch (e) {
    err = (e as Error).message;
  } finally {
    console.warn = warn;
  }
  if (katexCache.size > 5000) katexCache.clear();
  katexCache.set(key, err);
  return err;
}

// -- rules from the November audit ---------------------------------------------------------------

/** Letters of scripts a book is not written in. Greek and Latin are left out: Greek is maths and has its own rule. */
const FOREIGN_SCRIPT = /[\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Thai}\p{Script=Devanagari}\p{Script=Armenian}\p{Script=Georgian}]/u;

/** Language codes of books written in a script FOREIGN_SCRIPT lists. */
const NON_LATIN_LANGUAGE = /^\s*(?:ru|uk|bg|sr|zh|ja|ko|ar|fa|he|iw|th|hi|hy|ka|russ|ukrain|bulgar|serb|chin|japan|korea|arab|persian|hebrew|thai|hindi|armen|georg)/i;

/** Inline math that opens and closes with the same digit around a symbol: $4\mathrm{C_4H_{10}}4$, $4sp^24$. */
const STRAY_DIGIT_WRAP = /(?<!\$)\$(\d)((?:\\[A-Za-z]+|[A-Za-z])[^$]*?)\1\$(?!\$)/g;
function isStrayDigitWrap(body: string): boolean {
  // The closing digit follows a brace, a letter or a one-digit exponent: "}4", "a4", "^24".
  if (!/(?:\}|[A-Za-z]|\^\d)$/.test(body)) return false;
  // "$2x2$", "$3x3$": the size of a matrix or a grid.
  if (body === 'x') return false;
  // "$2\times2$", "$2\sqrt2$", "$1\cdot1$": an operator before the last digit is maths.
  if (/\\(?:times|cdot|sqrt|to|le|leq|ge|geq|pm|mp|div|ne|neq|approx|sim|equiv|infty|(?:arc)?(?:sin|cos|tan|cot|sec|csc)h?|log|ln|lg|exp)(?:[_^](?:\{[^{}]*\}|\w))*$/.test(body)) return false;
  // A relation inside the formula (outside a unit in \mathrm) makes it an equation: "$1x=1$".
  return !/=|\\le|\\ge|<|>/.test(body.replace(/\\mathrm\{(?:[^{}]|\{[^{}]*\})*\}/g, ''));
}

/** The link forms the compiler and the reader resolve. */
const REF_SCHEME = /^ref:(?:formula\/(?:@[A-Za-z0-9][\w-]*|\d+\.\d+)|section\/[\w-]+|chapter\/\d+#p\d+)$/;

/**
 * Commas that content-core 0.6.0 reads differently from what the formula most likely means. Two shapes, found on the four books:
 *  - a decimal where the numbers are small integers in a list context: the whole formula "1,2", "i=1,2", "0,1\in A",
 *    fractions "1/2,1/4", and "-1,1)" after a ";". It renders as "1,2" with no space, where a list wants "1, 2".
 *  - a pair where the brackets hold a factor of an arithmetic expression: "(273,15)", "(0,20)^2", ")(", "\cdot(". Only when the
 *    formula plainly computes with decimals (another decimal comma, or a unit). It renders as "(0, 20)".
 * Write "{,}" for a decimal and "1, 2" (with a space) for a list: both read the same in every version.
 */
function decimalCommaMismatch(tex: string): string | null {
  for (const { index, kind } of digitCommas(tex)) {
    const left = /(-?\d+(?:\/\d+)?)$/.exec(tex.slice(0, index))?.[1] ?? '';
    const right = /^(\d+(?:\/\d+)?)/.exec(tex.slice(index + 1))?.[1] ?? '';
    const before = tex.slice(0, index - left.length);
    const after = tex.slice(index + 1 + right.length);
    if (kind === 'decimal') {
      if (/^0/.test(right)) continue; // "0,05": a leading zero is a decimal
      const whole = /^\s*$/.test(before) && /^\s*$/.test(after) && /^[1-9]$/.test(left) && /^[1-9]$/.test(right) && Number(right) > Number(left); // "$1,2$" locants
      const member = /^\s*\\in\b/.test(after); // "0,1\in A"
      const free = !/[,_^A-Za-z0-9.]$/.test(before); // the left number is not part of a decimal, a script or a name
      const ends = /^\s*(?:$|[,;.)}\]]|\\in\b|\\quad|\\qquad|\\text\{\s*(?:e|o|and|or)\b)/.test(after);
      const indexList = /(?:^|[\s,({])[ijkn]\s*=\s*$/.test(before) && /^[1-9]$/.test(left) && /^[1-9]$/.test(right) && Number(right) > Number(left) && ends; // "i=1,2"
      const fractions = free && /^-?\d{1,2}\/\d{1,2}$/.test(left) && /^\d{1,2}(?:\/\d{1,2})?$/.test(right) && !/^\d/.test(after); // "-4/3,4/3,0"
      const semicolon = /;\s*$/.test(before) && /^-?\d$/.test(left) && /^[1-9]$/.test(right) && /^\s*\)/.test(after); // "m(f;-1,1)"
      if (whole || member || indexList || fractions || semicolon) return `The comma in "${left},${right}" reads as a decimal in the reader, but these look like a list. Write "${left}, ${right}" with a space, or "{,}" if it is a decimal.`;
    } else if (kind === 'pair') {
      // the brackets around "a,b": what comes before the opening one and after the closing one
      const open = /(\(|\[|\\lbrack\s*|\\left\s*\()\s*-?$/.exec(before);
      const close = /^\s*(\)|\]|\\rbrack|\\right\s*\))/.exec(after);
      if (!open || !close) continue;
      const pre = before.slice(0, open.index).replace(/\s+$/, '');
      const post = after.slice(close[0].length).replace(/^\s+/, '');
      const arith = /^(?:\^|\(|\\cdot|\\times|\/)/.test(post) || /(?:\)|\\cdot|\\times|\/|\\sqrt\{|\{)$/.test(pre);
      const decimals = digitCommas(tex).some((d) => d.kind === 'decimal') || /\\(?:mathrm|text)\{\s*(?:[a-zA-Zµ°]{1,3}(?:\/[a-zA-Z]+)?|[a-z]+\s*\/\s*[a-z]+)\s*\}/.test(tex);
      if (arith && decimals) return `The comma in "(${left},${right})" reads as a pair in the reader, but this formula computes with decimals. Write "{,}" for the decimal comma.`;
    }
  }
  return null;
}

/**
 * An ordered list that starts at a number other than 1 with no earlier item n-1 in the same section or exercise, and is not
 * the continuation of a list across a formula, a figure or a block. It is how a fix that rewrote a list and kept one item looks.
 */
function listStarts(lines: ScannedLine[]): { line: number; first: number; text: string }[] {
  const out: { line: number; first: number; text: string }[] = [];
  const item = (l: ScannedLine) => l.kind === 'list' && /^\d+[.)]\s/.test(l.raw);
  let i = 0;
  while (i < lines.length) {
    if (!item(lines[i])) { i++; continue; }
    // The run of top-level items: blank lines, indented lines and lazy continuations stay in it.
    let j = i;
    let lastItem = i;
    while (j < lines.length) {
      if (item(lines[j])) { lastItem = j; j++; continue; }
      if (/^(?:#{1,6}\s|:::)/.test(lines[j].raw)) break;
      if (lines[j].raw.trim() && lines[j - 1].raw.trim()) { j++; continue; }
      if (!lines[j].raw.trim() || /^\s{2,}\S/.test(lines[j].raw)) { j++; continue; }
      break;
    }
    const first = Number(/^(\d+)/.exec(lines[i].raw)![1]);
    let p = i - 1;
    while (p >= 0 && !lines[p].raw.trim()) p--;
    const prev = p >= 0 ? lines[p] : null;
    // A list continued after display math, a figure or a block keeps counting.
    const continued = prev && (prev.kind === 'math' || prev.kind === 'image-close' || prev.kind === 'formula-close' || prev.kind === 'fence-close' || /\$\$\s*$/.test(prev.raw));
    // A list a formula or a paragraph interrupted and that resumes: item n-1 is earlier in the same section or exercise.
    let resumed = false;
    for (let k = i - 1; k >= 0 && !/^(?:#{1,6}\s|:::exercise)/.test(lines[k].raw); k--) {
      if (new RegExp(`^${first - 1}[.)]\\s`).test(lines[k].raw)) { resumed = true; break; }
    }
    if (first !== 1 && !continued && !resumed) out.push({ line: lines[i].n, first, text: lines[i].raw });
    i = Math.max(j, lastItem + 1);
  }
  return out;
}

// -- main text linter --------------------------------------------------------------------------

const REF_HOVER = /\{\{formula:(@?)([^}\s]*)\}\}/g;
const REF_LINK_FORMULA = /\]\(ref:formula\/(@?)([^)\s]*)\)/g;
/**
 * An internal link (`ref:`) whose text holds a hover formula reference, as `[{{formula:@key}}](ref:section/…)`: the compiler
 * resolves the link as one token, so the reference inside stays raw. A link to a web address is left to the reader, which
 * resolves the reference in its text.
 */
export const FORMULA_IN_LINK = /\[([^\][]*\{\{formula:[^}]*\}\}[^\][]*)\]\((ref:[^)\s]*)\)/g;

/**
 * The lines of compiled text that still hold a symbolic formula reference (`{{formula:@key}}`) where the reader reads
 * references: prose, lists, headings and tables, outside math, inline code, code blocks, formula bodies and the attributes
 * of ::: blocks. The compiler turns every reference it reaches into a number, so one that is left shows as raw text.
 */
export function unresolvedFormulaRefLines(markdown: string): { line: number; quote: string; keys: string[] }[] {
  const lines = scan(markdown).lines;
  const roles = lineRoles(lines.map((l) => l.raw));
  const out: { line: number; quote: string; keys: string[] }[] = [];
  lines.forEach((l, i) => {
    // The opening line of a directive the reader does not know (":::tip …"), or of one with spaces before it, is printed as text.
    const printed = l.kind === 'fence-open' && !READER_DIRECTIVES.has(/^:::([A-Za-z][\w-]*)/.exec(l.raw)?.[1] ?? '');
    if (roles[i] === 'code' || !(l.kind === 'text' || l.kind === 'list' || l.kind === 'heading' || l.kind === 'table' || printed)) return;
    const at = l.masked.indexOf('{{formula:@');
    if (at >= 0) out.push({ line: l.n, quote: l.raw.slice(Math.max(0, at - 60), at + 120), keys: formulaKeysIn(l.masked) });
  });
  return out;
}

/** The ::: directives whose opening line the reader reads as markup (formula and image lines have kinds of their own in scan). */
const READER_DIRECTIVES = new Set<string>(['exercise', 'hint', 'solution', ...BOX_NAMES]);

/** The keys of the symbolic formula references in a text (`{{formula:@key}}`). */
export const formulaKeysIn = (text: string): string[] => [...text.matchAll(/\{\{formula:@([^}]*)\}\}/g)].map((m) => m[1]);

export const UNRESOLVED_MESSAGE = 'A formula reference was left unresolved in the compiled text, and the reader would show it as raw text. A reference inside the text of a link is one cause: keep the reference and drop the link.';

function lintText(markdown: string, o: TextLintOptions): LintFinding[] {
  const out: LintFinding[] = [];
  const add = (f: LintFinding) => {
    if (!o.skip?.has(f.rule)) out.push(f);
  };
  const sc: Scan = scan(markdown);
  const { lines } = sc;
  const file = o.file;
  const prose = (k: LineKind) => k === 'text' || k === 'list' || k === 'heading' || k === 'table';

  // a bold label line written twice in a row ("**Metodo.**", blank, "**Metodo.**") ---------------------------------------
  for (const i of repeatedLabelLines(markdown)) add(mk('label-repeated', file, 'This bold label repeats the line just above it. Delete one of the two.', i + 1, markdown.split('\n')[i]));

  // formula blocks -------------------------------------------------------------------------
  const localKeys = new Set<string>();
  for (const fb of sc.formulas) {
    const quote = lines[fb.index].raw;
    if (o.mode === 'exercises' || o.mode === 'question') {
      add(mk('formula-malformed', file, 'Numbered formula blocks are not supported inside exercises; use inline math.', fb.line, quote));
      continue;
    }
    if (fb.openProblem) {
      add(mk('formula-malformed', file, `Malformed :::formula opening: ${fb.openProblem}. Expected ${o.mode === 'source' ? ':::formula{key="slug" label="..."}' : ':::formula{id="N.M" label="..."}'}.`, fb.line, quote));
      continue;
    }
    const { key, id, label } = fb.attrs;
    if (o.mode === 'source') {
      if (id !== undefined) add(mk('formula-malformed', file, 'Source dialect formulas use key="slug", never id="N.M": the compiler assigns the number.', fb.line, quote));
      if (key === undefined) {
        if (id === undefined) add(mk('formula-malformed', file, 'Formula has no key attribute.', fb.line, quote));
      } else if (!KEY_RE.test(key)) {
        add(mk('formula-malformed', file, `Formula key "${key}" must use letters, digits, "-" and "_".`, fb.line, quote));
      } else {
        if (localKeys.has(key)) add(mk('formula-malformed', file, `Duplicate formula key "${key}" in this section.`, fb.line, quote));
        localKeys.add(key);
      }
    } else if (id === undefined || !NUMERIC_ID_RE.test(id)) {
      add(mk('formula-malformed', file, 'Formula id must look like "N.M".', fb.line, quote));
    }
    if (label === undefined || !label.trim()) add(mk('formula-malformed', file, 'Formula has no label.', fb.line, quote));
    else if (label.includes('}')) add(mk('formula-malformed', file, 'Formula label cannot contain "}".', fb.line, quote));
    if (!fb.closed) {
      add(mk('formula-malformed', file, fb.gluedCloseLine
        ? `Formula block is not closed: line ${fb.gluedCloseLine} has text after the closing ":::". The ::: must be alone on its line.`
        : 'Formula block is not closed with a ::: line.', fb.line, fb.gluedCloseLine ? lines[fb.gluedCloseLine - 1].raw : quote));
      continue;
    }
    const body = fb.body.join('\n');
    const m = /\$\$([\s\S]*?)\$\$/.exec(body);
    if (!m) add(mk('formula-malformed', file, 'Formula block has no $$ ... $$ body.', fb.line, quote));
    else if (!m[1].trim()) add(mk('formula-malformed', file, 'Formula body is empty.', fb.line, quote));
    else {
      const rest = body.replace(m[0], '').trim();
      if (rest) add(mk('formula-malformed', file, 'Text next to the $$ body inside a formula block is dropped by the reader.', fb.line, rest));
    }
  }

  // boxes: content-core's own checks, on the section read as a chapter of one paragraph -----------------
  if (o.mode === 'source') {
    for (const b of boxProblems(markdown)) add(mk('box', file, b.message, b.line, lines[b.line - 1]?.raw ?? '', b.severity));
    const fences = fenceProblems(markdown);
    for (const n of fences.indented) add(mk('box-indented', file, 'This box line starts with spaces, so the reader does not see a box and shows the ::: lines as text. Remove the spaces before ::: here and on the closing line of the box.', n, lines[n - 1]?.raw ?? ''));
    for (const n of fences.stray) {
      // The ::: line above it: a directive the reader does not know (":::tip") opens nothing, which is the usual cause.
      const above = lines.slice(0, n - 1).reverse().find((l) => /^\s*:::/.test(l.raw))?.raw.trim() ?? '';
      const name = /^:::([A-Za-z][\w-]*)/.exec(above)?.[1];
      const why = name && !READER_DIRECTIVES.has(name) && name !== 'formula' && name !== 'image'
        ? ` The line ":::${name}" above it is not a block the reader knows, so it is printed as text and opens nothing.`
        : '';
      add(mk('fence-stray', file, `This ::: closes no block, so the reader shows it as text.${why} Remove it, or add the opening line of the box it was meant to close.`, n, lines[n - 1]?.raw ?? ''));
    }
    const shape = boxShape(markdown);
    for (const n of shape.proofs) add(mk('proof-repeated', file, 'A second :::proof follows the proof of the same theorem. The reader attaches only the first proof to the theorem and draws this one on its own. Delete it if it repeats the first, or merge the two into one proof.', n, lines[n - 1]?.raw ?? ''));
    for (const n of shape.headings) add(mk('box-heading', file, 'A heading inside a box: the reader draws it inside the box, which usually means the box was not closed before the heading. Close the box with a ::: line before the heading, or turn the heading into a sentence of the box.', n, lines[n - 1]?.raw ?? ''));
    for (const n of boxCuts(markdown)) add(mk('box-cut', file, 'The box seems to end in the middle of a sentence: the paragraph after its closing ::: starts with a lowercase letter. Move the closing ::: after the end of the sentence.', n, lines[n - 1]?.raw ?? ''));
  }

  // line rules -----------------------------------------------------------------------------
  for (const l of lines) {
    const t = l.raw;
    if (l.kind === 'code-fence') {
      add(mk('code-fence', file, 'Code fences are not supported by the reader.', l.n, t));
      continue;
    }
    // A placeholder a model wrote instead of the symbol it meant ($[?]$, ???); it is checked in math too.
    // One finding per placeholder, so a fix that adds a second one on the same line still counts as worse.
    // Inline code is left out (an old MATLAB error starts with ???); math is not, so masked text cannot be used here.
    const noCode = l.kind === 'math' || l.kind === 'formula-body' ? t : t.replace(/`[^`]*`/g, '');
    for (const _ of noCode.matchAll(/\[\?\]|\\lbrack\s*\?\s*\\rbrack|\?\?\?/g)) add(mk('placeholder', file, 'Placeholder left in the content instead of a symbol or a value.', l.n, t));
    // Letters of a script the book is not written in (a Cyrillic "н" after a formula), also inside math. Greek is math: unicode-math has it.
    // shortcut: lintCompiled does not know the book's language, so a book in a non-Latin script fails this rule there; read smartbook.json when such a book is exported.
    const foreign = NON_LATIN_LANGUAGE.test(o.language ?? '') ? null : FOREIGN_SCRIPT.exec(noCode);
    if (foreign) add(mk('foreign-script', file, `Letter "${foreign[0]}" of a script that does not belong in the book (Cyrillic, Chinese, Arabic, Hebrew and similar).`, l.n, t));
    // A blank line is only of kind 'math' inside an open $$: the reader may end the formula there.
    if (l.kind === 'math' && !l.raw.trim() && lines[l.n - 2]?.raw.trim()) add(mk('math-blank-line', file, 'Blank line inside a display formula ($$ ... $$); remove it.', l.n, lines.slice(Math.max(0, l.n - 3), l.n + 1).map((x) => x.raw).join(' ')));
    if (l.kind === 'math' || l.kind === 'formula-body') continue;
    if (/^\s*:{4,}\s*\w/.test(t)) add(mk('formula-malformed', file, 'Block fences use exactly three colons (:::).', l.n, t));

    // meta leak (HTML comments everywhere, patterns on prose)
    if (/<!--/.test(t)) add(mk('meta-leak', file, 'HTML comment in content.', l.n, t));
    const tag = GENERATOR_MARKUP.exec(t)?.[0];
    if (tag) add(mk('meta-leak', file, `Generator markup "${tag}" left in the content.`, l.n, t));
    if (prose(l.kind) || l.kind === 'fence-open') {
      let hit: string | null = null;
      for (const p of META_PATTERNS) {
        if (p.test(t)) {
          hit = p.why;
          break;
        }
      }
      if (!hit && META_INLINE_CODE.test(t)) hit = 'format directives quoted in code';
      if (hit) add(mk('meta-leak', file, `Model commentary leaked into the content (${hit}).`, l.n, t));
    }
    if (o.examGuide && prose(l.kind)) {
      const why = examStatsReason(l.masked, o.language);
      if (why) add(mk('exam-stats', file, `The exam guide ${why}. Say how often the exam asks with the section's frequency word, and name examples by their exam and exercise number only.`, l.n, t));
    }

    if (prose(l.kind)) {
      // bold
      const stars = (l.masked.match(/\*\*/g) ?? []).length;
      if (stars % 2 !== 0) add(mk('bold-unpaired', file, 'Unpaired ** bold marker; the reader would show it literally.', l.n, t));

      if (DECORATION_LINE.test(t)) add(mk('difficulty-decoration', file, 'Difficulty marks (stars or a label such as "(facile)") at the start of the text; difficulty has its own field.', l.n, t));

      // unicode math
      const chars = unicodeMathChars(l.masked);
      if (chars.length) add(mk('unicode-math', file, `Math symbols outside $...$: ${chars.join(' ')}. Write them as LaTeX inside $...$.`, l.n, t));

      // The two characters backslash and n (or t) where a line break or a tab was meant: a model wrote them inside a JSON string and they were never decoded.
      // Math and inline code are masked, so \nu in a formula and `printf("\n")` are not caught. A LaTeX command written outside math (\text, \tau) is another mistake and is left out.
      if ([...l.masked.matchAll(/(?<!\\)\\[nt]/g)].some((m) => !LATEX_COMMAND_N_T.test(l.masked.slice(m.index)))) add(mk('literal-escape', file, 'A literal backslash followed by n or t in the text, where a line break or a tab was meant. Write the line break itself.', l.n, t));

      // A digit copied in front of an inline formula and again after it: $4\mathrm{C_4H_{10}}4$. It renders, so KaTeX never complains.
      for (const m of noCode.matchAll(STRAY_DIGIT_WRAP)) {
        if (isStrayDigitWrap(m[2])) add(mk('stray-digit-wrap', file, `The formula ${m[0]} starts and ends with the digit ${m[1]}: a stray digit copied around it.`, l.n, t));
      }

      // "~" is a non-breaking space in LaTeX; outside math the reader prints it. "~~strike~~" is not it.
      if (/~/.test(l.masked.replace(/~~[^~]+~~/g, ''))) add(mk('prose-tilde', file, 'A "~" in the text outside math: the reader prints it. Remove it, or write "circa".', l.n, t));

      // "..": a sentence ending twice. Three dots are an ellipsis.
      if (/(?<![.])\.\s?\.(?![.])/.test(l.masked)) add(mk('double-period', file, 'Two periods in a row.', l.n, t));

      // A link scheme the compiler and the reader do not resolve, such as ref:formula:@key.
      for (const m of noCode.matchAll(/\]\((ref:[^)\s]*)\)/g)) {
        if (!REF_SCHEME.test(m[1])) add(mk('ref-scheme', file, `Link "${m[1]}" is not a form the reader resolves: use ref:formula/@key, ref:formula/N.M, ref:section/id or ref:chapter/N#pK.`, l.n, t));
      }

      // markdown images
      if (/!\[[^\]]*\]\([^)]*\)/.test(l.masked)) add(mk('image', file, 'Markdown images are not allowed; use a :::image block with an asset.', l.n, t));
    }

    // headings
    if (l.kind === 'heading') {
      const hm = /^(#{1,6})\s/.exec(t)!;
      const level = hm[1].length;
      if (o.mode === 'source') {
        if (/^## p\d+ \|/.test(t)) add(mk('heading-level', file, 'Paragraph headings (## pN | ...) are added by the compiler; remove it.', l.n, t, 'blocker'));
        else if (level !== 3) add(mk('heading-level', file, `Only "###" headings are allowed inside a section (found level ${level}).`, l.n, t));
      } else if (o.mode === 'chapter') {
        if (!(level === 2 && /^## p\d+ \| \S/.test(t)) && level !== 3) add(mk('heading-level', file, `Unexpected heading level ${level}; only "## pN | Title" and "###" are used.`, l.n, t));
      } else if (o.mode === 'question') {
        add(mk('heading-level', file, 'Headings are not used inside exercise text.', l.n, t));
      } else if (level !== 2 || !/^## Domanda\s*$/.test(t)) {
        if (level !== 3) add(mk('heading-level', file, 'Unexpected heading inside an exercise.', l.n, t));
      }
    }

    // images
    if (l.kind === 'image-open') {
      const im = /^:::image\{(.*)\}\s*$/.exec(t.trim());
      if (!im) {
        add(mk('image', file, 'Malformed :::image line; expected :::image{src="assets/x.png" alt="..."}.', l.n, t));
      } else {
        const a = parseAttrs(im[1]);
        if (!a.src) add(mk('image', file, 'Image has no src.', l.n, t));
        else if (!a.src.startsWith('assets/')) add(mk('image', file, `Image src must start with assets/ (found "${a.src}"); external files and URLs are not allowed.`, l.n, t));
        else if (!isValidAssetPath(a.src)) add(mk('image', file, `Image src "${a.src}" must be assets/<name> with .png, .jpg, .jpeg, .webp or .svg.`, l.n, t));
        if (!a.alt || !a.alt.trim()) add(mk('image', file, 'Image has no alt text.', l.n, t));
        // The reader prints the caption and the alt text as they are, so "x=\\pm 1" shows a backslash.
        for (const name of ['caption', 'alt'] as const) {
          if (a[name] && /\$|\\[A-Za-z()[\]]/.test(a[name])) add(mk('image-plain-text', file, `The ${name === 'alt' ? 'alt text' : name} of an image is plain text in the reader: write its maths in Unicode (x², ±, →, α), without $ or LaTeX commands.`, l.n, t));
        }
      }
      const next = lines[l.n]; // line after (index = n)
      if (!next || next.kind !== 'image-close') add(mk('image', file, 'Image block must be followed by a ::: line.', l.n, t));
      if (o.mode === 'exercises' || o.mode === 'question') add(mk('exercise-fence', file, 'Image blocks cannot be nested inside exercises (the reader cannot parse them).', l.n, t));
    }
  }

  // exercise fences: formula/other fences inside exercises break the reader's fence matcher
  if (o.mode === 'exercises') {
    let depth = 0;
    for (const l of lines) {
      const t = l.raw.trim();
      if (l.kind === 'fence-open' && /^:::(exercise|hint|solution)\b/.test(t)) depth++;
      else if (l.kind === 'fence-open' && depth > 0) {
        add(mk('exercise-fence', file, `Unsupported block "${t.split('{')[0]}" inside an exercise.`, l.n, t));
      } else if (l.kind === 'fence-close') depth--;
    }
    if (depth !== 0) add(mk('exercise-fence', file, 'Unbalanced ::: fences in exercises.', lines.length || 1));
  }

  if (o.mode === 'question') {
    for (const l of lines) {
      if (l.kind === 'fence-open' || l.kind === 'fence-close') add(mk('exercise-fence', file, 'Block fences (:::) are added by the compiler; do not write them in exercise text.', l.n, l.raw));
    }
  }

  // tables ---------------------------------------------------------------------------------
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.kind !== 'table') continue;
    const prev = lines[i - 1];
    if (prev && prev.kind === 'table') continue;
    let j = i;
    while (j < lines.length && lines[j].kind === 'table') j++;
    const rows = lines.slice(i, j);
    if (rows.length >= 2 && rows.some((r) => isTableSeparator(r.raw))) {
      add(mk('table', file, 'Markdown tables are not supported by the reader; rewrite as a list or prose.', l.n, l.raw));
    }
  }

  // math: katex, unbalanced $, mixed -------------------------------------------------------
  const body = mathText(lines);
  for (const span of extractMath(body.text)) {
    if (!span.tex) {
      add(mk('katex', file, span.display ? 'Empty display math.' : 'Empty inline math.', body.map[span.line - 1], '$$ $$'));
      continue;
    }
    const err = katexError(span.tex, span.display);
    if (err) {
      add(mk('katex', file, `${span.display ? 'Display' : 'Inline'} math does not render: ${err.replace(/^KaTeX parse error:\s*/, '')}`, body.map[span.line - 1], span.tex));
    }
  }
  if (sc.openDisplayLine !== null) {
    const open = sc.openDisplayLine;
    let where = `opened on line ${open}`;
    if (o.mode === 'source') {
      // The author sees blocks, not the lines of the whole section: name the block, and the line inside it when it has more than one.
      const blocks = splitBlocks(lines.slice(0, open).map((l) => l.raw).join('\n'));
      const inBlock = blocks.length ? blocks[blocks.length - 1].text.split('\n').length : 1;
      where = `that opens in block ${Math.max(1, blocks.length)}${inBlock > 1 ? `, on line ${inBlock} of that block,` : ''}`;
    }
    add(mk('katex', file, `Unclosed "$$": the display math ${where} never ends, so the rest of the section reads as math. Add the closing "$$".`, open, lines[open - 1].raw, 'blocker'));
  }
  for (const l of lines) {
    if (!prose(l.kind)) continue;
    // A single "$" left after masking means an unclosed inline math (or a currency sign).
    const stray = /\$/.test(l.masked.replace(/\$\$/g, ''));
    if (stray) add(mk('katex', file, 'Unbalanced "$": inline math must open and close on the same line.', l.n, l.raw, 'major'));
  }

  // decimal-comma: a comma between digits that content-core reads differently from what the formula most likely means.
  for (const span of extractMath(body.text)) {
    const why = decimalCommaMismatch(span.tex);
    if (why) add(mk('decimal-comma', file, why, body.map[span.line - 1], span.tex));
  }

  // list-start: an ordered list that starts at 2 or more with nothing before it
  for (const ls of listStarts(lines)) {
    add(mk('list-start', file, `The numbered list starts at ${ls.first}, with no item ${ls.first - 1} before it: an item was lost, or the list was cut.`, ls.line, ls.text));
  }

  // math-mixed: display $$ and inline $ in the same block
  for (const blk of blocksOf(lines, ['text', 'list', 'math'])) {
    const hasDisplay = blk.some((l) => l.kind === 'math' || /\$\$/.test(l.raw));
    if (!hasDisplay) continue;
    const hasInline = blk.some((l) => {
      if (l.kind === 'math') {
        // inline math after a closing $$ on the same line
        return false;
      }
      return /(?<!\$)\$(?!\$)[^$\n]+\$(?!\$)/.test(l.raw.replace(/\$\$[\s\S]*?\$\$/g, ''));
    });
    // multi-line display followed by prose with inline math, without a blank line
    if (hasInline) {
      add(mk('math-mixed', file, 'Display math ($$) and inline math ($) in the same block; separate them with a blank line.', blk[0].n, blk.map((l) => l.raw).join(' ')));
    }
  }

  // refs -----------------------------------------------------------------------------------
  if (o.mode === 'source' || o.mode === 'question') {
    for (const l of lines) {
      if (!prose(l.kind)) continue;
      for (const m of l.raw.matchAll(REF_HOVER)) checkFormulaRef(m[1] === '@', m[2], m[0], l.n);
      for (const m of l.raw.matchAll(REF_LINK_FORMULA)) checkFormulaRef(m[1] === '@', m[2], m[0], l.n);
      for (const m of l.masked.matchAll(FORMULA_IN_LINK)) add(mk('formula-in-link', file, 'A formula reference is the text of a link, where the compiler cannot resolve it and the reader shows it raw. Keep the reference and drop the link: write {{formula:@key}} on its own.', l.n, m[0]));
    }
  }
  function checkFormulaRef(at: boolean, key: string, text: string, line: number) {
    if (!at) {
      add(mk('formula-ref-unknown', file, `Formula references use the symbolic key ({{formula:@key}}, ref:formula/@key), not the number "${key}".`, line, text));
      return;
    }
    if (o.knownKeys && !o.knownKeys.has(key) && !localKeys.has(key)) {
      add(mk('formula-ref-unknown', file, `No formula with key "${key}" exists in the book.`, line, text));
    }
  }

  // colon-dangling -------------------------------------------------------------------------
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.kind !== 'text') continue;
    const next = lines[i + 1];
    if (next && next.kind === 'text') continue; // same paragraph continues
    if (/^\s*\*\*[^*]+(?::\*\*|\*\*:)\s*$/.test(l.masked)) continue; // a bold label such as "**Esempio:**"
    const trimmed = l.masked.replace(/\*+\s*$/, '').trimEnd();
    if (!trimmed.endsWith(':') || trimmed.endsWith('::')) continue;
    let j = i + 1;
    while (j < lines.length && lines[j].kind === 'blank') j++;
    const nk = lines[j];
    const ok = nk && (nk.kind === 'formula-open' || nk.kind === 'heading' || nk.kind === 'math' || nk.kind === 'list' || nk.kind === 'image-open' || nk.kind === 'table' || nk.kind === 'code-fence' || (nk.kind === 'fence-open' && boxOpening(nk.raw) !== null) || /^\s*\$/.test(nk.raw) || /^\s*\(?(?:[a-z]|\d{1,2})\)\s/i.test(nk.raw));
    if (!ok) add(mk('colon-dangling', file, 'Paragraph ends with ":" but no formula, list or figure follows.', l.n, l.raw));
  }

  // language drift -------------------------------------------------------------------------
  const lang = langOf(o.language);
  if (lang && o.mode !== 'exercises' && o.mode !== 'chapter') {
    for (const blk of blocksOf(lines, ['text', 'list'])) {
      const text = blk.map((l) => l.masked).join(' ');
      const r = stopRatios(text);
      if (r.words <= 20) continue;
      if (lang === 'it' && r.en >= 0.25 && r.it <= 0.06) {
        add(mk('language-drift', file, 'Paragraph looks English in an Italian book.', blk[0].n, blk.map((l) => l.raw).join(' ')));
      } else if (lang === 'en' && r.it >= 0.25 && r.en <= 0.06) {
        add(mk('language-drift', file, 'Paragraph looks Italian in an English book.', blk[0].n, blk.map((l) => l.raw).join(' ')));
      }
    }
  }

  // sentence-long and example-handwave (sections and compiled chapters only) ---------------
  if (o.mode === 'source' || o.mode === 'chapter') {
    const roles = lineRoles(lines.map((l) => l.raw));
    // Skip YAML frontmatter in compiled chapter files.
    let fmEnd = -1;
    if (o.mode === 'chapter' && lines[0]?.raw.trim() === '---') {
      for (let i = 1; i < lines.length; i++) {
        if (lines[i].raw.trim() === '---') { fmEnd = i; break; }
      }
    }
    const boxStack: string[] = [];
    let inListItem = false;
    let proseRun: ScannedLine[] = [];
    const flushRun = () => {
      if (!proseRun.length) return;
      for (const s of longProseSentences(proseRun)) {
        add(mk('sentence-long', file, `Explanatory sentence has ${s.words} words outside math (limit ${MAX_PROSE_SENTENCE_WORDS}). Split it into shorter sentences or move edge cases into a :::remark block.`, s.line, s.quote));
      }
      proseRun = [];
    };
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const role = roles[i];
      if (i <= fmEnd) continue;
      if (role === 'box-open') {
        flushRun();
        inListItem = false;
        boxStack.push(boxOpening(l.raw)?.name ?? '');
        continue;
      }
      if (role === 'box-close') {
        flushRun();
        inListItem = false;
        boxStack.pop();
        continue;
      }
      if (role !== 'prose') {
        flushRun();
        inListItem = false;
        continue;
      }
      const inExample = boxStack.includes('example');
      const inProof = boxStack.includes('proof');
      if (inExample && (l.kind === 'text' || l.kind === 'list')) {
        const hit = exampleHandwaveMatch(l.masked);
        if (hit) add(mk('example-handwave', file, `Worked example skips steps ("${hit}"). Show the calculation explicitly instead.`, l.n, l.raw));
      }
      if (l.kind === 'list') {
        flushRun();
        inListItem = true;
        continue;
      }
      if (l.kind !== 'text' || l.raw.includes('$$')) {
        flushRun();
        if (l.kind === 'blank' || l.kind === 'heading' || l.kind === 'math' || l.kind === 'table') inListItem = false;
        continue;
      }
      if (inListItem || inProof) {
        flushRun();
        continue;
      }
      proseRun.push(l);
    }
    flushRun();
  }

  // empty section --------------------------------------------------------------------------
  if (o.mode === 'source') {
    const content = lines.some((l) => !['blank', 'heading'].includes(l.kind));
    if (!content) add(mk('empty-section', file, 'Section has no content.', 1));
  }

  out.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  return out;
}

/** A line that starts like a box opening, valid or not, as content-core's BOX_OPEN_LIKE. */
const BOX_LIKE = new RegExp(`^:::(?:${BOX_NAMES.join('|')})(?![\\w-])`, 'm');
/** The messages of content-core's box checks: "Riga N: apertura …" and "Riga N: :::theorem …". */
const BOX_MESSAGE = /^Riga (\d+): ((?:apertura "|:::[a-z]+)[\s\S]*)$/;
/** A body that repeats the box's label in bold: the compiler would number the box and the label apart. */
const BOX_LABEL_WARNING = /etichetta in grassetto/;

/**
 * content-core's box messages (Italian, after "Riga N: ") as English sentences that say what to do. A message not listed here
 * is shown as content-core wrote it.
 */
const BOX_MESSAGES: [RegExp, (...m: string[]) => string][] = [
  [/^apertura "(.*)" non valida/, (x) => `"${x}" looks like the opening line of a box but is not one: write :::name or :::name{…} alone on its line.`],
  [/^:::(\w+): attributi non validi/, (n) => `The attributes of this :::${n} box cannot be read: write them as name="value" separated by spaces.`],
  [/^:::(\w+): attributo (\S+) sconosciuto/, (n, a) => `The :::${n} box has the attribute "${a}", which the reader ignores. Remove it: a box takes only title, and kind on a theorem.`],
  [/^:::(\w+): kind vale solo su :::theorem/, (n) => `Only a :::theorem box takes kind. Remove it from this :::${n} box.`],
  [/^:::\w+: kind="(.*)" non valido/, (k) => `kind="${k}" is not a kind of theorem: use proposition, corollary or lemma, or remove it for a theorem.`],
  [/^:::\w+: una dimostrazione non ha numero/, () => 'A proof has no number, so its id is ignored. Remove it.'],
  [/^:::\w+: id="(.*)" non valido/, (id) => `id="${id}" is not a number such as 1.2. Remove it: the builder numbers boxes itself.`],
  [/^:::(\w+): id (\S+) già usato/, (n, id) => `Another :::${n} box in this chapter already has id ${id}. Remove the id: the builder numbers boxes itself.`],
  [/^:::(\w+) non chiuso/, (n) => `This :::${n} box is never closed, so everything after it in the section is read as part of the box. Add a line with ::: after the last line of the box.`],
  [/^:::(\w+): corpo vuoto/, (n) => `This :::${n} box is empty. Write its text between the opening line and the closing :::, or remove both.`],
  [/^:::(\w+): il corpo comincia con l'etichetta in grassetto/, (n) => `The text of this :::${n} box starts with a bold label, which the reader would show next to the box's own label and number. Remove the label, and put a name in title="…".`],
  [/^:::(\w+) dentro :::(\w+), i blocchi non si annidano/, (a, b) => `A :::${a} box is inside a :::${b} box, and boxes cannot be nested. Close the :::${b} box with a ::: line before the :::${a} line.`],
  [/^:::(\w+) non ammesso dentro :::(\w+)/, (a, b) => `A :::${a} block cannot be inside a :::${b} box. Move it after the box.`],
];

function boxMessage(message: string): string {
  for (const [re, say] of BOX_MESSAGES) {
    const m = re.exec(message);
    if (m) return say(...m.slice(1));
  }
  return message;
}

/**
 * The problems content-core finds in the boxes of a section (unclosed, bad attributes or kind, empty, nested, an exercise
 * inside), with their line in the section. A section is one paragraph of a chapter, so it is checked as one: the checks
 * are content-core's, not a copy, and they run without the formula check.
 */
function boxProblems(markdown: string): { line: number; message: string; severity: LintFinding['severity'] }[] {
  if (!BOX_LIKE.test(markdown)) return [];
  const header = '## p1 | x\n';
  const source = markdown.replace(/\r\n?/g, '\n');
  const r = validateChapter(header + source, 1, { latex: false });
  const lines = source.split('\n');
  const roles = lineRoles(lines);
  const pick = (messages: string[], error: boolean) => messages.flatMap((msg) => {
    const m = BOX_MESSAGE.exec(msg);
    if (!m) return [];
    const line = Math.max(1, Number(m[1]) - 1);
    const severity: LintFinding['severity'] = error ? 'blocker' : BOX_LABEL_WARNING.test(m[2]) ? 'major' : 'minor';
    // The compiler tells source ids apart by kind, as it does references: a theorem and a kind="proposition" may share one.
    // content-core names the first box of the name with that id, so the earlier boxes of the same kind are looked up here.
    if (/^:::\w+: id \S+ già usato/.test(m[2])) {
      const key = boxIdKey(lines[line - 1] ?? '');
      if (key && !lines.slice(0, line - 1).some((l, i) => roles[i] === 'box-open' && boxIdKey(l) === key)) return [];
    }
    const quoted = /^:::(\w+): attributi non validi/.exec(m[2]);
    if (quoted && quoteInValue(lines[line - 1] ?? '')) {
      return [{ line, message: `The title of this :::${quoted[1]} box holds a double quote ("), which ends the attribute early, so the attributes cannot be read and the title is cut. Write quotes inside a title as « ».`, severity }];
    }
    return [{ line, message: boxMessage(m[2]), severity }];
  });
  return [...pick(r.errors, true), ...pick(r.warnings, false)];
}

/**
 * The lines (1-based) of a second :::proof that comes right after a theorem and its proof, with only blank lines between
 * (content-core attaches the first proof to the theorem and reads the second as a proof on its own), and of the Markdown
 * headings inside a box. A proof on its own is allowed, and so is a heading between boxes. Lines in code are not read.
 */
function boxShape(markdown: string): { proofs: number[]; headings: number[] } {
  const raw = markdown.replace(/\r\n?/g, '\n').split('\n');
  const roles = lineRoles(raw);
  const proofs: number[] = [];
  const headings: number[] = [];
  /** The boxes in a row so far, each separated from the one before by blank lines only. */
  let row: string[] = [];
  let inBox = false;
  raw.forEach((line, i) => {
    if (roles[i] === 'box-open') {
      let j = i - 1;
      while (j >= 0 && !raw[j].trim()) j--;
      const name = boxOpening(line)?.name ?? '';
      row = j >= 0 && roles[j] === 'box-close' ? [...row, name] : [name];
      if (row.slice(-3).join() === 'theorem,proof,proof') proofs.push(i + 1);
      inBox = true;
    } else if (roles[i] === 'box-close') inBox = false;
    else if (inBox && roles[i] === 'prose' && /^#{1,6}\s/.test(line)) headings.push(i + 1);
  });
  return { proofs, headings };
}

/** Whether the attributes of a box line hold a double quote inside a value: more quotes than two per `name="`. */
function quoteInValue(line: string): boolean {
  const inner = /\{(.*)\}/.exec(line)?.[1] ?? '';
  return (inner.match(/"/g) ?? []).length > 2 * (inner.match(/[A-Za-z][\w-]*="/g) ?? []).length;
}

/**
 * The lines (1-based) where the text after a box goes on in lowercase: the first non-blank line after a box's closing :::
 * is prose that starts with a lowercase letter, so the box was closed before its sentence ended. A list item, including
 * one numbered "a)" or "(b)", is not a finding; headings, math, ::: blocks, capitals, digits and formula references do not
 * start with a lowercase letter.
 */
function boxCuts(markdown: string): number[] {
  const raw = markdown.replace(/\r\n?/g, '\n').split('\n');
  const roles = lineRoles(raw);
  const out: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (roles[i] !== 'box-close') continue;
    let j = i + 1;
    while (j < raw.length && !raw[j].trim()) j++;
    if (j >= raw.length || roles[j] !== 'prose') continue;
    const t = raw[j].trimStart();
    if (/^\p{Ll}/u.test(t) && !/^\(?[a-z]\)\s/.test(t)) out.push(j + 1);
  }
  return out;
}

/**
 * Fence lines the reader reads differently from what they look like (1-based): a box opening or closing line with spaces
 * before ::: (content-core requires the fence at the start of the line, so it is text), and a closing ::: with no block open.
 * Lines in code are not fences.
 */
function fenceProblems(markdown: string): { indented: number[]; stray: number[] } {
  const raw = markdown.replace(/\r\n?/g, '\n').split('\n');
  const stray: number[] = [];
  const roles = lineRoles(raw, stray);
  const indented: number[] = [];
  raw.forEach((line, i) => {
    if (roles[i] !== 'code' && /^[ \t]+:::/.test(line) && boxOpening(line.trimStart())) indented.push(i + 1);
  });
  return { indented, stray: stray.map((i) => i + 1) };
}

/** Group consecutive lines of the given kinds (a block ends at any other kind). */
function blocksOf(lines: ScannedLine[], kinds: LineKind[]): ScannedLine[][] {
  const blocks: ScannedLine[][] = [];
  let cur: ScannedLine[] = [];
  for (const l of lines) {
    if (kinds.includes(l.kind)) cur.push(l);
    else if (cur.length) {
      blocks.push(cur);
      cur = [];
    }
  }
  if (cur.length) blocks.push(cur);
  return blocks;
}

/** The lines that can carry math (everything but formula tags and fences), with a map back to source lines. */
function mathText(lines: ScannedLine[]): { text: string; map: number[] } {
  const kept = lines.filter((l) => l.kind !== 'formula-open' && l.kind !== 'formula-close' && l.kind !== 'code-fence');
  return { text: kept.map((l) => l.raw).join('\n'), map: kept.map((l) => l.n) };
}

// ---------------------------------------------------------------------------------------------
// Compiled books
// ---------------------------------------------------------------------------------------------

const dec = new TextDecoder();
function asText(v: string | Uint8Array | undefined): string | undefined {
  if (v === undefined) return undefined;
  return typeof v === 'string' ? v : dec.decode(v);
}

function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

export interface LintCompiledOptions {
  /** Run the per-file content rules (default true). */
  content?: boolean;
  /** Run reference and asset integrity checks (default true). */
  integrity?: boolean;
  /** Run duplicate IDE/graph detection (default true). */
  duplicates?: boolean;
}

/** Lints on a compiled book (cross-chapter rules such as duplicated IDE/graph payloads). */
export function lintCompiled(files: Record<string, string | Uint8Array>, opts: LintCompiledOptions = {}): LintFinding[] {
  const doContent = opts.content !== false;
  const doIntegrity = opts.integrity !== false;
  const doDup = opts.duplicates !== false;
  const out: LintFinding[] = [];

  const chapterPaths = Object.keys(files).filter((p) => /^chapters\/.+\.md$/.test(p)).sort();

  if (doContent) {
    for (const p of chapterPaths) out.push(...lintText(asText(files[p])!, { file: p, mode: 'chapter' }));
    for (const p of ['esercizi.md', 'esami.md']) {
      const t = asText(files[p]);
      if (t) out.push(...lintText(t.replace(/^---[\s\S]*?---\n*/, (fm) => fm.replace(/[^\n]/g, ' ')), { file: p, mode: 'exercises' }));
    }
    for (const p of [...chapterPaths, 'esercizi.md', 'esami.md']) {
      const t = asText(files[p]);
      if (t) for (const u of unresolvedFormulaRefLines(t)) out.push(mk('formula-unresolved', p, UNRESOLVED_MESSAGE, u.line, u.quote));
    }
  }

  if (doIntegrity) {
    // Book-wide index.
    const formulaIds = new Map<string, string>(); // id -> file
    const chapters: { path: string; number: number; paragraphs: Set<string>; formulas: Set<string> }[] = [];
    for (const p of chapterPaths) {
      const raw = asText(files[p])!;
      const fm = /^---\s*\nchapter:\s*(\d+)/.exec(raw);
      const number = fm ? Number(fm[1]) : Number(/^chapters\/(\d+)/.exec(p)?.[1] ?? 0);
      const parsed = parseChapterMarkdown(raw, number);
      const formulas = new Set(parsed.formulas.map((f) => f.id));
      chapters.push({ path: p, number, paragraphs: new Set(parsed.paragraphs.map((x) => x.id)), formulas });
      for (const f of parsed.formulas) {
        const prev = formulaIds.get(f.id);
        if (prev) out.push(mk('formula-malformed', p, `Duplicate formula id ${f.id} (also in ${prev}).`, undefined, f.id));
        else formulaIds.set(f.id, p);
      }
      for (const para of parsed.paragraphs) {
        if (!para.content.trim()) out.push(mk('empty-section', p, `Paragraph ${para.id} "${para.title}" is empty.`, undefined, para.title));
      }
    }
    const assets = new Set(Object.keys(files).filter((k) => k.startsWith('assets/')));
    const checkRefs = (file: string, text: string, ownFormulas: Set<string> | null) => {
      const ls = text.split('\n');
      ls.forEach((line, idx) => {
        for (const m of line.matchAll(/\{\{formula:([\d.]+)\}\}/g)) {
          const known = ownFormulas ? ownFormulas.has(m[1]) : formulaIds.has(m[1]);
          if (!known) out.push(mk('formula-ref-unknown', file, `Hover reference {{formula:${m[1]}}} has no formula${ownFormulas ? ' in this chapter' : ''}.`, idx + 1, line));
        }
        for (const m of line.matchAll(/\]\(ref:formula\/([\d.]+)\)/g)) {
          if (!formulaIds.has(m[1])) out.push(mk('formula-ref-unknown', file, `Link ref:formula/${m[1]} has no formula in the book.`, idx + 1, line));
        }
        for (const m of line.matchAll(/\]\(ref:chapter\/(\d+)#(p\d+)\)/g)) {
          const ch = chapters.find((c) => c.number === Number(m[1]));
          if (!ch || !ch.paragraphs.has(m[2])) out.push(mk('section-ref-unknown', file, `Link ref:chapter/${m[1]}#${m[2]} does not exist.`, idx + 1, line));
        }
        for (const m of line.matchAll(/:::image\{([^}]*)\}/g)) {
          const src = parseAttrs(m[1]).src;
          if (src && !assets.has(src)) out.push(mk('image', file, `Image asset "${src}" is not in the package.`, idx + 1, line));
        }
      });
    };
    for (const c of chapters) checkRefs(c.path, asText(files[c.path])!, c.formulas);
    for (const p of ['esercizi.md', 'esami.md']) {
      const t = asText(files[p]);
      if (t) checkRefs(p, t, null);
    }
  }

  if (doDup) {
    const ide = parseJsonArray(asText(files['ide.json']));
    if (ide) {
      groupDuplicates(ide, (s) => normCode(String((s as { code?: unknown }).code ?? '')), (items, key) => {
        if (key) out.push(mk('duplicate-ide', 'ide.json', `Identical code in ${items.length} snippets (${items.map((s) => (s as { id?: unknown }).id).join(', ')}).`, undefined, String((items[0] as { code?: unknown }).code ?? '').slice(0, 120)));
      });
      const ids = new Map<string, number>();
      for (const s of ide) ids.set(String((s as { id?: unknown }).id), (ids.get(String((s as { id?: unknown }).id)) ?? 0) + 1);
      for (const [id, n] of ids) if (n > 1) out.push(mk('duplicate-ide', 'ide.json', `Snippet id "${id}" used ${n} times.`, undefined, id));
    }
    const gr = parseJsonArray(asText(files['grafici.json']));
    if (gr) {
      groupDuplicates(gr, (g) => stableStringify((g as { config?: unknown }).config ?? null), (items) => {
        out.push(mk('duplicate-graph', 'grafici.json', `Identical graph config in ${items.length} graphs (${items.map((g) => (g as { id?: unknown }).id).join(', ')}).`, undefined, String((items[0] as { title?: unknown }).title ?? '')));
      });
      const ids = new Map<string, number>();
      for (const g of gr) ids.set(String((g as { id?: unknown }).id), (ids.get(String((g as { id?: unknown }).id)) ?? 0) + 1);
      for (const [id, n] of ids) if (n > 1) out.push(mk('duplicate-graph', 'grafici.json', `Graph id "${id}" used ${n} times.`, undefined, id));
    }
  }
  if (doDup) out.push(...duplicateExercises(files));
  return out;
}

/**
 * Two exercises with the same statement (duplicate-exercise), or with the same four or more numbers in the same order, which
 * is the same exercise reworded (same-data-exercise). Compared across esercizi.md and esami.md.
 */
function duplicateExercises(files: Record<string, string | Uint8Array>): LintFinding[] {
  const out: LintFinding[] = [];
  const byText = new Map<string, string>();
  const byNumbers = new Map<string, string>();
  for (const p of ['esercizi.md', 'esami.md']) {
    const md = asText(files[p]);
    if (!md) continue;
    for (const m of md.matchAll(/^:::exercise\{id="([^"]+)"[^\n]*\n## Domanda\n([\s\S]*?)(?=^:::(?:hint|solution)|^:::\s*$)/gm)) {
      const here = `${p}#${m[1]}`;
      const text = m[2].replace(/^(?:\s*\*\*[^*]*\*\*)+/, '').replace(/\*\*/g, '').replace(/[\s$\\{}]/g, '').toLowerCase();
      if (text.length < 40) continue;
      const same = byText.get(text);
      if (same) out.push(mk('duplicate-exercise', p, `Exercise ${m[1]} has the same statement as ${same}.`, undefined, m[2]));
      else byText.set(text, here);
      const numbers = (m[2].replace(/\{,\}/g, ',').match(/\d+(?:[.,]\d+)?/g) ?? []);
      if (numbers.length < 4) continue;
      const key = numbers.join(' ');
      const alike = byNumbers.get(key);
      if (alike && !same) out.push(mk('same-data-exercise', p, `Exercise ${m[1]} uses the same numbers in the same order as ${alike}: it may be the same exercise reworded.`, undefined, m[2]));
      else if (!alike) byNumbers.set(key, here);
    }
  }
  return out;
}

function parseJsonArray(text: string | undefined): unknown[] | null {
  if (!text) return null;
  try {
    const v = JSON.parse(text) as unknown;
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

function normCode(code: string): string {
  return code.replace(/\s+/g, ' ').trim();
}

function groupDuplicates(items: unknown[], keyOf: (x: unknown) => string, report: (items: unknown[], key: string) => void): void {
  const groups = new Map<string, unknown[]>();
  for (const it of items) {
    const k = keyOf(it);
    const g = groups.get(k);
    if (g) g.push(it);
    else groups.set(k, [it]);
  }
  for (const [k, g] of groups) if (g.length > 1) report(g, k);
}
