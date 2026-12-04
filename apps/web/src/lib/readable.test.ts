import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChapterView, SectionView } from '@smartbuilder/domain';
import { formulaNumbers, readable } from './readable.ts';

test('a quote reads with formula numbers, link texts and its maths as written', () => {
  // Release check of 0.7.1-alpha: Review and the Manuscript showed {{formula:@decibel}} and [text](ref:section/…) as source.
  const numbers = new Map([['decibel', '1.11']]);
  assert.equal(
    readable('Il guadagno $G_{dB}$ segue {{formula:@decibel}}, come in [la sezione sul filtro](ref:section/s2) e [qui](https://example.org).', numbers),
    'Il guadagno $G_{dB}$ segue (1.11), come in la sezione sul filtro e qui.',
  );
  assert.equal(readable('Vedi {{formula:@altro}} e {{formula:2.3}}.', numbers), 'Vedi (formula) e (2.3).');
  assert.equal(readable('Un link [{{formula:@decibel}}](ref:formula/1.11) e ![figura](assets/a.svg).', numbers), 'Un link (1.11) e .');
  // A link whose text holds maths reads as its text (CodeRabbit's review of #173).
  assert.equal(readable('Come in [Il guadagno $G$](ref:section/s2).'), 'Come in Il guadagno $G$.');
  // Maths and code keep their brackets.
  assert.equal(readable('In $[a](b)$ e `[x](y)` resta tutto.'), 'In $[a](b)$ e `[x](y)` resta tutto.');
});

test('formula numbers come from the source and compiled blocks of each section that lines up', () => {
  const section = (id: string, source: string, compiled: string): SectionView => ({
    chapterId: 'c1', sectionId: id, title: id, proposal: null, evidence: null, issues: [], compiled,
    current: { id: `r-${id}`, markdown: source } as SectionView['current'],
  });
  const chapters = [{ chapterId: 'c1', number: 1, title: 'Uno', intro: null, sections: [
    section('s1', 'Testo.\n\n:::formula{key="decibel" label="dB"}\n$$G$$\n:::', '## p2 | s1\n\nTesto.\n\n:::formula{id="1.11" label="dB"}\n$$G$$\n:::'),
    // Out of line: one compiled block too many, so its formula is not read.
    section('s2', ':::formula{key="storto"}\n$$x$$\n:::', '## p3 | s2\n\nIn più.\n\n:::formula{id="1.12"}\n$$x$$\n:::'),
  ] }] as ChapterView[];
  assert.deepEqual([...formulaNumbers(chapters)], [['decibel', '1.11']]);
});
