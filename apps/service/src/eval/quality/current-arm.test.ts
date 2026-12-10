import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { extractSection, refreshCurrent, sectionTitles } from './current-arm.ts';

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

test('a refresh that fails halfway leaves the previous arm and its context as they were', () => {
  const root = mkdtempSync(join(tmpdir(), 'current-arm-'));
  try {
    const [books, q] = [join(root, 'books'), join(root, 'q')];
    mkdirSync(join(books, 'books/analisi-1/chapters'), { recursive: true });
    mkdirSync(q);
    const git = (...args: string[]) => execFileSync('git', ['-C', books, ...args], { encoding: 'utf8' });
    git('init', '-q');
    const commit = (chapters: number[], text: string) => {
      writeFileSync(join(books, 'books/analisi-1/smartbook.json'), JSON.stringify({ title: 'Analisi', chapters: chapters.map((n) => ({ number: n, title: `Capitolo ${n}`, file: `ch${n}.md` })) }));
      for (const n of [7, 8]) writeFileSync(join(books, `books/analisi-1/chapters/ch${n}.md`), `## p1 | Sezione ${n}\n\n${text} ${n}.\n`);
      git('add', '-A');
      git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', text);
      return git('rev-parse', '--short', 'HEAD').trim();
    };
    const item = (n: number) => ({ id: `s${n}`, split: 'test', book: 'analisi-1', chapter: n, chapterTitle: `Capitolo ${n}`, nodeId: `node-${n}`, title: `Sezione ${n}`, objectives: [] });
    writeFileSync(join(q, 'manifest.json'), JSON.stringify({ items: [item(7), item(8)] }));
    const first = commit([7, 8], 'Prima versione');
    assert.equal(refreshCurrent(q, books, 'HEAD'), 0);
    // The second commit rewrites chapter 7 and drops chapter 8 from the book: the refresh throws on the second item.
    commit([7], 'Seconda versione');
    assert.throws(() => refreshCurrent(q, books, 'HEAD'), /chapter 8 is not in analisi-1/);
    assert.match(readFileSync(join(q, 'arms/current/s7.md'), 'utf8'), /Prima versione 7/);
    assert.equal(JSON.parse(readFileSync(join(q, 'context.json'), 'utf8')).booksCommit, first);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
