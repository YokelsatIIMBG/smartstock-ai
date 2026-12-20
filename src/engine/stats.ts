export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Empirical quantile with linear interpolation (q in [0,1]). */
export function quantile(xs: number[], q: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const pos = Math.min(Math.max(q, 0), 1) * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

export const median = (xs: number[]) => quantile(xs, 0.5);

/** Shrink a factor toward 1 with weight n/(n+k): rarely observed effects stay close to neutral. */
export function shrink(rawMean: number, n: number, k = 3): number {
  if (!n || !Number.isFinite(rawMean)) return 1;
  return 1 + (rawMean - 1) * (n / (n + k));
}

export const round = (x: number, dp = 2) => Math.round(x * 10 ** dp) / 10 ** dp;

export interface Accuracy { mape: number; wape: number; bias: number; n: number }

export function accuracy(pairs: { actual: number; forecast: number }[]): Accuracy {
  const valid = pairs.filter((p) => p.actual > 0 && Number.isFinite(p.forecast));
  const sa = sum(valid.map((p) => p.actual));
  return {
    mape: round(mean(valid.map((p) => Math.abs(p.actual - p.forecast) / p.actual)) * 100, 1),
    wape: round((sum(valid.map((p) => Math.abs(p.actual - p.forecast))) / sa) * 100, 1),
    bias: round((sum(valid.map((p) => p.forecast - p.actual)) / sa) * 100, 1),
    n: valid.length,
  };
}
