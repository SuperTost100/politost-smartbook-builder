import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeQuote } from './sentences.ts';

const SECTION = [
  "In questa sezione si studia la configurazione più semplice, l'**amplificatore invertente**, con un modello ideale del componente. Un op-amp è un *componente attivo* a più morsetti.",
  'Il guadagno vale $A_v = -\\frac{R_2}{R_1}$ come in {{formula:@guadagno}}, e si legge nella [sezione sul guadagno](ref:section/s2). Il segnale è _invertito_.',
  ':::definition{title="amplificatore ideale"}\nUn amplificatore è **ideale** se la sua impedenza d\'ingresso è infinita.\n:::',
];

test('a quote as written in the source is kept, and a fragment of one sentence becomes that sentence', () => {
  const whole = "In questa sezione si studia la configurazione più semplice, l'**amplificatore invertente**, con un modello ideale del componente.";
  assert.deepEqual(placeQuote(SECTION, whole), { ok: true, quote: whole });
  assert.deepEqual(placeQuote(SECTION, 'Il segnale è _invertito_.'), { ok: true, quote: 'Il segnale è _invertito_.' });
  assert.deepEqual(placeQuote(SECTION, '*componente attivo*'), { ok: true, quote: 'Un op-amp è un *componente attivo* a più morsetti.' });
  // A quote over two sentences of one block stays as it was pasted.
  const two = 'del componente. Un op-amp';
  assert.deepEqual(placeQuote(SECTION, two), { ok: true, quote: two });
});

test('a sentence copied from the page without its emphasis markers is stored as the source sentence', () => {
  assert.deepEqual(
    placeQuote(SECTION, "In questa sezione si studia la configurazione più semplice, l'amplificatore invertente, con un modello ideale del componente."),
    { ok: true, quote: "In questa sezione si studia la configurazione più semplice, l'**amplificatore invertente**, con un modello ideale del componente." },
  );
  assert.deepEqual(placeQuote(SECTION, 'Il segnale è invertito.'), { ok: true, quote: 'Il segnale è _invertito_.' });
  assert.deepEqual(placeQuote(SECTION, 'componente attivo a più'), { ok: true, quote: 'Un op-amp è un *componente attivo* a più morsetti.' });
  assert.deepEqual(placeQuote(SECTION, "Un amplificatore è ideale se la sua impedenza d'ingresso è infinita."), { ok: true, quote: "Un amplificatore è **ideale** se la sua impedenza d'ingresso è infinita." });
});

test('a sentence copied from the page with its formula, its formula reference and its link as shown is stored as the source sentence', () => {
  const source = 'Il guadagno vale $A_v = -\\frac{R_2}{R_1}$ come in {{formula:@guadagno}}, e si legge nella [sezione sul guadagno](ref:section/s2).';
  // What Chromium copies from KaTeX: the MathML text (maths italic letters) and then the HTML text.
  assert.deepEqual(placeQuote(SECTION, 'Il guadagno vale 𝐴𝑣=−𝑅2𝑅1Av​=−R1​R2​​ come in (1.3), e si legge nella sezione sul guadagno.'), { ok: true, quote: source });
  // The TeX, as the editor shows it, matches too, and so does a fragment that ends in the formula.
  assert.deepEqual(placeQuote(SECTION, 'Il guadagno vale A_v = -\\frac{R_2}{R_1} come in (1.3)'), { ok: true, quote: source });
  assert.deepEqual(placeQuote(SECTION, 'guadagno vale 𝐴𝑣'), { ok: true, quote: source });
});

test('a quote that is not in the section, or that matches two places, is refused', () => {
  assert.deepEqual(placeQuote(SECTION, 'Il guadagno è nullo.'), { ok: false, reason: 'not-found' });
  assert.deepEqual(placeQuote(SECTION, '   '), { ok: false, reason: 'not-found' });
  // "amplificatore" with markers that the source does not have there is matched loosely, and it lies in three sentences.
  assert.deepEqual(placeQuote(SECTION, '*amplificatore*'), { ok: false, reason: 'ambiguous' });
  // Part of a formula as the page copies it gives the sentence the formula is in.
  assert.deepEqual(placeQuote(SECTION, 'Av = R1'), { ok: true, quote: SECTION[1].slice(0, SECTION[1].indexOf(' Il segnale')) });
  // Text across two blocks is not one place.
  assert.deepEqual(placeQuote(SECTION, 'a più morsetti. Il guadagno vale'), { ok: false, reason: 'not-found' });
});
