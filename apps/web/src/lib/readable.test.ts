import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readable } from './readable.ts';

test('a quote reads with formula numbers, link texts and its maths as written', () => {
  // Release check of 0.7.1-alpha: Review and the Manuscript showed {{formula:@decibel}} and [text](ref:section/…) as source.
  const numbers = { decibel: '1.11' };
  assert.equal(
    readable('Il guadagno $G_{dB}$ segue {{formula:@decibel}}, come in [la sezione sul filtro](ref:section/s2) e [qui](https://example.org).', numbers),
    'Il guadagno $G_{dB}$ segue (1.11), come in la sezione sul filtro e qui.',
  );
  assert.equal(readable('Vedi {{formula:@altro}} e {{formula:2.3}}.', numbers), 'Vedi (formula) e (2.3).');
  assert.equal(readable('Vedi {{formula:@constructor}}.', numbers), 'Vedi (formula).');
  assert.equal(readable('Un link [{{formula:@decibel}}](ref:formula/1.11) e ![figura](assets/a.svg).', numbers), 'Un link (1.11) e .');
  // A link whose text holds maths reads as its text (CodeRabbit's review of #173).
  assert.equal(readable('Come in [Il guadagno $G$](ref:section/s2).'), 'Come in Il guadagno $G$.');
  // Maths and code keep their brackets.
  assert.equal(readable('In $[a](b)$ e `[x](y)` resta tutto.'), 'In $[a](b)$ e `[x](y)` resta tutto.');
});
