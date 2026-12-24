import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildFormulaIndex, parseChapterMarkdown, parseExercises, validateBundle, validateChapter, validateExercises } from '@politost/content-core';
import { compileBook, compileChapter, numberChapters, numberStatements } from './compile.ts';
import { compatBooks, enrichment, fixtureBook, question, SEC_VEL } from './fixtures.ts';
import type { BookInput, CompiledBook } from './types.ts';

const text = (b: CompiledBook, p: string): string => {
  const v = b.files[p];
  assert.equal(typeof v, 'string', `${p} should be a text file`);
  return v as string;
};
const blockers = (b: CompiledBook) => b.findings.filter((f) => f.severity === 'blocker');

test('fixture book compiles without findings and produces the expected files', () => {
  const book = compileBook(fixtureBook());
  assert.deepEqual(book.findings, []);
  assert.deepEqual(Object.keys(book.files).sort(), [
    'assets/fig-vel.svg', 'chapters/01-cinematica.md', 'chapters/02-dinamica.md', 'esami.md', 'esercizi.md', 'grafici.json', 'ide.json', 'smartbook.json',
  ]);
  assert.deepEqual(book.formulaNumbers, { 'intro-eq': '1.1', 'vel-media': '1.2', 'acc-media': '1.3', lavoro: '2.1' });
  assert.deepEqual(book.sectionNumbers, {
    'ch-cin': { chapter: 1, paragraph: 1 },
    'sec-vel': { chapter: 1, paragraph: 2 },
    'sec-acc': { chapter: 1, paragraph: 3 },
    'sec-lavoro': { chapter: 2, paragraph: 1 },
  });
});

test('chapter intro survives as the first paragraph and shifts numbering', () => {
  const book = compileBook(fixtureBook());
  const md = text(book, 'chapters/01-cinematica.md');
  assert.ok(md.startsWith('---\nchapter: 1\ntitle: Cinematica\n---\n'));
  const ch = parseChapterMarkdown(md, 1);
  assert.deepEqual(ch.paragraphs.map((p) => [p.id, p.title]), [['p1', 'Introduzione'], ['p2', 'Velocità'], ['p3', 'Accelerazione']]);
  assert.match(ch.paragraphs[0].content, /In questo capitolo studiamo il moto\./);
  // Chapter 2 has no intro: no extra paragraph.
  assert.deepEqual(parseChapterMarkdown(text(book, 'chapters/02-dinamica.md'), 2).paragraphs.map((p) => p.id), ['p1']);
});

test('content-core merges prose before the first paragraph heading into p1 (why the intro becomes its own p1)', () => {
  const ch = parseChapterMarkdown('Prosa iniziale.\n\n## p1 | Primo\n\nCorpo uno.\n\n## p2 | Secondo\n\nCorpo due.\n', 1);
  assert.equal(ch.paragraphs.length, 2);
  // The intro is glued to the first paragraph instead of staying separate.
  assert.match(ch.paragraphs[0].content, /Prosa iniziale[\s\S]*Corpo uno/);
  assert.match(ch.paragraphs[1].content, /Corpo due/);
});

test('intro title follows the book language', () => {
  const intro = (language: string) => {
    const b = compileBook(fixtureBook({ meta: { ...fixtureBook().meta, language } }));
    return parseChapterMarkdown(text(b, 'chapters/01-cinematica.md'), 1).paragraphs[0].title;
  };
  assert.equal(intro('it'), 'Introduzione');
  assert.equal(intro('en'), 'Introduction');
  assert.equal(intro('fr'), 'Introduction');
});

test('formulas are numbered per chapter in order of appearance and refs are rewritten', () => {
  const book = compileBook(fixtureBook());
  const ch1 = parseChapterMarkdown(text(book, 'chapters/01-cinematica.md'), 1);
  assert.deepEqual(ch1.formulas.map((f) => [f.id, f.label]), [['1.1', 'Spostamento'], ['1.2', 'Velocità media'], ['1.3', 'Accelerazione media']]);
  assert.equal(ch1.formulas[1].latex, '$$v = \\frac{s}{t}$$');
  const md1 = text(book, 'chapters/01-cinematica.md');
  assert.ok(md1.includes('{{formula:1.1}}'));
  assert.ok(md1.includes('[formula della velocità](ref:formula/1.2)'));
  assert.ok(md1.includes("[introduzione](ref:chapter/1#p1)"));
  assert.ok(md1.includes('[paragrafo sul lavoro](ref:chapter/2#p1)'));
  assert.ok(!md1.includes('@'), 'no source-dialect leftovers');
  assert.ok(!md1.includes('ref:section'));
  const md2 = text(book, 'chapters/02-dinamica.md');
  assert.ok(md2.includes('[la formula](ref:formula/1.2)'));
  assert.ok(md2.includes('[capitolo precedente](ref:chapter/1#p3)'));
});

test('a hover reference to another chapter becomes a link (the reader validates hovers per chapter)', () => {
  const book = compileBook(fixtureBook());
  // The link reads "(2.1)", like the reader's chip for a formula in the same chapter, so "la formula {{formula:@k}}"
  // reads right wherever the formula is.
  assert.ok(text(book, 'chapters/01-cinematica.md').includes('La [(2.1)](ref:formula/2.1) ne è'));
  assert.ok(!text(book, 'chapters/01-cinematica.md').includes('{{formula:2.1}}'));
});

test('a web link whose text is a reference to another chapter keeps its address, and the reference reads as its number', () => {
  // The reference used to become a link to the formula inside the web link, "[[(1.2)](ref:formula/1.2)](https://…)",
  // which the reader cannot read as either link. In the same chapter the reader resolves a hover in the text of a link.
  const input = fixtureBook();
  input.chapters[1].sections.push({ id: 'sec-web', title: 'Web', markdown: 'Si veda [{{formula:@vel-media}}](https://example.org/v) e [la {{formula:@lavoro}} qui](https://example.org/f).' });
  const md2 = text(compileBook(input), 'chapters/02-dinamica.md');
  assert.ok(md2.includes('Si veda [(1.2)](https://example.org/v) e [la {{formula:2.1}} qui](https://example.org/f).'), md2);
  // Review of #171: a link with a title is a link too, and an escaped bracket opens no link, so its reference is a formula link.
  input.chapters[1].sections.push({ id: 'sec-web2', title: 'Web 2', markdown: 'Fonte [{{formula:@vel-media}}](https://example.org/v "Fonte") e \\[{{formula:@vel-media}}](https://example.org/w).' });
  const md3 = text(compileBook(input), 'chapters/02-dinamica.md');
  assert.ok(md3.includes('Fonte [(1.2)](https://example.org/v "Fonte") e \\[[(1.2)](ref:formula/1.2)](https://example.org/w).'), md3);
});

test('references get spaces when they touch words', () => {
  const b = compileBook(fixtureBook({
    chapters: [{ id: 'c', slug: 'c', number: 1, title: 'C', intro: '', sections: [{ id: 's', title: 'S', markdown: 'Vedi:\n\n:::formula{key="k" label="K"}\n$$a=b$$\n:::\n\nla{{formula:@k}}e[x](ref:formula/@k)y.' }] }],
    questions: [], enrichments: [],
  }));
  assert.ok(text(b, 'chapters/01-c.md').includes('la {{formula:1.1}} e [x](ref:formula/1.1) y.'));
});

test('a formula reference in parentheses loses them: it already reads "(n)"', () => {
  const b = compileBook(fixtureBook({
    chapters: [
      { id: 'c1', slug: 'c1', number: 1, title: 'C1', intro: '', sections: [{ id: 's1', title: 'S1', markdown: ':::formula{key="k" label="K"}\n$$a=b$$\n:::\n\nCon il limite ({{formula:@k}}), poi ( {{formula:@k}} ).' }] },
      { id: 'c2', slug: 'c2', number: 2, title: 'C2', intro: '', sections: [{ id: 's2', title: 'S2', markdown: 'Si applica il criterio ({{formula:@k}}) oppure (vedi {{formula:@k}}), o x({{formula:@k}})y.' }] },
    ],
    questions: [], enrichments: [],
  }));
  assert.ok(text(b, 'chapters/01-c1.md').includes('Con il limite {{formula:1.1}}, poi {{formula:1.1}}.'));
  assert.ok(text(b, 'chapters/02-c2.md').includes('Si applica il criterio [(1.1)](ref:formula/1.1) oppure (vedi [(1.1)](ref:formula/1.1)), o x [(1.1)](ref:formula/1.1) y.'), 'only parentheses that wrap the reference alone go');
});

test('renumbering: moving a section updates every reference without touching the source', () => {
  const input = fixtureBook();
  const [vel, acc] = input.chapters[0].sections;
  const moved: BookInput = { ...input, chapters: [{ ...input.chapters[0], sections: [acc, vel] }, input.chapters[1]] };
  const book = compileBook(moved);
  assert.deepEqual(book.findings, []);
  assert.deepEqual(book.formulaNumbers, { 'intro-eq': '1.1', 'acc-media': '1.2', 'vel-media': '1.3', lavoro: '2.1' });
  assert.deepEqual(book.sectionNumbers['sec-acc'], { chapter: 1, paragraph: 2 });
  assert.deepEqual(book.sectionNumbers['sec-vel'], { chapter: 1, paragraph: 3 });
  const md2 = text(book, 'chapters/02-dinamica.md');
  assert.ok(md2.includes('[la formula](ref:formula/1.3)'));
  assert.ok(md2.includes('[capitolo precedente](ref:chapter/1#p2)'));
  // exercises follow the new numbers too
  assert.match(text(book, 'esercizi.md'), /Usa la \{\{formula:1\.3\}\}/);
  // and the same input compiled in the original order is unchanged
  assert.equal(input.chapters[0].sections[0].markdown.includes('1.2'), false);
});

test('compileChapter previews one chapter with known sections from the rest of the book', () => {
  const input = fixtureBook();
  const whole = compileBook(input);
  const preview = compileChapter(input.chapters[1], whole.sectionNumbers, { knownFormulas: whole.formulaNumbers });
  assert.equal(preview.markdown, text(whole, 'chapters/02-dinamica.md'));
  assert.deepEqual(preview.findings, []);
  assert.deepEqual(preview.formulaNumbers, { lavoro: '2.1' });
  const lonely = compileChapter(input.chapters[1]);
  assert.ok(lonely.findings.some((f) => f.rule === 'formula-ref-unknown'));
  assert.ok(lonely.findings.some((f) => f.rule === 'section-ref-unknown'));
});

test('unresolvable references: blocker finding and plain text instead of a broken ref', () => {
  const input = fixtureBook();
  input.chapters[1].sections.push({ id: 'sec-rotta', title: 'Rotta', markdown: 'Vedi {{formula:@fantasma}} e [qui](ref:formula/@spettro) e [la sezione](ref:section/non-esiste) e {{formula:7.7}}.' });
  const book = compileBook(input);
  const md = text(book, 'chapters/02-dinamica.md').split('## p2 | Rotta')[1];
  assert.ok(!md.includes('{{formula'));
  assert.ok(!md.includes('ref:'));
  assert.ok(!md.includes('7.7}}'));
  assert.ok(md.includes('Vedi formula @fantasma e qui e la sezione e formula 7.7.'), md);
  const f = blockers(book);
  assert.equal(f.filter((x) => x.rule === 'formula-ref-unknown').length, 3);
  assert.equal(f.filter((x) => x.rule === 'section-ref-unknown').length, 1);
  assert.ok(f.every((x) => x.file === 'sec-rotta' && x.line === 1 && x.quote));
});

test('a formula reference left in the compiled text is a blocker, whatever left it there', () => {
  // A reference with a space in its key is out of the resolver's reach and ships as "{{formula:@vel media}}".
  const input = fixtureBook();
  input.chapters[1].sections.push({ id: 'sec-raw', title: 'Raw', markdown: 'Si usa la {{formula:@vel media}} del primo capitolo.' });
  const book = compileBook(input);
  assert.ok(text(book, 'chapters/02-dinamica.md').includes('{{formula:@vel media}}'));
  const left = blockers(book).filter((f) => f.rule === 'formula-unresolved');
  assert.equal(left.length, 1);
  // On the section that wrote it, so the chapter review stores it there and the fix opens that text (review of #165, finding 2);
  // the message keeps where it is in the compiled file.
  assert.equal(left[0].file, 'sec-raw');
  assert.match(left[0].message, /chapters\/02-dinamica\.md, line \d+/);
  assert.match(left[0].quote ?? '', /\{\{formula:@vel media\}\}/);
  const preview = compileChapter(input.chapters[1], book.sectionNumbers, { knownFormulas: book.formulaNumbers }).findings.filter((f) => f.rule === 'formula-unresolved');
  assert.deepEqual(preview.map((f) => [f.file, f.severity]), [['sec-raw', 'blocker']]);
  // Text the reader does not read as a reference is not a finding (finding 4): an image's alt text.
  const alt = fixtureBook();
  alt.chapters[1].sections.push({ id: 'sec-alt', title: 'Alt', markdown: ':::image{src="assets/fig-vel.svg" alt="{{formula:@vel-media}}" caption="Fig"}\n:::' });
  assert.ok(!compileBook(alt).findings.some((f) => f.rule === 'formula-unresolved'));
  // A book without such a reference has no such finding.
  assert.ok(!compileBook(fixtureBook()).findings.some((f) => f.rule === 'formula-unresolved'));
  // A reference with no closing braces has no key, so no link can account for it (catch-up review of 0.7.0, #168).
  const open = fixtureBook();
  open.chapters[1].sections.push({ id: 'sec-open', title: 'Open', markdown: 'Vedi {{formula:@vel-media del primo capitolo.' });
  assert.deepEqual(compileBook(open).findings.filter((f) => f.rule === 'formula-unresolved').map((f) => [f.file, f.severity]), [['sec-open', 'blocker']]);
});

test('a reference left inside an internal link is reported once, as formula-in-link, which the formatter fixes', () => {
  // Analisi 1: a hover reference used as the text of a section link. The link is one token of the resolver, so the
  // reference inside it was never resolved and shipped as "[{{formula:@key}}](ref:chapter/1#p2)". A second blocker on the
  // same passage would reach the writer after the formatter fixed it (review of #165 at a00cc3a, finding 1).
  const input = fixtureBook();
  input.chapters[1].sections.push({ id: 'sec-link', title: 'Link', markdown: 'Si usa la definizione ([{{formula:@vel-media}}](ref:section/sec-vel)) del primo capitolo.' });
  const book = compileBook(input);
  assert.ok(text(book, 'chapters/02-dinamica.md').includes('[{{formula:@vel-media}}](ref:chapter/1#p2)'));
  assert.deepEqual(book.findings.filter((f) => f.file === 'sec-link').map((f) => [f.rule, f.severity]), [['formula-in-link', 'blocker']]);
  assert.ok(!compileChapter(input.chapters[1], book.sectionNumbers, { knownFormulas: book.formulaNumbers }).findings.some((f) => f.rule === 'formula-unresolved'));
  // Another reference on the same line that no link explains is still reported.
  input.chapters[1].sections.at(-1)!.markdown += ' Vedi anche {{formula:@vel media}}.';
  assert.equal(compileBook(input).findings.filter((f) => f.rule === 'formula-unresolved' && f.file === 'sec-link').length, 1);
});

test('image blocks must reference an existing asset', () => {
  const book = compileBook(fixtureBook({ assets: [] }));
  const f = blockers(book).filter((x) => x.rule === 'image');
  assert.ok(f.length >= 1);
  assert.ok(f.some((x) => /fig-vel\.svg/.test(x.message) && x.file === 'sec-vel'));
});

test('source lints run on sections and surface in the findings', () => {
  const input = fixtureBook();
  input.chapters[0].sections[0].markdown += '\n\n### Sintesi del lavoro svolto\n\n:::formula{R = F1 + F2}\n';
  const book = compileBook(input);
  assert.ok(book.findings.some((f) => f.rule === 'meta-leak' && f.file === 'sec-vel'));
  assert.ok(book.findings.some((f) => f.rule === 'formula-malformed' && f.file === 'sec-vel'));
  // The malformed shorthand is dropped from the output rather than shipped.
  assert.ok(!text(book, 'chapters/01-cinematica.md').includes('R = F1'));
});

test('content-core validators run on the compiled output', () => {
  const input = fixtureBook();
  input.enrichments.push(enrichment({ id: 'bad', kind: 'ide', nodeId: 'sec-vel', payload: { id: 'x' } }));
  const book = compileBook(input);
  assert.ok(book.findings.some((f) => f.rule === 'content-core' && f.severity === 'blocker' && f.file === 'ide.json'));
  // Warnings map to minor.
  const warn = compileBook(fixtureBook({ questions: [question({ id: 'q', kind: 'exercise', chapterId: 'ch-cin', hint: '' })] }));
  assert.ok(warn.findings.some((f) => f.rule === 'content-core' && f.severity === 'minor' && f.message === 'Exercise E1.1 has no hint.'), 'in English, like the rest of the report');
});

test('lab titles and descriptions lose Markdown backticks, which the reader would print; the code keeps them', () => {
  const input = fixtureBook();
  input.enrichments.push(enrichment({ id: 'm', kind: 'ide', nodeId: 'sec-vel', payload: { id: 'radici', title: 'Radici con `fzero`', language: 'matlab', description: 'Cambia gli estremi passati a `fzero`.', code: "disp('`a`')" } }));
  const snippet = JSON.parse(text(compileBook(input), 'ide.json')).find((s: { id: string }) => s.id === 'radici');
  assert.equal(snippet.title, 'Radici con fzero');
  assert.equal(snippet.description, 'Cambia gli estremi passati a fzero.');
  assert.equal(snippet.code, "disp('`a`')");
});

test('smartbook.json: metadata, section labels and flags', () => {
  const cfg = JSON.parse(text(compileBook(fixtureBook()), 'smartbook.json'));
  assert.equal(cfg.id, 'fisica-demo');
  assert.equal(cfg.access, 'public');
  assert.equal(cfg.specVersion, '1.1');
  assert.deepEqual(cfg.authors, ['Ada Rossi']);
  assert.equal(cfg.version, '0.1.0');
  assert.deepEqual(Object.entries(cfg.sections).map(([k, v]) => [k, (v as { label: string }).label]), [
    ['smartbook', 'Capitoli'], ['formulario', 'Formulario'], ['esercizi', 'Esercizi'], ['esami', "Prove d'esame"], ['ide', 'Laboratorio'], ['grafici', 'Grafici & Calcoli'], ['risposte', 'Soluzioni'],
  ]);
  assert.equal(cfg.sections.risposte.enabled, false);
  assert.deepEqual(cfg.chapters, [
    { id: 'cinematica', number: 1, title: 'Cinematica', file: '01-cinematica.md', printable: true },
    { id: 'dinamica', number: 2, title: 'Dinamica', file: '02-dinamica.md', printable: true },
  ]);

  const en = JSON.parse(text(compileBook(fixtureBook({ meta: { ...fixtureBook().meta, language: 'en', authors: [] } })), 'smartbook.json'));
  assert.ok(!('authors' in en), 'empty authors are omitted');
  assert.deepEqual(Object.values(en.sections).map((v) => (v as { label: string }).label), ['Chapters', 'Formulas', 'Exercises', 'Exams', 'Lab', 'Graphs & Calculators', 'Solutions']);
  const unknown = JSON.parse(text(compileBook(fixtureBook({ meta: { ...fixtureBook().meta, language: 'de' } })), 'smartbook.json'));
  assert.equal(unknown.sections.smartbook.label, 'Chapters');

  const off = compileBook(fixtureBook({ sections: { esercizi: false, esami: true, ide: false, grafici: true } }));
  const offCfg = JSON.parse(text(off, 'smartbook.json'));
  assert.deepEqual([offCfg.sections.esercizi.enabled, offCfg.sections.esami.enabled, offCfg.sections.ide.enabled, offCfg.sections.grafici.enabled], [false, true, false, true]);
  assert.ok(!('esercizi.md' in off.files) && !('ide.json' in off.files));
});

test('exercises: ids, order, attributes, and the reader validates them', () => {
  const book = compileBook(fixtureBook());
  const raw = text(book, 'esercizi.md');
  const v = validateExercises(raw, 'esercizi');
  assert.deepEqual(v, { valid: true, exerciseCount: 3, errors: [], warnings: [] });
  const ex = parseExercises(raw, 'esercizio');
  assert.deepEqual(ex.map((e) => [e.id, e.chapter, e.difficulty, e.type]), [
    ['E1.1', 1, 'medio', 'esercizio'], ['E1.2', 1, 'facile', 'esercizio'], ['E2.1', 2, 'difficile', 'esercizio'],
  ]);
  assert.equal(ex[1].hint, 'Usa la {{formula:1.2}}.');
  assert.match(ex[1].solution ?? '', /v = 5/);
  assert.ok(raw.startsWith('---\ntype: esercizi\nprintable: true\n---\n'));
});

test('exams: ids from the exam date, session line for authentic, marker for generated', () => {
  const book = compileBook(fixtureBook());
  const raw = text(book, 'esami.md');
  const v = validateExercises(raw, 'esami');
  assert.equal(v.valid, true, v.errors.join('; '));
  const ex = parseExercises(raw, 'esame');
  assert.deepEqual(ex.map((e) => [e.id, e.type, e.chapter]), [['X2023-1', 'esame', 2], ['X1', 'esame', 1]]);
  const authentic = ex[0].question.split('\n');
  assert.equal(authentic[0], '**Esame del 25 gennaio 2023 - turno 1**');
  assert.equal(ex[0].solution, 'Vedi la {{formula:2.1}}.');
  assert.equal(ex[1].question.split('\n')[0], "**Esercizio in stile d'esame**");
  assert.ok(!ex[0].question.includes("stile d'esame"));
  // Exams have no hints, even when the question carries one.
  assert.ok(ex.every((e) => !e.hint), 'exam hints are not compiled');
  assert.ok(text(book, 'esercizi.md').includes(':::hint'));

  const en = compileBook(fixtureBook({ meta: { ...fixtureBook().meta, language: 'en' } }));
  assert.ok(text(en, 'esami.md').includes('**Exam-style exercise**\n'));
});

test('exam ids count per year', () => {
  const qs = [
    question({ id: 'a', kind: 'exam', examDate: '2022-06-01', examGroup: 'S1', chapterId: 'ch-cin' }),
    question({ id: 'b', kind: 'exam', examDate: '2022-06-01', examGroup: 'S1', chapterId: 'ch-din' }),
    question({ id: 'c', kind: 'exam', examDate: '2023-02-01', examGroup: 'S2', chapterId: 'ch-cin' }),
    question({ id: 'd', kind: 'exam', origin: 'generated' }),
    question({ id: 'e', kind: 'exam', origin: 'generated' }),
  ];
  const ids = parseExercises(text(compileBook(fixtureBook({ questions: qs })), 'esami.md'), 'esame').map((e) => e.id);
  assert.deepEqual(ids, ['X2022-1', 'X2022-2', 'X2023-1', 'X1', 'X2']);
});

test('questions with blocks the reader cannot parse are flagged', () => {
  const book = compileBook(fixtureBook({
    questions: [question({ id: 'q', kind: 'exercise', chapterId: 'ch-cin', statement: 'Guarda:\n\n:::image{src="assets/fig-vel.svg" alt="Fig"}\n:::\n\nCalcola.' })],
  }));
  assert.ok(book.findings.some((f) => f.rule === 'exercise-fence' && f.file === 'question:q'));
});

test('an exam solution with a literal \\n is a blocker in the export findings', () => {
  const book = compileBook(fixtureBook({
    questions: [question({ id: 'x', kind: 'exam', origin: 'authentic', examDate: '2024-07-03', examGroup: 'Luglio', chapterId: 'ch-cin', statement: 'Calcola $G$.', solution: '### Problema 1.\\n\\na) $G = -10$.' })],
  }));
  const f = book.findings.find((x) => x.rule === 'literal-escape' && x.file === 'question:x');
  assert.equal(f?.severity, 'blocker');
  assert.match(f!.message, /^\[solution\]/);
});

test('ide.json and grafici.json come from enrichments; [] when enabled but empty', () => {
  const book = compileBook(fixtureBook());
  const ide = JSON.parse(text(book, 'ide.json'));
  assert.deepEqual(ide.map((s: { id: string }) => s.id), ['vel']);
  assert.equal(ide[0].language, 'python');
  const gr = JSON.parse(text(book, 'grafici.json'));
  assert.equal(gr[0].config.functions[0].fn, '0.5*2*x^2');

  const empty = compileBook(fixtureBook({ enrichments: [] }));
  assert.equal(JSON.parse(text(empty, 'ide.json')).length, 0);
  assert.equal(JSON.parse(text(empty, 'grafici.json')).length, 0);
  assert.equal(text(empty, 'ide.json').trim(), '[]');
});

test('enrichments are ordered by position in the book', () => {
  const mk = (id: string, nodeId: string) => enrichment({ id, kind: 'ide', nodeId, payload: { id, title: id, language: 'python', code: `print("${id}")` } });
  const book = compileBook(fixtureBook({ enrichments: [mk('late', 'sec-lavoro'), mk('early', 'sec-vel'), mk('mid', 'sec-acc')] }));
  assert.deepEqual(JSON.parse(text(book, 'ide.json')).map((s: { id: string }) => s.id), ['early', 'mid', 'late']);
});

test('identical IDE snippets across enrichments are reported (F-09)', () => {
  const same = { id: 'mrua', title: 'MRUA', language: 'python', code: 'x = 1' };
  const book = compileBook(fixtureBook({ enrichments: [
    enrichment({ id: 'a', kind: 'ide', nodeId: 'sec-vel', payload: same }),
    enrichment({ id: 'b', kind: 'ide', nodeId: 'sec-lavoro', payload: { ...same, id: 'mrua-2' } }),
  ] }));
  assert.ok(book.findings.some((f) => f.rule === 'duplicate-ide'));
});

test('assets are copied byte for byte; bad names are rejected', () => {
  const book = compileBook(fixtureBook());
  const svg = book.files['assets/fig-vel.svg'] as Uint8Array;
  assert.ok(svg instanceof Uint8Array && svg.length > 20);
  const bad = compileBook(fixtureBook({ assets: [{ filename: 'fig vel.gif', bytes: new Uint8Array([1]) }] }));
  assert.ok(bad.findings.some((f) => f.rule === 'image' && /not allowed/.test(f.message)));
});

test('duplicate keys, chapter numbers and section ids are reported', () => {
  const input = fixtureBook();
  input.chapters[1].sections.push({ id: 'sec-vel', title: 'Doppione', markdown: ':::formula{key="vel-media" label="Altra"}\n$$a$$\n:::\n\nTesto.' });
  const book = compileBook(input);
  assert.ok(book.findings.some((f) => f.rule === 'formula-malformed' && /Duplicate formula key/.test(f.message)));
  assert.ok(book.findings.some((f) => f.rule === 'book-structure' && /used more than once/.test(f.message)));
  const twice = fixtureBook();
  twice.chapters[1].number = 1;
  assert.ok(compileBook(twice).findings.some((f) => f.rule === 'book-structure' && /Chapter number 1/.test(f.message)));
});

test('headings inside sections are demoted and a pN heading cannot split the section', () => {
  const input = fixtureBook();
  input.chapters[1].sections[0].markdown = '## p9 | Intruso\n\nTesto.\n\n#### Profondo\n\nAltro.';
  const book = compileBook(input);
  const ch = parseChapterMarkdown(text(book, 'chapters/02-dinamica.md'), 2);
  assert.equal(ch.paragraphs.length, 1);
  assert.ok(book.findings.some((f) => f.rule === 'heading-level' && f.severity === 'blocker'));
});

test('book-wide formula index of the compiled book is complete', () => {
  const book = compileBook(fixtureBook());
  const chapters = [1, 2].map((n) => parseChapterMarkdown(text(book, `chapters/0${n}-${n === 1 ? 'cinematica' : 'dinamica'}.md`), n));
  assert.deepEqual([...buildFormulaIndex(chapters).keys()], ['1.1', '1.2', '1.3', '2.1']);
});

test('numberChapters gives the same section and formula numbers as the full compile, chapter introductions included', () => {
  const input = fixtureBook();
  const book = compileBook(input);
  const n = numberChapters(input.chapters, input.meta.language);
  assert.deepEqual(n.sectionNumbers, book.sectionNumbers);
  assert.deepEqual(n.formulaNumbers, book.formulaNumbers);
});

test('a caption keeps its formulas in dollars, and the bare notation around them becomes Unicode', async () => {
  const { captionText } = await import('./plaintext.ts');
  assert.equal(captionText('La media  $ \\bar{x} $ e x_0'), 'La media $\\bar{x}$ e x₀');
  assert.equal(captionText('Il "piano" $$x^2$$'), 'Il ”piano” $x^2$');
  assert.equal(captionText('Senza formule'), 'Senza formule');
  // A reader from before format 1.6 refuses a book with a bare command after "_" or "^".
  assert.equal(captionText('$v_\\theta$, $k_\\mathrm{eff}$, $x^{\\alpha}$'), '$v_{\\theta}$, $k_{\\mathrm{eff}}$, $x^{\\alpha}$');
  assert.equal(captionText('$x_\\frac{1}{2}$, $x_\\frac{a^{2}}{2}$, $x_\\mathbb R$'), '$x_{\\frac{1}{2}}$, $x_{\\frac{a^{2}}{2}}$, $x_{\\mathbb R}$');
  assert.equal(captionText('$k_\\mathrm{B}{T}$, $x^\\frac12$, $k_\\mathrm {eff}$, $x_\\bar{a}$, $v_\\theta x$'), '$k_{\\mathrm{B}}{T}$, $x^{\\frac12}$, $k_{\\mathrm {eff}}$, $x_{\\bar{a}}$, $v_{\\theta} x$');
  assert.equal(captionText('$x_\\sqrt[3]{x}$, $x_\\sqrt2$, $x_\\underline{a}$, $x_\\widehat{ab}$, dal file (v_0.svg)'), '$x_{\\sqrt[3]{x}}$, $x_{\\sqrt2}$, $x_{\\underline{a}}$, $x_{\\widehat{ab}}$, dal file (v_0.svg)');
  assert.equal(captionText('$x$$y$'), '$x$$y$', 'two formulas side by side stay two');
});

test('the name of a formula keeps its formulas and loses the braces that would end the attributes', async () => {
  const { formulaLabel } = await import('./plaintext.ts');
  assert.equal(formulaLabel('Norma in $\\mathbb{R}^{3}$'), 'Norma in $\\mathbb R^3$');
  assert.equal(formulaLabel('Integrale di $1/x^{\\alpha}y$'), 'Integrale di $1/x^\\alpha y$');
  assert.equal(formulaLabel('Media $\\bar{x}$ e $\\frac{1}{2}$'), 'Media $\\bar x$ e $\\frac 12$');

  assert.equal(formulaLabel('Potenza $x^{-\\alpha}$'), 'Potenza $x^\\bgroup -\\alpha\\egroup $');
  assert.equal(formulaLabel('Media $\\frac{a+b}{2}$'), 'Media $\\frac{a+b}2$', 'braces after a command stay for the lint to report');

  const input = fixtureBook();
  input.chapters[1].sections.push({ id: 'sec-name', title: 'Nome', markdown: ':::formula{key="norma" label="Norma in $\\mathbb{R}^{3}$"}\n$$x$$\n:::' });
  const book = compileBook(input);
  const md = Object.keys(book.files).filter((name) => name.startsWith('chapters/')).map((name) => text(book, name)).join('\n');
  assert.match(md, /:::formula\{id="[\d.]+" label="Norma in \$\\mathbb R\^3\$"\}/);
});

test('figure captions lose LaTeX and get chapter numbers', async () => {
  const { latexToPlain } = await import('./plaintext.ts');
  assert.equal(latexToPlain('La funzione $f(x) = \\frac{\\sin x}{x}$ per $x\\to 0$ vale $1$'), 'La funzione f(x) = (sin x)/x per x→0 vale 1');
  assert.equal(latexToPlain('$x^{10} = o(x^2)$'), 'x¹⁰ = o(x²)');
});

test('a figure without a caption takes no number, so the figures a reader sees are numbered 1, 2, 3', () => {
  const img = (cap: string) => `:::image{src="assets/fig-vel.svg" alt="Una figura"${cap}}\n:::`;
  const book = compileBook(fixtureBook({
    chapters: [{ id: 'ch-1', slug: 'uno', number: 1, title: 'Uno', intro: '', sections: [
      { id: 's1', title: 'Prima', markdown: `Testo.\n\n${img(' caption="Prima"')}\n\n${img('')}\n\n${img(' caption="Seconda"')}\n\n${img(' caption="Terza"')}` },
    ] }],
    questions: [], enrichments: [],
  }));
  const chapter = text(book, 'chapters/01-uno.md');
  assert.deepEqual([...chapter.matchAll(/caption="(Fig\. [^"]+)"/g)].map((m) => m[1]), ['Fig. 1.1 — Prima', 'Fig. 1.2 — Seconda', 'Fig. 1.3 — Terza']);
  assert.equal([...chapter.matchAll(/:::image\{/g)].length, 4);
});

test('figure captions turn bare x_n and x^n notation into Unicode subscripts and superscripts', async () => {
  const { captionToPlain } = await import('./plaintext.ts');
  assert.equal(captionToPlain('E_n = -R_h/n^2'), 'Eₙ = -Rₕ/n²');
  assert.equal(captionToPlain('Struttura di NCO^-'), 'Struttura di NCO⁻');
  assert.equal(captionToPlain('Orbitali σ_1s e σ*_1s'), 'Orbitali σ₁ₛ e σ*₁ₛ');
  assert.equal(captionToPlain('Rapporto e/m_e'), 'Rapporto e/mₑ');
  assert.equal(captionToPlain('Il rapporto ΔH_vap/R'), 'Il rapporto ΔHᵥₐₚ/R');
  assert.equal(captionToPlain('Costante 10^-3 e $x^2$'), 'Costante 10⁻³ e x²');
  assert.equal(captionToPlain('Potenza x^0.5 e x^-1.5'), 'Potenza x^0.5 e x^-1.5', 'a decimal exponent is left as written');
  assert.equal(captionToPlain('un nome_file resta'), 'un nome_file resta', 'a subscript with letters Unicode lacks stays as written');
  assert.equal(captionToPlain('Decadimento e^-x e potenza x^-n'), 'Decadimento e⁻ˣ e potenza x⁻ⁿ');
  assert.equal(captionToPlain('Curva e^-kt'), 'Curva e^-kt', 'an exponent that cannot be converted whole stays as written');
  assert.equal(captionToPlain('Curva e^-1kt e e^2t'), 'Curva e^-1kt e e^2t', 'digits followed by letters are part of a longer exponent');
  assert.equal(captionToPlain('Glucosio C_6H_12O_6 e concentrazione [A]_0'), 'Glucosio C₆H₁₂O₆ e concentrazione [A]₀');
  assert.equal(captionToPlain('Termometro. Foto: Anna_123 / Wikimedia Commons'), 'Termometro. Foto: Anna_123 / Wikimedia Commons', 'a user name in a credit is not a subscript');
  assert.equal(captionToPlain('Da plot_1.png e https://example.org/a_1'), 'Da plot_1.png e https://example.org/a_1');
});

test('links into chapters left out of an export become plain text with a minor finding', async () => {
  const { compileBook } = await import('./compile.ts');
  const book = compileBook({
    meta: { slug: 'b', title: 'B', subject: 'S', authors: [], language: 'it', version: '1.0.0' },
    chapters: [{ id: 'c6', slug: 'limiti', number: 6, title: 'Limiti', intro: '', sections: [{ id: 's1', title: 'Uno', markdown: 'Vedi la [definizione](ref:section/gone) prima.' }] }],
    questions: [], enrichments: [], assets: [], sections: { esercizi: false, esami: false, ide: false, grafici: false },
    omittedSectionIds: ['gone'],
  });
  assert.ok(!book.findings.some((f) => f.severity === 'blocker'), JSON.stringify(book.findings));
  assert.ok(book.findings.some((f) => f.rule === 'section-ref-omitted'));
  const ch = Object.entries(book.files).find(([k]) => k.startsWith('chapters/'))![1] as string;
  assert.ok(ch.includes('Vedi la definizione prima.'), ch);
});

test('caption and alt kept on the asset reach the compiled book (and the chapter preview), numbered, the caption with its formulas and the alt text plain', () => {
  const input = fixtureBook();
  input.assets = [{ filename: 'fig-vel.svg', bytes: input.assets[0].bytes, caption: 'Spazio $s(t)$ corretto', alt: 'Retta per $v$ costante' }];
  const md = text(compileBook(input), 'chapters/01-cinematica.md');
  assert.match(md, /alt="Retta per v costante"/);
  assert.match(md, /caption="Fig\. 1\.1 — Spazio \$s\(t\)\$ corretto"/);
  assert.ok(!md.includes('Moto uniforme"'));

  // Empty asset metadata falls back to the attributes written in the text.
  const plain = text(compileBook(fixtureBook()), 'chapters/01-cinematica.md');
  assert.match(plain, /caption="Fig\. 1\.1 — Moto uniforme"/);
  const empty = fixtureBook();
  empty.assets = [{ ...empty.assets[0], caption: '', alt: '  ' }];
  assert.match(text(compileBook(empty), 'chapters/01-cinematica.md'), /alt="Spazio in funzione del tempo"/);

  const ch = fixtureBook().chapters[0];
  const preview = compileChapter(ch, undefined, { assets: new Set(['assets/fig-vel.svg']), assetMeta: { 'assets/fig-vel.svg': { caption: 'Dal catalogo', alt: 'Alt catalogo' } } });
  assert.match(preview.markdown, /alt="Alt catalogo"/);
  assert.match(preview.markdown, /caption="Fig\. 1\.1 — Dal catalogo"/);
});

test('exercise headings become bold lines but "# comment" inside a fenced code block stays code', () => {
  const solution = '# Passo 1\n\nCodice:\n\n```python\n# Compute the answer\nx = 2\n## not a heading either\nprint(x)\n```\n\n~~~\n# tilde fence\n~~~\n\n## Passo 2';
  const book = compileBook(fixtureBook({ questions: [question({ id: 'q', kind: 'exercise', chapterId: 'ch-cin', statement: 'Calcola.', solution })] }));
  const raw = text(book, 'esercizi.md');
  assert.ok(raw.includes('```python\n# Compute the answer\nx = 2\n## not a heading either\nprint(x)\n```'), raw);
  assert.ok(raw.includes('~~~\n# tilde fence\n~~~'));
  assert.ok(raw.includes('**Passo 1**'));
  assert.ok(raw.includes('**Passo 2**'));
  assert.ok(!raw.includes('**Compute the answer**'));
});

test('a "# comment" inside a fenced code block of a section stays code (not turned into a ### heading)', () => {
  const input = fixtureBook();
  input.chapters[0].sections[0].markdown += '\n\n```python\n# commento\nx = 1\n```\n\nFine.';
  const md = text(compileBook(input), 'chapters/01-cinematica.md');
  assert.ok(md.includes('```python\n# commento\nx = 1\n```'), md);
  assert.ok(!md.includes('### commento'));
});

test('brackets in math cannot be captured by a later link', async () => {
  const { protectMathBrackets, compileBook } = await import('./compile.ts');
  assert.equal(protectMathBrackets('di $[2,+\\infty[$ e $\\sqrt[3]{x}$'), 'di $\\lbrack 2,+\\infty\\lbrack $ e $\\sqrt[3]{x}$');
  const book = compileBook({
    meta: { slug: 'b', title: 'B', subject: 'S', authors: [], language: 'it', version: '1.0.0' },
    chapters: [{ id: 'c1', slug: 'uno', number: 1, title: 'Uno', intro: '', sections: [
      { id: 's1', title: 'A', markdown: 'Ad esempio $ [2, +\\infty[ $ è illimitato. Vedi [la sezione B](ref:section/s2).' },
      { id: 's2', title: 'B', markdown: 'Testo.' },
    ] }],
    questions: [], enrichments: [], assets: [], sections: { esercizi: false, esami: false, ide: false, grafici: false },
  });
  const ch = Object.entries(book.files).find(([k]) => k.startsWith('chapters/'))![1] as string;
  assert.ok(ch.includes('[la sezione B](ref:chapter/1#p2)'), ch);
  assert.ok(!/\$[^$]*\[[^$]*\$/.test(ch.split('\n').find((l) => l.startsWith('Ad esempio'))!), ch);
});

test('display math is paired in order, fenced code is left alone, and optional arguments keep their brackets', async () => {
  const { protectDisplayMathBrackets, protectMathBrackets } = await import('./compile.ts');
  // A one-line block before a link must not pair its closing $$ with the next block's opening one.
  assert.equal(protectDisplayMathBrackets('$$a$$\nVedi [S](ref:section/s2)\n$$\n[0,1[\n$$'), '$$a$$\nVedi [S](ref:section/s2)\n$$\n\\lbrack 0,1\\lbrack \n$$');
  assert.equal(protectDisplayMathBrackets('```\n$$\n[1,2]\n$$\n```\n$$\n]0,1[\n$$'), '```\n$$\n[1,2]\n$$\n```\n$$\n\\rbrack 0,1\\lbrack \n$$');
  assert.equal(protectDisplayMathBrackets('$$\\begin{aligned}\na &\\xrightarrow[n\\to\\infty]{} b \\\\[4pt]\nc &= \\sqrt[3]{x} \\in ]0,1[\n\\end{aligned}$$'),
    '$$\\begin{aligned}\na &\\xrightarrow[n\\to\\infty]{} b \\\\[4pt]\nc &= \\sqrt[3]{x} \\in \\rbrack 0,1\\lbrack \n\\end{aligned}$$');
  assert.equal(protectMathBrackets('$x \\xrightarrow[a]{b} y$ in $[2,3[$'), '$x \\xrightarrow[a]{b} y$ in $\\lbrack 2,3\\lbrack $');
  // "~~~js" inside a tilde fence is code, not its end; "$$" in inline code is not a delimiter.
  assert.equal(protectDisplayMathBrackets('~~~\n~~~js\n$$\n[1,2]\n$$\n~~~'), '~~~\n~~~js\n$$\n[1,2]\n$$\n~~~');
  assert.equal(protectDisplayMathBrackets('Scrivi `$$` per aprire.\nVedi [S](ref:section/s2).'), 'Scrivi `$$` per aprire.\nVedi [S](ref:section/s2).');
});

test('brackets in display math over several lines cannot be captured by a later link either', async () => {
  const { compileBook } = await import('./compile.ts');
  const display = '$$\n\\{x \\in \\,]0,+\\infty[ \\, : \\log x \\ge 1\\} = [e, +\\infty[.\n$$';
  const book = compileBook({
    meta: { slug: 'b', title: 'B', subject: 'S', authors: [], language: 'it', version: '1.0.0' },
    chapters: [{ id: 'c1', slug: 'uno', number: 1, title: 'Uno', intro: '', sections: [
      { id: 's1', title: 'A', markdown: `Il dominio:\n\n${display}\n\nPer il metodo vedi [la sezione B](ref:section/s2).` },
      { id: 's2', title: 'B', markdown: 'Testo.' },
    ] }],
    questions: [{ id: 'q1', kind: 'exam', chapterNumber: 1, statement: `Trovare:\n\n${display}\n\nVedi [la sezione B](ref:section/s2).`, hint: '', solution: 'Fatto.', difficulty: 'medio', examGroup: 'Esame', number: '1' }] as never,
    enrichments: [], assets: [], sections: { esercizi: false, esami: true, ide: false, grafici: false },
  });
  const ch = Object.entries(book.files).find(([k]) => k.startsWith('chapters/'))![1] as string;
  assert.ok(ch.includes('[la sezione B](ref:chapter/1#p2)'), ch);
  const inner = ch.split('\n').find((l) => l.includes('\\log x \\ge 1'))!;
  assert.ok(!/[[\]]/.test(inner), inner);
  assert.ok(inner.includes('\\rbrack 0,+\\infty\\lbrack'), inner);
});

// ---- statement numbering -------------------------------------------------------------------------

const chapterOf = (number: number, ...sections: string[]) => ({
  id: `c${number}`, slug: `c${number}`, number, title: 'Capitolo', intro: '',
  sections: sections.map((markdown, i) => ({ id: `s${i + 1}`, title: `Sezione ${i + 1}`, markdown })),
});
const body = (number: number, ...sections: string[]) => compileChapter(chapterOf(number, ...sections)).markdown;

test('statement labels are numbered per kind and chapter, keeping names and punctuation', () => {
  const md = body(4,
    '**Teorema 6.1 (limite delle successioni monotone).** Testo.\n\n**Definizione 3.9.1.** Una cosa.\n\n**Teorema 8.1** (limitatezza locale). Altro.\n\n**Esempio.** Uno.',
    '*Teorema (derivabilità implica continuità).* Testo.\n\n- **Definizione** (di limite). Voce\n\n**Errore tipico.** Si sbaglia.\n\n**Esempio svolto 2.** Due.\n\n**Esempio 7.3** (con nome). Tre.\n\n**Esercizio** Quattro.',
  );
  for (const want of [
    '**Teorema 4.1 (limite delle successioni monotone).** Testo.', '**Definizione 4.1.** Una cosa.', '**Teorema 4.2** (limitatezza locale). Altro.', '**Esempio 4.1.** Uno.',
    '*Teorema 4.3 (derivabilità implica continuità).* Testo.', '- **Definizione 4.2** (di limite). Voce', '**Errore tipico 4.1.** Si sbaglia.',
    '**Esempio svolto 4.2.** Due.', '**Esempio 4.3** (con nome). Tre.', '**Esercizio 4.1** Quattro.',
  ]) assert.ok(md.includes(want), `${want}\n${md}`);
});

test('the introduction is numbered first, and Dimostrazione, code and ::: blocks are left alone', () => {
  const ch = chapterOf(2, '**Proposizione 5.5.** Tesi.\n\n**Dimostrazione.** Ovvia.\n\n```\n**Teorema 9.9** in codice\n```\n\n:::hint\n**Teorema 9.8** nel suggerimento\n:::\n\nuna riga\n**Teorema 7.7** non inizia il paragrafo');
  ch.intro = '**Teorema 1.1.** Dall\'introduzione.';
  const md = compileChapter(ch).markdown;
  assert.match(md, /\*\*Teorema 2\.1\.\*\* Dall'introduzione\./);
  assert.match(md, /\*\*Proposizione 2\.1\.\*\* Tesi\./);
  assert.match(md, /\*\*Dimostrazione\.\*\* Ovvia\./);
  assert.match(md, /```\n\*\*Teorema 9\.9\*\* in codice\n```/);
  assert.match(md, /\*\*Teorema 9\.8\*\* nel suggerimento/);
  assert.match(md, /una riga\n\*\*Teorema 7\.7\*\* non inizia/);
});

test('references follow their label: the same section wins, then the nearest earlier one', () => {
  const [a, b, c, d] = numberStatements([
    '**Teorema 8.1.** Primo.\n\nVedi il teorema 8.1 e (Definizione 3.9.1).',
    '**Definizione 3.9.1.** Una.\n\n**Teorema 8.1.** Secondo, che usa il Teorema 8.1.',
    'Qui si usa il Teorema 8.1, il teorema 8.2 e $Teorema 8.1$.',
    '**Lemma 1.1.** Fine.\n\nPer il Teorema 8.1 e il Lemma 1.1.',
  ], 4, 'it');
  assert.equal(a, '**Teorema 4.1.** Primo.\n\nVedi il teorema 4.1 e (Definizione 4.1).'); // no such label here: the first later section has it
  assert.equal(b, '**Definizione 4.1.** Una.\n\n**Teorema 4.2.** Secondo, che usa il Teorema 4.2.');
  assert.equal(c, 'Qui si usa il Teorema 4.2, il teorema 8.2 e $Teorema 8.1$.'); // nearest earlier section; 8.2 has no label; math untouched
  assert.equal(d, '**Lemma 4.1.** Fine.\n\nPer il Teorema 4.2 e il Lemma 4.1.');
});

test('a reference to a number that no label carries stays, even when another kind has it', () => {
  const [t] = numberStatements(['**Teorema 6.1.** A.\n\nVedi la Definizione 6.1 e il Teorema 6.1.'], 3, 'it');
  assert.equal(t, '**Teorema 3.1.** A.\n\nVedi la Definizione 6.1 e il Teorema 3.1.');
});

test('an English book uses English kinds, and Italian kinds are not numbered there', () => {
  const md = compileChapter(chapterOf(3, '**Theorem 5.1** (Weierstrass). Text.\n\n**Worked example.** One.\n\n**Example 2.** Two, see Theorem 5.1 and Worked example 2.\n\n**Proof.** Skip.\n\n**Teorema 1.** Italiano.'), undefined, { language: 'en' }).markdown;
  assert.match(md, /\*\*Theorem 3\.1\*\* \(Weierstrass\)\. Text\./);
  assert.match(md, /\*\*Worked example 3\.1\.\*\* One\./);
  assert.match(md, /\*\*Example 3\.2\.\*\* Two, see Theorem 3\.1 and Worked example 2\./);
  assert.match(md, /\*\*Proof\.\*\* Skip\./);
  assert.match(md, /\*\*Teorema 1\.\*\* Italiano\./);
});

test('numbering is part of the book compile and leaves questions alone', () => {
  const input = fixtureBook();
  input.chapters[0].sections[0].markdown += '\n\n**Teorema 9.9.** Nuovo.';
  input.questions = [question({ id: 'q1', kind: 'exercise', chapterId: input.chapters[0].id, statement: '**Teorema 9.9** nel testo di una domanda.' })];
  const book = compileBook(input);
  assert.match(text(book, 'chapters/01-cinematica.md'), /\*\*Teorema 1\.1\.\*\* Nuovo\./);
  assert.match(text(book, 'esercizi.md'), /\*\*Teorema 9\.9\*\* nel testo di una domanda\./);
});

test('an unclosed $$ in a section does not turn the rest of the chapter into math', () => {
  const book = fixtureBook();
  const ch = book.chapters[0];
  ch.sections[0].markdown = `Testo $$ x^2 + y\n\n${':::formula{key="zz" label="Z"}\n$$z = 1$$\n:::'}\n\nDopo la formula.`;
  const { markdown, formulaNumbers } = compileChapter(ch, undefined, { language: 'it' });
  assert.ok(formulaNumbers.zz, 'the formula after the stray $$ is still numbered');
  assert.equal((markdown.match(/\$\$/g) ?? []).length % 2, 0, 'the preview has paired $$');
  assert.ok(markdown.includes('Dopo la formula.'));
});

test('a graph or lab example whose check failed stays out of the export and is reported', () => {
  const bad = enrichment({ id: 'g-bad', kind: 'graph', nodeId: 'sec-vel', status: 'issue', payload: { id: 'rotto', title: 'Grafico rotto', type: 'plotly', config: { data: [], layout: {} } } });
  const badIde = enrichment({ id: 'i-bad', kind: 'ide', nodeId: 'sec-vel', status: 'issue', payload: { id: 'ide-rotto', title: 'Esempio rotto', language: 'python', code: 'x' } });
  const draft = enrichment({ id: 'g-draft', kind: 'graph', nodeId: 'sec-acc', status: 'draft', payload: { id: 'bozza', title: 'Bozza', type: 'plotly', config: { data: [], layout: {} } } });
  const book = compileBook(fixtureBook({ enrichments: [bad, badIde, draft] }));
  assert.deepEqual(JSON.parse(text(book, 'grafici.json')).map((g: { id: string }) => g.id), ['bozza']);
  assert.deepEqual(JSON.parse(text(book, 'ide.json')), []);
  const skipped = book.findings.filter((f) => f.rule === 'extra-excluded');
  assert.equal(skipped.length, 2);
  assert.match(skipped.map((f) => f.message).join(' '), /Grafico rotto/);
  assert.ok(skipped.every((f) => f.severity === 'major'));
});

test('an exported graph is linted, and a finding the author accepted is not reported', () => {
  const trace = (name: string) => ({ type: 'scatter', mode: 'lines', name, x: [0, 1, 2, 3], y: [0, 1, 2, 3] });
  const payload = { id: 'gas', title: 'Leggi dei gas', type: 'plotly', config: { data: [trace('Charles'), trace('Gay-Lussac')], layout: {} } };
  const lint = (lintAccepted: string[]) => compileBook(fixtureBook({ enrichments: [enrichment({ id: 'g', kind: 'graph', nodeId: 'sec-vel', payload, lintAccepted })] })).findings.filter((f) => f.rule === 'graph-lint');
  const found = lint([]);
  assert.equal(found.length, 1);
  assert.equal(found[0]!.severity, 'minor');
  assert.match(found[0]!.message, /"Leggi dei gas": duplicate on "Gay-Lussac"/);
  assert.deepEqual(lint(['duplicate:Gay-Lussac']), []);
});

test('two graphs with the same title and the same finding each keep their finding, with their own enrichment id', () => {
  const trace = (name: string) => ({ type: 'scatter', mode: 'lines', name, x: [0, 1, 2, 3], y: [0, 1, 2, 3] });
  const payload = { id: 'gas', title: 'Leggi dei gas', type: 'plotly', config: { data: [trace('Charles'), trace('Gay-Lussac')], layout: {} } };
  const found = compileBook(fixtureBook({ enrichments: [
    enrichment({ id: 'g1', kind: 'graph', nodeId: 'sec-vel', payload }),
    enrichment({ id: 'g2', kind: 'graph', nodeId: 'sec-acc', payload }),
  ] })).findings.filter((f) => f.rule === 'graph-lint');
  assert.deepEqual(found.map((f) => f.enrichmentId), ['g1', 'g2']);
});

test('a graph checked against an earlier revision of its section is reported as stale; one never checked is not', () => {
  const payload = { id: 'v', title: 'Velocità', type: 'plotly', config: { data: [{ type: 'scatter', mode: 'lines', name: 'v = a t', x: [0, 1, 2], y: [0, 2, 4] }], layout: {} } };
  const stale = (checkedRevisionId: string | null, head: string | undefined) => {
    const input = fixtureBook({ enrichments: [enrichment({ id: 'g', kind: 'graph', nodeId: 'sec-vel', payload, checkedRevisionId })] });
    input.chapters.flatMap((c) => c.sections).find((s) => s.id === 'sec-vel')!.revisionId = head;
    return compileBook(input).findings.filter((f) => f.rule === 'graph-stale');
  };
  assert.deepEqual(stale('rev-1', 'rev-1'), [], 'checked against the text that ships');
  // A changed number outside any quoted formula, or a decimal-comma fix inside one: either is a new revision.
  const found = stale('rev-1', 'rev-2');
  assert.equal(found.length, 1);
  assert.equal(found[0]!.severity, 'minor');
  assert.match(found[0]!.message, /"Velocità" was checked against an earlier text of its section/);
  assert.deepEqual(stale(null, 'rev-2'), [], 'a graph the checker never read has nothing to compare');
});

test('a truth table and a matrix written as KaTeX arrays survive the compile and the reader parser', () => {
  const table = '$$\n\\begin{array}{cc|c}\nA & B & A \\cdot B \\\\\n\\hline\n0 & 0 & 0 \\\\\n1 & 1 & 1\n\\end{array}\n$$';
  const matrix = '$$\n\\begin{pmatrix} 1 & 0 \\\\ 0 & 1 \\end{pmatrix}\n$$';
  const out = compileChapter(chapterOf(3, `La porta AND:\n\n${table}\n\nLa matrice identità:\n\n${matrix}\n\nL'uscita vale $5\\,\\mathrm{V}$.`));
  assert.deepEqual(out.findings, []);
  assert.ok(out.markdown.includes(table), out.markdown);
  assert.ok(out.markdown.includes(matrix));
  const content = parseChapterMarkdown(out.markdown, 3).paragraphs.map((p) => p.content).join('\n');
  assert.ok(content.includes('\\begin{array}{cc|c}') && content.includes('\\hline') && content.includes('\\end{array}'), content);
});

test('a stray $$ before a formula block does not cost the formula its number', () => {
  const formulas: Record<string, string> = { single: '$$z = 1$$', multi: '$$\nz = 1\n$$' };
  for (const [name, body] of Object.entries(formulas)) {
    const ch = fixtureBook().chapters[0];
    ch.sections[0].markdown = `Testo $$ x^2 + y\n\n:::formula{key="zz" label="Z"}\n${body}\n:::\n\nDopo la formula.`;
    const { markdown, formulaNumbers } = compileChapter(ch, undefined, { language: 'it' });
    assert.ok(formulaNumbers.zz, `${name}: the formula is numbered`);
    assert.ok(markdown.includes(body), `${name}: the formula keeps its own delimiters\n${markdown}`);
    assert.equal((markdown.match(/\$\$/g) ?? []).length % 2, 0, `${name}: paired $$`);
    assert.ok(markdown.includes('Dopo la formula.'));
  }
});

test('a stray $$ as the last thing in a section is removed and the formulas before it stay', () => {
  const ch = fixtureBook().chapters[0];
  ch.sections[0].markdown = ':::formula{key="zz" label="Z"}\n$$\nz = 1\n$$\n:::\n\nUltima riga $$ x';
  const { markdown, formulaNumbers } = compileChapter(ch, undefined, { language: 'it' });
  assert.ok(formulaNumbers.zz);
  assert.ok(markdown.includes('$$\nz = 1\n$$'));
  assert.ok(markdown.includes('Ultima riga  x'), 'the stray $$ is gone');
  assert.ok(!markdown.includes('$$ x'));
});

test('a $$ inside fenced code is left as written', () => {
  const ch = fixtureBook().chapters[0];
  ch.sections[0].markdown = 'Prima.\n\n```python\nprint("$$")\n```\n\nDopo.';
  const { markdown } = compileChapter(ch, undefined, { language: 'it' });
  assert.ok(markdown.includes('print("$$")'), markdown);
});

// ---- boxes (content format 1.3) -------------------------------------------------------------------

test('a book without boxes compiles to the same bytes as before boxes existed, and keeps specVersion 1.1', () => {
  // SHA-256 (first 16 hex digits) of every file, from the compiler of commit 9925183, the last one without boxes.
  const before: Record<string, Record<string, string>> = {
  'fixture': {
    'assets/fig-vel.svg': '337d6e3518251685',
    'chapters/01-cinematica.md': '165517f47732cb0e',
    'chapters/02-dinamica.md': '552636b2272fb344',
    'esami.md': 'f83e7f477b92888d',
    'esercizi.md': 'b272b60b8e1cd06b',
    'grafici.json': 'df290e20cb99ffa8',
    'ide.json': 'ec36394bb2a6baab',
    'smartbook.json': '37496715952e6040'
  },
  'esempio': {
    'assets/cosa-trovi.svg': '5ddd9e1680babe0a',
    'chapters/01-benvenuto.md': '265bdc1134bc5f13',
    'chapters/02-nel-libro.md': '02f728bed43d1cbf',
    'chapters/03-prova-tu.md': '48cdb607c735cb48',
    'smartbook.json': '71332dcf63ddbf92'
  },
  'labels': {
    'chapters/04-quattro.md': 'df58f713b000f2ac',
    'chapters/05-cinque.md': '7a40bda1ed2556ea',
    'smartbook.json': 'b9e908537fa46cc4'
  },
  'english': {
    'chapters/03-three.md': 'ce594b1a29287a84',
    'smartbook.json': 'e7c7676335a849d3'
  }
};
  for (const [name, book] of Object.entries(compatBooks())) {
    const files = compileBook(book).files;
    const now = Object.fromEntries(Object.keys(files).sort().map((p) => [p, createHash('sha256').update(files[p]).digest('hex').slice(0, 16)]));
    assert.deepEqual(now, before[name], name);
    assert.equal(JSON.parse(files['smartbook.json'] as string).specVersion, '1.1', name);
  }
});

test('boxes get their numbers as id, counted together with bold labels, and theorems of every kind share one numbering', () => {
  const md = body(4,
    ':::definition{title="palla"}\nUna palla.\n:::\n\n**Definizione** (sfera). Una sfera.\n\n:::theorem{title="di Weierstrass"}\nEnunciato.\n:::\n\n:::proof\nPerché sì.\n:::',
    '**Proposizione** (bold). Tesi.\n\n:::theorem{kind="lemma" id="9.9"}\nLemma.\n:::\n\n:::proof{title="richiesta all\'esame" id="2"}\nDim.\n:::\n\n:::example\nUn esempio.\n:::\n\n**Esempio svolto.** Due.\n\n:::mistake\nSbaglio.\n:::\n\n:::remark{title="nota"}\nNota.\n:::',
  );
  for (const want of [
    ':::definition{id="4.1" title="palla"}', '**Definizione 4.2** (sfera).', ':::theorem{id="4.1" title="di Weierstrass"}', ':::proof\nPerché sì.',
    '**Proposizione 4.2** (bold).', ':::theorem{id="4.3" kind="lemma"}', ':::proof{title="richiesta all\'esame"}', ':::example{id="4.1"}', '**Esempio svolto 4.2.** Due.',
    ':::mistake{id="4.1"}', ':::remark{id="4.1" title="nota"}',
  ]) assert.ok(md.includes(want), `${want}\n${md}`);
});

test('a reference to the id a box had in the source follows the box, as for bold labels; a box without an id is cited by name', () => {
  const [a, b] = numberStatements([
    ':::theorem{id="8.1" title="A"}\nTesto.\n:::\n\nPer il Teorema 8.1 e la Proposizione 8.1.',
    ':::theorem{kind="proposition" id="8.1"}\nP.\n:::\n\n:::definition\nD.\n:::\n\nVedi la Proposizione 8.1, il teorema 8.1 e la Definizione 8.2.',
  ], 2, 'it');
  assert.equal(a, ':::theorem{id="2.1" title="A"}\nTesto.\n:::\n\nPer il Teorema 2.1 e la Proposizione 2.2.');
  assert.equal(b, ':::theorem{id="2.2" kind="proposition"}\nP.\n:::\n\n:::definition{id="2.1"}\nD.\n:::\n\nVedi la Proposizione 2.2, il teorema 2.1 e la Definizione 8.2.');
});

test('a label that opens a box body takes no number, code and other ::: blocks inside a box are left alone, and bad attributes stay as written', () => {
  const md = body(1,
    ':::theorem\n**Teorema** (doppio). Testo.\n\n```\n:::definition\n```\n:::\n\n:::definition{title=palla}\nX.\n:::\n\n**Teorema.** Dopo.\n\n:::exercise{id="E1"}\n:::definition\nnon un box\n:::\n:::',
  );
  assert.ok(md.includes(':::theorem{id="1.1"}\n**Teorema** (doppio). Testo.'), md);
  assert.ok(md.includes('```\n:::definition\n```'), md);
  assert.ok(md.includes(':::definition{title=palla}'), md);
  assert.ok(md.includes('**Teorema 1.2.** Dopo.'), md);
  assert.ok(md.includes(':::exercise{id="E1"}\n:::definition\nnon un box'), md);
});

test('a label that opens a box body after a blank line takes no number either', () => {
  const md = body(1, ':::theorem\n\n**Lemma.** Corpo.\n:::\n\n**Teorema.** Dopo.');
  assert.ok(md.includes(':::theorem{id="1.1"}\n\n**Lemma.** Corpo.'), md);
  assert.ok(md.includes('**Teorema 1.2.** Dopo.'), md);
});

test('a section saved with CRLF line endings numbers its boxes as one with LF', () => {
  const lf = ':::theorem{title="A"}\nX.\n:::\n\n**Lemma.** Y.';
  assert.equal(body(1, lf.replace(/\n/g, '\r\n')), body(1, lf));
  assert.ok(body(1, lf).includes('**Lemma 1.2.** Y.'));
});

test('an English book numbers boxes with the English labels', () => {
  const md = compileChapter(chapterOf(3, ':::theorem{title="Weierstrass"}\nText.\n:::\n\n**Proposition.** P, see Theorem 3.1.\n\n**Worked example.** One.\n\n:::example\nTwo.\n:::'), undefined, { language: 'en' }).markdown;
  for (const want of [':::theorem{id="3.1" title="Weierstrass"}', '**Proposition 3.2.** P', '**Worked example 3.1.** One.', ':::example{id="3.2"}']) assert.ok(md.includes(want), `${want}\n${md}`);
});

test('a book with boxes declares specVersion 1.3, and the reader parses and validates the compiled boxes', () => {
  const input = fixtureBook();
  input.chapters[0].sections[0].markdown = `:::definition{title="velocità media"}\nIl rapporto fra spazio e tempo:\n\n:::formula{key="vm" label="Velocità media"}\n$$v = \\frac{s}{t}$$\n:::\n:::\n\n:::theorem{kind="corollary" title="moto $x(t)$"}\nCon la {{formula:@vm}} vale tutto. Vedi la [sezione](ref:section/sec-acc).\n:::\n\n:::proof\nOvvio.\n:::\n\n${SEC_VEL}`;
  const book = compileBook(input);
  assert.deepEqual(blockers(book), [], JSON.stringify(book.findings, null, 1));
  assert.equal(JSON.parse(text(book, 'smartbook.json')).specVersion, '1.3');
  const ch = text(book, 'chapters/01-cinematica.md');
  assert.ok(ch.includes(':::definition{id="1.1" title="velocità media"}'), ch);
  assert.ok(ch.includes('Con la {{formula:1.2}} vale tutto. Vedi la [sezione](ref:chapter/1#p3).'), ch);
  const parsed = parseChapterMarkdown(ch, 1);
  assert.ok(parsed.formulas.some((f) => f.id === "1.2" && f.label === "Velocità media"));
  assert.deepEqual(validateChapter(ch, 1).boxes.map((b) => [b.name, b.id]), [['definition', '1.1'], ['theorem', '1.1'], ['proof', undefined]]);
  const chapters = Object.fromEntries(Object.entries(book.files).filter(([k]) => k.startsWith('chapters/')).map(([k, v]) => [k.slice(9), v as string]));
  const v = validateBundle(JSON.parse(text(book, 'smartbook.json')), chapters, { 'assets/fig-vel.svg': book.files['assets/fig-vel.svg'] as Uint8Array }, {});
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings.filter((w) => /:::|specVersion/.test(w)), []);
});

test('a book whose examples end with a :::solution declares specVersion 1.5, and the reader parses the solution apart', () => {
  const input = fixtureBook();
  input.chapters[0].sections[0].markdown = `:::example{title="moto uniforme"}\nUn punto percorre $s = 10\\,\\mathrm{m}$ in $t = 2\\,\\mathrm{s}$. Si calcoli la velocità.\n\n:::solution\nSi divide lo spazio per il tempo:\n\n:::formula{key="v-esempio" label="Velocità dell'esempio"}\n$$v = \\frac{s}{t} = 5\\,\\mathrm{m/s}$$\n:::\n:::\n:::\n\n${SEC_VEL}`;
  const book = compileBook(input);
  assert.deepEqual(blockers(book), [], JSON.stringify(book.findings, null, 1));
  assert.equal(JSON.parse(text(book, 'smartbook.json')).specVersion, '1.5');
  const ch = text(book, 'chapters/01-cinematica.md');
  assert.ok(ch.includes(':::example{id="1.1" title="moto uniforme"}\nUn punto'), ch);
  assert.deepEqual(validateChapter(ch, 1).boxes.map((b) => [b.name, b.id, b.solution]), [['example', '1.1', true]]);
  assert.ok(parseChapterMarkdown(ch, 1).formulas.some((f) => f.label === 'Velocità dell\'esempio'), 'a formula in a solution is in the formulary');
  const chapters = Object.fromEntries(Object.entries(book.files).filter(([k]) => k.startsWith('chapters/')).map(([k, v]) => [k.slice(9), v as string]));
  const v = validateBundle(JSON.parse(text(book, 'smartbook.json')), chapters, { 'assets/fig-vel.svg': book.files['assets/fig-vel.svg'] as Uint8Array }, {});
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings.filter((w) => /:::|specVersion/.test(w)), []);
});
