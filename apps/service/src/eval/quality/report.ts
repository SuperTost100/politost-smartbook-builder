// Turns the cached answers into the numbers of the report and the pass bar of PROTOCOL.md.
import { BUDGET_SLACK, budgetLimit, overBudget, type SectionDepth } from '@smartbuilder/content';
import type { Arm } from './items.ts';
import { CRITERION_KEYS, REGISTER_KEYS, candidateScore, combineOrders, type Winner } from './jury.ts';
import type { TextMetrics } from './metrics.ts';
import { WRITER_FAMILY_READERS, type Family, type Reader } from './models.ts';
import { bootstrapMean, logistic, mean } from './stats.ts';

/**
 * `standard` is the six-criterion prompt of PROTOCOL.md; `open` asks only which text to study from; `register` is the
 * five-criterion prompt of amendment 5 (does it read as a university textbook).
 */
export type PromptVariant = 'standard' | 'open' | 'register';

/** The criteria a prompt's verdicts carry, in the order the report shows them. The open prompt has none. */
export function criterionKeys(prompt: PromptVariant): readonly string[] {
  return prompt === 'standard' ? CRITERION_KEYS : prompt === 'register' ? REGISTER_KEYS : [];
}

/** One judged order: the candidate arm is text A when `candidateIsA`. Criteria are those of `criterionKeys(prompt)`. */
export interface JuryRecord { item: string; candidate: Arm; other: Arm; family: Family; candidateIsA: boolean; prompt: PromptVariant; overall: Winner; criteria: Partial<Record<string, Winner>>; reason: string | null }
/** One reading. `verified` counts the stuck points whose quote is found in the text. */
export interface NoviceRecord { item: string; arm: Arm; family: Reader; run: number; stuck: number; verified: number; quoteMatch: number | null; kinds: Record<string, number> }

export const POOLED = 'pooled';

/** A plain win rate (mean pair score) on a subset of pairs, with no interval. */
export interface Subset { pairs: number; items: number; winRate: number | null }
type Row = { family: Family | typeof POOLED; items: number; pairs: number; winRate: number; lo: number; hi: number; flipRate: number; criteria: Partial<Record<string, number>>; lengthRatio: number; lengthControlled: number | null; slope: number | null; noFit: string | null; shorter: Subset; similar: Subset };

/** A pair (item, judge, both orders) that the candidate did not win outright, with what the judge said. */
export interface NotWon { item: string; family: Family; score: number; flip: boolean; winners: [Winner, Winner]; reasons: [string | null, string | null]; lengthRatio: number }

export interface ComparisonResult { candidate: Arm; other: Arm; prompt: PromptVariant; rows: Row[]; notWon: NotWon[] }

/** Within this share of the other text's length, two texts count as of similar length. */
export const SIMILAR_LENGTH = 0.15;
/** Slack for floating-point rounding when a ratio sits exactly on a threshold. */
const EPS = 1e-9;

/** Win rates of the candidate against one arm, per judge family and pooled over the non-Claude families. */
export function compare(candidate: Arm, other: Arm, records: JuryRecord[], words: (item: string, arm: Arm) => number, families: Family[], prompt: PromptVariant = 'standard'): ComparisonResult {
  type Pair = { item: string; family: Family; score: number; flip: boolean; criteria: Partial<Record<string, number>>; logRatio: number };
  const keys = criterionKeys(prompt);
  const pairs: Pair[] = [];
  const notWon: NotWon[] = [];
  const mine = records.filter((r) => r.candidate === candidate && r.other === other && r.prompt === prompt);
  for (const item of new Set(mine.map((r) => r.item))) {
    for (const family of families) {
      const ab = mine.find((r) => r.item === item && r.family === family && r.candidateIsA);
      const ba = mine.find((r) => r.item === item && r.family === family && !r.candidateIsA);
      if (!ab || !ba) continue;
      const { score, flip } = combineOrders(candidateScore(ab.overall, true), candidateScore(ba.overall, false));
      const criteria: Partial<Record<string, number>> = {};
      for (const k of keys) {
        const [x, y] = [ab.criteria[k], ba.criteria[k]];
        if (x && y) criteria[k] = combineOrders(candidateScore(x, true), candidateScore(y, false)).score;
      }
      const logRatio = Math.log(words(item, candidate) / words(item, other));
      pairs.push({ item, family, score, flip, criteria, logRatio });
      if (score < 1) notWon.push({ item, family, score, flip, winners: [ab.overall, ba.overall], reasons: [ab.reason, ba.reason], lengthRatio: Math.exp(logRatio) });
    }
  }
  const subset = (ps: Pair[]): Subset => ({ pairs: ps.length, items: new Set(ps.map((p) => p.item)).size, winRate: ps.length ? mean(ps.map((p) => p.score)) : null });
  const row = (family: Row['family'], ps: Pair[]): Row | null => {
    if (!ps.length) return null;
    const items = [...new Set(ps.map((p) => p.item))];
    const perItem = (f: (p: Pair) => number) => items.map((it) => mean(ps.filter((p) => p.item === it).map(f)));
    const ci = bootstrapMean(perItem((p) => p.score));
    const fit = logistic(ps.map((p) => p.logRatio), ps.map((p) => p.score));
    // When every pair has the same score there is nothing to regress on: no number rather than a fitted 99.9%. When
    // every pair has the same length ratio, other than 1, the fit cannot tell the length effect from the intercept.
    const noFit = ps.every((p) => p.score === ps[0].score) ? `every pair scored ${ps[0].score}`
      : ps.every((p) => p.logRatio === ps[0].logRatio) && ps[0].logRatio !== 0 ? `every pair has length ratio ${Math.exp(ps[0].logRatio).toFixed(2)}`
      : null;
    const criteria: Partial<Record<string, number>> = {};
    for (const k of keys) {
      const with_ = ps.filter((p) => p.criteria[k] !== undefined);
      if (with_.length) criteria[k] = mean([...new Set(with_.map((p) => p.item))].map((it) => mean(with_.filter((p) => p.item === it).map((p) => p.criteria[k]!))));
    }
    return {
      family,
      items: items.length,
      pairs: ps.length,
      winRate: ci.mean,
      lo: ci.lo,
      hi: ci.hi,
      flipRate: ps.filter((p) => p.flip).length / ps.length,
      criteria,
      lengthRatio: Math.exp(mean(items.map((it) => ps.find((p) => p.item === it)!.logRatio))),
      lengthControlled: noFit ? null : fit.atZero,
      slope: noFit ? null : fit.slope,
      noFit,
      shorter: subset(ps.filter((p) => p.logRatio < 0)),
      // EPS: 85 words against 100 is within 15%, though the ratio comes back from log and exp a hair above it.
      similar: subset(ps.filter((p) => Math.abs(Math.exp(p.logRatio) - 1) <= SIMILAR_LENGTH + EPS)),
    };
  };
  const rows = [
    ...families.map((f) => row(f, pairs.filter((p) => p.family === f))),
    row(POOLED, pairs.filter((p) => p.family !== 'claude')),
  ].filter((r): r is Row => r !== null);
  return { candidate, other, prompt, rows, notWon };
}

/** One section's correctness review (Q/correctness/<id>.json): blocker + major findings of the same reviewer call. */
export interface CorrectnessRow { item: string; current: number; new: number; newBeforeFix: number | null; sameRevision: boolean }

/** Blocker + major findings of one review in a pipeline record (Q/arms/<arm>/<id>.json), or null when it has none. */
function reviewFindings(review: unknown): number | null {
  const issues = (review as { issues?: { severity?: string }[] } | null)?.issues;
  return Array.isArray(issues) ? issues.filter((i) => i?.severity === 'blocker' || i?.severity === 'major').length : null;
}

/**
 * The bar-5 row of an arm whose pipeline record carries its own reviews (`new-r2`): the final review (`reviewAfterFix`)
 * against the published section's count from Q/correctness/<id>.json. On round 1 the two sources agree item by item.
 */
export function correctnessFromRecord(item: string, record: unknown, correctness: unknown): CorrectnessRow | null {
  const r = record as { reviewBeforeFix?: { revId?: string }; reviewAfterFix?: { revId?: string } } | null;
  const c = correctness as { current?: { counts?: { blocker?: number; major?: number } } } | null;
  const counts = c?.current?.counts;
  const cur = counts && typeof counts.blocker === 'number' && typeof counts.major === 'number' ? counts.blocker + counts.major : null;
  const nw = reviewFindings(r?.reviewAfterFix);
  if (cur === null || nw === null) return null;
  return { item, current: cur, new: nw, newBeforeFix: reviewFindings(r?.reviewBeforeFix), sameRevision: !!r?.reviewBeforeFix?.revId && r.reviewBeforeFix.revId === r.reviewAfterFix?.revId };
}

export function correctnessRow(file: unknown): CorrectnessRow | null {
  type Side = { revId?: string; counts?: { blocker?: number; major?: number } };
  const f = file as { id?: string; current?: Side; new?: Side; newBeforeFix?: Side } | null;
  const n = (s: Side | undefined) => (s?.counts && typeof s.counts.blocker === 'number' && typeof s.counts.major === 'number' ? s.counts.blocker + s.counts.major : null);
  const [cur, nw] = [n(f?.current), n(f?.new)];
  if (!f?.id || cur === null || nw === null) return null;
  return { item: f.id, current: cur, new: nw, newBeforeFix: n(f.newBeforeFix), sameRevision: !!f.newBeforeFix?.revId && f.newBeforeFix.revId === f.new?.revId };
}

export interface NoviceArm { arm: Arm; items: number; per1000: number; perSection: number; verifiedPer1000: number; verifiedPerSection: number; quoteMatch: number | null; byFamily: Partial<Record<Reader, { per1000: number; verifiedPer1000: number }>>; kinds: Record<string, number> }

/** Stuck points per 1,000 words (the word count of metrics.ts), averaged over runs and models per item, then over items. */
export function noviceByArm(records: NoviceRecord[], words: (item: string, arm: Arm) => number, itemFilter?: Set<string>): NoviceArm[] {
  const out: NoviceArm[] = [];
  for (const arm of new Set(records.map((r) => r.arm))) {
    const rs = records.filter((r) => r.arm === arm && (!itemFilter || itemFilter.has(r.item)));
    const items = [...new Set(rs.map((r) => r.item))];
    if (!items.length) continue;
    const rate = (r: NoviceRecord) => (r.stuck / words(r.item, arm)) * 1000;
    const verifiedRate = (r: NoviceRecord) => (r.verified / words(r.item, arm)) * 1000;
    const byItem = (sel: NoviceRecord[], f: (r: NoviceRecord) => number) => mean([...new Set(sel.map((r) => r.item))].map((it) => mean(sel.filter((r) => r.item === it).map(f))));
    const kinds: Record<string, number> = {};
    for (const r of rs) for (const [k, n] of Object.entries(r.kinds)) kinds[k] = (kinds[k] ?? 0) + n / rs.length;
    const matches = rs.map((r) => r.quoteMatch).filter((x): x is number => x !== null);
    out.push({
      arm,
      items: items.length,
      per1000: byItem(rs, rate),
      perSection: byItem(rs, (r) => r.stuck),
      verifiedPer1000: byItem(rs, verifiedRate),
      verifiedPerSection: byItem(rs, (r) => r.verified),
      quoteMatch: matches.length ? mean(matches) : null,
      byFamily: Object.fromEntries([...new Set(rs.map((r) => r.family))].map((f) => {
        const mine = rs.filter((r) => r.family === f);
        return [f, { per1000: byItem(mine, rate), verifiedPer1000: byItem(mine, verifiedRate) }];
      })),
      kinds,
    });
  }
  return out;
}

/**
 * The readings of `cand` and `other` that have a partner in the other arm: same item, same reader, same run. A failed
 * call on one side then drops the other side's reading too, so the two arms are read by the same mixture of readers.
 */
export function matchedNovice(records: NoviceRecord[], cand: Arm, other: Arm): NoviceRecord[] {
  const key = (r: NoviceRecord) => `${r.item}\u0000${r.family}\u0000${r.run}`;
  const keys = (arm: Arm) => new Set(records.filter((r) => r.arm === arm).map(key));
  const [a, b] = [keys(cand), keys(other)];
  return records.filter((r) => (r.arm === cand || r.arm === other) && a.has(key(r)) && b.has(key(r)));
}

/**
 * How many readings `reader` has of the two arms on `items` (each item, arm and run once) and how many it should have.
 * Bar 2 pools only the readers that have all of them (PROTOCOL.md, amendment 3).
 */
export function readerReadings(records: NoviceRecord[], reader: Reader, cand: Arm, other: Arm, items: string[], runs: number): { have: number; of: number } {
  const want = new Set(items);
  const have = new Set(records.filter((r) => r.family === reader && (r.arm === cand || r.arm === other) && want.has(r.item) && r.run <= runs).map((r) => `${r.item}\u0000${r.arm}\u0000${r.run}`)).size;
  return { have, of: want.size * runs * 2 };
}

export interface MetricsArm { arm: Arm; items: number; words: number; gulpease: number; longSentences: number; examples: number; sentenceWords: number; shortSentences: number }

export function metricsByArm(metrics: Map<string, Map<Arm, TextMetrics>>, arms: Arm[], itemFilter?: Set<string>): MetricsArm[] {
  return arms.flatMap((arm) => {
    const ms = [...metrics.entries()].filter(([it]) => !itemFilter || itemFilter.has(it)).map(([, m]) => m.get(arm)).filter((m): m is TextMetrics => !!m);
    if (!ms.length) return [];
    const avg = (f: (m: TextMetrics) => number | null) => mean(ms.map(f).filter((x): x is number => x !== null));
    // The sentence shape pools the sentences of every item, as the protocol's figures do (amendment 5).
    const sum = (f: (m: TextMetrics) => number) => ms.reduce((a, m) => a + f(m), 0);
    const n = sum((m) => m.shape.sentences);
    return [{ arm, items: ms.length, words: avg((m) => m.words), gulpease: avg((m) => m.gulpease), longSentences: avg((m) => m.longSentences), examples: avg((m) => m.examples), sentenceWords: n ? sum((m) => m.shape.words) / n : NaN, shortSentences: n ? sum((m) => m.shape.short) / n : NaN }];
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

/**
 * The split scores.json was computed on, read from the items it scored (its own `split` field says only what run.py
 * was asked for). Several splits are joined with "+"; null when it scored nothing.
 */
export function studentsSplit(scores: unknown, splitOf: (item: string) => string | undefined): string | null {
  const s = scores as { arms?: Record<string, Record<string, { items?: Record<string, unknown> }>>; counted?: Record<string, { items?: Record<string, unknown> }> } | null;
  const ids = new Set<string>();
  for (const byModel of Object.values(s?.arms ?? {})) for (const m of Object.values(byModel ?? {})) for (const id of Object.keys(m?.items ?? {})) ids.add(id);
  for (const m of Object.values(s?.counted ?? {})) for (const id of Object.keys(m?.items ?? {})) ids.add(id);
  if (!ids.size) return null;
  return [...new Set([...ids].map((id) => splitOf(id) ?? 'unknown'))].sort().join('+');
}

/** Points of `cand` above `other`, pooled over the students, or null when not measured. */
export function studentLead(scores: unknown, cand: Arm, other: Arm): number | null {
  const [a, b] = [cand, other].sort();
  const row = studentComparisons(scores).find((c) => c.pair === `${a}-vs-${b}`);
  if (!row || row.pooled === null) return null;
  return cand === a ? row.pooled : -row.pooled;
}

/** A bar measured under two rules that disagree reads "MISS under the original rule, PASS under the amended one". */
export type Status = 'PASS' | 'MISS' | 'n/a' | 'info' | `${'PASS' | 'MISS'} under the original rule, ${'PASS' | 'MISS'} under the amended one`;
export interface PassLine { bar: string; status: Status; detail: string }

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const num = (x: number) => x.toFixed(1);

/**
 * Bar 2 is decided on the verified stuck points (quote found in the text) per 1,000 words; the verified count per
 * section and the raw count are shown beside it. `readers` are the readers pooled.
 */
export interface NovicePair { verified: { cand: number; other: number }; raw: { cand: number; other: number }; perSection?: { cand: number; other: number }; readers?: Reader[] }

/** One reader against one arm: its rates on the paired readings (null when none pair up) and how many readings it has. */
export interface ReaderPair { pair: NovicePair | null; readings: { have: number; of: number } }

/** Notes on readers whose family is close to the texts or to the pipeline. */
export const READER_NOTES: Partial<Record<Reader, string>> = {
  haiku: "the writer's family, not counted",
  gpt: "the family of the pipeline's student pass",
};

export interface PassInputs {
  candidate: Arm;
  /** The non-Claude judge families that ran. */
  families: Family[];
  comparisons: ComparisonResult[];
  /** The textbook comparison on the items whose textbook passage is not a partial match (sensitivity line). */
  textbookFull: ComparisonResult | null;
  /**
   * Novice stuck points per 1,000 words, pooled over the readers outside Claude that have every reading of both arms,
   * keyed by the other arm.
   */
  novice: Map<Arm, NovicePair | null>;
  /**
   * The same pooled over every reader outside Claude, partial readings included: the rule in force when round 1 was
   * measured, shown beside the amended rule. Without it bar 2 has one line per arm.
   */
  noviceOriginal?: Map<Arm, NovicePair | null>;
  /** Shown in place of "not measured" when no reader has every reading. */
  noviceNote?: string | null;
  /** The same per reader, incomplete readers and the writer's family (haiku) included: shown as info, never a verdict. */
  noviceByReader?: Map<Reader, Map<Arm, ReaderPair>>;
  /** Gulpease on the items both arms have, keyed by the other arm. */
  gulpease: Map<Arm, { cand: number; other: number } | null>;
  /** Points of the candidate above each arm on the small students' counted questions. */
  students: Map<Arm, number | null>;
  /** Why the student numbers are left out (scores.json of another split), shown in place of "not measured". */
  studentsNote?: string | null;
  /** Blocker + major findings of the candidate and of `current` per item, or null when there are none. */
  correctness: CorrectnessRow[] | null;
}

/**
 * The lines of the teaching jury (bar 1 of PROTOCOL.md and amendment 2), numbered `n`. With `others`, the length lines
 * cover only the comparisons with those arms.
 */
function juryLines(p: PassInputs, n: string, others?: Arm[]): PassLine[] {
  const lines: PassLine[] = [];
  const pooled = (other: Arm) => p.comparisons.find((c) => c.other === other)?.rows.find((r) => r.family === POOLED) ?? null;
  const vs = <T extends Arm>(arms: T[]) => arms.filter((a) => a !== p.candidate);
  const winLine = (bar: string, threshold: number, r: ReturnType<typeof pooled>): PassLine => (r
    ? { bar, status: r.winRate >= threshold && r.lo > 0.5 ? 'PASS' : 'MISS', detail: `${pct(r.winRate)} [${pct(r.lo)}, ${pct(r.hi)}], ${r.items} items` }
    : { bar, status: 'n/a', detail: 'no verdicts' });
  for (const [other, threshold] of ([['current', 0.7], ['human-it', 0.75], ['textbook', 0.6]] as [Arm, number][]).filter(([a]) => a !== p.candidate)) {
    lines.push(winLine(`${n}. Jury pooled: beats ${other} ≥ ${pct(threshold)}, lower bound > 50%${other === 'textbook' ? ' (items that have it)' : ''}`, threshold, pooled(other)));
  }
  if (p.candidate !== 'textbook') {
    const r = p.textbookFull?.rows.find((x) => x.family === POOLED) ?? null;
    const line = winLine(`${n}. Sensitivity: beats textbook ≥ 60.0%, lower bound > 50%, on items whose textbook match is not partial`, 0.6, r);
    lines.push({ ...line, status: line.status === 'n/a' ? 'n/a' : 'info', detail: `${line.status === 'n/a' ? '' : `${line.status === 'PASS' ? 'meets' : 'misses'} it: `}${line.detail}` });
  }
  for (const other of vs(['current', 'human-it'] as Arm[])) {
    const c = p.comparisons.find((x) => x.other === other);
    const fams = p.families.map((f) => ({ f, r: c?.rows.find((r) => r.family === f) }));
    const have = fams.filter((x) => x.r);
    lines.push({
      bar: `${n}. Each judge family prefers it over ${other}`,
      status: have.some((x) => x.r!.winRate <= 0.5) ? 'MISS' : have.length < 3 || have.length < fams.length ? 'n/a' : 'PASS',
      detail: fams.map((x) => `${x.f} ${x.r ? pct(x.r.winRate) : 'none'}`).join(', '),
    });
  }
  for (const c of p.comparisons.filter((x) => !others || others.includes(x.other))) {
    const r = c.rows.find((x) => x.family === POOLED);
    if (!r) continue;
    const bar = `${n}. Not only longer: length-controlled pooled win rate over ${c.other} > 50%`;
    const sub = (name: string, x: Subset) => `${name} ${x.winRate === null ? '–' : pct(x.winRate)} of ${x.pairs} pairs`;
    if (r.lengthControlled === null) {
      lines.push({ bar, status: 'n/a', detail: `no fit: ${r.noFit}; ${sub(`${p.candidate} shorter`, r.shorter)}, ${sub('within ±15%', r.similar)} (length ratio ${r.lengthRatio.toFixed(2)})` });
    } else {
      lines.push({ bar, status: r.lengthControlled > 0.5 ? 'PASS' : 'MISS', detail: `${pct(r.lengthControlled)} at equal length (raw ${pct(r.winRate)}, length ratio ${r.lengthRatio.toFixed(2)})` });
    }
  }
  return lines;
}

/** The pass bar of PROTOCOL.md, line by line. Claude is never in the pooled numbers. */
export function passBar(p: PassInputs): PassLine[] {
  const lines: PassLine[] = juryLines(p, '1');
  const vs = <T extends Arm>(arms: T[]) => arms.filter((a) => a !== p.candidate);
  type Pair = { cand: number; other: number };
  const relative = (bar: string, v: Pair | null | undefined, ok: (v: Pair) => boolean, show: (v: Pair) => string) =>
    lines.push(v ? { bar, status: ok(v) ? 'PASS' : 'MISS', detail: show(v) } : { bar, status: 'n/a', detail: 'not measured' });
  const against = (v: Pair) => `${num(v.cand)} against ${num(v.other)}`;
  const fewer = (v: Pair) => {
    if (v.other === 0) return v.cand === 0 ? 'no change, both 0' : `the other has 0`;
    return v.cand <= v.other ? `${pct(1 - v.cand / v.other)} fewer` : `${pct(v.cand / v.other - 1)} more`;
  };
  const noviceDetail = (v: NovicePair) => [
    `verified ${against(v.verified)} (${fewer(v.verified)})`,
    ...(v.perSection ? [`per section ${against(v.perSection)} (${fewer(v.perSection)})`] : []),
    `raw ${against(v.raw)} (${fewer(v.raw)})`,
    ...(v.readers ? [`readers ${v.readers.join(', ')}`] : []),
  ].join('; ');
  const notMeasured = p.noviceNote ?? 'not measured';
  // EPS: one verified stuck point in 180 words against one in 126 is exactly 30% fewer.
  const bar2 = (v: NovicePair) => (v.verified.cand <= 0.7 * v.verified.other + EPS ? 'PASS' : 'MISS');
  for (const other of vs(['current', 'human-it'] as Arm[])) {
    const v = p.novice.get(other);
    const bar = `2. Novice: at least 30% fewer verified stuck points per 1,000 words than ${other}`;
    const amended: PassLine = v ? { bar, status: bar2(v), detail: noviceDetail(v) } : { bar, status: 'n/a', detail: notMeasured };
    if (!p.noviceOriginal) {
      lines.push(amended);
      continue;
    }
    // Amendment 3 changed the pooling after round 1 was measured: the bar shows both rules and says where they differ.
    const o = p.noviceOriginal.get(other) ?? null;
    const original: PassLine = o ? { bar, status: bar2(o), detail: noviceDetail(o) } : { bar, status: 'n/a', detail: 'not measured' };
    const both = [original.status, amended.status];
    const status: Status = both.every((s) => s === 'PASS' || s === 'MISS') && original.status !== amended.status
      ? `${original.status as 'PASS' | 'MISS'} under the original rule, ${amended.status as 'PASS' | 'MISS'} under the amended one`
      : amended.status;
    const short = (l: PassLine, x: NovicePair | null) => (x ? fewer(x.verified) : l.detail);
    lines.push({ bar, status, detail: `original rule ${short(original, o)}, amended rule ${short(amended, v ?? null)}; both rows below` });
    lines.push({ ...original, bar: `2. Original rule (every reader outside Claude, partial readings included): than ${other}` });
    lines.push({ ...amended, bar: `2. Amended rule (amendment 3: readers outside Claude with every reading): than ${other}` });
  }
  if (p.candidate !== 'textbook') {
    const v = p.novice.get('textbook');
    lines.push({ bar: '2. Novice against textbook (no threshold)', status: v ? 'info' : 'n/a', detail: v ? noviceDetail(v) : notMeasured });
  }
  for (const [reader, byArm] of p.noviceByReader ?? []) {
    for (const [other, { pair, readings: n }] of byArm) {
      if (other === p.candidate || !n.have) continue;
      const writer = WRITER_FAMILY_READERS.includes(reader);
      const readings = `${n.have} of ${n.of} readings, ${writer ? 'never pooled' : n.have === n.of ? 'pooled' : 'not pooled under the amended rule'}`;
      lines.push({ bar: `2. Novice, ${reader}${READER_NOTES[reader] ? ` (${READER_NOTES[reader]})` : ''}: against ${other}`, status: 'info', detail: pair ? `${readings}; ${noviceDetail(pair)}` : `${readings}; no reading of one arm has its partner in the other` });
    }
  }
  for (const other of vs(['current', 'human-it'] as Arm[])) {
    const lead = p.students.get(other) ?? null;
    const bar = `3. Small students: at least 5 points above ${other}`;
    lines.push(lead === null ? { bar, status: 'n/a', detail: p.studentsNote ?? 'not measured' } : { bar, status: lead >= 5 ? 'PASS' : 'MISS', detail: `${lead >= 0 ? '+' : ''}${num(lead)} points` });
  }
  if (p.candidate !== 'textbook') {
    const lead = p.students.get('textbook') ?? null;
    lines.push({ bar: '3. Small students against textbook (no threshold)', status: lead === null ? 'n/a' : 'info', detail: lead === null ? p.studentsNote ?? 'not measured' : `${lead >= 0 ? '+' : ''}${num(lead)} points` });
  }
  if (p.candidate !== 'current') relative('4. Gulpease at least 5 points above current', p.gulpease.get('current'), (v) => v.cand >= v.other + 5, against);
  if (p.candidate !== 'human-it') relative('4. Gulpease not below human-it', p.gulpease.get('human-it'), (v) => v.cand >= v.other, against);
  const bar5 = '5. No more blocker or major correctness findings than current';
  if (!p.correctness?.length) lines.push({ bar: bar5, status: 'n/a', detail: 'no review findings for this arm on this split' });
  else {
    const [cur, nw] = [p.correctness.reduce((a, r) => a + r.current, 0), p.correctness.reduce((a, r) => a + r.new, 0)];
    lines.push({ bar: bar5, status: nw <= cur ? 'PASS' : 'MISS', detail: `${nw} against ${cur} on ${p.correctness.length} items` });
  }
  return lines;
}

export interface RegisterPassInputs extends PassInputs {
  /** The candidate against each other arm with the register prompt. */
  register: ComparisonResult[];
  /** Metrics of the candidate and of the other arms, each over the items the candidate has. */
  metrics: MetricsArm[];
}

/** Amendment 5, bar 3: the range of the mean words per sentence and the largest share of sentences under 10 words. */
export const SHAPE_BAR = { minWords: 18, maxWords: 36, maxShort: 0.25 };

/** The register-jury line against `other` (amendments 5 and 6): the pooled win rate must reach `threshold`. */
function registerLine(p: RegisterPassInputs, other: Arm, threshold: number, bar: string): PassLine {
  const r = p.register.find((c) => c.other === other)?.rows.find((x) => x.family === POOLED) ?? null;
  return r ? { bar, status: r.winRate >= threshold ? 'PASS' : 'MISS', detail: `${pct(r.winRate)} [${pct(r.lo)}, ${pct(r.hi)}], ${r.items} items` } : { bar, status: 'n/a', detail: 'no verdicts' };
}

/** Amendment 5 bar 3 (amendment 6 bar 7), numbered `n`. */
function shapeLine(p: RegisterPassInputs, n: string): PassLine {
  const cand = p.metrics.find((m) => m.arm === p.candidate);
  const { minWords, maxWords, maxShort } = SHAPE_BAR;
  const bar = `${n}. Sentence shape: ${minWords} to ${maxWords} words per sentence, at most ${pct(maxShort)} under 10 words`;
  if (!cand || !Number.isFinite(cand.sentenceWords) || !Number.isFinite(cand.shortSentences)) return { bar, status: 'n/a', detail: 'not measured' };
  const ok = cand.sentenceWords >= minWords && cand.sentenceWords <= maxWords && cand.shortSentences <= maxShort;
  const others = p.metrics.filter((m) => m.arm !== p.candidate).map((m) => `${m.arm} ${num(m.sentenceWords)}, ${pct(m.shortSentences)}`).join('; ');
  return { bar, status: ok ? 'PASS' : 'MISS', detail: `${num(cand.sentenceWords)} words, ${pct(cand.shortSentences)} under 10 words, ${cand.items} items${others ? ` (${others})` : ''}` };
}

function studentsLine(p: PassInputs, n: string): PassLine {
  const lead = p.students.get('current') ?? null;
  const bar = `${n}. Small students: no lower than current`;
  return lead === null ? { bar, status: 'n/a', detail: p.studentsNote ?? 'not measured' } : { bar, status: lead >= 0 ? 'PASS' : 'MISS', detail: `${lead >= 0 ? '+' : ''}${num(lead)} points` };
}

function correctnessLine(p: PassInputs, n: string): PassLine {
  const bar = `${n}. No more blocker or major correctness findings than current`;
  if (!p.correctness?.length) return { bar, status: 'n/a', detail: 'no review findings for this arm on this split' };
  const [cur, nw] = [p.correctness.reduce((a, r) => a + r.current, 0), p.correctness.reduce((a, r) => a + r.new, 0)];
  return { bar, status: nw <= cur ? 'PASS' : 'MISS', detail: `${nw} against ${cur} on ${p.correctness.length} items` };
}

/** Gulpease against current and human-it, and the share of long sentences: information only. */
function informationLines(p: RegisterPassInputs): PassLine[] {
  const lines: PassLine[] = [];
  for (const other of ['current', 'human-it'] as Arm[]) {
    const g = p.gulpease.get(other);
    lines.push({ bar: `Gulpease against ${other} (information)`, status: g ? 'info' : 'n/a', detail: g ? `${num(g.cand)} against ${num(g.other)}` : 'not measured' });
  }
  const cand = p.metrics.find((m) => m.arm === p.candidate);
  if (cand && Number.isFinite(cand.longSentences)) lines.push({ bar: 'Sentences over 40 words (information)', status: 'info', detail: p.metrics.map((m) => `${m.arm} ${pct(m.longSentences)}`).join(', ') });
  return lines;
}

/**
 * The pass bar of amendment 5, for a register round (`new-r3`). Gulpease and the share of long sentences are shown as
 * information and decide nothing. Claude is never in the pooled numbers.
 */
export function passBarRegister(p: RegisterPassInputs): PassLine[] {
  const lines: PassLine[] = [];
  for (const [other, threshold] of [['new', 0.7], ['current', 0.5], ['human-it', 0.5], ['textbook', 0.5]] as [Arm, number][]) {
    lines.push(registerLine(p, other, threshold, `1. Register jury pooled: ${other === 'new' ? 'beats round 1 (new)' : `reaches against ${other}`} ≥ ${pct(threshold)}`));
  }
  lines.push(...juryLines(p, '2', ['current', 'human-it', 'textbook']));
  lines.push(shapeLine(p, '3'));
  const novice = p.novice.get('current');
  const round1 = p.novice.get('new');
  const noviceBar = '4. Novice: no more verified stuck points per 1,000 words than current';
  lines.push(novice
    ? { bar: noviceBar, status: novice.verified.cand <= novice.verified.other + EPS ? 'PASS' : 'MISS', detail: `${num(novice.verified.cand)} against ${num(novice.verified.other)}${round1 ? `; round 1 (new) ${num(round1.verified.other)} on the items both rounds have` : ''}${novice.readers ? `; readers ${novice.readers.join(', ')}` : ''}` }
    : { bar: noviceBar, status: 'n/a', detail: p.noviceNote ?? 'not measured' });
  lines.push(studentsLine(p, '5'), correctnessLine(p, '6'), ...informationLines(p));
  return lines;
}

/** One section of the candidate for the length bar: its depth, its words by budgetWords (the builder's count) on its source text. */
export interface BudgetSection { item: string; depth: SectionDepth | null; words: number }

export interface LengthPassInputs extends RegisterPassInputs {
  /** The candidate's sections, counted the way the builder counts its budget. */
  budget: BudgetSection[];
  /** Items of the run; a section the candidate has no text for fails both length bars. */
  total: number;
  /** Mean words per section (the harness count, countWords) of the candidate and of `current`, on the items both have. */
  meanWords: { cand: number; other: number; items: number } | null;
}

/** Amendment 6, bar 1, as amendment 7 sets it: the mean words per section may be at most this many times `current`'s (1.2 before). */
export const MEAN_WORDS_FACTOR = 1.35;

/**
 * The pass bar of amendment 6 as amended by 7, for a length round (`new-r4`): length, the register jury (against round 3 too), the teaching
 * jury, the novice reader, the small students, correctness and the sentence shape. Gulpease and the teaching jury against
 * round 3 are information. Claude is never in the pooled numbers.
 */
/** Amendment 6 bar 1 (amendment 8 bar 1): every section at most BUDGET_SLACK over the limit of its depth, the over ones listed. */
function sectionsLine(p: Pick<LengthPassInputs, 'budget' | 'total'>): PassLine {
  const limitOf = (d: SectionDepth) => Math.round(budgetLimit(d) * (1 + BUDGET_SLACK));
  const counted = p.budget.filter((b) => b.depth !== null);
  const over = counted.filter((b) => overBudget(b.words, b.depth!));
  const sectionsBar = `1. Length: every section at most ${pct(BUDGET_SLACK)} over the limit of its depth (deep ${limitOf('deep')}, standard ${limitOf('standard')}, brief ${limitOf('brief')} words, the builder's count)`;
  return !counted.length
    ? { bar: sectionsBar, status: 'n/a', detail: 'no section with a depth' }
    : { bar: sectionsBar, status: over.length || counted.length < p.total ? 'MISS' : 'PASS', detail: `${counted.length - over.length} of ${p.total} within${over.length ? `; over: ${over.map((b) => `${b.item} ${b.words} (${b.depth}, ${limitOf(b.depth!)})`).join(', ')}` : ''}${counted.length < p.budget.length ? `; ${p.budget.length - counted.length} without a depth in the manifest` : ''}${p.budget.length < p.total ? `; ${p.total - p.budget.length} without a text` : ''}` };
}

export function passBarLength(p: LengthPassInputs): PassLine[] {
  const lines: PassLine[] = [];
  lines.push(sectionsLine(p));
  const meanBar = `1. Length: mean words per section at most ${MEAN_WORDS_FACTOR} times current (harness count)`;
  const m = p.meanWords;
  lines.push(m ? { bar: meanBar, status: m.items === p.total && m.cand <= MEAN_WORDS_FACTOR * m.other + EPS ? 'PASS' : 'MISS', detail: `${Math.round(m.cand)} against ${Math.round(m.other)} (${(m.cand / m.other).toFixed(2)} times), ${m.items} of ${p.total} items` } : { bar: meanBar, status: 'n/a', detail: 'not measured' });
  for (const [other, threshold] of [['new-r3', 0.4], ['current', 0.5], ['human-it', 0.5], ['textbook', 0.5]] as [Arm, number][]) {
    lines.push(registerLine(p, other, threshold, `2. Register jury pooled: ${other === 'new-r3' ? 'against round 3 (new-r3)' : `against ${other}`} ≥ ${pct(threshold)}`));
  }
  lines.push(...juryLines(p, '3', ['current', 'human-it', 'textbook']));
  const novice = p.novice.get('current');
  const noviceBar = '4. Novice: no more verified stuck points per 1,000 words than current';
  lines.push(novice
    ? { bar: noviceBar, status: novice.verified.cand <= novice.verified.other + EPS ? 'PASS' : 'MISS', detail: `${num(novice.verified.cand)} against ${num(novice.verified.other)}${novice.perSection ? `; per section ${num(novice.perSection.cand)} against ${num(novice.perSection.other)}` : ''}${novice.readers ? `; readers ${novice.readers.join(', ')}` : ''}` }
    : { bar: noviceBar, status: 'n/a', detail: p.noviceNote ?? 'not measured' });
  lines.push(studentsLine(p, '5'), correctnessLine(p, '6'), shapeLine(p, '7'));
  const r3 = p.comparisons.find((c) => c.other === 'new-r3')?.rows.find((x) => x.family === POOLED) ?? null;
  lines.push({ bar: 'Teaching jury pooled against round 3 (new-r3) (information)', status: r3 ? 'info' : 'n/a', detail: r3 ? `${pct(r3.winRate)} [${pct(r3.lo)}, ${pct(r3.hi)}], ${r3.items} items` : 'no verdicts' });
  lines.push(...informationLines(p));
  return lines;
}

/** One section of a tightening round (amendment 8): its budget words before and after the one tightening call. */
export interface TightenedSection { item: string; depth: SectionDepth | null; before: number; after: number; ran: boolean; kept: boolean; note: string | null }

/** A blocker or major finding of the review of a tightened section that the review of its round-3 text did not have. */
export interface NewFinding { item: string; severity: string; quote: string; message: string; quoteInOriginal: boolean }

export interface TightenPassInputs extends RegisterPassInputs {
  budget: BudgetSection[];
  total: number;
  meanWords: { cand: number; other: number; items: number } | null;
  /** Every section of the round, with what the tightening call did to it. */
  sections: TightenedSection[];
  /** The new findings on the tightened sections; null when a tightened section has no review. */
  newFindings: NewFinding[] | null;
  /** The share of the short sentences that are box labels ("**Teorema** (legge di Hess)."), for the note on bar 7. */
  shortLabels: { short: number; labels: number } | null;
}

/** The arm a tightening round was built from (amendment 8: `new-r5` from `new-r3`). */
const TIGHTEN_SOURCE: Arm = 'new-r3';

/**
 * The pass bar of amendment 8, for a tightening round (`new-r5`): round 3's texts, each section over its budget tightened
 * once. The register line against round 3 counts only the tightened sections (the others are round 3's text), and so does
 * the second correctness line. The mean length is information. Claude is never in the pooled numbers.
 */
export function passBarTighten(p: TightenPassInputs): PassLine[] {
  const lines: PassLine[] = [sectionsLine(p)];
  const tightened = p.sections.filter((x) => x.kept).map((x) => x.item);
  const named = tightened.length ? tightened.join(', ') : 'none';
  const r3 = registerLine(p, TIGHTEN_SOURCE, 0.4, `2. Register jury pooled, on the tightened sections: against round 3 (${TIGHTEN_SOURCE}) ≥ ${pct(0.4)}`);
  lines.push({ ...r3, detail: `${r3.detail}; tightened: ${named}` });
  for (const other of ['current', 'human-it', 'textbook'] as Arm[]) lines.push(registerLine(p, other, 0.5, `2. Register jury pooled: against ${other} ≥ ${pct(0.5)}`));
  lines.push(...juryLines(p, '3', ['current', 'human-it', 'textbook']));
  const novice = p.novice.get('current');
  const source = p.novice.get(TIGHTEN_SOURCE);
  const noviceBar = '4. Novice: no more verified stuck points per 1,000 words than current';
  lines.push(novice
    ? { bar: noviceBar, status: novice.verified.cand <= novice.verified.other + EPS ? 'PASS' : 'MISS', detail: `${num(novice.verified.cand)} against ${num(novice.verified.other)}${source ? `; round 3 (${TIGHTEN_SOURCE}) ${num(source.verified.other)}` : ''}${novice.readers ? `; readers ${novice.readers.join(', ')}` : ''}` }
    : { bar: noviceBar, status: 'n/a', detail: p.noviceNote ?? 'not measured' });
  lines.push(studentsLine(p, '5'), correctnessLine(p, '6'));
  const bar6 = `6. On the tightened sections, no blocker or major finding that round 3 (${TIGHTEN_SOURCE}) did not have`;
  lines.push(p.newFindings === null
    ? { bar: bar6, status: 'n/a', detail: 'a tightened section has no review' }
    : { bar: bar6, status: p.newFindings.length ? 'MISS' : 'PASS', detail: `${p.newFindings.length} new on ${tightened.length} sections${p.newFindings.length ? `: ${p.newFindings.map((f) => `${f.item} (${f.severity}${f.quoteInOriginal ? ', quoting text round 3 has too' : ''})`).join(', ')}` : ''}` });
  const shape = shapeLine(p, '7');
  const l = p.shortLabels;
  lines.push(l && l.short ? { ...shape, detail: `${shape.detail}; ${l.labels} of the ${l.short} sentences under 10 words are box labels such as "**Teorema** (legge di Hess)."` } : shape);
  const m = p.meanWords;
  lines.push({ bar: 'Mean words per section against current (information, no cap)', status: m ? 'info' : 'n/a', detail: m ? `${Math.round(m.cand)} against ${Math.round(m.other)} (${(m.cand / m.other).toFixed(2)} times), ${m.items} of ${p.total} items` : 'not measured' });
  const teach = p.comparisons.find((c) => c.other === TIGHTEN_SOURCE)?.rows.find((x) => x.family === POOLED) ?? null;
  lines.push({ bar: `Teaching jury pooled against round 3 (${TIGHTEN_SOURCE}), on the tightened sections (information)`, status: teach ? 'info' : 'n/a', detail: teach ? `${pct(teach.winRate)} [${pct(teach.lo)}, ${pct(teach.hi)}], ${teach.items} items` : 'no verdicts' });
  lines.push(...informationLines(p));
  return lines;
}
