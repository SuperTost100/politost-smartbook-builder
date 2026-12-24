import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatForRules, formatModelText } from './format.ts';

/** The formatter's layout, which must give the same text again on its own output. */
const layout = (md: string) => {
  const out = formatModelText(md);
  assert.equal(formatModelText(out), out, 'a second run changes nothing');
  return out;
};

test('the text between two steps is indented under the first', () => {
  assert.equal(
    layout("1. Dati.\n2. Calcolo:\n\n$$\nx = 1\n$$\n\nl'errore è $y$.\n\n3. Verifica.\n\nFine."),
    "1. Dati.\n2. Calcolo:\n\n   $$x = 1$$\n\n   l'errore è $y$.\n\n3. Verifica.\n\nFine.",
  );
});

test('a step glued to the paragraph above it is a step again', () => {
  assert.equal(layout('3. Calcolo:\n\nIl risultato è coerente.\n4. Verifica.'), '3. Calcolo:\n\n   Il risultato è coerente.\n\n4. Verifica.');
});

test('a line that introduces the next steps stays out of the step before it', () => {
  const md = '6. idruri;\n7. sali binari.\n\nSono **composti ternari** (tre elementi):\n\n8. idrossidi;\n9. ossiacidi.';
  assert.equal(layout(md), md);
  // Glued to the step below, it would swallow the step.
  assert.equal(layout('1. Uno.\n\n**Poi:**\n2. Due.'), '1. Uno.\n\n**Poi:**\n\n2. Due.');
  // The text before that line still belongs to the step, and so does a line that introduces a formula or is in an inner list.
  assert.equal(layout('1. Uno, quindi\n\n$$a$$\n\ncon $b$ noto.\n\nPoi:\n\n2. Due.'), '1. Uno, quindi\n\n   $$a$$\n\n   con $b$ noto.\n\nPoi:\n\n2. Due.');
  assert.equal(layout('1. Uno.\n\nSi ha:\n\n$$a$$\n\n2. Due.'), '1. Uno.\n\n   Si ha:\n\n   $$a$$\n\n2. Due.');
  assert.equal(layout('1. Casi.\n\nSi considerino:\n- primo caso:\n\n2. Due.'), '1. Casi.\n\n   Si considerino:\n   - primo caso:\n\n2. Due.');
  assert.equal(layout('1. Uno.\n\nSpiegazione.\n   Nota:\n\n2. Due.'), '1. Uno.\n\n   Spiegazione.\n      Nota:\n\n2. Due.');
  assert.equal(layout('1. Casi:\n\n- primo\n\n  nota:\n\n2. Due.'), '1. Casi:\n\n   - primo\n\n     nota:\n\n2. Due.');
});

test('a list inside a step keeps its shape', () => {
  assert.equal(layout('1. Casi:\n\n- primo\n  - sotto\n- secondo\n\n2. Fine.'), '1. Casi:\n\n   - primo\n     - sotto\n   - secondo\n\n2. Fine.');
  assert.equal(layout('10. Prima\n\ntesto\n\n11. Dopo'), '10. Prima\n\n    testo\n\n11. Dopo');
});

test('text that is not between two steps of the same list stays at the margin', () => {
  for (const md of [
    '1. Uno.\n2. Due.\n\nTesto dopo.',
    '1. Uno.\n\nTesto.\n\n1. Altra lista.',
    '1. Uno.\n\nTesto.\n\n3. Salta un numero.',
    '1. Uno.\n\nTesto.\n\n2) Altro segno.',
    '1. Uno.\n\n### Titolo\n\nTesto.\n\n2. Due.',
    '1. Uno.\n\n:::formula{key="k" label="L"}\n$$x$$\n:::\n\nTesto.\n\n2. Due.',
    '1. Uno.\n\n| a | b |\n|---|---|\n\n2. Due.',
    '1. Uno.\n\n> Citazione\n\n2. Due.',
    '1. Uno.\n\n```\n2. codice\n```\n\n2. Due.',
    '1. Uno.\n\n$$\na\n2. b\n$$\n\nTesto.',
  ]) assert.equal(layout(md), md);
});

test('a formula that goes on the sentence of the last item is indented under it', () => {
  assert.equal(
    layout('4. Fine.\n5. Per ogni $c$,\n\n$$a = b,$$\n\ne viceversa.\n\nTesto dopo.'),
    '4. Fine.\n5. Per ogni $c$,\n\n   $$a = b,$$\n\n   e viceversa.\n\nTesto dopo.',
  );
  assert.equal(layout('- Se $x > 0$, quindi\n\n$$a$$\n\n- Se $x < 0$, quindi\n\n$$b.$$\n\nallora'), '- Se $x > 0$, quindi\n\n  $$a$$\n\n- Se $x < 0$, quindi\n\n  $$b.$$\n\nallora');
  assert.equal(layout('- A\n  - B vale\n\n$$\\left\\{ a \\right.$$\n\n$$b$$'), '- A\n  - B vale\n\n    $$\\left\\{ a \\right.$$\n\n    $$b$$');
  for (const md of [
    '1. Uno.\n2. Due.\n\n$$a$$\n\ncon $b$ noto.',
    '- Vale $x$ e\n\n### Titolo\n\n$$a$$',
    '- Uno\n- Due\n\ntesto dopo.',
    '- Scrivi "ciao."\n\n$$a$$',
    '- (Vale $x$.)\n\n$$a$$',
    '- _Vale $x$._\n\n$$a$$',
  ]) assert.equal(layout(md), md);
  assert.equal(layout('- Vale\n\n$$a$$\n\nb) Seconda parte.'), '- Vale\n\n  $$a$$\n\nb) Seconda parte.');
});

test('one run is enough when the formula and the text around it share a paragraph', () => {
  const done = '- Vale $x$:\n\n  $$a$$\n\n  segue testo.';
  for (const md of [
    '- Vale $x$:\n$$a$$\n\nsegue testo.',
    '- Vale $x$:\n\n$\\displaystyle a$\nsegue testo.',
    '- Vale $x$:\n\n$$a$$\nsegue testo.',
  ]) assert.equal(layout(md), done);
});

test('a formula alone on its line in a list becomes a block under its item', () => {
  assert.equal(layout('- Con $x$:\n$$e^x = 1$$\n- Poi'), '- Con $x$:\n\n  $$e^x = 1$$\n\n- Poi');
  assert.equal(layout('- Con $x$:\n  $$\n  a\n  + b\n  $$.\n  dove $y$ è noto\n- Poi'), '- Con $x$:\n\n  $$\n  a\n  + b.\n  $$\n\n  dove $y$ è noto\n- Poi');
  assert.equal(layout('1. Passo:\n$\\displaystyle a = 1$\n$\\displaystyle b = 2$,\ncon $c$ noto.\n2. Fine'), '1. Passo:\n\n   $$a = 1$$\n\n   $$b = 2,$$\n\n   con $c$ noto.\n2. Fine');
  assert.equal(layout('- A\n  - B con $x$:\n    $\\displaystyle y$\n- C'), '- A\n  - B con $x$:\n\n    $$y$$\n\n- C');
});

test('the marker of a "*" list is not an open emphasis', () => {
  assert.equal(layout('* Con $x$:\n$\\displaystyle a$\n* Poi'), '* Con $x$:\n\n  $$a$$\n\n* Poi');
});

test('an "_" that closes after a formula or stands inside a word is not an open emphasis', () => {
  for (const item of ['1. _Sia $x$_', '1. _$x$ vale_', '1. La quantità_totale vale:']) {
    assert.equal(layout(`${item}\n$\\displaystyle a$\n2. Fine`), `${item}\n\n   $$a$$\n\n2. Fine`);
  }
});

test('what is in an item stays in that item', () => {
  for (const md of [
    '- A\n\n  1. Primo\n\n- B\n\n  2. Secondo',
    '- A\n  - B:\n\n  $$y$$\n\n- Fine',
    '1. Passo:\n\n  testo\n\n$$\na\nb\n$$',
    '- ___Vale__ con $x$ e\n  $\\displaystyle a$\n  segue_',
    '- __Vale $x$ con\n  $\\displaystyle a$\n  segue__',
  ]) assert.equal(layout(md), md);
  assert.equal(layout('- Casi:\n\n  > Ipotesi.\n\n  $\\displaystyle a$\n\n- Fine.'), '- Casi:\n\n  > Ipotesi.\n\n  $$a$$\n\n- Fine.');
  assert.equal(layout('- Sia $x$:\n  $$a$$\n  e vale $$b$$.'), '- Sia $x$:\n\n  $$a$$\n\n  e vale $$b$$.');
  assert.equal(layout('1. A\n\n  1. B\n\n  Testo\n\n  2. C\n\n2. D'), '1. A\n\n   1. B\n\n      Testo\n\n   2. C\n\n2. D');
  assert.equal(layout('1. Primo.\n   $$a$$\n   e vale $$b$$.\n2. Secondo.'), '1. Primo.\n\n   $$a$$\n\n   e vale $$b$$.\n2. Secondo.');
  assert.equal(layout('1. Casi:\n\n- Con $x$:\n  $$a$$\n\n2. Fine.'), '1. Casi:\n\n   - Con $x$:\n\n     $$a$$\n\n2. Fine.');
  assert.equal(layout('### Calcolo\n- Vale $x$:\n\n  $\\displaystyle a$\n- Poi'), '### Calcolo\n- Vale $x$:\n\n  $$a$$\n\n- Poi');
  assert.equal(layout('1. A\n\n   1. B\n\n  - Nota\n\n   2. C\n\n2. D'), '1. A\n\n   1. B\n\n      - Nota\n\n   2. C\n\n2. D');
  assert.equal(layout('- A\n\n  ```\n  codice\n  ```\n\n  $\\displaystyle a$\n- B'), '- A\n\n  ```\n  codice\n  ```\n\n  $$a$$\n\n- B');
});

test('a text with a list form the layout does not read keeps its lists', () => {
  for (const md of [
    '-\tSia $x$:\n\t$\\displaystyle a$\n-\tPoi',
    '1.\n   $$x$$\n2. Poi',
    '- - Sia\n\n    $\\displaystyle a$\n- Poi',
    '- ```\n  $\\displaystyle a$\n  1. codice\n  ```\n- Poi',
  ]) assert.equal(layout(md), md);
});

test('a full stop after "\\\\right." ends the sentence', () => {
  assert.equal(layout('- Vale $x$:\n\n$$\\left\\{ a \\right.$$.\n\nsegue testo.'), '- Vale $x$:\n\n  $$\\left\\{ a \\right..$$\n\nsegue testo.');
});

test('the repair of a math note moves no text of a list', () => {
  const steps = '1. Primo.\n\nTesto.\n\n2. Secondo.\n\n';
  assert.equal(formatForRules(`${steps}$$\na\n\nb\n$$`, ['math-blank-line']), `${steps}$$\na\nb\n$$`);
  assert.equal(formatForRules('$\\displaystyle a$\n\n$$\nx\n\ny\n$$', ['math-blank-line']), '$\\displaystyle a$\n\n$$\nx\ny\n$$');
  assert.equal(formatForRules(`${steps}- Con $x$:\n  $$a$$`, ['math-mixed']), `${steps}- Con $x$:\n\n  $$a$$`);
});

test('a formula on several rows keeps its rows', () => {
  const rows = (pad: string) => ['$$', '\\begin{aligned}', '  a &= b\\\\', '  c &= d', '\\end{aligned}', '$$'].map((l) => pad + l).join('\n');
  assert.equal(layout(`3. Calcolo:\n\n${rows('')}\n\n4. Verifica.`), `3. Calcolo:\n\n${rows('   ')}\n\n4. Verifica.`);
  assert.equal(layout(`- A\n  - B con $x$:\n${rows('      ')}\n- C`), `- A\n  - B con $x$:\n\n${rows('    ')}\n\n- C`);
  assert.equal(layout('- Vale:\n  $$\n\tx\n\ty\n  $$'), '- Vale:\n\n  $$\n  \tx\n  \ty\n  $$');
  assert.equal(layout('- A\n  $$a\n  = b$$\n- C'), '- A\n\n  $$\n  a\n  = b\n  $$\n\n- C');
});

test('a line of display-style inline math outside a list becomes a block at the margin', () => {
  assert.equal(layout('Si ha $x$ e\n$\\displaystyle \\cos\\theta=\\frac{1}{2}.$\nQuindi $y$.'), 'Si ha $x$ e\n\n$$\\cos\\theta=\\frac{1}{2}.$$\n\nQuindi $y$.');
});

test('a formula in a sentence, a quote, a table or an open emphasis stays inline', () => {
  for (const md of [
    '- Vale $\\displaystyle a$ sempre\n- Poi',
    '> Sia\n> $\\displaystyle a$',
    '| $\\displaystyle a$ |\n|---|',
    '1. *Sia $x$ con\n$\\displaystyle a$\ne basta*\n2. Fine',
    '1. _Sia $x$ con\n$\\displaystyle a$\ne basta_\n2. Fine',
  ]) assert.equal(layout(md), md);
});
