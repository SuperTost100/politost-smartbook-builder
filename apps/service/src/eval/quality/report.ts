// Turns the cached answers into the numbers of the report and the pass bar of PROTOCOL.md.
import type { Arm } from './items.ts';
import { CRITERION_KEYS, candidateScore, combineOrders, type Criterion, type Verdict } from './jury.ts';
import type { TextMetrics } from './metrics.ts';
import type { Family } from './models.ts';
import { bootstrapMean, logistic, mean } from './stats.ts';

/** One judged order: the candidate arm is text A when `candidateIsA`. */
export interface JuryRecord { item: string; other: Arm; family: Family; candidateIsA: boolean; verdict: Verdict }
export interface NoviceRecord { item: string; arm: Arm; family: Family; run: number; stuck: number; quoteMatch: number | null; kinds: Record<string, number> }

export const POOLED = 'pooled';
type Row = { family: Family | typeof POOLED; items: number; pairs: number; winRate: number; lo: number; hi: number; flipRate: number; criteria: Record<Criterion, number>; lengthRatio: number; lengthControlled: number; slope: number };

export interface ComparisonResult { candidate: Arm; other: Arm; rows: Row[] }

/** Win rates of the candidate against one arm, per judge family and pooled over the non-Claude families. */
export function compare(candidate: Arm, other: Arm, records: JuryRecord[], words: (item: string, arm: Arm) => number, families: Family[]): ComparisonResult {
  type Pair = { item: string; family: Family; score: number; flip: boolean; criteria: Record<Criterion, number>; logRatio: number };
  const pairs: Pair[] = [];
  const mine = records.filter((r) => r.other === other);
  for (const item of new Set(mine.map((r) => r.item))) {
    for (const family of families) {
      const ab = mine.find((r) => r.item === item && r.family === family && r.candidateIsA);
      const ba = mine.find((r) => r.item === item && r.family === family && !r.candidateIsA);
      if (!ab || !ba) continue;
      const { score, flip } = combineOrders(candidateScore(ab.verdict.overall, true), candidateScore(ba.verdict.overall, false));
      const criteria = Object.fromEntries(CRITERION_KEYS.map((k) => [k, combineOrders(candidateScore(ab.verdict.criteria[k].winner, true), candidateScore(ba.verdict.criteria[k].winner, false)).score])) as Record<Criterion, number>;
      pairs.push({ item, family, score, flip, criteria, logRatio: Math.log(words(item, candidate) / words(item, other)) });
    }
  }
  const row = (family: Row['family'], ps: Pair[]): Row | null => {
    if (!ps.length) return null;
    const items = [...new Set(ps.map((p) => p.item))];
    const perItem = (f: (p: Pair) => number) => items.map((it) => mean(ps.filter((p) => p.item === it).map(f)));
    const ci = bootstrapMean(perItem((p) => p.score));
    const fit = logistic(ps.map((p) => p.logRatio), ps.map((p) => p.score));
    return {
      family,
      items: items.length,
      pairs: ps.length,
      winRate: ci.mean,
      lo: ci.lo,
      hi: ci.hi,
      flipRate: ps.filter((p) => p.flip).length / ps.length,
      criteria: Object.fromEntries(CRITERION_KEYS.map((k) => [k, mean(perItem((p) => p.criteria[k]))])) as Record<Criterion, number>,
      lengthRatio: Math.exp(mean(items.map((it) => ps.find((p) => p.item === it)!.logRatio))),
      lengthControlled: fit.atZero,
      slope: fit.slope,
    };
  };
  const rows = [
    ...families.map((f) => row(f, pairs.filter((p) => p.family === f))),
    row(POOLED, pairs.filter((p) => p.family !== 'claude')),
  ].filter((r): r is Row => r !== null);
  return { candidate, other, rows };
}

export interface NoviceArm { arm: Arm; items: number; per1000: number; perSection: number; quoteMatch: number | null; byFamily: Partial<Record<Family, number>>; kinds: Record<string, number> }

/** Stuck points per 1,000 words (the word count of metrics.ts), averaged over runs and models per item, then over items. */
export function noviceByArm(records: NoviceRecord[], words: (item: string, arm: Arm) => number, itemFilter?: Set<string>): NoviceArm[] {
  const out: NoviceArm[] = [];
  for (const arm of new Set(records.map((r) => r.arm))) {
    const rs = records.filter((r) => r.arm === arm && (!itemFilter || itemFilter.has(r.item)));
    const items = [...new Set(rs.map((r) => r.item))];
    if (!items.length) continue;
    const rate = (r: NoviceRecord) => (r.stuck / words(r.item, arm)) * 1000;
    const byItem = (sel: NoviceRecord[], f: (r: NoviceRecord) => number) => mean([...new Set(sel.map((r) => r.item))].map((it) => mean(sel.filter((r) => r.item === it).map(f))));
    const kinds: Record<string, number> = {};
    for (const r of rs) for (const [k, n] of Object.entries(r.kinds)) kinds[k] = (kinds[k] ?? 0) + n / rs.length;
    const matches = rs.map((r) => r.quoteMatch).filter((x): x is number => x !== null);
    out.push({
      arm,
      items: items.length,
      per1000: byItem(rs, rate),
      perSection: byItem(rs, (r) => r.stuck),
      quoteMatch: matches.length ? mean(matches) : null,
      byFamily: Object.fromEntries([...new Set(rs.map((r) => r.family))].map((f) => [f, byItem(rs.filter((r) => r.family === f), rate)])),
      kinds,
    });
  }
  return out;
}

export interface MetricsArm { arm: Arm; items: number; words: number; gulpease: number; longSentences: number; examples: number }

export function metricsByArm(metrics: Map<string, Map<Arm, TextMetrics>>, arms: Arm[], itemFilter?: Set<string>): MetricsArm[] {
  return arms.flatMap((arm) => {
    const ms = [...metrics.entries()].filter(([it]) => !itemFilter || itemFilter.has(it)).map(([, m]) => m.get(arm)).filter((m): m is TextMetrics => !!m);
    if (!ms.length) return [];
    const avg = (f: (m: TextMetrics) => number | null) => mean(ms.map(f).filter((x): x is number => x !== null));
    return [{ arm, items: ms.length, words: avg((m) => m.words), gulpease: avg((m) => m.gulpease), longSentences: avg((m) => m.longSentences), examples: avg((m) => m.examples) }];
  });
}

export interface StudentComparison { pair: string; pooled: number | null; byModel: Record<string, number> }

/**
 * Layer 3 comparisons from Q/students/scores.json (written by students/run.py): `compare["<a>-vs-<b>"]` with arms in
 * alphabetical order and `diffPoints` = 100 × (accuracy of a − accuracy of b) on the counted questions.
 */
export function studentComparisons(scores: unknown): StudentComparison[] {
  const compare = (scores as { compare?: Record<string, Record<string, { diffPoints?: number }>> } | null)?.compare ?? {};
  return Object.entries(compare).map(([pair, row]) => ({
    pair,
    pooled: typeof row.pooled?.diffPoints === 'number' ? row.pooled.diffPoints : null,
    byModel: Object.fromEntries(Object.entries(row).filter(([k, v]) => k !== 'pooled' && typeof v?.diffPoints === 'number').map(([k, v]) => [k, v.diffPoints as number])),
  }));
}

/** Points of `cand` above `other`, pooled over the students, or null when not measured. */
export function studentLead(scores: unknown, cand: Arm, other: Arm): number | null {
  const [a, b] = [cand, other].sort();
  const row = studentComparisons(scores).find((c) => c.pair === `${a}-vs-${b}`);
  if (!row || row.pooled === null) return null;
  return cand === a ? row.pooled : -row.pooled;
}

export type Status = 'PASS' | 'MISS' | 'n/a' | 'info';
export interface PassLine { bar: string; status: Status; detail: string }

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const num = (x: number) => x.toFixed(1);

export interface PassInputs {
  candidate: Arm;
  /** The non-Claude judge families that ran. */
  families: Family[];
  comparisons: ComparisonResult[];
  /** The textbook comparison on the items whose textbook passage is not a partial match (sensitivity line). */
  textbookFull: ComparisonResult | null;
  /** Novice and metric numbers on the items both arms have, keyed by the other arm. */
  novice: Map<Arm, { cand: number; other: number } | null>;
  gulpease: Map<Arm, { cand: number; other: number } | null>;
  /** Points of the candidate above each arm on the small students' counted questions. */
  students: Map<Arm, number | null>;
}

/** The pass bar of PROTOCOL.md, line by line. Claude is never in the pooled numbers. */
export function passBar(p: PassInputs): PassLine[] {
  const lines: PassLine[] = [];
  const pooled = (other: Arm) => p.comparisons.find((c) => c.other === other)?.rows.find((r) => r.family === POOLED) ?? null;
  const vs = <T extends Arm>(arms: T[]) => arms.filter((a) => a !== p.candidate);
  const winLine = (bar: string, threshold: number, r: ReturnType<typeof pooled>): PassLine => (r
    ? { bar, status: r.winRate >= threshold && r.lo > 0.5 ? 'PASS' : 'MISS', detail: `${pct(r.winRate)} [${pct(r.lo)}, ${pct(r.hi)}], ${r.items} items` }
    : { bar, status: 'n/a', detail: 'no verdicts' });
  for (const [other, threshold] of ([['current', 0.7], ['human-it', 0.75], ['textbook', 0.6]] as [Arm, number][]).filter(([a]) => a !== p.candidate)) {
    lines.push(winLine(`1. Jury pooled: ${p.candidate} beats ${other} ≥ ${pct(threshold)}, lower bound > 50%${other === 'textbook' ? ' (items that have it)' : ''}`, threshold, pooled(other)));
  }
  if (p.candidate !== 'textbook') {
    const r = p.textbookFull?.rows.find((x) => x.family === POOLED) ?? null;
    const line = winLine(`1. Sensitivity: ${p.candidate} beats textbook ≥ 60.0%, lower bound > 50%, on items whose textbook match is not partial`, 0.6, r);
    lines.push({ ...line, status: line.status === 'n/a' ? 'n/a' : 'info', detail: `${line.status === 'n/a' ? '' : `${line.status === 'PASS' ? 'meets' : 'misses'} it: `}${line.detail}` });
  }
  for (const other of vs(['current', 'human-it'] as Arm[])) {
    const c = p.comparisons.find((x) => x.other === other);
    const fams = p.families.map((f) => ({ f, r: c?.rows.find((r) => r.family === f) }));
    const have = fams.filter((x) => x.r);
    lines.push({
      bar: `1. Each judge family prefers ${p.candidate} over ${other}`,
      status: have.some((x) => x.r!.winRate <= 0.5) ? 'MISS' : have.length < 3 || have.length < fams.length ? 'n/a' : 'PASS',
      detail: fams.map((x) => `${x.f} ${x.r ? pct(x.r.winRate) : 'none'}`).join(', '),
    });
  }
  for (const c of p.comparisons) {
    const r = c.rows.find((x) => x.family === POOLED);
    if (!r) continue;
    lines.push({ bar: `1. Not only longer: length-controlled pooled win rate over ${c.other} > 50%`, status: r.lengthControlled > 0.5 ? 'PASS' : 'MISS', detail: `${pct(r.lengthControlled)} at equal length (raw ${pct(r.winRate)}, length ratio ${r.lengthRatio.toFixed(2)})` });
  }
  type Pair = { cand: number; other: number };
  const relative = (bar: string, v: Pair | null | undefined, ok: (v: Pair) => boolean, show: (v: Pair) => string) =>
    lines.push(v ? { bar, status: ok(v) ? 'PASS' : 'MISS', detail: show(v) } : { bar, status: 'n/a', detail: 'not measured' });
  const against = (v: Pair) => `${num(v.cand)} against ${num(v.other)}`;
  for (const other of vs(['current', 'human-it'] as Arm[])) {
    relative(`2. Novice: at least 30% fewer stuck points per 1,000 words than ${other}`, p.novice.get(other), (v) => v.cand <= 0.7 * v.other, (v) => `${against(v)} (${pct(1 - v.cand / v.other)} fewer)`);
  }
  if (p.candidate !== 'textbook') {
    const v = p.novice.get('textbook');
    lines.push({ bar: '2. Novice against textbook (no threshold)', status: v ? 'info' : 'n/a', detail: v ? `${against(v)} (${pct(1 - v.cand / v.other)} fewer)` : 'not measured' });
  }
  for (const other of vs(['current', 'human-it'] as Arm[])) {
    const lead = p.students.get(other) ?? null;
    const bar = `3. Small students: at least 5 points above ${other}`;
    lines.push(lead === null ? { bar, status: 'n/a', detail: 'not measured' } : { bar, status: lead >= 5 ? 'PASS' : 'MISS', detail: `${lead >= 0 ? '+' : ''}${num(lead)} points` });
  }
  if (p.candidate !== 'textbook') {
    const lead = p.students.get('textbook') ?? null;
    lines.push({ bar: '3. Small students against textbook (no threshold)', status: lead === null ? 'n/a' : 'info', detail: lead === null ? 'not measured' : `${lead >= 0 ? '+' : ''}${num(lead)} points` });
  }
  if (p.candidate !== 'current') relative('4. Gulpease at least 5 points above current', p.gulpease.get('current'), (v) => v.cand >= v.other + 5, against);
  if (p.candidate !== 'human-it') relative('4. Gulpease not below human-it', p.gulpease.get('human-it'), (v) => v.cand >= v.other, against);
  lines.push({ bar: '5. No more blocker or major correctness findings than current', status: 'n/a', detail: 'from the builder\'s chapter review of the new sections, not measured here' });
  return lines;
}
