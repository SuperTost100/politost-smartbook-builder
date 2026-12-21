import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { lintSection, UNICODE_MATH } from './lint.ts';
import { MATH_SYMBOLS, addsCommentary, applyGuardedChanges, budgetLimit, budgetWords, changedWords, dropReferences, guardRules, lostStructure, MAX_DELETED_BLOCKS, MIN_KEPT_SHARE, parsePatchAnswer, quoteInBlock, overBudget, repairSectionRefs, sameQuote, tighteningLoss, unwrapFormulaKeys } from './patch.ts';

const lint = (md: string) => lintSection(md, { sectionId: 's1', language: 'it' });
const F = ':::formula{key="k1" label="L"}\n$$x=1$$\n:::';

test('plain changes are applied; out-of-range blocks are ignored', () => {
  const r = applyGuardedChanges(['Uno.', 'Due.'], [{ block: 0, text: ' Uno bis. ' }, { block: 7, text: 'x' }], lint);
  assert.deepEqual(r.blocks, ['Uno bis.', 'Due.']);
  assert.deepEqual(r.kept, [0]);
  assert.deepEqual(r.reverted, []);
});

test('deleting a heading, a directive or a formula is reverted; deleting plain text is allowed up to 3 blocks', () => {
  const r = applyGuardedChanges(['### Titolo', F, 'A.', 'B.', 'C.', 'D.'], [0, 1, 2, 3, 4, 5].map((block) => ({ block, text: '' })), lint);
  assert.deepEqual(r.blocks, ['### Titolo', F, '', '', '', 'D.']);
  assert.deepEqual(r.reverted.map((x) => x.block), [0, 1, 5]);
  assert.match(r.reverted[2].reason, /more than 3/);
});

test('removals may delete headings, formulas and ::: blocks, and more blocks; changed blocks keep their guards', () => {
  const blocks = ['Testo.', '### Formula di Binet', ':::formula{key="binet" label="Formula di Binet"}\n$$u\'\'+u=0$$\n:::', 'Uno.', 'Due.', 'Tre.', 'Quattro.', '### Altro'];
  const del = [1, 2, 3, 4, 5, 6].map((block) => ({ block, text: '' }));
  const out = applyGuardedChanges(blocks, [...del, { block: 7, text: '### Rinominato' }], () => [], { removals: true });
  assert.deepEqual(out.kept, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(out.reverted.map((r) => r.block), [7], 'a heading still cannot be rewritten');
  assert.deepEqual(applyGuardedChanges(blocks, del, () => []).kept, [3, 4, 5], 'without removals the heading and the formula stay, and at most 3 blocks go');
});

test('a fix for a figure problem may delete a block that is only that image; nothing else changes', () => {
  const IMG = ':::image{src="assets/s1-retta.svg" alt="a" caption="c"}\n:::';
  const blocks = ['### Titolo', 'Testo.', IMG, F];
  const del = [0, 2, 3].map((block) => ({ block, text: '' }));
  // Without a figure problem the image stays, as before.
  assert.deepEqual(applyGuardedChanges(blocks, del, lint).reverted.map((x) => x.block), [0, 2, 3]);
  const r = applyGuardedChanges(blocks, del, lint, { figures: true });
  assert.deepEqual(r.blocks, ['### Titolo', 'Testo.', '', F]);
  assert.deepEqual(r.kept, [2]);
  assert.deepEqual(r.reverted.map((x) => x.block), [0, 3]);
  // An image inside a block with other text is removed by rewriting the block, which was always allowed.
  const mixed = applyGuardedChanges([`Testo.\n\n${IMG}`], [{ block: 0, text: 'Testo.' }], lint, { figures: true });
  assert.deepEqual(mixed.kept, [0]);
});

test('a removal fix for off-program material may not delete a figure unless a figure problem is open', () => {
  const IMG = ':::image{src="assets/s1-retta.svg" alt="a" caption="c"}\n:::';
  const inNote = `:::note\nTesto.\n${IMG}\n:::`;
  const blocks = ['Testo.', IMG, inNote, '### Fuori programma'];
  const del = [0, 1, 2, 3].map((block) => ({ block, text: '' }));
  const r = applyGuardedChanges(blocks, del, lint, { removals: true });
  assert.deepEqual(r.kept, [0, 3]);
  assert.deepEqual(r.reverted.map((x) => [x.block, x.reason]), [[1, 'it would delete a figure block'], [2, 'it would delete a figure block']]);
  assert.deepEqual(applyGuardedChanges(blocks, del, lint, { removals: true, figures: true }).kept, [0, 1, 2, 3], 'with a figure problem open the figures may go');
  // Rewriting the block is the same loss as deleting it: a figure block turned into text, and a note that keeps its text and loses its image.
  const rewrite = [{ block: 1, text: 'Testo.' }, { block: 2, text: ':::note\nTesto.\n:::' }];
  for (const opts of [{}, { removals: true }]) {
    const w = applyGuardedChanges(blocks, rewrite, lint, opts);
    assert.deepEqual(w.kept, [], JSON.stringify(opts));
    assert.deepEqual(w.reverted.map((x) => x.reason), ['it would remove a figure', 'it would remove a figure']);
  }
  assert.deepEqual(applyGuardedChanges(blocks, rewrite, lint, { figures: true }).kept, [1, 2]);
  // A new caption on the same picture is no loss.
  assert.deepEqual(applyGuardedChanges(blocks, [{ block: 1, text: IMG.replace('caption="c"', 'caption="d"') }], lint).kept, [1]);
});

test('lostStructure counts a repeated heading, formula key or image, so deleting one of two copies shows', () => {
  const H = '### Esempio';
  const IMG = ':::image{src="assets/rc.svg" alt="a" caption="c"}\n:::';
  const before = `${H}\n\nPrimo.\n\n${IMG}\n\n${H}\n\nSecondo.\n\n${IMG}`;
  assert.match(lostStructure(before, before.replace(`\n\n${H}\n\nSecondo.`, ''))!, /heading "### Esempio"/);
  assert.match(lostStructure(before, before.replace(`\n\n${IMG}`, ''))!, /:::image block|image "assets\/rc.svg"/);
  assert.equal(lostStructure(before, before.replace('Primo.', 'Primo bis.')), null);
  const keys = `${F}\n\n${F}`;
  assert.match(lostStructure(keys, F)!, /formula "k1"/);
  // Inside a guarded change too: one of two identical headings of a block cannot go.
  const r = applyGuardedChanges([`${H}\n\nA.\n\n${H}\n\nB.`], [{ block: 0, text: `${H}\n\nA B.` }], lint);
  assert.match(r.reverted[0].reason, /heading/);
});

test('lostStructure reads a ::: block name from its own line, not from the paragraph after a closing fence', () => {
  const before = `${F}\n\nEsempio svolto: un resistore.\n\nFine.`;
  assert.equal(lostStructure(before, `${F}\n\nFine.`), null, 'the paragraph that follows a closing fence is no block named Esempio');
  assert.match(lostStructure(before, 'Esempio svolto: un resistore.\n\nFine.')!, /formula/);
});

test('dropping a formula key or a heading, and unbalanced fences, are reverted', () => {
  const r = applyGuardedChanges(['### Titolo\n\nTesto.', F, 'Fine.'], [
    { block: 0, text: '### Altro titolo\n\nTesto.' },
    { block: 1, text: ':::formula{key="k2" label="L"}\n$$x=1$$\n:::' },
    { block: 2, text: ':::note\nFine.' },
  ], lint);
  assert.deepEqual(r.kept, []);
  assert.equal(r.reverted.length, 3);
  const ok = applyGuardedChanges([F], [{ block: 0, text: ':::formula{key="k1" label="Nuova"}\n$$x=2$$\n:::' }], lint);
  assert.deepEqual(ok.kept, [0]);
});

test('a change that adds a blocker or major finding (a KaTeX error) is reverted; one that removes findings is kept', () => {
  const r = applyGuardedChanges(['Vale $x$.', 'Altro $y$.'], [{ block: 0, text: 'Vale $\\frac{1}{$.' }, { block: 1, text: 'Altro $z$.' }], lint);
  assert.deepEqual(r.blocks, ['Vale $x$.', 'Altro $z$.']);
  assert.deepEqual(r.reverted.map((x) => x.block), [0]);
  const fixed = applyGuardedChanges(['Vale $\\frac{1}{$.'], [{ block: 0, text: 'Vale $\\frac{1}{2}$.' }], lint);
  assert.deepEqual(fixed.kept, [0]);
});

test('quotes match on their first 60 normalised characters, in either direction', () => {
  assert.equal(sameQuote('Una  frase\nlunga.', 'Una frase lunga. E il resto.'), true);
  assert.equal(sameQuote('Una frase.', 'Un\'altra.'), false);
  assert.equal(sameQuote('', 'x'), false);
  assert.equal(quoteInBlock('frase $x$ [[n1]]', 'Una frase $x$ [[n1]] qui.'), true);
  assert.equal(quoteInBlock('altro', 'Una frase.'), false);
});

test('a formula key defined elsewhere loses its wrapper and keeps its math', () => {
  const md = `Testo.\n\n${F}\n\n:::formula{key="k2" label="M"}\n$$y=2$$\n:::\n\nFine.`;
  assert.equal(unwrapFormulaKeys(md, new Set(['k1'])), 'Testo.\n\n$$x=1$$\n\n:::formula{key="k2" label="M"}\n$$y=2$$\n:::\n\nFine.');
  assert.equal(unwrapFormulaKeys(md, new Set()), md);
});

test('section links to an unknown id are pointed at the node they mean, or become plain text', () => {
  const nodes = [{ id: 'c1', slug: 'funzioni-reali' }, { id: 'f88aee69-291a-4ea8-bf78-0f5718dacdfc' }, { id: 'ab4a5b0e-7d31-4742-b8ee-ebcf244154f2' }, { id: 'ab4a5b0e-0000-4742-b8ee-ebcf244154f2' }];
  const md = [
    'Vedi [rotolamento](ref:section/f88aee69-ba1d-4bd4-a22f-8d3d1dad579c),',
    '[il capitolo](ref:section/funzioni-reali),',
    '[due candidati](ref:section/ab4a5b0e-9999-4742-b8ee-ebcf244154f2),',
    '[nessuno](ref:section/4c723236-4f4a-4f4a-4f4a-4f4a4f4a4f4a)',
    'e [giusto](ref:section/ab4a5b0e-7d31-4742-b8ee-ebcf244154f2).',
  ].join(' ');
  assert.equal(repairSectionRefs(md, nodes), [
    'Vedi [rotolamento](ref:section/f88aee69-291a-4ea8-bf78-0f5718dacdfc),',
    '[il capitolo](ref:section/c1),',
    'due candidati,',
    'nessuno',
    'e [giusto](ref:section/ab4a5b0e-7d31-4742-b8ee-ebcf244154f2).',
  ].join(' '));
  assert.equal(repairSectionRefs('$]a,b[$; vedi [teorema](ref:section/missing)', nodes), '$]a,b[$; vedi teorema');
});

test('references to a removed section become plain text: its links keep the label, its formulas become their name', () => {
  const md = 'Vedi [la sezione](ref:section/s2), la {{formula:@decadimento}} e [questa legge](ref:formula/@decadimento). Resta [altro](ref:section/s9) e {{formula:@altra}}.';
  assert.equal(dropReferences(md, 's2', [{ key: 'decadimento', label: 'Legge del decadimento radioattivo' }]),
    'Vedi la sezione, la legge del decadimento radioattivo e questa legge. Resta [altro](ref:section/s9) e {{formula:@altra}}.');
});

test('a change that trades one serious finding for a placeholder is reverted, though the total stays the same', () => {
  const findings = (md: string) => [
    ...(md.includes('ERR') ? [{ rule: 'katex', severity: 'blocker' as const, message: 'e', file: 's1' }] : []),
    ...(md.includes('[?]') ? [{ rule: 'placeholder', severity: 'blocker' as const, message: 'p', file: 's1' }] : []),
  ];
  const r = applyGuardedChanges(['Testo ERR.', 'Altro.'], [{ block: 0, text: 'Testo $[?]$.' }], findings);
  assert.deepEqual(r.kept, []);
  assert.equal(r.blocks[0], 'Testo ERR.');
  assert.deepEqual(applyGuardedChanges(['Testo ERR.'], [{ block: 0, text: 'Testo.' }], findings).kept, [0], 'removing the error alone is kept');
});

test('a change that turns a major finding into a blocker of the same rule is reverted', () => {
  const findings = (md: string) => md.includes('MAJ') ? [{ rule: 'katex', severity: 'major' as const, message: 'm', file: 's1' }]
    : md.includes('BLK') ? [{ rule: 'katex', severity: 'blocker' as const, message: 'b', file: 's1' }] : [];
  assert.deepEqual(applyGuardedChanges(['Vale MAJ.'], [{ block: 0, text: 'Vale BLK.' }], findings).kept, []);
});

test('the rules told to the fix model are the limits the guard enforces', () => {
  const plain = guardRules();
  const limit = Number(/Delete at most (\d+) blocks/.exec(plain)?.[1]);
  assert.equal(limit, MAX_DELETED_BLOCKS);
  const blocks = Array.from({ length: limit + 2 }, (_, i) => `Blocco ${i}.`);
  const del = (n: number) => applyGuardedChanges(blocks, blocks.slice(0, n).map((_, block) => ({ block, text: '' })), lint);
  assert.equal(del(limit).reverted.length, 0, 'deleting as many as the rules allow is accepted');
  assert.equal(del(limit + 1).reverted.length, 1, 'one more is reverted');
  assert.match(plain, /Never delete a block that holds a heading, a formula or another ::: block/);
  assert.match(plain, /Never delete a figure block/);
  assert.match(plain, new RegExp(`less than ${Math.round(MIN_KEPT_SHARE * 100)}%`));
  // A fix about a figure may delete a figure block; a fix for off-program material may delete much more.
  assert.match(guardRules({ figures: true }), /may be deleted because a problem is about that figure/);
  const cut = Number(/up to (\d+) blocks/.exec(guardRules({ removals: true }))?.[1]);
  const many = Array.from({ length: cut + 1 }, (_, i) => `Blocco ${i}.`);
  const removed = (n: number) => applyGuardedChanges(many, many.slice(0, n).map((_, block) => ({ block, text: '' })), lint, { removals: true });
  assert.equal(removed(cut).reverted.length, 0);
  assert.equal(removed(cut + 1).reverted.length, 1);
});

test('a patch answer is read part by part, and the new text reaches the caller exactly as written', () => {
  const body = 'Vale $\\frac{1}{2}\\nu + \\theta\\beta$ e\t\\text{tab}.\n\nSecondo paragrafo.';
  const r = parsePatchAnswer(`@@@ block 2 | issues 1, 3\n${body}\n\n@@@ delete 4 | issues 2\n\n@@@ resolved | issues 3\nIl testo dice già la soglia.\n@@@ figures\n[{"key":"a"}]\n`, { blocks: 6, issues: 3 });
  assert.ok(r.ok);
  assert.deepEqual(r.data.changes, [{ block: 2, text: body, issues: [1, 3] }, { block: 4, text: '', issues: [2] }]);
  assert.deepEqual(r.data.resolved, [{ issues: [3], reason: 'Il testo dice già la soglia.' }]);
  assert.deepEqual(r.data.figures, [{ key: 'a' }]);
  const none = parsePatchAnswer('@@@ none\n', { blocks: 1, issues: 1 });
  assert.ok(none.ok && !none.data.changes.length && !none.data.resolved.length && none.data.figures === null);
  // An author's instruction names no problems: a list is ignored instead of failing.
  const instruction = parsePatchAnswer('@@@ block 0 | issues 1\nNuovo.', { blocks: 1, issues: 0 });
  assert.ok(instruction.ok && instruction.data.changes[0].issues.length === 0);
  // Windows line ends do not leave a carriage return in the text.
  const crlf = parsePatchAnswer('@@@ block 0\r\nUno\r\nDue', { blocks: 1, issues: 0 });
  assert.ok(crlf.ok && crlf.data.changes[0].text === 'Uno\nDue');
});

test('a fix body gets the function names KaTeX lacks rewritten and no guess at backslashes', () => {
  const r = parsePatchAnswer('@@@ block 0 | issues 1\nVale $\\cotan x$.\n$$\\begin{aligned}\ni_1 &= 2 \\\\\nu_1 &= 3\n\\end{aligned}$$', { blocks: 1, issues: 1 });
  assert.ok(r.ok);
  const text = r.data.changes[0].text;
  assert.match(text, /\$\\operatorname\{cotan\} x\$/);
  assert.ok(text.includes('\\begin{aligned}\ni_1 &= 2'), 'the line break before i_1 stays');
  assert.ok(text.includes('\\\\\nu_1 &= 3'), 'the line break before u_1 stays');
  assert.doesNotMatch(text, /\\ni_1|\\nu_1/);
});

test('a malformed patch answer is refused with a problem the model can act on', () => {
  const problem = (text: string, limits = { blocks: 3, issues: 2 }) => {
    const r = parsePatchAnswer(text, limits);
    assert.equal(r.ok, false, text);
    return r.ok ? '' : r.problem;
  };
  assert.match(problem(''), /no parts/);
  assert.match(problem('Ecco le modifiche:\n@@@ block 0\nx'), /before the first/);
  assert.match(problem('@@@ block 0\n'), /has no text.*@@@ delete 0/);
  assert.match(problem('@@@ block 0\nA\n@@@ delete 0'), /twice/);
  assert.match(problem('@@@ block 3\nA'), /from 0 to 2/);
  assert.match(problem('@@@ block x\nA'), /not a valid part header|number of an existing block/);
  assert.match(problem('@@@ block 0 | issues 3\nA'), /between 1 and 2/);
  assert.match(problem('@@@ resolved\nfatto'), /needs the numbers/);
  assert.match(problem('@@@ none\n@@@ block 0\nA'), /stands alone/);
  assert.match(problem('@@@ figures\n[not json'), /not valid JSON/);
  assert.match(problem('@@@ figures\n{"a":1}'), /JSON array/);
  assert.match(problem('@@@ banana 1\nA'), /not a valid part header/);
});

test('a rewrite of a whole section keeps its headings, formula keys, ::: blocks and images', () => {
  const formula = ':::formula{key="ohm" label="Legge di Ohm"}\n$$V = R i$$\n:::';
  const image = ':::image{src="assets/rc.svg" alt="a" caption="c"}\n:::';
  const note = ':::note\nAttenzione.\n:::';
  const before = `### Il circuito\n\nTesto.\n\n${formula}\n\n${note}\n\n${image}\n\nFine.`;
  assert.equal(lostStructure(before, before.replace('Testo.', 'Testo corretto.').replace('V = R i', 'V = R\\,i')), null);
  assert.match(lostStructure(before, before.replace('### Il circuito', '### Il circuito RC'))!, /heading "### Il circuito"/);
  assert.match(lostStructure(before, before.replace('key="ohm"', 'key="legge-ohm"'))!, /formula "ohm"/);
  assert.match(lostStructure(before, before.replace(formula, '$$V = R i$$'))!, /formula "ohm"/);
  assert.match(lostStructure(before, before.replace(note, 'Attenzione.'))!, /:::note block/);
  assert.match(lostStructure(before, before.replace(image, ''))!, /:::image block/);
  assert.match(lostStructure(before, before.replace('assets/rc.svg', 'assets/altro.svg'))!, /image "assets\/rc.svg"/);
  assert.match(lostStructure(before, `${before}\n\n:::formula{key="nuova" label="N"}\n$$a$$`)!, /fence open/);
  assert.equal(lostStructure(before, `${before}\n\n:::formula{key="nuova" label="N"}\n$$a$$\n:::`), null, 'a rewrite may add');
});

test('a rewrite that opens or closes with a note about itself is told from one that corrects a paragraph', () => {
  const before = 'Il circuito è il filtro RC passa-basso, il più semplice che lascia passare le basse frequenze.\n\nCon $R = 2$ si ha $V = 5$.\n\nIl risultato finale vale $5\\,\\mathrm{V}$ ai capi del resistore.';
  assert.equal(addsCommentary(before, before.replace('$V = 5$', '$V = 6$').replace('vale $5', 'vale $6')), false, 'a corrected result');
  assert.equal(addsCommentary(before, before.replace('Il circuito è il filtro RC passa-basso,', 'Il circuito, ossia il filtro RC passa-basso,')), false, 'a reworded opening');
  assert.equal(addsCommentary(before, `Ho corretto un passaggio algebrico errato e una forma grammaticale. Il resto torna.\n\n${before}`), true);
  assert.equal(addsCommentary(before, `${before}\n\nNota: ho cambiato il risultato finale da 5 a 6 volt nel secondo paragrafo.`), true);
  assert.equal(addsCommentary(before, `Ecco la versione corretta:\n\n${before}`), true, 'a short opening with words the section does not have');
  assert.equal(addsCommentary('$$a = b$$\n\nTesto del paragrafo centrale della sezione.\n\n$$c = d$$', '$$a = b + 1$$\n\nTesto del paragrafo centrale della sezione.\n\n$$c = d$$'), false, 'a formula at either end has no words to compare');
});

test('a corrected formula at either end of a section is not read as a note about the correction', () => {
  const text = 'Il circuito è il filtro RC passa-basso, il più semplice che lascia passare le basse frequenze.';
  const wrong = '$$\\frac{d}{dx}\\sin x = \\sin x$$';
  const right = '$$\\frac{d}{dx}\\sin x = \\cos x$$';
  assert.equal(addsCommentary(`${wrong}\n\n${text}\n\n${wrong}`, `${right}\n\n${text}\n\n${right}`), false, 'display formulas at both ends');
  assert.equal(addsCommentary(`${wrong}\n\n${text}`, `${right}\n\n${text}`), false, 'a display formula first');
  const block = (f: string) => `:::formula{key="derivata" label="Derivata"}\n${f}\n:::`;
  assert.equal(addsCommentary(`${text}\n\n${block(wrong)}`, `${text}\n\n${block(right)}`), false, 'a formula block last');
  const inline = 'La derivata vale $\\frac{d}{dx}\\sin x = \\sin x$ per ogni valore reale della variabile indipendente.';
  assert.equal(addsCommentary(inline, inline.replace('= \\sin x', '= \\cos x')), false, 'an inline formula inside a long paragraph');
  assert.equal(addsCommentary(`${text}\n\n${wrong}`, `${text}\n\n${wrong}\n\nNota: ho cambiato la derivata del seno nella formula precedente.`), true, 'prose after a formula is still a note');
  assert.equal(addsCommentary(`${wrong}\n\n${text}`, `Ho corretto la derivata del seno nella formula.\n\n${right}\n\n${text}`), true, 'prose before a formula is still a note');
});

// The July 2024 solution from the acceptance run: the stored text had literal backslash-n sequences, and the repair added "acu".
const BEFORE = String.raw`### Problema 2.\n\na) $\tau = RC = 22\,\mathrm{ms}$.\n\nb) $v_C(44\,\mathrm{ms}) = 9 e^{-2}\,\mathrm{V} = 1{,}218\,\mathrm{V}$.\n\nc) $E(0) = \frac{1}{2} C V_0^2 = 40{,}5\,\mu\mathrm{J}$ e $E(44\,\mathrm{ms}) = \frac{1}{2} C v_C^2 = 0{,}742\,\mu\mathrm{J}$.`;
const REPAIRED = String.raw`### Problema 2.

a) $\tau = RC = 22\,\mathrm{ms}$.

b) $v_C(44\,\mathrm{ms}) = 9 e^{-2}\,\mathrm{V} = 1{,}218\,\mathrm{V}$.

c) $E(0) = \frac{1}{2} C V_0^2 = 40{,}5\,\mu\mathrm{J}$ e $E(44\,\mathrm{ms}) = \frac{1}{2} C v_C^2 = 0{,}742\,\mu\mathrm{J}$.`;

test('changedWords: real line breaks for literal \\n sequences change no word', () => {
  assert.equal(changedWords(BEFORE, REPAIRED), null);
});

test('changedWords: a stray word at the end of a repaired solution is named', () => {
  assert.match(changedWords(BEFORE, `${REPAIRED} acu`)!, /adds "acu"/);
  assert.equal(changedWords('$\\bot$', ''), 'it removes all the text', 'text without words still may not be emptied');
  assert.equal(changedWords('', ''), null);
});

test('changedWords: markup, math delimiters, spacing and decimal commas are set aside', () => {
  assert.equal(changedWords('Il valore è **0,742** V e $x1$.', 'Il   valore è\n$0{,}742$ V\n\ne $x_1$.'), null);
  assert.equal(changedWords('Calcola $a+b$ e $c$', 'Calcola\n\n$$a+b$$\n\ne $c$'), null);
  assert.equal(changedWords(String.raw`Se $\nu = 2$ allora\ndurata`, 'Se $\\nu = 2$ allora\ndurata'), null, 'a literal \\n outside math is a break, \\nu inside math is a letter');
});

test('changedWords: a changed or missing number or word is reported', () => {
  assert.match(changedWords('Vale $3{,}386\\,\\mathrm{kHz}$.', 'Vale $21{,}28\\,\\mathrm{kHz}$.')!, /replaces/);
  assert.match(changedWords('Primo passo. Secondo passo.', 'Primo passo.')!, /removes "secondo passo"/);
  assert.match(changedWords('Uno due tre', 'Uno tre due')!, /./, 'a reordering is a change');
});

test('changedWords: a sign, a decimal separator or an exponent that changes is a change, however the value is typeset', () => {
  assert.match(changedWords('Vale $-2$ V.', 'Vale $2$ V.')!, /./, 'a dropped minus');
  assert.match(changedWords('Vale −2 V.', 'Vale 2 V.')!, /./, 'a dropped Unicode minus in prose');
  assert.match(changedWords('Vale $2$ V.', 'Vale $-2$ V.')!, /./, 'an added minus');
  assert.match(changedWords('Vale $+2$ V.', 'Vale $-2$ V.')!, /./, 'plus turned into minus');
  assert.match(changedWords('Vale 2,5 V.', 'Vale 25 V.')!, /./, 'a decimal comma dropped');
  assert.match(changedWords('Vale $2{,}5$ V.', 'Vale $25$ V.')!, /./, 'a decimal comma in braces dropped');
  assert.match(changedWords('Vale $10^{-3}$ V.', 'Vale $10^{3}$ V.')!, /./, 'an exponent loses its sign');
  assert.match(changedWords('Vale $10^3$ V.', 'Vale $10^2$ V.')!, /./, 'an exponent changes');
  assert.match(changedWords('Vale $10^3$ V.', 'Vale $103$ V.')!, /./, 'an exponent becomes a digit');
  assert.match(changedWords('Vale $x-2$.', 'Vale $x 2$.')!, /./, 'a binary minus dropped');
});

test('changedWords: re-typesetting the same value passes', () => {
  assert.equal(changedWords('Vale −2 V.', 'Vale $-2$ V.'), null);
  assert.equal(changedWords('Vale -2 V.', 'Vale $-2$ V.'), null);
  assert.equal(changedWords('Vale 3,386 kHz.', 'Vale $3{,}386\\,\\mathrm{kHz}$.'), null);
  assert.equal(changedWords('Vale 3.386 kHz.', 'Vale $3{,}386\\,\\mathrm{kHz}$.'), null);
  assert.equal(changedWords('Vale $10^{-3}$ A.', 'Vale $10^{−3}$ A.'), null);
  assert.equal(changedWords('Vale $x-2$.', 'Vale $x - 2$.'), null);
  assert.equal(changedWords('Dal 3-4 maggio.', 'Dal $3-4$ maggio.'), null);
  assert.equal(changedWords('- 2 resistori\n- 3 diodi', '- 2 resistori\n\n- 3 diodi'), null, 'a list marker is no sign');
});

test('changedWords: a function or operator command is a word, so swapping one is a change', () => {
  assert.match(changedWords('Vale $\\sin x$.', 'Vale $\\cos x$.')!, /replaces "sin" with "cos"/, 'sine becomes cosine');
  assert.match(changedWords('Vale $\\sin x$.', 'Vale $x$.')!, /removes "sin"/, 'the function is dropped');
  assert.match(changedWords('Vale $\\log x$.', 'Vale $\\ln x$.')!, /./);
  assert.match(changedWords('Vale $\\lim_{x\\to 0} f$.', 'Vale $\\sup_{x\\to 0} f$.')!, /./);
  assert.match(changedWords('Vale $\\max(a,b)$.', 'Vale $\\min(a,b)$.')!, /./);
  assert.match(changedWords('Vale $\\arcsin x$.', 'Vale $\\arccos x$.')!, /./);
  assert.match(changedWords('Vale $x \\foo y$.', 'Vale $x \\baz y$.')!, /./, 'an unknown command is kept as written');
  assert.match(changedWords('Vale $x \\not= y$.', 'Vale $x = y$.')!, /./, 'a negation is no decoration');
});

test('changedWords: the same function written as a word or as a command, and presentation commands, change nothing', () => {
  assert.equal(changedWords('Vale sin x e lim f.', 'Vale $\\sin x$ e $\\lim f$.'), null);
  assert.equal(changedWords('Vale $\\sin x$.', 'Vale\n\n$$\\sin x$$'), null);
  assert.equal(changedWords('Vale $f(x) = (a+b)/2$.', 'Vale $f(x) = \\left(\\frac{a+b}{2}\\right)$.'), null);
  assert.equal(changedWords('Il vettore v e la matrice A.', 'Il vettore $\\vec{v}$ e la matrice $\\mathbf{A}$.'), null);
  assert.equal(changedWords('Vale $\\displaystyle \\frac{a}{b}$ per $x$.', 'Vale $\\dfrac{a}{b}$\\quad per $x$.'), null);
  assert.equal(changedWords('Vale $x_1, x_2, ..., x_n$.', 'Vale $x_1, x_2, \\ldots, x_n$.'), null);
  assert.equal(changedWords('Vale $\\bigl( x \\bigr)$ e $\\text{ V}$.', 'Vale $( x )$ e $V$.'), null);
  assert.equal(changedWords('Il rango di A.', 'Il $\\operatorname{rango}$ di $A$.'), null);
});

test('changedWords: a Unicode symbol and its LaTeX command are the same token', () => {
  assert.equal(changedWords('La costante τ vale 2.', 'La costante $\\tau$ vale 2.'), null);
  assert.equal(changedWords('Con ω = 2π f e Δt piccolo.', 'Con $\\omega = 2\\pi f$ e $\\Delta t$ piccolo.'), null);
  assert.equal(changedWords('Vale 10 \u2126 e 5 \u00b5m.', 'Vale $10\\,\\Omega$ e $5\\,\\mu\\mathrm{m}$.'), null, 'the ohm and micro signs');
  assert.equal(changedWords('Vale 10 Ω e 5 μm.', 'Vale $10\\,\\Omega$ e $5\\,\\mu\\mathrm{m}$.'), null);
  assert.equal(changedWords('Se x ≤ 3 e y ≠ 0 allora x × y → ∞ e A ⊂ B.', 'Se $x \\le 3$ e $y \\neq 0$ allora $x \\times y \\to \\infty$ e $A \\subset B$.'), null);
  assert.equal(changedWords('In ℝ vale ±2.', 'In $\\mathbb{R}$ vale $\\pm 2$.'), null);
  assert.match(changedWords('Vale τ.', 'Vale $\\theta$.')!, /./, 'another letter is a change');
  assert.match(changedWords('Vale Δ.', 'Vale $\\delta$.')!, /./, 'a capital is another letter');
});

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

test('changedWords: every Greek letter and every symbol of the table is a symbol the lint rule flags', () => {
  const flagged = new RegExp(`^(?:${UNICODE_MATH.source})$`, 'u');
  for (const [, ch] of Object.entries(MATH_SYMBOLS)) assert.match(ch, flagged, `${ch} is not flagged by the unicode-math lint rule`);
  const symbols = new Set(Object.values(MATH_SYMBOLS));
  const greek = [...range(0x391, 0x3a9), ...range(0x3b1, 0x3c9)].filter((c) => c !== 0x3a2 && c !== 0x3c2); // not the unassigned slot and not the final sigma, which reads as σ
  for (const c of greek) {
    const ch = String.fromCharCode(c);
    assert.ok(symbols.has(ch), `${ch} (U+${c.toString(16)}) has no LaTeX command in MATH_SYMBOLS`);
  }
});

test('a heading that changes level is not a lost heading, and a renamed one still is', () => {
  const kept = applyGuardedChanges(['#### Calcolo\n\nTesto.'], [{ block: 0, text: '### Calcolo\n\nTesto corretto.' }], () => []);
  assert.deepEqual(kept.kept, [0]);
  const renamed = applyGuardedChanges(['#### Calcolo\n\nTesto.'], [{ block: 0, text: '### Altro\n\nTesto.' }], () => []);
  assert.match(renamed.reverted[0].reason, /heading/);
  assert.equal(lostStructure('#### Calcolo\n\nTesto.', '### Calcolo\n\nTesto.'), null);
});

test('the end-of-proof sign may be written as a LaTeX command, so the guard does not read it as a changed word', () => {
  assert.equal(changedWords('fine. ∎', 'fine. $\\square$'), null);
  for (const name of ['blacksquare', 'square', 'Box', 'qed', 'qedsymbol']) assert.equal(changedWords('fine. ∎', `fine. $\\${name}$`), null, name);
  assert.notEqual(changedWords('fine. ∎', 'fine. $\\triangle$'), null);
});

test('boxes: a fix keeps them; a change that turns one into plain text, leaves it open or deletes it is reverted', () => {
  const box = ':::theorem{title="di Rolle"}\nSia $f$ continua.\n:::';
  const r = applyGuardedChanges(['Prima.', box, 'Dopo.'], [
    { block: 1, text: '**Teorema** (di Rolle). Sia $f$ continua.' },
    { block: 0, text: ':::remark\nPrima corretta.' },
  ], lint);
  assert.deepEqual(r.blocks, ['Prima.', box, 'Dopo.']);
  assert.deepEqual(r.reverted.map((x) => x.reason), ['it turns a box into plain text', 'it leaves a ::: fence open']);
  assert.deepEqual(applyGuardedChanges(['Prima.', box], [{ block: 1, text: '' }], lint).reverted.length, 1);
  const fixed = applyGuardedChanges(['Prima.', box], [{ block: 1, text: ':::theorem{title="di Rolle"}\nSia $f$ continua e derivabile.\n:::' }, { block: 0, text: ':::definition\nPrima.\n:::' }], lint);
  assert.deepEqual(fixed.kept, [0, 1]);
  assert.equal(lostStructure(`Prima.\n\n${box}`, 'Prima.\n\n**Teorema** (di Rolle). Sia $f$ continua.'), 'it drops a :::theorem block');
  assert.equal(lostStructure(`Prima.\n\n${box}`, `Prima.\n\n${box}\n\n:::proof\nOvvio.\n:::`), null);
  assert.match(guardRules(), /stays a box/);
});

test('a rewrite that starts with a copy of the label line above it loses the copy', () => {
  const blocks = ['**Metodo.**', '1. Primo.\n2. Secondo.'];
  const r = applyGuardedChanges(blocks, [{ block: 1, text: '**Metodo.**\n\n1. Primo, corretto.\n2. Secondo.' }], () => []);
  assert.deepEqual(r.blocks, ['**Metodo.**', '1. Primo, corretto.\n2. Secondo.']);
  // A block that already began with that line keeps it.
  const same = applyGuardedChanges(['**A.**', '**A.**\nTesto.'], [{ block: 1, text: '**A.**\nTesto nuovo.' }], () => []);
  assert.deepEqual(same.blocks, ['**A.**', '**A.**\nTesto nuovo.']);
  // A block whose first line only starts with the label still loses the copied label line.
  const inline = applyGuardedChanges(['**Metodo.**', '**Metodo.** Si usa $x$.'], [{ block: 1, text: '**Metodo.**\n\n**Metodo.** Si usa $y$.' }], () => []);
  assert.deepEqual(inline.blocks, ['**Metodo.**', '**Metodo.** Si usa $y$.']);
});

describe('the length budget', () => {
  test('budgetWords counts prose words only: no maths, ::: lines, formula references, markers or link targets', () => {
    const md = [
      '### Il caso $x = 0$',
      'La funzione $f(x) = x^2$ vale 2,5 in un punto, come in [Limiti](ref:section/abc-123) e {{formula:@limite-notevole}}. [[n1,n2]]',
      ':::definition{title="palla aperta di raggio r"}',
      "L'insieme dei punti",
      '$$B_r(x_0) = \\{x : |x - x_0| < r\\}$$',
      ':::',
      ':::image{src="assets/a.svg" alt="Una palla nel piano" caption="La palla aperta"}',
      ':::',
    ].join('\n');
    // Il caso | La funzione vale 2,5 in un punto come in Limiti e | L insieme dei punti
    assert.equal(budgetWords(md), 2 + 11 + 4);
  });

  test('overBudget fires only beyond 10% over the upper limit of the depth', () => {
    assert.equal(budgetLimit('deep'), 2200);
    assert.equal(budgetLimit('unknown'), 1500, 'an unknown depth counts as standard');
    assert.equal(overBudget(2420, 'deep'), false);
    assert.equal(overBudget(2421, 'deep'), true);
    assert.equal(overBudget(880, 'brief'), false);
    assert.equal(overBudget(881, 'brief'), true);
  });

  test('tighteningLoss allows cutting examples and prose, never a statement, formula, image or marker, and wants fewer words', () => {
    const theorem = ':::theorem{title="di Rolle"}\nSia $f$ continua su $[a, b]$ e derivabile in $(a, b)$ con $f(a) = f(b)$. [[n2]]\n\n$$f\'(c) = 0$$\n:::\n\n:::formula{key="rolle" label="Rolle"}\n$$f\'(c) = 0$$\n:::';
    const before = `Apertura con una domanda. [[n1]]\n\n${theorem}\n\n:::example\nPrimo esempio con molte parole inutili.\n:::\n\n:::example\nSecondo esempio. [[n3]]\n:::\n\n:::image{src="assets/r.svg" alt="Rolle"}\n:::`;
    const cut = before.replace(':::example\nPrimo esempio con molte parole inutili.\n:::\n\n', '');
    assert.equal(tighteningLoss(before, cut), null);
    assert.equal(tighteningLoss(before, cut.replace(' [[n2]]', '').replace('domanda. [[n1]]', 'domanda. [[n1,n2]]')), null, 'a marker may move, as long as it stays in the text');
    assert.equal(tighteningLoss(before, cut.replace(' [[n2]]', '').replace('domanda. [[n1]]', 'domanda. [[n1 n2]]')), null, 'a space separates marker ids as a comma does');
    assert.match(tighteningLoss(before, cut.replace('derivabile in', 'derivabile su'))!, /changes or drops the statement/);
    assert.match(tighteningLoss(before, cut.replace(' [[n2]]', '').replace(' [[n3]]', ''))!, /\[\[n2\]\]/);
    assert.match(tighteningLoss(before, cut.replace('key="rolle"', 'key="r"'))!, /drops the formula "rolle"/);
    assert.match(tighteningLoss(before, cut.replace(':::formula{key="rolle" label="Rolle"}\n$$f\'(c) = 0$$', ':::formula{key="rolle" label="Rolle"}\n$$f\'(c) = 1$$'))!, /changes or drops the formula "rolle"/, 'a changed formula body is refused');
    assert.match(tighteningLoss(before, cut.replace(':::image{src="assets/r.svg" alt="Rolle"}\n:::', ''))!, /drops the image/);
    assert.match(tighteningLoss(before, cut.replace('label="Rolle"}', 'label="Lagrange"}'))!, /changes or drops the formula "rolle"/, 'a changed formula label is refused');
    const proof = ':::proof\nPer Weierstrass $f$ ha massimo e minimo; uno dei due è interno e per Fermat vi si annulla la derivata.\n:::';
    const withProof = before.replace(':::formula{key="rolle"', `${proof}\n\n:::formula{key="rolle"`);
    const cutWithProof = withProof.replace(':::example\nPrimo esempio con molte parole inutili.\n:::\n\n', '');
    assert.equal(tighteningLoss(withProof, cutWithProof), null, 'a proof kept word for word passes');
    assert.match(tighteningLoss(withProof, cutWithProof.replace('uno dei due è interno e ', ''))!, /changes or drops the statement or proof "::: ?proof/, 'a proof with a step cut is refused');
    assert.match(tighteningLoss(withProof, cutWithProof.replace(`${proof}\n\n`, ''))!, /changes or drops the statement or proof/, 'a dropped proof is refused');
    const unclosed = 'Apertura. [[n1]]\n\n:::example\nUn esempio lungo con molte parole.\n:::\n\n:::formula{key="k" label="K"}\n$$a = b$$';
    assert.match(tighteningLoss(unclosed, 'Apertura. [[n1]]')!, /fence open/, 'a text with a box left open is never tightened, so its formula cannot be dropped');
    const unclosedTheorem = ':::theorem{title="T"}\nSia $f$ continua.\n\n:::example\nUn esempio lungo con molte parole.\n:::';
    assert.match(tighteningLoss(unclosedTheorem, ':::theorem{title="T"}\nSia $f$ derivabile.\n:::')!, /fence open/, 'nor a theorem the guard cannot read');
    const stray = 'Apertura. [[n1]]\n:::\n\n:::example\nUn esempio lungo con molte parole.\n:::\n\n:::formula{key="k" label="K"}\n$$a = b$$';
    assert.match(tighteningLoss(stray, 'Apertura. [[n1]]')!, /fence open/, 'a stray closing ::: does not hide an unclosed formula');
    assert.match(tighteningLoss(stray, stray.replace(':::example\nUn esempio lungo con molte parole.\n:::\n\n', '').replace('$$a = b$$', '$$a = c$$'))!, /fence open/, 'nor a change to its body');
    const noBrace = before.replace(':::formula{key="rolle" label="Rolle"}', ':::formula{key="rolle" label="Rolle"');
    assert.match(tighteningLoss(noBrace, noBrace.replace(':::example\nPrimo esempio con molte parole inutili.\n:::\n\n', '').replace(':::formula{key="rolle" label="Rolle"\n$$f\'(c) = 0$$', ':::formula{key="rolle" label="Rolle"\n$$f\'(c) = 1$$'))!, /changes or drops the formula "rolle"/, 'a formula opening without its closing brace is still compared');
    assert.match(tighteningLoss(before, `${before}\n\nUna frase in più.`)!, /is not shorter/);
  });
});
