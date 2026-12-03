// Rules added after the November 2026 audit of the four published books. Each case that fires is a real hit from those books
// (or a minimal copy of it); each case that must not fire is a near-miss found while tuning the rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { katexError, lintCompiled, lintQuestionText, lintSection } from './lint.ts';
import { applyGuardedChanges } from './patch.ts';
import type { LintFinding } from './types.ts';

const lint = (md: string): LintFinding[] => lintSection(md, { sectionId: 'sec', language: 'it' });
const hits = (md: string, rule: string) => lint(md).filter((f) => f.rule === rule);
const sev = (md: string, rule: string) => hits(md, rule)[0]?.severity;

test('stray-digit-wrap: a digit copied around an inline formula is a blocker', () => {
  assert.equal(sev('Si ottengono $4\\mathrm{C_4H_{10}}4$ molecole.', 'stray-digit-wrap'), 'blocker');
  assert.equal(hits('Gli orbitali $4sp^24$ sono ibridi.', 'stray-digit-wrap').length, 1);
  // near misses: arithmetic that starts and ends with the same digit
  for (const ok of ['Vale $2\\times2$.', 'Vale $2\\sqrt2$.', 'Vale $1\\cdot1$.', 'Vale $2\\sin2$ e $3\\ln3$.', 'Vale $2\\log_{2}2$ e $2\\sin^{2}2$.', 'Il testo `$4\\mathrm{C}4$` è codice.', 'Tende a $1x=1$.', 'Il limite $\\dots\\to0$ e $3 + 3$.']) {
    assert.deepEqual(hits(ok, 'stray-digit-wrap'), [], ok);
  }
  // a display formula and an exercise line are not inline text
  assert.deepEqual(hits('$$\n4\\mathrm{C}4\n$$', 'stray-digit-wrap'), []);
});

test('ref-scheme: a link that is none of the four forms the reader resolves is a blocker', () => {
  assert.equal(sev('Vedi la [legge](ref:formula:@legge-di-hess).', 'ref-scheme'), 'blocker');
  assert.equal(hits('Vedi [qui](ref:formulas/@a) e [là](ref:chapter/3#p4x).', 'ref-scheme').length, 2);
  for (const ok of ['[a](ref:formula/@legge-di-hess)', '[a](ref:formula/3.2)', '[a](ref:section/s-3-1)', '[a](ref:chapter/3#p4)', 'Il codice `[x](ref:formula:@x)` resta.', 'Un [sito](https://example.org/x)']) {
    assert.deepEqual(hits(ok, 'ref-scheme'), [], ok);
  }
});

test('foreign-script: Cyrillic or CJK letters are a major finding; Greek, accents and code are not', () => {
  assert.equal(sev('Il carbonio, $40{,}00\\,\\mathrm{g}$ di н e il resto.', 'foreign-script'), 'major');
  assert.equal(hits('Questo vale $x = \\text{н}$.', 'foreign-script').length, 1, 'also inside math');
  assert.equal(hits('Il termine 水 non va qui.', 'foreign-script').length, 1);
  assert.deepEqual(lintSection('Это определение предела функции.', { sectionId: 's', language: 'ru' }).filter((f) => f.rule === 'foreign-script'), [], 'a Russian book');
  for (const ok of ['Una città è più bella, e vale α e Ω.', 'Il comando `привет` è codice.', 'Vale $\\alpha + \\beta$.']) assert.deepEqual(hits(ok, 'foreign-script'), [], ok);
});

test('prose-tilde: a "~" outside math is major; a tilde in math and a strike-through are not', () => {
  assert.equal(sev('Il ferro ha numero di ossidazione ~+2 nel composto.', 'prose-tilde'), 'major');
  for (const ok of ['Vale $\\tilde{x} = a~b$.', 'Un testo ~~cancellato~~ qui.', 'Il codice `a ~ b` resta.']) assert.deepEqual(hits(ok, 'prose-tilde'), [], ok);
});

test('list-start: a numbered list that starts at 3 after prose is major; resumed, continued and numbered-from-1 lists are not', () => {
  const lost = 'Le strutture di Lewis sono di tre classi.\n\n3. Gusci di valenza espansi: alcune specie.';
  const f = hits(lost, 'list-start');
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, 'major');
  assert.equal(f[0].line, 3);
  assert.deepEqual(hits('Le classi sono tre.\n\n1. Prima.\n2. Seconda.\n3. Terza.', 'list-start'), []);
  // a list a paragraph interrupted keeps counting
  assert.deepEqual(hits('1. Prima.\n2. Seconda.\n\nUn commento.\n\n3. Terza.', 'list-start'), []);
  // a list continued after a display formula
  assert.deepEqual(hits('1. Prima.\n\n$$\nx = 1\n$$\n\n2. Seconda.\n\n$$\ny\n$$\n\n3. Terza.', 'list-start'), []);
  assert.deepEqual(hits('Si ha\n\n$$\nx = 1\n$$\n\n3. Terza.', 'list-start'), []);
  // a new section starts counting again, and a year at the start of a sentence is no list
  assert.equal(hits('1. Prima.\n\n### Altro\n\n3. Terza.', 'list-start').length, 1);
  assert.equal(hits('1. Prima.\n### Altro\n\n3. Terza.', 'list-start').length, 1);
  assert.deepEqual(hits('1984 fu un anno.', 'list-start'), []);
});

test('decimal-comma: a list that content-core 0.6.0 reads as a decimal, and a pair it reads as a factor, are major', () => {
  const real = [
    'Per $i=1,2$ valgono le stesse.', // index list
    'Gli atomi $1,2$ del legame.', // locants
    'Il punto $0,1\\in A$ è interno.', // membership
    'I valori $-4/3,4/3,0$ sono radici.', // fractions
    'La media $m(f;-1,1)=0$ si calcola.', // after a semicolon
    'Vale $\\frac{(1,00)(0,08206)(273,15)}{1,00} = 2,24$ atm.', // a pair that is a factor
  ];
  for (const md of real) assert.equal(sev(md, 'decimal-comma'), 'major', md);
  // near misses from the false positives found while tuning
  const fine = [
    'Con $m = 0,9$ si ottiene.', // a decimal
    'Nell\'intervallo $\\lbrack 0,1\\rbrack ^2$ si studia.', // a real pair
    'La coppia $(3,4)$ è un punto.', // a plain pair
    'Vale $x_{1,2}$ e $a_{1,2,3}$.', // indices
    'Vale $1{,}2$ e $0,05$ g.', // marked, and a leading zero
    'Con $\\log(2,5)$ si ha una sola cifra.', // one argument: a decimal
  ];
  for (const md of fine) assert.deepEqual(hits(md, 'decimal-comma'), [], md);
  assert.match(hits(real[0], 'decimal-comma')[0].message, /1, 2/);
});

test('the decimal-comma copy of digitCommas is the file content-core ships', () => {
  const ours = readFileSync(new URL('./decimalComma.ts', import.meta.url), 'utf8').split('\n').slice(3).join('\n');
  const theirs = readFileSync(new URL('../../../node_modules/@politost/content-core/src/decimalComma.ts', import.meta.url), 'utf8').split('\n').slice(51).join('\n');
  assert.equal(ours, theirs, 'content-core changed: copy src/decimalComma.ts from the type DigitCommaKind on, and re-measure the decimal-comma rule');
});

test('double-period: ".." in prose is minor; an ellipsis, a decimal and math are not', () => {
  assert.equal(sev('Il monossido di azoto, N.O.., è un gas.', 'double-period'), 'minor');
  assert.equal(sev('Fine frase.. Poi altro.', 'double-period'), 'minor');
  for (const ok of ['Attendere... poi misurare.', 'Vale $a..b$ e 3.5.', 'Un file `a..b` resta.']) assert.deepEqual(hits(ok, 'double-period'), [], ok);
});

test('a $[?]$ left by a model is a blocker and a fix that adds one is reverted', () => {
  assert.equal(sev('È per questo che $[?]$ si misura tramite $q_p$.', 'placeholder'), 'blocker');
  const blocks = ['Un valore $x$ e il resto.'];
  const r = applyGuardedChanges(blocks, [{ block: 0, text: 'Un valore $[?]$ e il resto.' }], lint);
  assert.deepEqual(r.blocks, blocks);
  assert.equal(r.reverted.length, 1);
});

test('the fix guard reverts a change that adds a new blocker or major rule: a lost list item, a stray digit, a tilde', () => {
  const blocks = ['Le classi sono tre.\n\n1. Prima.\n2. Seconda.\n3. Gusci di valenza espansi.'];
  const list = applyGuardedChanges(blocks, [{ block: 0, text: 'Le classi sono tre.\n\n3. Gusci di valenza espansi.' }], lint);
  assert.deepEqual(list.blocks, blocks);
  assert.equal(list.reverted.length, 1);
  const ok = ['Si ottengono molecole.'];
  assert.equal(applyGuardedChanges(ok, [{ block: 0, text: 'Si ottengono $4\\mathrm{C_4H_{10}}4$ molecole.' }], lint).reverted.length, 1);
  assert.equal(applyGuardedChanges(ok, [{ block: 0, text: 'Si ottengono ~4 molecole.' }], lint).reverted.length, 1);
});

test('the new rules run on question text too', () => {
  const f = lintQuestionText('Calcolare $4\\mathrm{C}4$ н.', { file: 'statement', language: 'it' });
  assert.deepEqual(f.map((x) => x.rule).sort(), ['foreign-script', 'stray-digit-wrap']);
});

const exercise = (id: string, text: string) => `:::exercise{id="${id}" difficulty="2"}\n## Domanda\n${text}\n:::hint\nSuggerimento.\n:::\n:::solution\nSoluzione.\n:::\n:::\n`;
const CH = '---\nchapter: 1\ntitle: Uno\n---\n\n## p1 | Primo\n\nTesto.\n';

test('duplicate-exercise: the same statement twice is minor; same-data-exercise: the same four numbers in order', () => {
  const same = 'Un composto contiene il 40,00% di carbonio e il 6,71% di idrogeno e il 53,29% di ossigeno in 100 g, calcolare la formula minima.';
  const reworded = 'Un campione ha il 40,00% di carbonio, il 6,71% di idrogeno e il 53,29% di ossigeno su 100 g: determinare la formula minima del campione.';
  const found = lintCompiled({
    'chapters/01-uno.md': CH,
    'esercizi.md': exercise('E1.1', same) + exercise('E1.2', same) + exercise('E1.3', reworded),
  }, { integrity: false, content: false });
  const dup = found.filter((f) => f.rule === 'duplicate-exercise');
  assert.equal(dup.length, 1);
  assert.equal(dup[0].severity, 'minor');
  assert.match(dup[0].message, /E1\.2.*E1\.1/);
  const data = found.filter((f) => f.rule === 'same-data-exercise');
  assert.equal(data.length, 1);
  assert.match(data[0].message, /E1\.3.*E1\.1/);
  // bold content in the statement counts, only the leading exam label does not
  const bold = lintCompiled({ 'chapters/01-uno.md': CH, 'esercizi.md': exercise('E3.1', same + ' Calcolare **3 mol** di acqua.') + exercise('E3.2', same + ' Calcolare **5 mol** di acqua.') }, { integrity: false, content: false });
  assert.deepEqual(bold.filter((f) => f.rule === 'duplicate-exercise'), []);
  // near misses: different statements, different numbers, fewer than four numbers
  const none = lintCompiled({
    'chapters/01-uno.md': CH,
    'esercizi.md': exercise('E2.1', 'Calcolare la massa di 3 mol di acqua nelle condizioni standard di temperatura.') + exercise('E2.2', 'Calcolare la massa di 5 mol di acqua nelle condizioni standard di temperatura.')
      + exercise('E2.3', 'Un composto contiene il 40,00% di carbonio e il 7,00% di idrogeno, calcolare la formula.'),
  }, { integrity: false, content: false });
  assert.deepEqual(none.filter((f) => /exercise/.test(f.rule)), []);
});

test('katexError: undefined commands and missing braces fail, decimal commas and valid math do not', () => {
  assert.match(katexError('\\foo', false) ?? '', /Undefined control sequence/);
  assert.match(katexError('\\frac{a}', true) ?? '', /parse error/i);
  assert.equal(katexError('a_', false) !== null, true);
  for (const ok of ['x^2 + 1', '(0,20)^2 = 0,04', '1,5\\,\\mathrm{kg}', '\\text{н}', '\\color{#cc0000}{x}']) assert.equal(katexError(ok, false), null, ok);
  assert.equal(katexError('\\begin{pmatrix} 1,5 & 2 \\\\ 3 & 4 \\end{pmatrix}', true), null);
});

test('stray-digit-wrap: a size written as $2x2$ is not a copied digit', () => {
  assert.deepEqual(hits('Una matrice $2x2$ e una $3x3$.', 'stray-digit-wrap'), []);
  assert.equal(hits('Gli orbitali $4sp^24$ sono ibridi.', 'stray-digit-wrap').length, 1);
});

test('exam-stats: counts of sessions and talk about the exam papers are flagged in an exam guide only', () => {
  const guide = (md: string, language = 'it') => lintSection(md, { sectionId: 'g', language, role: 'exam-guide' }).filter((f) => f.rule === 'exam-stats');
  // Sentences from the exam guides of the four books before the rewrite, one or two per kind.
  const bad = [
    "Questo capitolo è comparso in 20 delle 83 sessioni d'esame passate.",
    'Il caso più frequente compare in 14 di queste 20 sessioni.',
    "Il capitolo sulle equazioni differenziali è comparso in 18 sessioni d'esame su 83.",
    'Questo capitolo compare in **1 sessione su 4**.',
    'Compare in due sessioni, sempre con una reazione tutta in fase gassosa.',
    'Due sessioni (3 luglio 2017, esercizio 2) usano la continuità solo come ipotesi.',
    "Il capitolo è comparso in tutte e 6 le sessioni d'esame passate che ho a disposizione.",
    'Il tipo più frequente è l\'esercizio con forze di attrito, presente in tutte le sessioni.',
    'Nella sola sessione del 2024 il testo apre con una domanda di statica.',
    'In entrambe il compito era lo stesso: calcolare le moli all\'equilibrio.',
    'Il tipo compare nel 24 % delle sessioni.',
    'Lo studio di funzione esce tre volte su dieci.',
    '### Tipi che compaiono in una sola sessione',
    '### Altri tipi, citati una volta sola',
    "Nell'archivio delle prove passate compaiono domande su questo capitolo.",
    'Nelle sessioni elencate compare anche il teorema fondamentale.',
    'I tipi qui sotto descrivono solo ciò che i testi mostrano.',
    'Il test a risposta multipla è fuori da questa analisi, perché non abbiamo i suoi testi.',
    'Nei testi disponibili si leggono soltanto le richieste sullo studio di funzione.',
    'Il testo disponibile è troncato, quindi le richieste finali non sono qui descritte.',
    "Dall'elenco emergono due situazioni ricorrenti.",
    'Nel 2020 il capitolo compare solo come etichetta in esercizi di studio di funzione.',
    'Gli integrali impropri sono tra gli argomenti dell\'esercizio.',
    'Con una sola domanda non si può parlare di tipi ricorrenti.',
    "Una sola volta si è visto lo studio della monotonia di una funzione integrale composta.",
    'Il quesito è **Tema d_esame 15 + soluzione, esercizio 2**.',
    'Non puoi dedurre che non verrà chiesta, ma la sua presenza non è documentata qui.',
  ];
  for (const md of bad) assert.equal(guide(md).length, 1, md);
  assert.equal(guide(bad[0])[0].severity, 'major');
  for (const md of ['The chapter came up in 13 of the 83 past exam sessions.', 'The chapter appears in 13 exams.', 'It appears in every session.', 'Only the questions available to me show this.', 'It is asked in 40% of the exams.']) assert.equal(guide(md, 'en').length, 1, md);

  // Near misses: dated examples, exercise numbers, the exam format and the subject's own words.
  const ok = [
    "Questo capitolo è chiesto spesso all'esame.",
    "Esame del 13 giugno 2025, esercizio 1: si chiede il dominio e i limiti agli estremi.",
    'Nella sessione del 22 gennaio 2025 - turno 1 (versioni 1-4) l\'esercizio 1 propone funzioni con un parametro.',
    'Il problema compare nelle due tracce dello scritto del 25 giugno 2026 (2A e 2B).',
    'Appello 2, esercizio 3: un integrale doppio su un dominio normale.',
    'Prova scritta - TEMA ESAME 2 - 2024, esercizio 3A: gli stessi dati, con compressione reversibile.',
    "Il test iniziale ha 15 domande a risposta multipla; l'esercizio 1 vale 8 o 9 punti su 15.",
    'Le definizioni vanno sapute a memoria per entrambe le prove.',
    'Nello scritto hai a disposizione solo il formulario. Il formulario è disponibile, ma non sostituisce il metodo.',
    'Il risultato è compatibile con le 2 mol disponibili di idrogeno.',
    'Sia $f$ derivabile due volte su un intervallo $I$; integra entrambi i membri.',
    "L'equazione ha una sola soluzione e l'elemento compare una sola volta nella formula.",
    'Le geometrie sono associate alle etichette $sp^3d$ e $sp^3d^2$. Queste etichette vengono dalla VSEPR.',
    'In alcune sessioni chiede anche le simmetrie; più di rado compare un integrale improprio.',
    'Una soluzione al 37,0 % in massa di HCl.',
    'Con questa analisi del segno si trovano gli intervalli di monotonia.',
    'Non possiamo dire che la funzione sia derivabile senza controllare le derivate laterali.',
    'Non descriviamo qui la dimostrazione, che si trova nella sezione sui limiti.',
    'La prova scritta si apre con un solo esercizio di calcolo, che vale 10 punti.',
  ];
  for (const md of ok) assert.deepEqual(guide(md), [], md);
  for (const md of ['Exam of 25 January 2023, exercise 2: the domain and the limits.', 'The exam asks about this chapter often.', 'In both exams the formula sheet is allowed.']) assert.deepEqual(guide(md, 'en'), [], md);
  // Math is masked, and an ordinary section is never checked.
  assert.deepEqual(guide('Vale $20 delle 83 sessioni$ come stringa.'), []);
  assert.deepEqual(lintSection(bad[0], { sectionId: 's', language: 'it' }).filter((f) => f.rule === 'exam-stats'), []);
});

test('exam-stats in an English book: English patterns only, with the exam format left alone', () => {
  const guide = (md: string, language = 'en') => lintSection(md, { sectionId: 'g', language, role: 'exam-guide' }).filter((f) => f.rule === 'exam-stats');
  // Sentences an English exam guide would write about the archive: counts, shares, the papers the author had.
  const bad = [
    'This chapter came up in 13 of the 83 past exam sessions.',
    'The most common kind appears in 9 sessions out of 20.',
    'It was asked in every session.',
    'Both sessions asked for the same limit.',
    'The exercise was set in a single sitting, in July 2021.',
    'Three times out of ten the function has a parameter.',
    'It is asked in 40% of the exams.',
    'Half of the sessions ask for the domain.',
    'The study of monotonicity came up only once.',
    'The archive has no question on improper integrals.',
    'In the papers available to me, the second part is missing.',
    'The questions provided show only the first part of the exercise.',
    'The papers I have collected never ask for the proof.',
    'The statement of exercise 2 is cut short after part (a).',
    'In the list of past exams this topic appears twice.',
    'The question is tagged as integrals in the exam list.',
    'This section does not cover the oral exam.',
    'It appears in two papers of 2023.',
    // Review of #171: "past" makes it a count of the papers, not the exam format.
    'This topic appeared in both past papers.',
    'It was asked in all past exams.',
  ];
  for (const md of bad) assert.equal(guide(md).length, 1, md);
  // The exam format, dated examples and advice: an English exam guide writes these, and none is about the archive.
  const ok = [
    'The exam asks about this chapter often.',
    'Exam of 25 January 2023, exercise 2: the domain and the limits.',
    'The written exam consists of two papers of 90 minutes each.',
    'The exam is offered in five sessions a year, and you can sit it in any of them.',
    'The exam is split in two papers: a multiple-choice test and three exercises.',
    'The exam text is provided in Italian and English.',
    'The questions are listed in order of difficulty on the paper.',
    'Calculators are allowed in all exams, but notes are not.',
    'In every exam you must show each step of the computation.',
    'In both papers you may use the formula sheet that is provided.',
    'Exercise 2 is worth 8 points out of 30.',
    'Once you have the derivative, study its sign.',
    'Check each step in the list of common mistakes below.',
    'The theory question asks for one of the two proofs listed in the course program.',
  ];
  for (const md of ok) assert.deepEqual(guide(md), [], md);
  // Each book gets the patterns of its own language: Italian sentences are not read with English patterns, and the other way round.
  assert.deepEqual(guide("Questo capitolo è comparso in 20 delle 83 sessioni d'esame passate."), []);
  assert.deepEqual(guide('This chapter came up in 13 of the 83 past exam sessions.', 'it'), []);
  // A book in another language gets both.
  assert.equal(guide('This chapter came up in 13 of the 83 past exam sessions.', 'de').length, 1);
});
