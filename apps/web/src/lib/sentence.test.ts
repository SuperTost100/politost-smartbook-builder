import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sentenceForSelection, sourceSentences } from './sentence.ts';

/**
 * A selection on screen: `shown` is the block's text as the DOM gives it (each KaTeX formula as its TeX annotation, a box
 * label and formula numbers included), and `picked` the part selected, found at its first occurrence.
 */
function pick(source: string, shown: string, picked: string) {
  const start = shown.indexOf(picked);
  assert.ok(start >= 0, `"${picked}" is not in the screen text`);
  const result = sentenceForSelection(source, shown, start, start + picked.length);
  // Whatever is picked must pass the service's check: the quote lies inside the block once whitespace is collapsed.
  const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
  if (result.ok) assert.ok(flat(source).includes(flat(result.quote)), `the quote is not in the source: ${result.quote}`);
  return result;
}

const MATHS = 'Sia $f(x) = x^2$ una funzione definita su $\\mathbb{R}$. La derivata vale $f\'(x) = 2x$ in ogni punto,\nquindi $f$ cresce per $x > 0$. Per $x = 1.5$ vale $f(1.5) = 2.25$, ecc. e così via.';
const MATHS_SHOWN = "Sia f(x) = x^2 una funzione definita su \\mathbb{R}. La derivata vale f'(x) = 2x in ogni punto, quindi f cresce per x > 0. Per x = 1.5 vale f(1.5) = 2.25, ecc. e così via.";

test('a paragraph with inline maths splits at full stops outside the formulas, not at decimals or before lowercase', () => {
  assert.deepEqual(sourceSentences(MATHS).map((s) => s.text), [
    'Sia $f(x) = x^2$ una funzione definita su $\\mathbb{R}$.',
    "La derivata vale $f'(x) = 2x$ in ogni punto,\nquindi $f$ cresce per $x > 0$.",
    'Per $x = 1.5$ vale $f(1.5) = 2.25$, ecc. e così via.',
  ]);
});

test('words of a sentence with inline maths give that sentence', () => {
  assert.deepEqual(pick(MATHS, MATHS_SHOWN, 'in ogni punto'), { ok: true, quote: "La derivata vale $f'(x) = 2x$ in ogni punto,\nquindi $f$ cresce per $x > 0$.", several: false });
  assert.deepEqual(pick(MATHS, MATHS_SHOWN, 'vale f(1.5)'), { ok: true, quote: 'Per $x = 1.5$ vale $f(1.5) = 2.25$, ecc. e così via.', several: false });
});

test('a selection of a formula alone gives the sentence the formula is in', () => {
  assert.deepEqual(pick(MATHS, MATHS_SHOWN, "f'(x) = 2x"), { ok: true, quote: "La derivata vale $f'(x) = 2x$ in ogni punto,\nquindi $f$ cresce per $x > 0$.", several: false });
  assert.deepEqual(pick(MATHS, MATHS_SHOWN, '\\mathbb{R}'), { ok: true, quote: 'Sia $f(x) = x^2$ una funzione definita su $\\mathbb{R}$.', several: false });
});

test('a selection over two sentences gives the first and says it runs past it', () => {
  assert.deepEqual(pick(MATHS, MATHS_SHOWN, 'su \\mathbb{R}. La derivata'), { ok: true, quote: 'Sia $f(x) = x^2$ una funzione definita su $\\mathbb{R}$.', several: true });
});

const BOX = ':::theorem{title="di Weierstrass"}\nSia $K \\subset \\mathbb{R}^n$ chiuso e limitato e sia $f$ continua su $K$. Allora $f$ ha massimo e minimo su $K$, come in ({{formula:@palla}}).\n\n:::formula{key="palla" label="Palla aperta"}\n$$B_r(x_0) = \\{x : \\|x - x_0\\| < r\\}$$\n:::\n:::';
// The reader draws the label "Teorema 1.1", the title in parentheses, the formula reference as its number and the
// numbered formula with its number.
const BOX_SHOWN = 'Teorema 1.1 (di Weierstrass)Sia K \\subset \\mathbb{R}^n chiuso e limitato e sia f continua su K. Allora f ha massimo e minimo su K, come in (1.1).B_r(x_0) = \\{x : \\|x - x_0\\| < r\\}(1.1)';

test('a box gives its title and the sentences of its body, not the fences or the formula block', () => {
  assert.deepEqual(sourceSentences(BOX).map((s) => s.text), [
    'di Weierstrass',
    'Sia $K \\subset \\mathbb{R}^n$ chiuso e limitato e sia $f$ continua su $K$.',
    'Allora $f$ ha massimo e minimo su $K$, come in ({{formula:@palla}}).',
  ]);
});

test('in a box, words of the body give their sentence, past a formula reference', () => {
  assert.deepEqual(pick(BOX, BOX_SHOWN, 'massimo e minimo'), { ok: true, quote: 'Allora $f$ ha massimo e minimo su $K$, come in ({{formula:@palla}}).', several: false });
  assert.deepEqual(pick(BOX, BOX_SHOWN, 'come in (1.1)'), { ok: true, quote: 'Allora $f$ ha massimo e minimo su $K$, come in ({{formula:@palla}}).', several: false });
  assert.deepEqual(pick(BOX, BOX_SHOWN, 'chiuso e limitato'), { ok: true, quote: 'Sia $K \\subset \\mathbb{R}^n$ chiuso e limitato e sia $f$ continua su $K$.', several: false });
});

test('in a box, the label is skipped and the title is a sentence of its own', () => {
  assert.deepEqual(pick(BOX, BOX_SHOWN, 'Teorema 1.1 (di Weierstrass'), { ok: true, quote: 'di Weierstrass', several: false });
  assert.deepEqual(pick(BOX, BOX_SHOWN, 'Teorema 1.1'), { ok: false, reason: 'no-match' });
});

test('a numbered formula inside a box has no sentence', () => {
  assert.deepEqual(pick(BOX, BOX_SHOWN, '\\|x - x_0\\| < r'), { ok: false, reason: 'no-match' });
});

const LIST = 'Le proprietà:\n\n1. il primo punto è $a$.\n2. Il secondo punto è $b$; vale anche per $c$. Lo stesso vale per $d$\n   e continua sulla riga dopo.\n- **Terzo** punto, con [un link](ref:section/6.2).';
const LIST_SHOWN = 'Le proprietà:il primo punto è a.Il secondo punto è b; vale anche per c. Lo stesso vale per d e continua sulla riga dopo.Terzo punto, con un link.';

test('a list item is a run of its own, without its marker, and a sentence never crosses into the next item', () => {
  assert.deepEqual(sourceSentences(LIST).map((s) => s.text), [
    'Le proprietà:',
    'il primo punto è $a$.',
    'Il secondo punto è $b$; vale anche per $c$.',
    'Lo stesso vale per $d$\n   e continua sulla riga dopo.',
    '**Terzo** punto, con [un link](ref:section/6.2).',
  ]);
});

test('words of a list item give their sentence', () => {
  assert.deepEqual(pick(LIST, LIST_SHOWN, 'primo punto'), { ok: true, quote: 'il primo punto è $a$.', several: false });
  assert.deepEqual(pick(LIST, LIST_SHOWN, 'vale anche per'), { ok: true, quote: 'Il secondo punto è $b$; vale anche per $c$.', several: false });
  assert.deepEqual(pick(LIST, LIST_SHOWN, 'con un link'), { ok: true, quote: '**Terzo** punto, con [un link](ref:section/6.2).', several: false });
  assert.deepEqual(pick(LIST, LIST_SHOWN, 'primo punto è a.Il secondo'), { ok: true, quote: 'il primo punto è $a$.', several: true });
});

test('a sentence that repeats elsewhere in the block is placed by where the selection is', () => {
  const source = 'Il limite esiste. Si calcola il limite. Il limite esiste.';
  const shown = 'Il limite esiste. Si calcola il limite. Il limite esiste.';
  const start = shown.lastIndexOf('limite esiste');
  const r = sentenceForSelection(source, shown, start, start + 'limite esiste'.length);
  assert.deepEqual(r, { ok: true, quote: 'Il limite esiste.', several: false });
});

test('a formula block or a figure has no sentence', () => {
  assert.deepEqual(sentenceForSelection(':::formula{key="a" label="A"}\n$$x = 1$$\n:::', 'x = 1(1.1)', 0, 5), { ok: false, reason: 'empty' });
  assert.deepEqual(sentenceForSelection('$$\nx = 1\n$$', 'x = 1', 0, 5), { ok: false, reason: 'empty' });
  assert.deepEqual(sentenceForSelection(':::image{src="assets/a.svg" alt="Grafico" caption="Figura 1.1 — Grafico"}\n:::', 'Figura 1.1 — Grafico', 0, 10), { ok: false, reason: 'empty' });
});

test('a heading is one sentence without its hashes', () => {
  assert.deepEqual(sourceSentences('### Il teorema di Rolle').map((s) => s.text), ['Il teorema di Rolle']);
});

test('a short box: words of a body shorter than the probes still give their sentence', () => {
  const box = ':::theorem{title="A"}\nÈ vero.\n:::';
  const shown = 'Teorema 1.1 (A)È vero.';
  assert.deepEqual(pick(box, shown, 'vero'), { ok: true, quote: 'È vero.', several: false });
  assert.deepEqual(pick(box, shown, 'Teorema 1.1'), { ok: false, reason: 'no-match' });
});
