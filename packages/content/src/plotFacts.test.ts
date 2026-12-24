import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PlotSpec } from './plot.ts';
import { plotFacts, plotSlips, unitsLookEqual, withEqualUnits } from './plotFacts.ts';

const spec = (o: Partial<PlotSpec>): PlotSpec => ({ xRange: [0, 4], yRange: [0, 4], functions: [{ expr: 'x' }], ...o });
const facts = (o: Partial<PlotSpec>) => plotFacts(spec(o)).join('\n');

test('a curve is measured: values, extremes, zeros and the area under it', () => {
  const f = facts({ yRange: [-2, 5], functions: [{ expr: '4 - x^2', label: 'f', domain: [0, 3] }] });
  assert.match(f, /Curve 1 "f": y = 4 - x\^2, drawn for x from 0 to 3\./);
  assert.match(f, /Values 0 → 4, /);
  assert.match(f, /Highest \(0, 4\), lowest \(3, -5\)/);
  assert.match(f, /Y = 0 at x = 2\b/);
  assert.match(f, /Area between it and y = 0: 3\b/);
  assert.match(facts({}), /drawn for x from 0 to 4 \(the whole axis\)/);
});

test('it says where a curve leaves the plot, has no value or jumps', () => {
  assert.match(facts({ functions: [{ expr: '2*x' }] }), /Cut off above the top of the plot for x from 2\.\d+ to 4 \(50% of the curve\)/);
  assert.match(facts({ functions: [{ expr: '1 - x' }] }), /Cut off below the bottom of the plot for x from 1\.\d+ to 4/);
  assert.match(facts({ functions: [{ expr: '6 - 4*(x - 2)^2' }] }), /Cut off above the top of the plot for x from 1\.\d+ to 2\.\d+ \(3\d% of the curve, with its highest point at \(2, 6\)\)/);
  assert.doesNotMatch(facts({}), /Cut off/);
  assert.match(facts({ functions: [{ expr: 'sqrt(x - 1)' }] }), /No value for x from 0 to 0\.9\d+/);
  assert.match(facts({ functions: [{ expr: 'floor(x)' }] }), /Jumps at x = 1 \(from 0 to 1\)/);
  assert.match(facts({ functions: [{ expr: 'x', domain: [5, 6] }] }), /Nothing of it is drawn/);
  assert.match(facts({ yScale: 'log', yRange: [0.01, 4], functions: [{ expr: '-1 - x' }] }), /Curve 1/);
});

test('it says which curve a point is on, and where on it', () => {
  const at = (x: number, y: number, o: object = {}) => facts({ functions: [{ expr: '4*x - x^2' }], points: [{ x, y, ...o }] }).split('\n').find((l) => l.startsWith('Point'))!;
  assert.match(at(2, 4), /filled: it is on Curve 1, at a highest point of it/);
  assert.match(at(2.2, 3.96), /but not at the highest point nearby, which is at x = 2\b/);
  assert.match(at(1, 3), /and the curve goes on past it on both sides/);
  assert.match(at(4, 0), /at its end/);
  assert.match(at(0, 0, { open: true }), /open \(not part of the graph\): it is on Curve 1, at its start/);
  assert.match(at(1, 3.2), /NOT on Curve 1, which is at y = 3 there \(the point is visibly above it\)/);
  assert.match(at(5, 1), /no curve is drawn at that x\. It is outside the plot, so it is not drawn/);
});

test('it finds where curves meet, join or fail to join', () => {
  assert.match(facts({ functions: [{ expr: 'x' }, { expr: '4 - x' }] }), /Curve 1 and Curve 2 meet at \(2, 2\)/);
  assert.match(facts({ functions: [{ expr: 'x', domain: [0, 2] }, { expr: '4 - x', domain: [2, 4] }] }), /join at \(2, 2\)/);
  assert.match(facts({ functions: [{ expr: 'x', domain: [0, 2] }, { expr: '3', domain: [2, 4] }] }), /do not join: at x = 2 they are at 2 and 3/);
  assert.match(facts({ functions: [{ expr: 'x' }, { expr: 'x' }] }), /are the same line/);
  // The sign of the difference changes across the pole, and nothing meets there.
  assert.doesNotMatch(facts({ functions: [{ expr: '1/(x - 1.501)' }, { expr: '0' }] }), /meet/);
});

test('the units of the two axes are compared, and withEqualUnits widens one range until they are equal', () => {
  const circle = spec({ xRange: [-1, 1], yRange: [-1, 1], functions: [{ expr: 'sqrt(1 - x^2)' }] });
  assert.match(plotFacts(circle)[1], /a circle looks like an ellipse/);
  const equal = withEqualUnits(circle);
  assert.match(plotFacts(equal)[1], /equally long on both axes/);
  assert.deepEqual(equal.yRange, [-1, 1]);
  assert.ok(equal.xRange[0] < -1 && equal.xRange[1] > 1);
  assert.deepEqual(equal.functions[0].domain, [-1, 1], 'the curve stays as long as it was');
  assert.deepEqual(withEqualUnits(equal), equal);
  const tall = withEqualUnits(spec({ xRange: [-10, 10], yRange: [-2, 2] }));
  assert.deepEqual(tall.xRange, [-10, 10]);
  assert.match(plotFacts(tall)[1], /equally long/);
  const flat = spec({ xRange: [0, 1000], yRange: [0, 20] });
  assert.equal(withEqualUnits(flat), flat, 'the curve would be a thin strip');
  const log = spec({ xScale: 'log', xRange: [1, 100] });
  assert.equal(withEqualUnits(log), log);
  assert.doesNotMatch(plotFacts(log).join('\n'), /equally long|ellipse/);
});

test('a hole between two pieces of one formula is reported, a pole between them is not', () => {
  const pieces = (expr: string, more: object[] = []) => facts({ xRange: [-2, 2], yRange: [-2, 5], functions: [{ expr, domain: [-2, -0.1] }, { expr, domain: [0.1, 2] }, ...more] as PlotSpec['functions'] });
  assert.match(pieces('x^2'), /pieces of the same formula, and nothing of it is drawn between x = -0\.1 and x = 0\.1/);
  assert.doesNotMatch(pieces('1/x'), /pieces of the same formula/);
  const wave = [['1', -3, -2], ['-1', -2, -1], ['1', -1, 0], ['-1', 0, 1]].map(([expr, a, b]) => ({ expr, domain: [a, b] })) as PlotSpec['functions'];
  assert.deepEqual(plotSlips(spec({ xRange: [-3, 1], yRange: [-2, 2], functions: wave })), []);
  assert.doesNotMatch(pieces('x^2', [{ expr: 'x^2', domain: [-0.1, 0.1] }]), /pieces of the same formula/);
});

test('a point just beside its curve is found, one on it or far from it is not', () => {
  const beside = (y: number) => plotSlips(spec({ points: [{ x: 2, y, label: 'P' }] }));
  assert.deepEqual(beside(2.1), ['Point 1 "P" at (2, 2.1) is beside Curve 1, which is at y = 2 there.']);
  assert.deepEqual(beside(2.01), []);
  assert.deepEqual(beside(3), []);
  assert.deepEqual(plotSlips(spec({ functions: [{ expr: '0.1' }], points: [{ x: 1, y: 0, label: 't0' }] })), [], 'a mark on the x axis');
  // x = 1/3 rounded on a steep curve moves the point sideways by less than the line's width.
  assert.deepEqual(plotSlips(spec({ xRange: [0.1, 1.2], functions: [{ expr: '1/x' }], points: [{ x: 0.33, y: 3 }] })), []);
  // On the second curve, close to the first.
  assert.deepEqual(plotSlips(spec({ functions: [{ expr: 'x' }, { expr: 'x + 0.1' }], points: [{ x: 2, y: 2.1 }] })), []);
});

test('unitsLookEqual allows a stretch too small to see, and any logarithmic axis', () => {
  assert.equal(unitsLookEqual(spec({})), false);
  assert.equal(unitsLookEqual(withEqualUnits(spec({}))), true);
  assert.equal(unitsLookEqual(spec({ yScale: 'log', yRange: [1, 100] })), true);
});

test('a curve cut off by a third or at its turning point is a slip, a short arm or a pole is not', () => {
  const slips = (expr: string, o: Partial<PlotSpec> = {}) => plotSlips(spec({ functions: [{ expr }], ...o }));
  assert.match(slips('2*x')[0], /^Curve 1 is cut off above the top of the plot for x from 2\.\d+ to 4 \(50% of the curve\)\.$/);
  assert.match(slips('5 - 9*(x - 2)^2', { yRange: [-40, 4] })[0], /with its highest point at \(2, 5\)/);
  assert.deepEqual(slips('x^2/3'), []);
  assert.deepEqual(slips('1/x', { xRange: [-4, 4], yRange: [-4, 4] }), []);
  assert.deepEqual(slips('tan(x)', { xRange: [-4, 4], yRange: [-6, 6] }), []);
  assert.match(plotSlips(spec({ functions: [{ expr: 'x', domain: [0, 1] }, { expr: 'x', domain: [2, 4] }] }))[0], /nothing of it is drawn between x = 1 and x = 2/);
});
