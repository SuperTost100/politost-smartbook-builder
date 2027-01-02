import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formulasLost, garbledParts } from './garbled.ts';

// Short pieces written after what the text layers of real exam files hold, one per way a formula gets lost.
const LOST: [string, string][] = [
  ['exponent on the line', 'Sia f(x) = x2 + 1.'],
  ['exponent of a function', 'Studiare la funzione cos8 x.'],
  ['coefficient of a function', 'Calcolare e4x cos8 x.'],
  ['exponential on the line', 'La derivata vale xex.'],
  ['negative exponential', 'Sia f(x) = e−x.'],
  ['power of ten', 'La massa è 3 · 10−5.'],
  ['index of a sequence', 'La successione vale an ≤ bn per ogni n.'],
  ['fraction on two lines', 'Sia f(x) = 1\n2x + 3 la funzione.'],
  ['limit without its point', 'Calcolare lim\nx→0\nf(x).'],
  ['limit glued to its point', 'Calcolare limx→2 f(x).'],
  ['sum without bounds', 'La serie ∑\nconverge.'],
  ['root without its extent', 'Il valore √1 + x è positivo.'],
  ['private-use glyph', 'Sia \uF061 un numero reale.'],
  ['≠ for a minus', 'Sia f(x) = ≠x + 1.'],
  ['scanned infinity', 'Per x che tende a +oo la funzione cresce.'],
  ['brace of a system', 'Sia f definita da\n⎧\nx se x > 0'],
  ['derivative order', 'Trovare f (n)(0).'],
  ['class of a function', 'La funzione è di classe C(1).'],
  ['chemical formula', 'Bilanciare la reazione di H2SO4 con NaOH.'],
  ['equation editor letters', 'Sia 𝑓(𝑥) = 𝑥2.'],
  ['formula that was an image', 'Si consideri la funzione\n, definita su tutto il piano.'],
];
for (const [name, text] of LOST) test(`lost: ${name}`, () => assert.equal(formulasLost(text), true));

const CLEAN: [string, string][] = [
  ['LaTeX', 'Sia $f(x)=x^2+e^{-x}$ e\n$$\\lim_{x\\to0} \\frac{1}{2x}$$\ne si calcoli il limite.'],
  ['plain words', 'Enunciare e dimostrare il teorema di Rolle.'],
  ['numbered answers', 'Quale delle seguenti?\n1\nla prima\n2\nla seconda\n3\nla terza'],
  ['open interval', "L'intervallo ]5, 12[ è limitato."],
  ['modulus', 'Si ha |x| −|x| = 0.'],
  ['name of a part', '**d1.** Definire il limite.\nc2) Definire la derivata.'],
  ['Italian word between two formulas', '$$a=1$$\ne\n$$b=2$$'],
  ['a name with an f', 'La scala Fahrenheit e la scala Celsius.'],
  ['page number at the end', 'Definire il limite di una funzione.\n12'],
  ['a date', 'Appello del 14-4-2012, versione A.'],
  ['a figure', 'Vedi la figura. [figure: grafico di y = x2 con [0, 1] sulle ascisse]'],
  ['code', 'Eseguire `x2 = a1 + 3` e poi\n```\nfor i in x2:\n```'],
  ['units', 'Un blocco di 5 kg scende per 3 m in 2 s.'],
  ['nothing', '  \n'],
];
for (const [name, text] of CLEAN) test(`clean: ${name}`, () => assert.equal(formulasLost(text), false));

test('names the parts that are garbled', () => {
  assert.deepEqual(garbledParts({ statement: 'Sia $x^2$.', hint: 'Usare x2.', solution: 'Vale e−x.' }), ['hint', 'solution']);
});
