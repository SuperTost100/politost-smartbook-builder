import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fenceProblem, figureNumber, imageFiles, imageFilename, joinBlocks, proseLines, splitBlocks, boxOpening, hasBox, hasExampleSolution, lineRoles } from './blocks.ts';

const NESTED = `Testo introduttivo.

:::exercise{id="E1.1" chapter="1" difficulty="facile"}
## Domanda
Quanto vale $x$?

:::hint
Usa la formula.

:::solution
Annidato: la soluzione dentro il suggerimento.
:::
:::
:::

Dopo l'esercizio.`;

test('splitBlocks keeps nested exercise fences whole', () => {
  const blocks = splitBlocks(NESTED);
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].kind, 'paragraph');
  assert.equal(blocks[1].kind, 'other');
  assert.ok(blocks[1].text.startsWith(':::exercise'));
  assert.ok(blocks[1].text.trimEnd().endsWith(':::'));
  assert.ok(blocks[1].text.includes('\n\n:::hint'), 'blank lines inside the fence stay inside one block');
  assert.equal(blocks[2].text, "Dopo l'esercizio.");
});

test('splitBlocks classifies kinds', () => {
  const md = `### Titolo

Un paragrafo.

- uno
- due

$$
x = 1

+ y
$$

:::formula{key="a" label="A"}
$$a=b$$
:::

:::image{src="assets/a.png" alt="A"}
:::`;
  const kinds = splitBlocks(md).map((b) => b.kind);
  assert.deepEqual(kinds, ['heading', 'paragraph', 'list', 'math', 'formula', 'image']);
});

test('display math with blank lines stays one block', () => {
  const blocks = splitBlocks('Prima.\n\n$$\na\n\nb\n$$\n\nDopo.');
  assert.equal(blocks.length, 3);
  assert.equal(blocks[1].text, '$$\na\n\nb\n$$');
});

test('joinBlocks(splitBlocks(md)) normalizes only blank lines and line endings', () => {
  const messy = `Uno.\r\n\r\n\r\n\r\nDue.\n\n\n${NESTED}\n\n\n`;
  const round = joinBlocks(splitBlocks(messy));
  assert.equal(round, `Uno.\n\nDue.\n\n${NESTED}`);
  // idempotent
  assert.equal(joinBlocks(splitBlocks(round)), round);
});

test('empty input gives no blocks', () => {
  assert.deepEqual(splitBlocks(''), []);
  assert.equal(joinBlocks([]), '');
});

test('an unclosed $$ does not swallow the blocks after it', () => {
  const blocks = splitBlocks('Uno.\n\nDue $$ x^2\n\nTre.\n\nQuattro.');
  assert.deepEqual(blocks.map((b) => b.text), ['Uno.', 'Due $$ x^2', 'Tre.', 'Quattro.']);
  const lone = splitBlocks('Uno.\n\n$$\nx^2\n\nTre.\n\nQuattro.');
  assert.equal(lone.length, 4);
  assert.equal(splitBlocks('Uno.\n\n$$\nx^2\n\ny\n$$\n\nDue.').length, 3, 'a paired $$ keeps its blank line');
});

test('imageFilename reads the source of an image block whose alt text or caption holds a brace', () => {
  assert.equal(imageFilename(':::image{src="assets/x.png" alt="A"}\n:::'), 'x.png');
  assert.equal(imageFilename(':::image{alt="a } b" src="assets/x.png"}\n:::'), 'x.png');
  assert.equal(imageFilename(':::image{alt="Radius $r_{1}$" caption="Fig." src="assets/y-r1a2b3.svg"}\n:::'), 'y-r1a2b3.svg');
  assert.equal(imageFilename(':::image{alt="a } b"}\n:::'), null, 'a brace in a value is not a source');
  assert.equal(imageFilename(':::image{alt="src=\\"assets/x.png\\""}'), null);
  assert.equal(imageFilename('Some text with src="assets/x.png".'), null, 'only an image block has one');
});

test('figureNumber reads the number the compiler put in front of a caption, also after an alt text with a brace', () => {
  assert.equal(figureNumber(':::image{src="assets/x.png" alt="A" caption="Fig. 4.3 — Un cerchio"}'), '4.3');
  assert.equal(figureNumber(':::image{alt="f(x) = a_{1}" src="assets/x.png" caption="Figura 2: Un cerchio"}'), '2');
  assert.equal(figureNumber(':::image{src="assets/x.png" alt="A" caption="Un cerchio"}'), null);
  assert.equal(figureNumber(null), null);
});

test('proseLines: a fence is closed by the same character, at least as long, with nothing after it', () => {
  const flags = (md: string) => proseLines(md.split('\n'));
  // a shorter fence, another character, or a fence with text after it is code
  assert.deepEqual(flags('~~~~\n~~~\n# x\n~~~~\nfine'), [false, false, false, false, true]);
  assert.deepEqual(flags('````\n```\n# x\n````\nfine'), [false, false, false, false, true]);
  assert.deepEqual(flags('```\n~~~\n# x\n```\nfine'), [false, false, false, false, true]);
  assert.deepEqual(flags('```\n```js\n# x\n```\nfine'), [false, false, false, false, true]);
  // a longer fence closes, and so does one with trailing spaces
  assert.deepEqual(flags('~~~\n# x\n~~~~~  \nfine'), [false, false, false, true]);
  assert.deepEqual(flags('```\n# x\n```\nfine'), [false, false, false, true]);
});

test('a box is one block of kind box, with its body, a formula and a figure inside; its proof is the next block', () => {
  const md = 'Testo.\n\n:::theorem{title="T"}\nEnunciato.\n\n:::formula{key="k" label="L"}\n$$x$$\n:::\n\n:::image{src="assets/a.svg" alt="A"}\n:::\n\nAncora.\n:::\n\n:::proof\nDim.\n:::\n\n:::exercise{id="E"}\nX\n:::';
  const blocks = splitBlocks(md);
  assert.deepEqual(blocks.map((b) => b.kind), ['paragraph', 'box', 'box', 'other']);
  assert.ok(blocks[1].text.endsWith('Ancora.\n:::'));
  assert.equal(joinBlocks(blocks), md);
});

test('lineRoles: a box body is prose, its fences are box-open and box-close, and code and other blocks inside stay apart', () => {
  const lines = ':::definition{title="a"}\nTesto.\n```\n:::\n```\n:::formula{key="k" label="L"}\n$$x$$\n:::\n:::\n:::remark\n:::hint\nH\n:::\nR\n:::\n:::\nfuori'.split('\n');
  assert.deepEqual(lineRoles(lines), ['box-open', 'prose', 'code', 'code', 'code', 'block', 'block', 'block', 'box-close', 'box-open', 'block', 'block', 'block', 'prose', 'box-close', 'block', 'prose']);
  assert.deepEqual(boxOpening(':::theorem{kind="lemma" title="di $x$ {a}" kind="x"}'), { name: 'theorem', attrs: [['kind', 'lemma'], ['title', 'di $x$ {a}']], valid: true });
  assert.equal(boxOpening(':::theorem{title=a}')?.valid, false);
  assert.equal(boxOpening(':::theorem{id="1"} Sia'), null);
  assert.equal(boxOpening(' :::proof'), null);
  assert.equal(hasBox('```\n:::proof\n```'), false);
  assert.equal(hasBox('Testo\n:::proof\nX\n:::'), true);
});

test('lineRoles: the :::solution of an example has fences of its own and a prose body, with its formula blocks apart', () => {
  const md = ':::example\nSi calcoli $x$.\n\n:::solution\nSi ha\n:::formula{key="x" label="X"}\n$$x = 1$$\n:::\n:::\n:::\nDopo.';
  assert.deepEqual(lineRoles(md.split('\n')), ['box-open', 'prose', 'prose', 'solution-open', 'prose', 'block', 'block', 'block', 'solution-close', 'box-close', 'prose']);
  assert.equal(hasExampleSolution(md), true);
  // The example and its solution stay one block.
  assert.deepEqual(splitBlocks(md).map((b) => b.kind), ['box', 'paragraph']);
  // Only an example has one: in another box, with attributes, or outside a box, :::solution stays a block as before.
  assert.deepEqual(lineRoles(':::remark\nX.\n:::solution\nY.\n:::\n:::'.split('\n')), ['box-open', 'prose', 'block', 'block', 'block', 'box-close']);
  assert.deepEqual(lineRoles(':::example\nX.\n:::solution{title="a"}\nY.\n:::\n:::'.split('\n')), ['box-open', 'prose', 'block', 'block', 'block', 'box-close']);
  assert.equal(hasExampleSolution(':::solution\nY.\n:::'), false);
  assert.equal(hasExampleSolution(':::example\nX.\n:::'), false);
  // An example after a box that is not one gets its solution too, and code inside the solution stays code.
  assert.deepEqual(lineRoles(':::remark\nA.\n:::\n:::example\nB.\n:::solution\n```\n:::\n```\n:::\n:::'.split('\n')),
    ['box-open', 'prose', 'box-close', 'box-open', 'prose', 'solution-open', 'code', 'code', 'code', 'solution-close', 'box-close']);
});

test('fenceProblem: a block left open and a closing line with nothing to close, and nothing for text that pairs up', () => {
  assert.equal(fenceProblem('Solo testo.'), null);
  assert.equal(fenceProblem(':::example\nX.\n\n:::solution\nY.\n:::\n:::'), null);
  assert.equal(fenceProblem(':::image{src="assets/a.png" alt="a" caption="c"}\n:::'), null);
  assert.equal(fenceProblem('```\n:::definition\n```'), null, 'inside code');
  // Release check of 0.8.0-alpha: the last ::: lost while a box was edited, saved on the pause without a word.
  assert.deepEqual(fenceProblem(':::definition\nX.\n:'), { kind: 'open' });
  assert.deepEqual(fenceProblem(':::example\nX.\n\n:::solution\nY.\n:::'), { kind: 'open' });
  assert.deepEqual(fenceProblem(':::formula{id="a" label="b"}\n$$x$$'), { kind: 'open' });
  assert.deepEqual(fenceProblem('X.\n\n:::'), { kind: 'stray', line: 3 });
  assert.deepEqual(fenceProblem(':::definition\nX.\n```'), { kind: 'open' }, 'a code block left open inside a box');
  assert.equal(fenceProblem('X.\n\n```\n:::definition'), null, 'only the code is open');
});

test('an image block is read as the compiler reads it: data-src is not src, and a repeated attribute keeps its last value', () => {
  const block = ':::image{data-src="assets/old.svg" src="assets/new.svg" data-caption="Fig. 1.1: a" caption="Fig. 2.2: b"}\n:::';
  assert.equal(imageFilename(block), 'new.svg');
  assert.deepEqual(imageFiles(`${block}\ntesto\n:::image{src="assets/a.png" src="assets/b.png"}\n:::`), ['new.svg', 'b.png']);
  assert.equal(imageFilename(':::image{src="assets/new.svg" data-src="assets/old.svg"}\n:::'), 'new.svg');
  assert.equal(figureNumber(block), '2.2');
});
