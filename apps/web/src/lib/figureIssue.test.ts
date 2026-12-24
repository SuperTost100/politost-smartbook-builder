import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Asset } from '@smartbuilder/domain';
import { figureOfIssue } from './figureIssue.ts';

const asset = (id: string, caption: string) => ({ id, nodeId: 's1', filename: `${id}.svg`, mime: 'image/svg+xml', caption, alt: '' }) as Asset;
const assets = [asset('a', 'La parabola $x^2$'), asset('b', 'La retta tangente')];
const issue = (category: string, quote: string) => ({ category, nodeId: 's1', quote, message: 'm' });

test('an issue about a figure shows the one whose caption it quotes, and an issue about a plot the file it names', () => {
  assert.equal(figureOfIssue(issue('figure', 'La retta tangente'), assets)?.id, 'b');
  assert.equal(figureOfIssue({ ...issue('plot', 'La retta tangente'), figure: 'a.svg' }, assets)?.id, 'a');
  assert.equal(figureOfIssue({ ...issue('plot', 'La retta tangente'), nodeId: 's2', figure: 'a.svg' }, assets)?.id, 'a', 'a plot moved to another section');
  assert.equal(figureOfIssue({ ...issue('plot', 'La retta tangente'), figure: 'gone.svg' }, assets), null);
  assert.equal(figureOfIssue(issue('correctness', 'La retta tangente'), assets), null);
});
