import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blockAlt, setBlockAttrs } from './author.ts';
import { cleanCaption, figureSchemaFor, removeImageBlock, rewriteImageRefs, type BuiltFigures } from './materialize.ts';
import { figurePlaces } from '../pipeline/figureCheck.ts';
import { renderPlotSvg, validatePlotSpec } from '@smartbuilder/content';
import { rasterizeDrawing } from './drawing/index.ts';

test('captions lose a leading figure number', () => {
  assert.equal(cleanCaption('Fig. 3: Andamento della funzione'), 'Andamento della funzione');
  assert.equal(cleanCaption('Figura 2.1 - Una parabola'), 'Una parabola');
  assert.equal(cleanCaption('Figure 4. A parabola'), 'A parabola');
});

test('captions keep ordinary text, a figure word that is not a number, and formulas for the compiler to convert', () => {
  assert.equal(cleanCaption('La figura mostra una parabola'), 'La figura mostra una parabola');
  assert.equal(cleanCaption('Figure geometriche piane'), 'Figure geometriche piane');
  assert.equal(cleanCaption('Grafico di $\\frac{1}{x}$ per $x \\to 0$'), 'Grafico di $\\frac{1}{x}$ per $x \\to 0$');
  assert.equal(cleanCaption('Andamento di x_2 e x^2'), 'Andamento di x_2 e x^2');
});

const lowPass = { xScale: 'log', xRange: [10, 100000], yRange: [-40, 5], xLabel: 'f (Hz)', yLabel: 'dB', functions: [{ expr: '-10*log10(1+(x/1000)^2)', label: null, domain: null, style: null }], points: null, asymptotes: null };
const request = (plot: unknown) => ({ key: 'bode', kind: 'plot', caption: 'c', alt: 'a', plot });

test('a plot spec takes xScale and yScale as "linear" or "log" and leaves them out when unset', () => {
  const schema = figureSchemaFor(['plot']);
  assert.equal(schema.safeParse(request(lowPass)).success, true);
  assert.equal(schema.safeParse(request({ ...lowPass, xScale: undefined })).success, true);
  assert.equal(schema.safeParse(request({ ...lowPass, xScale: 'ln' })).success, false);
});

test('a low-pass plot on a log axis renders to a PNG, and a zero in the log range is refused', () => {
  const v = validatePlotSpec({ xScale: 'log', xRange: [10, 100000], yRange: [-40, 5], xLabel: 'f (Hz)', functions: [{ expr: lowPass.functions[0].expr }] });
  assert.equal(v.ok, true);
  if (!v.ok) return;
  const png = rasterizeDrawing(renderPlotSvg(v.spec), 800);
  assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  const bad = validatePlotSpec({ ...v.spec, xRange: [0, 1000] });
  assert.ok(!bad.ok && /xRange: must be positive on a log axis/.test(bad.errors[0]));
});

test('a caption with braces is replaced whole when the block gets its stored file name, whatever the order of the attributes', () => {
  const caption = 'Con $\\bar{x}=2/3$ il punto $(\\bar{x},e^{\\bar{x}})$ sta sotto';
  const built = { assets: [{ row: { filename: 's1-media.svg', alt: 'Grafico', caption } }], renames: new Map([['media', 's1-media.svg']]), notes: [] } as unknown as BuiltFigures;
  const stored = `Prima.\n\n:::image{src="assets/s1-media.svg" alt="Grafico" caption="${caption}"}\n:::\n\nDopo.`;
  assert.equal(rewriteImageRefs(`Prima.\n\n:::image{src="assets/media.svg" alt="Grafico" caption="${caption}"}\n:::\n\nDopo.`, built, new Set()), stored);
  assert.equal(rewriteImageRefs(`Prima.\n\n:::image{alt="Curva e^{x}" caption="${caption}" src="assets/media.svg"}\n:::\n\nDopo.`, built, new Set()), stored);
  // A figure that was never built leaves no broken block behind.
  assert.equal(rewriteImageRefs(`Prima.\n\n:::image{alt="Curva e^{x}" src="assets/altra.svg" caption="${caption}"}\n:::\n\nDopo.`, built, new Set()).includes(':::image'), false);
});

test('a data-src beside src is another attribute: every reader takes the file the compiler takes', () => {
  const block = ':::image{data-src="assets/old.svg" src="assets/new.svg" data-alt="vecchio" alt="Grafico"}\n:::';
  // The figure that exists stays, though the data-src names one that does not.
  assert.equal(rewriteImageRefs(block, { assets: [], renames: new Map(), notes: [] } as unknown as BuiltFigures, new Set(['new.svg'])), block);
  assert.equal(removeImageBlock(`Prima.\n\n${block}`, 'old.svg'), `Prima.\n\n${block}`);
  assert.equal(removeImageBlock(`Prima.\n\n${block}\n\nDopo.`, 'new.svg'), 'Prima.\n\nDopo.');
  const figure = { key: 'new' } as Parameters<typeof figurePlaces>[1][number];
  assert.equal(figurePlaces(['Prima.', block], [figure]).afterBlock.get(figure), 1);
  assert.equal(blockAlt(block, 'new.svg'), 'Grafico');
  assert.equal(blockAlt(block, 'old.svg'), '');
  assert.match(setBlockAttrs(block, 'new.svg', { alt: 'Nuovo' }), /data-alt="vecchio" alt="Nuovo"\}/);
});
