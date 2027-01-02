import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Asset } from '@smartbuilder/domain';
import { figureNote } from './historyNote.ts';

const drawing = (filename: string, source: string) => ({
  filename, origin: 'generated-svg', caption: 'Un cerchio', alt: 'Cerchio',
  spec: { kind: 'drawing', engine: 'typst', source, shows: 'A circle.', family: 'circuit', symbols: 'american' },
}) as unknown as Asset;
const block = (filename: string) => `:::image{src="assets/${filename}" caption="Un cerchio"}\n:::\n`;

describe('figureNote', () => {
  it('names a redraw that gave back the same source, because the task still says it was one', () => {
    const assets = new Map([['a.svg', drawing('a.svg', '#circle()')], ['b.svg', drawing('b.svg', '#circle()')]]);
    assert.equal(figureNote(block('a.svg'), block('b.svg'), assets, { origin: 'ai', instruction: 'Make it bigger' }), 'Figure "Un cerchio": redrawn: "Make it bigger"');
    assert.equal(figureNote(block('a.svg'), block('b.svg'), assets, { origin: 'human', instruction: null }), null);
  });

  it('quotes the changed part of a long caption that changed only at its end, and the whole of a short one', () => {
    const long = 'Circuito RC in serie alimentato da un generatore di tensione continua, con il condensatore inizialmente scarico';
    const image = (filename: string, caption: string) => ({ filename, origin: 'upload', caption, alt: 'Circuito' }) as unknown as Asset;
    const note = (before: string, after: string) => figureNote(block('a.png'), block('b.png'), new Map([['a.png', image('a.png', before)], ['b.png', image('b.png', after)]]), { origin: 'human' });
    assert.equal(note(long, `${long} e carico`), 'Figure "Circuito RC in serie alimentato da un g…": caption changed to "…condensatore inizialmente scarico e carico"');
    assert.equal(note(long, long.replace('scarico', 'carico')), 'Figure "Circuito RC in serie alimentato da un g…": caption changed to "…con il condensatore inizialmente carico"');
    assert.equal(note('Un circuito', 'Un circuito RC'), 'Figure "Un circuito": caption changed to "Un circuito RC"');
  });

  it('keeps the first changed character in the quote when a long formula comes before the change', () => {
    const image = (filename: string, caption: string) => ({ filename, origin: 'upload', caption, alt: 'Grafico' }) as unknown as Asset;
    const before = 'Grafico di $f(x)=\\frac{x^3-3x^2+2x+\\sqrt{x^2+1}}{\\left(1+e^{-x}\\right)\\ln(2+x^2)}$ crescente su tutto il dominio';
    const after = before.replace('crescente', 'decrescente');
    const note = figureNote(block('a.png'), block('b.png'), new Map([['a.png', image('a.png', before)], ['b.png', image('b.png', after)]]), { origin: 'human' })!;
    assert.match(note, /caption changed to "…[^"]*decrescente/);
  });

  it('ends the name of a figure before a formula it would cut in half, because History draws the formulas', () => {
    const image = (filename: string, caption: string) => ({ filename, origin: 'upload', caption, alt: 'Grafico' }) as unknown as Asset;
    const note = (caption: string) => figureNote(block('a.png'), block('b.png'), new Map([['a.png', image('a.png', caption)], ['b.png', image('b.png', caption)]]), { origin: 'repair' });
    assert.equal(note('Quota $z(t)$ di un grave lanciato verso l’alto'), 'Figure "Quota $z(t)$ di un grave lanciato verso…": the image was replaced');
    assert.equal(note('Quota di un grave lanciato verso $z(t) = z_0 + v_0 t$'), 'Figure "Quota di un grave lanciato verso…": the image was replaced');
  });
});
