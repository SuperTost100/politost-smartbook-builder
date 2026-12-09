import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractSection, sectionTitles } from './current-arm.ts';

const CHAPTER = `---
chapter: 7
title: Calcolo differenziale
---

## p1 | Introduzione

Il calcolo differenziale fornisce gli strumenti.

## p2 | Derivata e retta tangente

La derivata misura la rapidità di variazione.

### Rapporto incrementale

Testo.

## p3 | Punti di non derivabilità

Altro.
`;

test('a section runs from its heading to the next section heading, matched by title', () => {
  assert.equal(extractSection(CHAPTER, 'derivata e retta tangente '), '## p2 | Derivata e retta tangente\n\nLa derivata misura la rapidità di variazione.\n\n### Rapporto incrementale\n\nTesto.\n');
  assert.equal(extractSection(CHAPTER, 'Punti di non derivabilità'), '## p3 | Punti di non derivabilità\n\nAltro.\n');
  assert.equal(extractSection(CHAPTER, 'Teorema di de l\'Hôpital'), null);
});

test('section titles in order', () => {
  assert.deepEqual(sectionTitles(CHAPTER), ['Introduzione', 'Derivata e retta tangente', 'Punti di non derivabilità']);
});
