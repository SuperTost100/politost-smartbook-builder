import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bootstrapMean, logistic, seeded } from './stats.ts';

test('the generator is seeded', () => {
  const a = seeded(1);
  const b = seeded(1);
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
});

test('bootstrap: fixed seed gives the same interval, and the interval holds the mean', () => {
  const values = [1, 1, 0.5, 1, 0, 1, 0.75, 1, 1, 0.5, 1, 1, 0.25, 1, 1, 1];
  const a = bootstrapMean(values);
  assert.deepEqual(a, bootstrapMean(values));
  assert.ok(a.lo < a.mean && a.mean < a.hi);
  assert.ok(a.lo > 0.6 && a.hi <= 1);
  assert.deepEqual(bootstrapMean([1, 1, 1]), { mean: 1, lo: 1, hi: 1 });
});

test('logistic: a win rate that only comes from length disappears at equal length', () => {
  // The longer text (x > 0) always wins, the shorter always loses: at equal length the rate is a coin toss.
  const xs = [0.5, 0.4, 0.6, -0.5, -0.4, -0.6];
  const ys = [1, 1, 1, 0, 0, 0];
  const fit = logistic(xs, ys);
  assert.ok(Math.abs(fit.atZero - 0.5) < 1e-6);
  assert.ok(fit.slope > 5);
});

test('logistic: wins at every length keep a high rate at equal length', () => {
  const xs = [0.5, -0.3, 0.1, 0, -0.2, 0.3, 0.2, -0.1];
  const ys = [1, 1, 1, 0.5, 1, 1, 0, 1];
  const fit = logistic(xs, ys);
  assert.ok(fit.atZero > 0.7, String(fit.atZero));
});
