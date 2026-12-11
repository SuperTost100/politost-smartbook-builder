import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countExamples, countWords, gulpease, longSentenceShare, sentenceShape, sentences } from './metrics.ts';

test('words: prose words plus one per formula', () => {
  // "Sia", "una", "funzione", "e", "un", "punto" = 6 words, plus $f$, $x_0$ and the display formula.
  assert.equal(countWords('Sia $f$ una funzione e $x_0$ un punto\n\n$$f(x) = x^2,$$'), 9);
  assert.equal(countWords("dell'acqua vale 3,5 g"), 5);
});

test('a display formula stays inside its sentence and its full stop ends it', () => {
  const text = 'La retta secante ha equazione\n\n$$y = f(x_0) + m(x - x_0),$$\n\ndove $m$ è il coefficiente angolare. Poi si passa al limite\n\n$$\\lim_{h\\to 0} q(h).$$\n\nOra un altro periodo.';
  const s = sentences(text);
  assert.equal(s.length, 3);
  assert.deepEqual(s[0], { words: 10, letters: 'Larettasecantehaequazionedoveèilcoefficienteangolare'.length, formulas: 2 });
  assert.equal(s[1].formulas, 1);
});

test('labels, headings, figures and list items', () => {
  const text = '### Titolo senza punto\n\n**Teorema** (di Lagrange). Sia $f$ continua.\n\n[Figura: un grafico]\n\n- primo punto\n- secondo punto\n\n**Derivata della funzione costante.** Vale zero.';
  const s = sentences(text);
  assert.deepEqual(s.map((x) => x.words), [2, 2, 2, 2]);
});

test('Gulpease on a known passage', () => {
  // 2 sentences, 9 words, 39 letters: 89 + (600 - 390) / 9.
  const text = 'Il gatto dorme sul letto. Oggi piove molto forte.';
  const s = sentences(text);
  assert.equal(s.length, 2);
  const letters = s.reduce((n, x) => n + x.letters, 0);
  assert.equal(letters, 'Ilgattodormesulletto'.length + 'Oggipiovemoltoforte'.length);
  assert.equal(gulpease(text), 89 + (300 * 2 - 10 * letters) / 9);
  assert.equal(gulpease(''), null);
});

test('long sentences count formulas as words', () => {
  const long = `${Array.from({ length: 39 }, () => 'parola').join(' ')} $x$ $y$.`;
  assert.equal(longSentenceShare(`${long} Breve frase.`), 0.5);
});

test('worked examples', () => {
  assert.equal(countExamples('**Esempio.** Uno.\n\n**Esempio** (con titolo). Due.\n\n### Esempio 3\n\nTesto con esempio dentro.\n\nEsempio 4. Quattro.'), 4);
  assert.equal(countExamples('### Esempio 1\n\n```\nEsempio = 1\n```\n'), 1);
});

test('a sentence that ends inside emphasis ends there', () => {
  assert.equal(sentences('Prima frase. **Non dividere per zero!** Poi continua.').length, 3);
  assert.equal(sentences('***La somma è una funzione di $x$.*** La serie converge.').length, 2);
});

test('sentence shape: maths removed, split after a full stop, sentences under 3 words dropped', () => {
  // 13 words (the formula is not one), then 4, then "Ecco." (1 word, dropped). A heading runs into the next sentence.
  const text = 'Sia $f$ una funzione continua su un intervallo chiuso e limitato del piano reale. Allora esiste il massimo. Ecco.';
  assert.deepEqual(sentenceShape(text), { sentences: 2, words: 17, short: 1 });
  assert.deepEqual(sentenceShape('### Titolo\n\nLa derivata esiste.'), { sentences: 1, words: 5, short: 1 });
  assert.deepEqual(sentenceShape('$$x = 1$$'), { sentences: 0, words: 0, short: 0 });
});
