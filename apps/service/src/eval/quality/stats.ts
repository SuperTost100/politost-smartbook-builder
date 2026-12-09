// Statistics of the report: win rates with ties as half, a bootstrap over items, and a length-controlled win rate.

/** Small seeded generator (mulberry32), so the same data always gives the same interval. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

function quantile(sorted: number[], p: number): number {
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/**
 * Percentile bootstrap of the mean over items: each item's value is its mean score over the judges and orders, the
 * items are resampled with replacement. 95% interval by default.
 */
export function bootstrapMean(values: number[], opts: { resamples?: number; seed?: number; level?: number } = {}): { mean: number; lo: number; hi: number } {
  const { resamples = 10_000, seed = 20261209, level = 0.95 } = opts;
  if (!values.length) return { mean: NaN, lo: NaN, hi: NaN };
  const rand = seeded(seed);
  const means = new Array<number>(resamples);
  for (let r = 0; r < resamples; r++) {
    let sum = 0;
    for (let i = 0; i < values.length; i++) sum += values[Math.floor(rand() * values.length)];
    means[r] = sum / values.length;
  }
  means.sort((a, b) => a - b);
  return { mean: mean(values), lo: quantile(means, (1 - level) / 2), hi: quantile(means, 1 - (1 - level) / 2) };
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/**
 * Logistic regression of a score in [0, 1] (win 1, tie 0.5, loss 0) on one predictor, fitted by Newton's method on
 * the binomial likelihood (fractional outcomes are fine). A small ridge keeps the fit finite when one arm wins every
 * time. Returns the intercept, the slope and the predicted score at x = 0.
 */
export function logistic(xs: number[], ys: number[], ridge = 1e-3): { intercept: number; slope: number; atZero: number } {
  let b0 = 0;
  let b1 = 0;
  for (let iter = 0; iter < 100; iter++) {
    let g0 = -ridge * b0;
    let g1 = -ridge * b1;
    let h00 = ridge;
    let h01 = 0;
    let h11 = ridge;
    for (let i = 0; i < xs.length; i++) {
      const p = sigmoid(b0 + b1 * xs[i]);
      const w = p * (1 - p);
      g0 += ys[i] - p;
      g1 += (ys[i] - p) * xs[i];
      h00 += w;
      h01 += w * xs[i];
      h11 += w * xs[i] * xs[i];
    }
    const det = h00 * h11 - h01 * h01;
    if (Math.abs(det) < 1e-12) break;
    const d0 = (h11 * g0 - h01 * g1) / det;
    const d1 = (h00 * g1 - h01 * g0) / det;
    b0 += d0;
    b1 += d1;
    if (Math.abs(d0) + Math.abs(d1) < 1e-10) break;
  }
  return { intercept: b0, slope: b1, atZero: sigmoid(b0) };
}
