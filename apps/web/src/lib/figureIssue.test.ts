import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Asset } from '@smartbuilder/domain';
import { figureOfIssue, graphHref } from './figureIssue.ts';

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

test('a note about a graph leads to its card, and to the list when no graph fits', () => {
  const graph = (id: string, nodeId: string, title: string) => ({ id, nodeId, kind: 'graph', payload: { title } }) as unknown as Parameters<typeof graphHref>[2][number];
  const graphs = [graph('g1', 's1', 'Forza elastica'), graph('g2', 's1', 'Forza elastica e spostamento'), graph('g3', 's2', 'Forza elastica e spostamento')];
  const at = (nodeId: string, message: string) => graphHref('p1', { nodeId, message }, graphs);
  assert.equal(at('s1', 'The graph "Forza elastica e spostamento": raw-notation, shows "_C".'), '/books/p1/extras?tab=graphs&graph=g2');
  assert.equal(at('s2', 'The graph "Forza elastica e spostamento" was checked against an earlier text of its section.'), '/books/p1/extras?tab=graphs&graph=g3');
  assert.equal(at('s1', 'The graph "Un altro": empty, fewer than two points.'), '/books/p1/extras?tab=graphs');
});
