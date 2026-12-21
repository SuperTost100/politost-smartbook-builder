import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitBlocks, splitBlockSpans } from './blocks.ts';
import {
  allowedEnd, boxesToRedecide, codeEnd, dropUnusedNumbers, settleEnd, statementWindow, findStatements, labelNormalForm, parseLabel, splitRepeatedIds, titleValue, unwriteBoxes, writeBoxes,
  type FoundStatements,
} from './boxConvert.ts';
import { compileChapter } from './compile.ts';
import { lintSection } from './lint.ts';

const SECTION = [
  'Introduzione alla sezione.',
  '',
  '**Definizione 1.1** (palla). Siano $x_0$ e $r>0$. La **palla** è',
  '',
  '$$',
  'B_r(x_0)=\\{x : |x-x_0|<r\\},',
  '$$',
  '',
  'mentre la palla chiusa usa $\\le$.',
  '',
  'Due palle con lo stesso centro sono una dentro l\'altra.',
  '',
  '**Teorema (di Weierstrass).** Sia $f$ continua su $K$ compatto. Allora $f$ ha massimo e minimo.',
  '',
  '*Dimostrazione.* Si prende una successione massimizzante.',
  '',
  'Se ne estrae una sottosuccessione convergente. $\\square$',
  '',
  'Il teorema non dice dove sono gli estremi.',
  '',
  '### Esempi',
  '',
  '**Esempio svolto.** Calcoliamo il massimo di $f(x)=x$ su $[0,1]$.',
  '',
  '- Il massimo è $1$.',
  '',
  '- **Errore tipico:** dimenticare gli estremi.',
  '',
  'Un testo con **Esempio.** a metà riga.',
  '',
  '> **Osservazione.** In una citazione.',
  '',
  '**Metodo.** Si procede così.',
].join('\n');

const kinds = (f: FoundStatements) => f.statements.map((s) => s.to.kind ?? s.to.box);

test('parseLabel reads the forms the compiler numbers and leaves bold text alone', () => {
  const p = (line: string) => { const l = parseLabel(line, 'it'); return l && { to: l.to, number: l.number, title: l.title, rest: line.slice(l.end), colon: l.colon, exam: l.examMark }; };
  const subject = (line: string) => parseLabel(line, 'it')?.subject;
  assert.deepEqual(p('**Definizione 1.1** (palla). Siano'), { to: { box: 'definition' }, number: '1.1', title: 'palla', rest: 'Siano', colon: false, exam: false });
  assert.deepEqual(p('**Teorema (di $f(x)$ continua).** Sia'), { to: { box: 'theorem' }, number: undefined, title: 'di $f(x)$ continua', rest: 'Sia', colon: false, exam: false });
  assert.deepEqual(p('**Proposizione 7.4 (criterio).** Sia'), { to: { box: 'theorem', kind: 'proposition' }, number: '7.4', title: 'criterio', rest: 'Sia', colon: false, exam: false });
  assert.deepEqual(p('**Esempio svolto.** Calcoliamo'), { to: { box: 'example' }, number: undefined, title: undefined, rest: 'Calcoliamo', colon: false, exam: false });
  assert.deepEqual(p('*Dimostrazione.* Dalla'), { to: { box: 'proof' }, number: undefined, title: undefined, rest: 'Dalla', colon: false, exam: false });
  assert.deepEqual(p('**Dim.** Ovvio.'), { to: { box: 'proof' }, number: undefined, title: undefined, rest: 'Ovvio.', colon: false, exam: false });
  assert.deepEqual(p("**Dimostrazione richiesta all'esame.**"), { to: { box: 'proof' }, number: undefined, title: "richiesta all'esame", rest: '', colon: false, exam: true });
  assert.deepEqual(p('**Errore tipico**'), { to: { box: 'mistake' }, number: undefined, title: undefined, rest: '', colon: false, exam: false });
  assert.deepEqual(p('**Teorema 3 (x)**. Sia'), { to: { box: 'theorem' }, number: '3', title: 'x', rest: 'Sia', colon: false, exam: false });
  assert.equal(p('**Errore tipico:** dimenticare')!.colon, true);
  assert.equal(p('**Esempi.**')!.to, null);
  assert.equal(parseLabel('**Esempi.**', 'it')!.otherReason, 'a plural heading of a list');
  // A qualifier inside the marks becomes the title; a label that is the subject of its sentence is marked.
  assert.deepEqual(p('**Teorema di Rolle.** Sia'), { to: { box: 'theorem' }, number: undefined, title: 'di Rolle', rest: 'Sia', colon: false, exam: false });
  assert.deepEqual(p('**Esempio svolto in ambiente acido.** Si'), { to: { box: 'example' }, number: undefined, title: 'in ambiente acido', rest: 'Si', colon: false, exam: false });
  assert.deepEqual(p('**Errore tipico 9.1**: dimenticare'), { to: { box: 'mistake' }, number: '9.1', title: undefined, rest: 'dimenticare', colon: true, exam: false });
  assert.equal(subject('**Errore tipico** è applicare'), true);
  assert.equal(subject('**Errore tipico.** È applicare'), false);
  assert.equal(subject('**Errore tipico:** confondere'), false);
  assert.equal(p('**Esempio**ne'), null);
  assert.equal(p('Il **Teorema** dice'), null);
});

test('titleValue turns double quotes into « » and keeps math', () => {
  assert.equal(titleValue('il "limite" di $f$'), 'il «limite» di $f$');
});

test('splitBlockSpans gives each block of splitBlocks with the lines it spans', () => {
  const spans = splitBlockSpans(SECTION);
  assert.deepEqual(spans.map(({ kind, text }) => ({ kind, text })), splitBlocks(SECTION));
  const lines = SECTION.split('\n');
  for (const b of spans) assert.equal(lines.slice(b.start, b.end + 1).join('\n'), b.text);
});

test('findStatements finds the six kinds at the start of a paragraph and lists every other label with its reason', () => {
  const f = findStatements(SECTION, 'it');
  assert.deepEqual(kinds(f), ['definition', 'theorem', 'proof', 'example']);
  const [def, thm, proof, ex] = f.statements;
  assert.deepEqual([def.number, def.title, def.block, def.limit, def.limitReason], ['1.1', 'palla', 1, 4, 'the next label']);
  assert.deepEqual([thm.limit, thm.limitReason], [thm.block, 'the next label']);
  assert.deepEqual([proof.limit - proof.block, proof.limitReason], [2, 'a heading']);
  assert.deepEqual([ex.limit - ex.block, ex.limitReason], [1, 'the next label']);
  assert.deepEqual(f.skipped.map((s) => s.reason), ['in a list item', 'in the middle of a paragraph', 'in a quote', 'not a statement label']);
});

test('a label inside a box or a ::: block is not a statement, and a label with nothing after it is skipped', () => {
  const md = ':::remark\n**Esempio.** Dentro un box.\n:::\n\n**Errore tipico.**\n\n### Dopo';
  const f = findStatements(md, 'it');
  assert.equal(f.statements.length, 0);
  assert.deepEqual(f.skipped.map((s) => s.reason), ['already inside a box', 'no text after the label before a heading']);
});

test('a statement goes on past a figure, which is written after its box', () => {
  const md = '**Esempio.** Testo.\n\nSegue.\n\n:::image{src="assets/a.svg" alt="a" caption="b"}\n:::\n\nDopo la figura.\n\n### Altro';
  const f = findStatements(md, 'it');
  const [s] = f.statements;
  assert.deepEqual([s.limit, s.limitReason], [3, 'a heading']);
  assert.equal(allowedEnd(f, s, 2), false, 'a figure is never the end');
  const out = writeBoxes(md, 'it', f, [{ statement: s, end: 3 }]);
  assert.equal(out, ':::example\nTesto.\n\nSegue.\n\nDopo la figura.\n:::\n\n:::image{src="assets/a.svg" alt="a" caption="b"}\n:::\n\n### Altro');
  // Ended before the figure, the figure stays where it is.
  assert.equal(writeBoxes(md, 'it', f, [{ statement: s, end: 1 }]), ':::example\nTesto.\n\nSegue.\n:::\n\n:::image{src="assets/a.svg" alt="a" caption="b"}\n:::\n\nDopo la figura.\n\n### Altro');
});

test('an end never falls inside a sentence that runs across a formula', () => {
  const md = '**Esempio.** Il punto ha velocità\n\n$$\nv = 3\n$$\n\ne le coordinate sono note.\n\nPer concludere si ha:\n\n$$\nx = 1\n$$\n\nFine.';
  const f = findStatements(md, 'it');
  const [s] = f.statements;
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((j) => allowedEnd(f, s, j)), [false, false, true, false, true, true]);
  assert.equal(settleEnd(f, s, 1), 2);
  assert.equal(settleEnd(f, s, 3), 4);
  // A formula block closes with ":::", which is not a colon.
  const g = findStatements(':::formula{key="k" label="L"}\n$$a$$\n:::\n\n**Teorema.** Vale\n\n:::formula{key="t" label="T"}\n$$b$$\n:::\n\nCommento.', 'it');
  assert.equal(allowedEnd(g, g.statements[0], g.statements[0].block + 1), true);
});

test('a label that is the subject of its sentence stays a label, with the reason', () => {
  const f = findStatements('**Errore tipico** è applicare la formula sbagliata.\n\n**Errore tipico:** confondere i segni.', 'it');
  assert.equal(f.statements.length, 1);
  assert.equal(f.statements[0].to.box, 'mistake');
  assert.match(f.skipped[0].reason, /part of its sentence/);
});

test('statementWindow gives the same blocks for a label and for its box undone, wherever the figure went', () => {
  const md = 'Prima.\n\n**Esempio svolto** (piano inclinato). Un blocco scende.\n\n:::image{src="assets/a.svg" alt="a" caption="b"}\n:::\n\nSi scrive la legge.\n\nDopo.\n\n### Altro';
  const f = findStatements(md, 'it');
  const [s] = f.statements;
  const w = statementWindow(md, 'it', f, s);
  assert.deepEqual(w.blocks, ['**Esempio** (piano inclinato).\nUn blocco scende.', 'Si scrive la legge.', 'Dopo.']);
  assert.deepEqual(w.map, [1, 3, 4]);
  // Converted with the end before the figure, then undone: the same window.
  const boxed = writeBoxes(md, 'it', f, [{ statement: s, end: 1 }]);
  const undone = unwriteBoxes(boxed, 'it');
  const g = findStatements(undone, 'it');
  assert.deepEqual(statementWindow(undone, 'it', g, g.statements[0]).blocks, w.blocks);
  // Converted past the figure (the figure moves after the box), then undone: the same window too.
  const past = unwriteBoxes(writeBoxes(md, 'it', f, [{ statement: s, end: 3 }]), 'it');
  const h = findStatements(past, 'it');
  assert.deepEqual(statementWindow(past, 'it', h, h.statements[0]).blocks, w.blocks);
});

test('boxesToRedecide finds a box cut by a figure and one that ends in the middle of a sentence', () => {
  const md = [
    ':::example', 'Un blocco.', ':::', '', ':::image{src="assets/a.svg" alt="a" caption="b"}', ':::', '', 'Si scrive la legge.', '',
    ':::example', 'Il punto ha velocità', '', '$$', 'v = 3', '$$', ':::', '', 'e le coordinate sono note.', '',
    ':::remark', 'Nota.', ':::', '', ':::image{src="assets/b.svg" alt="b" caption="c"}', ':::', '', '### Altro',
  ].join('\n');
  assert.deepEqual([...boxesToRedecide(md, 'it')], [[0, 'figure'], [9, 'sentence']]);
  // Text in lowercase after a figure: a question for the model, not only a sentence to finish.
  const after = `:::example\nIl punto ha velocità\n\n$$\nv = 3\n$$\n:::\n\n${md.split('\n').slice(4, 6).join('\n')}\n\ne le coordinate sono note.`;
  assert.deepEqual([...boxesToRedecide(after, 'it')], [[0, 'figure']]);
  assert.equal(unwriteBoxes(md, 'it', new Set([9])).split('\n')[9], '**Esempio**.');
  assert.equal(unwriteBoxes(md, 'it', new Set([9])).split('\n')[0], ':::example');
});

test('an exam mark alone goes to the proof after it, or after the theorem it precedes', () => {
  const direct = "Testo.\n\n**Dimostrazione richiesta all'esame.**\n\n*Dimostrazione.* Si deriva.\n\nFine. $\\blacksquare$";
  const f = findStatements(direct, 'it');
  assert.equal(f.statements.length, 1);
  assert.deepEqual([f.statements[0].to.box, f.statements[0].title, f.statements[0].mark], ['proof', "richiesta all'esame", { line: 2, until: 4 }]);
  const out = writeBoxes(direct, 'it', f, [{ statement: f.statements[0], end: codeEnd(f, f.statements[0])! }]);
  assert.equal(out, "Testo.\n\n:::proof{title=\"richiesta all'esame\"}\nSi deriva.\n\nFine. $\\blacksquare$\n:::");

  const before = "**Dimostrazione richiesta all'esame.**\n\n**Teorema** (dell'impulso). Vale $J = \\Delta p$.\n\n**Dimostrazione.** Si integra.";
  const g = findStatements(before, 'it');
  assert.deepEqual(kinds(g), ['theorem', 'proof']);
  assert.equal(g.statements[1].title, "richiesta all'esame");
  const out2 = writeBoxes(before, 'it', g, g.statements.map((s) => ({ statement: s, end: s.limit })));
  assert.equal(out2, ":::theorem{title=\"dell'impulso\"}\nVale $J = \\Delta p$.\n:::\n\n:::proof{title=\"richiesta all'esame\"}\nSi integra.\n:::");

  const alone = "**Dimostrazione richiesta all'esame.**\n\n### Altro";
  assert.deepEqual(findStatements(alone, 'it').skipped.map((s) => s.reason), ['an exam mark with no proof right after it']);

  const withText = "**Dimostrazione richiesta all'esame.**\n\nSi parte dalla definizione.";
  const h = findStatements(withText, 'it');
  assert.deepEqual([h.statements[0].minEnd, h.statements[0].limit], [1, 1]);
  assert.equal(writeBoxes(withText, 'it', h, [{ statement: h.statements[0], end: 1 }]), ":::proof{title=\"richiesta all'esame\"}\nSi parte dalla definizione.\n:::");
});

test('codeEnd decides a statement with one possible end and a proof that closes with its sign', () => {
  const f = findStatements(SECTION, 'it');
  const [def, thm, proof] = f.statements;
  assert.equal(codeEnd(f, def), null);
  assert.equal(codeEnd(f, thm), thm.block);
  assert.equal(codeEnd(f, proof), proof.block + 1);
  const md = '*Dimostrazione.* Si ha\n\n$$\na = b. \\qquad\\blacksquare\n$$\n\nCommento.';
  const g = findStatements(md, 'it');
  assert.equal(codeEnd(g, g.statements[0]), 1);
  // A sign followed by text in lowercase is not the end of the proof: the sentence goes on (catch-up review of 0.7.0, #168).
  const h = findStatements('**Dimostrazione.** Si ha ∎\n\ne quindi vale.\n\nCommento.\n\nAltro.', 'it');
  assert.equal(codeEnd(h, h.statements[0]), null);
});

test('writeBoxes writes each box and changes nothing else; undoing it gives the label normal form back', () => {
  const f = findStatements(SECTION, 'it');
  const ends = f.statements.map((s) => ({ statement: s, end: codeEnd(f, s) ?? (s.to.box === 'definition' ? s.block + 2 : s.limit) }));
  const out = writeBoxes(SECTION, 'it', f, ends);
  assert.equal(out, [
    'Introduzione alla sezione.',
    '',
    ':::definition{id="1.1" title="palla"}',
    'Siano $x_0$ e $r>0$. La **palla** è',
    '',
    '$$',
    'B_r(x_0)=\\{x : |x-x_0|<r\\},',
    '$$',
    '',
    'mentre la palla chiusa usa $\\le$.',
    ':::',
    '',
    'Due palle con lo stesso centro sono una dentro l\'altra.',
    '',
    ':::theorem{title="di Weierstrass"}',
    'Sia $f$ continua su $K$ compatto. Allora $f$ ha massimo e minimo.',
    ':::',
    '',
    ':::proof',
    'Si prende una successione massimizzante.',
    '',
    'Se ne estrae una sottosuccessione convergente. $\\square$',
    ':::',
    '',
    'Il teorema non dice dove sono gli estremi.',
    '',
    '### Esempi',
    '',
    ':::example',
    'Calcoliamo il massimo di $f(x)=x$ su $[0,1]$.',
    '',
    '- Il massimo è $1$.',
    ':::',
    '',
    '- **Errore tipico:** dimenticare gli estremi.',
    '',
    'Un testo con **Esempio.** a metà riga.',
    '',
    '> **Osservazione.** In una citazione.',
    '',
    '**Metodo.** Si procede così.',
  ].join('\n'));
  assert.equal(unwriteBoxes(out, 'it'), labelNormalForm(SECTION, 'it', f.statements));
  assert.ok(unwriteBoxes(out, 'it').includes('**Definizione 1.1** (palla).\nSiano $x_0$'));
  assert.ok(unwriteBoxes(out, 'it').includes('**Teorema** (di Weierstrass).\nSia $f$'));
  assert.deepEqual(lintSection(out, { sectionId: 's1', language: 'it' }).filter((x) => x.rule === 'box'), []);
});

test('the inverse holds for every choice of ends, and a second conversion finds nothing to do', () => {
  const f = findStatements(SECTION, 'it');
  const choices = (i: number): number[][] => {
    if (i === f.statements.length) return [[]];
    const s = f.statements[i];
    const ends = Array.from({ length: s.limit - s.minEnd + 1 }, (_, k) => s.minEnd + k);
    return ends.flatMap((e) => choices(i + 1).map((rest) => [e, ...rest]));
  };
  for (const ends of choices(0)) {
    const out = writeBoxes(SECTION, 'it', f, f.statements.map((s, i) => ({ statement: s, end: ends[i] })));
    assert.equal(unwriteBoxes(out, 'it'), labelNormalForm(SECTION, 'it', f.statements), `ends ${ends}`);
    const again = findStatements(out, 'it');
    assert.equal(again.statements.length, 0, `ends ${ends}`);
    assert.equal(writeBoxes(out, 'it', again, []), out);
  }
});

test('a body after a colon label starts with a capital, and the inverse, the window and a second run still hold', () => {
  const md = 'Prima.\n\n**Errore tipico:** confondere $\\le$ con $<$.\n\nSi verifica sempre il caso limite.\n\n**Errore tipico 2.1**: è sbagliato dividere per zero.\n\n**Osservazione:** $x$ resta positivo.\n\n**Esempio.** calcoliamo.\n\nDopo.';
  const f = findStatements(md, 'it');
  assert.equal(f.statements.length, 4);
  const out = writeBoxes(md, 'it', f, f.statements.map((s) => ({ statement: s, end: s.minEnd })));
  assert.match(out, /:::mistake\nConfondere \$\\le\$ con \$<\$\./);
  assert.match(out, /:::mistake\{id="2\.1"\}\nÈ sbagliato dividere per zero\./, 'a capital accent too');
  assert.match(out, /:::remark\n\$x\$ resta positivo\./, 'math stays as it is');
  assert.match(out, /:::example\ncalcoliamo\./, 'no colon, no change');
  assert.equal(unwriteBoxes(out, 'it'), labelNormalForm(md, 'it', f.statements));
  const again = findStatements(out, 'it');
  assert.equal(again.statements.length, 0);
  assert.equal(writeBoxes(out, 'it', again, []), out, 'idempotent');
  // The model reads the same window for the label and for its box undone.
  const undone = unwriteBoxes(out, 'it');
  const g = findStatements(undone, 'it');
  assert.deepEqual(statementWindow(undone, 'it', g, g.statements[0]).blocks, statementWindow(md, 'it', f, f.statements[0]).blocks);
});

test('after a colon label only an ordinary lowercase word gets a capital: a unit or a symbol stays as written', () => {
  // Review of #165, finding 5.
  const md = '**Errore tipico:** pH e pOH si confondono.\n\n**Osservazione:** kg e non chilogrammi.\n\n**Osservazione:** x tende a zero.\n\n**Osservazione:** sin x è limitata.\n\n**Errore tipico:** e poi si sbaglia.\n\n**Errore tipico:** usare il segno.\n\n**Osservazione:** l’integrale converge.\n\n**Osservazione:** dell\'integrale si sa poco.';
  const f = findStatements(md, 'it');
  const out = writeBoxes(md, 'it', f, f.statements.map((s) => ({ statement: s, end: s.minEnd })));
  const bodies = out.split('\n').filter((l, i, all) => /^:::(mistake|remark)/.test(all[i - 1] ?? ''));
  assert.deepEqual(bodies, ['pH e pOH si confondono.', 'kg e non chilogrammi.', 'x tende a zero.', 'sin x è limitata.', 'E poi si sbaglia.', 'Usare il segno.', 'L’integrale converge.', "Dell'integrale si sa poco."]);
  assert.equal(unwriteBoxes(out, 'it'), labelNormalForm(md, 'it', f.statements));
  const undone = unwriteBoxes(out, 'it');
  const g = findStatements(undone, 'it');
  g.statements.forEach((s, i) => assert.deepEqual(statementWindow(undone, 'it', g, s).blocks, statementWindow(md, 'it', f, f.statements[i]).blocks));
});

test('writeBoxes refuses an end outside the statement and overlapping statements', () => {
  const f = findStatements(SECTION, 'it');
  const [def, thm] = f.statements;
  assert.throws(() => writeBoxes(SECTION, 'it', f, [{ statement: def, end: def.limit + 1 }]), /outside/);
  assert.throws(() => writeBoxes(SECTION, 'it', f, [{ statement: def, end: def.limit }, { statement: { ...thm, block: def.limit, minEnd: def.limit, limit: def.limit }, end: def.limit }]), /overlap/);
});

test('an unused old number does not become an id, a referenced one does, and a referenced id repeated in one kind stays a label', () => {
  // Analisi 1, "Teorema fondamentale del calcolo integrale": "Proposizione 8.1" and "Teorema 8.1", both referenced. The two
  // boxes are :::theorem, but the compiler tells their old numbers apart by kind, so both convert.
  const md = '**Proposizione 8.1.** Prima.\n\n**Teorema 8.1** (fondamentale). Seconda.\n\n**Corollario 8.2.** Terza.\n\n**Teorema 8.1** (copia). Quarta.';
  const f = findStatements(md, 'it');
  dropUnusedNumbers(f.statements, [md, 'Per il Teorema 8.1 e la Proposizione 8.1 vale.'], 'it');
  assert.deepEqual(f.statements.map((s) => s.number), ['8.1', '8.1', undefined, '8.1']);
  f.statements = splitRepeatedIds(f, md.split('\n'));
  assert.deepEqual(kinds(f), ['proposition', 'theorem', 'corollary']);
  assert.equal(f.skipped.length, 1);
  assert.match(f.skipped[0].reason, /would repeat the id/);
  const out = writeBoxes(md, 'it', f, f.statements.map((s) => ({ statement: s, end: s.block })));
  assert.equal(out, ':::theorem{id="8.1" kind="proposition"}\nPrima.\n:::\n\n:::theorem{id="8.1" title="fondamentale"}\nSeconda.\n:::\n\n:::theorem{kind="corollary"}\nTerza.\n:::\n\n**Teorema 8.1** (copia). Quarta.');
  // A box the section already has takes its id in its own kind only.
  const boxed = ':::theorem{id="8.1" kind="proposition"}\nPrima.\n:::\n\n**Teorema 8.1** (fondamentale). Seconda.';
  const g = findStatements(boxed, 'it');
  dropUnusedNumbers(g.statements, [boxed, 'Per il Teorema 8.1 vale.'], 'it');
  assert.deepEqual(kinds({ ...g, statements: splitRepeatedIds(g, boxed.split('\n')) }), ['theorem']);
  assert.deepEqual(kinds({ ...g, statements: splitRepeatedIds(g, boxed.split('\n'), ['theorem|8.1']) }), []);
});

test('a proposition and a theorem with the same old number become boxes whose references both follow, with no lint finding', () => {
  const s1 = ':::theorem{id="8.1" kind="proposition"}\nPrima.\n:::\n\n:::theorem{id="8.1" title="fondamentale"}\nSeconda.\n:::';
  const s2 = 'Per la Proposizione 8.1 e il Teorema 8.1 si conclude.';
  const out = compileChapter({ id: 'c1', slug: 'c', number: 4, title: 'Integrali', intro: '', sections: [{ id: 's1', title: 'A', markdown: s1 }, { id: 's2', title: 'B', markdown: s2 }] }, undefined);
  assert.match(out.markdown, /:::theorem\{id="4\.1" kind="proposition"\}[\s\S]*:::theorem\{id="4\.2" title="fondamentale"\}/);
  assert.match(out.markdown, /Per la Proposizione 4\.1 e il Teorema 4\.2 si conclude/);
  assert.deepEqual(lintSection(s1, { sectionId: 's1', language: 'it' }).filter((f) => f.severity !== 'minor'), []);
  // Two boxes of one kind with one id are still an error.
  assert.ok(lintSection(':::theorem{id="8.1"}\nA.\n:::\n\n:::theorem{id="8.1"}\nB.\n:::', { sectionId: 's1', language: 'it' }).some((f) => f.rule === 'box' && /already has id 8\.1/.test(f.message)));
  assert.ok(lintSection(':::theorem{id="8.1" kind="lemma"}\nA.\n:::\n\n:::theorem{id="8.1" kind="lemma"}\nB.\n:::', { sectionId: 's1', language: 'it' }).some((f) => f.rule === 'box'));
  // Review of #171: with a proposition first, two theorems that share its id still clash with each other.
  const three = ':::theorem{id="8.1" kind="proposition"}\nP.\n:::\n\n:::theorem{id="8.1"}\nA.\n:::\n\n:::theorem{id="8.1"}\nB.\n:::';
  assert.deepEqual(lintSection(three, { sectionId: 's1', language: 'it' }).filter((f) => f.rule === 'box').map((f) => f.line), [9]);
});

test('a reference to an old number follows its box after compile, as it followed the bold label', () => {
  const s1 = '**Teorema 3.1** (di Rolle). Se $f(a)=f(b)$ esiste $c$ con $f\'(c)=0$.';
  const s2 = '**Proposizione 3.1.** Una proposizione.';
  const s3 = 'Per il Teorema 3.1 e la Proposizione 3.1 si conclude.';
  const chapter = (a: string, b: string) => ({ id: 'c1', slug: 'c', number: 4, title: 'Derivate', intro: '', sections: [{ id: 's1', title: 'A', markdown: a }, { id: 's2', title: 'B', markdown: b }, { id: 's3', title: 'C', markdown: s3 }] });
  const before = compileChapter(chapter(s1, s2), undefined).markdown;
  assert.match(before, /\*\*Teorema 4\.1\*\* \(di Rolle\)/);
  assert.match(before, /Per il Teorema 4\.1 e la Proposizione 4\.1 si conclude/);
  const convert = (md: string) => {
    const f = findStatements(md, 'it');
    dropUnusedNumbers(f.statements, [s1, s2, s3], 'it');
    return writeBoxes(md, 'it', f, f.statements.map((s) => ({ statement: s, end: s.block })));
  };
  const after = compileChapter(chapter(convert(s1), convert(s2)), undefined).markdown;
  // With boxes, theorems and propositions share one counter: the proposition becomes 4.2, and its reference follows.
  assert.match(after, /:::theorem\{id="4\.1" title="di Rolle"\}/);
  assert.match(after, /:::theorem\{id="4\.2" kind="proposition"\}/);
  assert.match(after, /Per il Teorema 4\.1 e la Proposizione 4\.2 si conclude/);
});

test('a label whose title cites a statement by number stays, because a box title is not renumbered', () => {
  const f = findStatements('**Definizione** (dal Teorema 3.1). Testo.\n\n**Definizione** (palla). Altro.', 'it');
  assert.equal(f.statements.length, 1);
  assert.match(f.skipped[0].reason, /title cites a statement by number/);
});

test('an exam mark stays listed when the proof after it has no text of its own', () => {
  const f = findStatements("**Dimostrazione richiesta all'esame.**\n\n*Dimostrazione.*\n\n### Dopo", 'it');
  assert.equal(f.statements.length, 0);
  assert.deepEqual(f.skipped.map((s) => s.reason), ['an exam mark with no proof right after it', 'no text after the label before a heading']);
});

test('a number declared in two sections and cited nowhere becomes no id', () => {
  const a = '**Teorema 3.1.** Primo.';
  const b = '**Teorema 3.1.** Secondo.';
  const f = findStatements(a, 'it');
  dropUnusedNumbers(f.statements, [a, b], 'it');
  assert.equal(f.statements[0].number, undefined);
  const g = findStatements(a, 'it');
  dropUnusedNumbers(g.statements, [a, b, 'Per il Teorema 3.1.'], 'it');
  assert.equal(g.statements[0].number, '3.1');
});

test('a bold reference that continues a paragraph is a reference, as for the compiler, so the number it cites stays the id', () => {
  const s1 = '**Teorema 3.7** (di Rolle). Vale.';
  const s2 = 'Si usa il risultato\n**Teorema 3.7.** citato in grassetto.';
  const chapter = (a: string) => ({ id: 'c1', slug: 'c', number: 4, title: 'Derivate', intro: '', sections: [{ id: 's1', title: 'A', markdown: a }, { id: 's2', title: 'B', markdown: s2 }] });
  assert.match(compileChapter(chapter(s1), undefined).markdown, /\*\*Teorema 4\.1\.\*\* citato/);
  const f = findStatements(s1, 'it');
  dropUnusedNumbers(f.statements, [s1, s2], 'it');
  assert.equal(f.statements[0].number, '3.7');
  const converted = writeBoxes(s1, 'it', f, [{ statement: f.statements[0], end: 0 }]);
  assert.match(compileChapter(chapter(converted), undefined).markdown, /\*\*Teorema 4\.1\.\*\* citato/);
});

test('the context after a window is the next statement in normal form, label or box alike', () => {
  const md = '**Esempio.** Uno.\n\nDue.\n\n**Errore tipico 2.1:** dimenticare il segno.\n\nAltro.';
  const f = findStatements(md, 'it');
  const w = statementWindow(md, 'it', f, f.statements[0]);
  assert.deepEqual([w.after, w.reason], ['**Errore tipico 2.1**.\nDimenticare il segno.', 'the next statement']);
  const boxed = writeBoxes(md, 'it', f, f.statements.map((s) => ({ statement: s, end: s.limit })));
  const undone = unwriteBoxes(boxed, 'it', new Set([0]));
  const g = findStatements(undone, 'it');
  const v = statementWindow(undone, 'it', g, g.statements[0]);
  assert.deepEqual([v.blocks, v.after, v.reason], [w.blocks, w.after, w.reason]);
});

test('boxesToRedecide leaves an example that ends with its :::solution: its end is written, whatever follows', () => {
  const md = ':::example\nSi calcoli $x$.\n\n:::solution\nVale\n:::\n:::\n\ne il risultato si usa dopo.';
  assert.deepEqual([...boxesToRedecide(md, 'it')], []);
  assert.deepEqual([...boxesToRedecide(md.replace(':::solution\nVale\n:::\n', 'Vale\n'), 'it')], [[0, 'sentence']]);
});
