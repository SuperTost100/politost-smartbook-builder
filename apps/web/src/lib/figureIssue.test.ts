import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Asset } from '@smartbuilder/domain';
import { figureOfIssue } from './figureIssue.ts';

const asset = (id: string, caption: string) => ({ id, nodeId: 's1', filename: `${id}.svg`, mime: 'image/svg+xml', caption, alt: '' }) as Asset;
const assets = [asset('a', 'La parabola $x^2$'), asset('b', 'La retta tangente')];
const issue = (category: string, quote: string) => ({ category, nodeId: 's1', quote, message: 'm' });

test('an issue about a figure or a plot shows the figure whose caption it quotes', () => {
  assert.equal(figureOfIssue(issue('figure', 'La retta tangente'), assets)?.id, 'b');
  assert.equal(figureOfIssue(issue('plot', 'La parabola $x^2$'), assets)?.id, 'a');
  assert.equal(figureOfIssue(issue('plot', 'Un altro grafico'), assets), null);
  assert.equal(figureOfIssue(issue('correctness', 'La retta tangente'), assets), null);
});
