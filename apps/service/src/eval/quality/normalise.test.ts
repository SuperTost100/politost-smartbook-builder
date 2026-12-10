import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalise, stripFigureNumber } from './normalise.ts';

// Snippets from the published Analisi 1 (chapter 7) and Chimica di base (chapter 5), and from a human course text.

test('a published section: heading, formula block, figure, box labels, references and links', () => {
  const src = `## p2 | Derivata e retta tangente

Per ottenere la retta tangente si fa tendere $\\overline{x}$ a $x_0$.

:::image{src="assets/4b1d9574-secante-a-tangente.svg" alt="Retta secante" caption="Fig. 7.1 — Al tendere di x_bar a x0, la secante ruota fino a diventare la tangente"}
:::

:::formula{id="7.1" label="Derivata di una funzione in un punto"}
$$f'(x_0) = \\lim_{\\overline{x}\\to x_0} \\frac{f(\\overline{x}) - f(x_0)}{\\overline{x} - x_0}$$
:::

:::theorem{id="7.1" title="derivabilità implica continuità"}
Sia $f: I \\to \\mathbb{R}$ e $x_0 \\in I$. Se $f$ è derivabile in $x_0$, allora $f$ è continua in $x_0$.
:::

:::proof
Dalla prima formula dell'incremento finito {{formula:7.3}} si ha la definizione data in [continuità tramite il limite](ref:chapter/5#p2). $\\square$
:::

:::mistake{id="7.1"}
Il teorema precedente non si inverte.
:::
`;
  assert.equal(normalise(src), `Per ottenere la retta tangente si fa tendere $\\overline{x}$ a $x_0$.

[Figura: Al tendere di x_bar a x0, la secante ruota fino a diventare la tangente]

$$f'(x_0) = \\lim_{\\overline{x}\\to x_0} \\frac{f(\\overline{x}) - f(x_0)}{\\overline{x} - x_0}$$

**Teorema** (derivabilità implica continuità). Sia $f: I \\to \\mathbb{R}$ e $x_0 \\in I$. Se $f$ è derivabile in $x_0$, allora $f$ è continua in $x_0$.

**Dimostrazione.** Dalla prima formula dell'incremento finito (formula) si ha la definizione data in continuità tramite il limite. $\\square$

**Errore tipico.** Il teorema precedente non si inverte.
`);
});

test('a definition whose body starts with prose and holds a formula block; theorem kinds; remark and example', () => {
  const src = `:::definition{id="5.1" title="reazione di sintesi"}
Una reazione di sintesi è una reazione in cui più reagenti formano un solo prodotto. La forma generale è

:::formula{id="5.1" label="Forma generale di una reazione di sintesi"}
$$A + B \\to AB$$
:::

dove $A$ e $B$ possono essere elementi.
:::

:::theorem{id="8.2" kind="proposition"}
$$\\lim_{x\\to 0} \\frac{\\sin x}{x} = 1$$
:::

:::remark
Vale anche per $x \\to 0^-$. [[n3,n7]]
:::

:::example{id="7.2" title="tangente al seno"}
Sia $f(x) = \\sin x$.
::: [[n2]]
`;
  assert.equal(normalise(src), `**Definizione** (reazione di sintesi). Una reazione di sintesi è una reazione in cui più reagenti formano un solo prodotto. La forma generale è

$$A + B \\to AB$$

dove $A$ e $B$ possono essere elementi.

**Proposizione.**

$$\\lim_{x\\to 0} \\frac{\\sin x}{x} = 1$$

**Osservazione.** Vale anche per $x \\to 0^-$.

**Esempio** (tangente al seno). Sia $f(x) = \\sin x$.
`);
});

test('a human passage keeps its bold labels and loses numbers of statements, equations and headings', () => {
  const src = `### 10.1 Definizione di derivata

Ricordiamo la definizione di punto interno già data nella Sezione 8.2.

**Teorema 3.2** (Lagrange). Sia $f$ derivabile.

**Definizione.** Chiamiamo rapporto incrementale il quoziente
$$\\frac{f(x_0 + h) - f(x_0)}{h}. \\tag{10.1.1}$$
Se il limite (10.1.2) esiste, si veda l'Osservazione 10.1.3 e la Figura 2.

[Figura: il grafico di una funzione crescente]
`;
  assert.equal(normalise(src), `### Definizione di derivata

Ricordiamo la definizione di punto interno già data nella Sezione.

**Teorema** (Lagrange). Sia $f$ derivabile.

**Definizione.** Chiamiamo rapporto incrementale il quoziente
$$\\frac{f(x_0 + h) - f(x_0)}{h}.$$
Se il limite (formula) esiste, si veda l'Osservazione e la Figura.

[Figura: il grafico di una funzione crescente]
`);
});

test('maths is never rewritten, and a multi-line display block passes through', () => {
  const src = `Si ha $(1.5)$ e

$$\\begin{aligned}
(f+g)'(x) &= f'(x) + g'(x), \\\\
\\text{Teorema 3.1} &\\quad (2.1)
\\end{aligned}$$

fine.`;
  assert.equal(normalise(src), `${src}\n`);
});

test('figure numbers go from captions', () => {
  assert.equal(stripFigureNumber('Fig. 7.2 — La funzione |x|'), 'La funzione |x|');
  assert.equal(stripFigureNumber('Figura 3: schema'), 'schema');
  assert.equal(stripFigureNumber('Schema della pila'), 'Schema della pila');
});
