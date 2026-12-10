import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ollamaContext } from './models.ts';
import { compare, matchedNovice, noviceByArm, passBar, type ComparisonResult, type JuryRecord, type NoviceRecord } from './report.ts';
import { parseOptions } from './run.ts';

const comparison = (other: ComparisonResult['other'], winRate: number, families: string[] = ['gpt', 'gemini', 'qwen']): ComparisonResult => ({
  candidate: 'new',
  other,
  prompt: 'standard',
  notWon: [],
  rows: [...families, 'pooled'].map((family) => ({ family: family as never, items: 10, pairs: 30, winRate, lo: winRate - 0.1, hi: winRate + 0.1, flipRate: 0, criteria: {} as never, lengthRatio: 1, lengthControlled: winRate, slope: 0, noFit: null, shorter: { pairs: 0, items: 0, winRate: null }, similar: { pairs: 0, items: 0, winRate: null } })),
});

test('pass bar: textbook line at 60%, a sensitivity line that never decides, and textbook rows without a threshold', () => {
  const lines = passBar({
    candidate: 'new',
    families: ['gpt', 'gemini', 'qwen'],
    comparisons: [comparison('current', 0.8), comparison('human-it', 0.8), comparison('textbook', 0.65)],
    textbookFull: comparison('textbook', 0.55),
    novice: new Map([['textbook', { verified: { cand: 5, other: 6 }, raw: { cand: 9, other: 6 } }]]),
    gulpease: new Map(),
    students: new Map([['textbook', -2]]),
    correctness: null,
  });
  const find = (start: string) => lines.find((l) => l.bar.startsWith(start))!;
  assert.equal(find('1. Jury pooled: beats textbook').status, 'PASS');
  assert.equal(find('1. Sensitivity').status, 'info');
  assert.match(find('1. Sensitivity').detail, /^misses it/);
  assert.equal(find('1. Each judge family prefers it over current').status, 'PASS');
  assert.equal(find('2. Novice against textbook').status, 'info');
  assert.equal(find('3. Small students against textbook').detail, '-2.0 points');
});

test('pass bar: a judge family that ran but has no verdicts leaves the family line open', () => {
  const lines = passBar({ candidate: 'new', families: ['gpt', 'gemini', 'qwen'], comparisons: [comparison('current', 0.8, ['gpt', 'qwen'])], textbookFull: null, novice: new Map(), gulpease: new Map(), students: new Map(), correctness: null });
  assert.equal(lines.find((l) => l.bar === '1. Each judge family prefers it over current')!.status, 'n/a');
});

test('the local model gets a context in steps of 8,192 and refuses a prompt that does not fit', () => {
  assert.equal(ollamaContext(10_000), 8_192);
  assert.equal(ollamaContext(40_000), 24_576);
  assert.equal(ollamaContext(200_000), null);
});

test('bar 2 compares only readings both arms have: a failed call on one side drops its partner', () => {
  // The case from the review: GPT finds 0 verified points in every text, Qwen 4. With the candidate's Qwen readings and
  // the baseline's GPT readings missing, a plain average would give 0 against 4.
  const r = (arm: 'new' | 'current', family: 'gpt' | 'qwen', item: string): NoviceRecord => ({ item, arm, family, run: 1, stuck: family === 'gpt' ? 0 : 4, verified: family === 'gpt' ? 0 : 4, quoteMatch: 1, kinds: {} });
  const records = [r('new', 'gpt', 'x'), r('new', 'gpt', 'y'), r('current', 'qwen', 'x'), r('current', 'qwen', 'y'), r('new', 'qwen', 'y'), r('current', 'gpt', 'y')];
  const matched = matchedNovice(records, 'new', 'current');
  assert.deepEqual(matched.map((m) => `${m.arm} ${m.family} ${m.item}`).sort(), ['current gpt y', 'current qwen y', 'new gpt y', 'new qwen y']);
  const rows = noviceByArm(matched, () => 1000);
  assert.equal(rows.find((x) => x.arm === 'new')!.verifiedPer1000, rows.find((x) => x.arm === 'current')!.verifiedPer1000);
  assert.deepEqual(matchedNovice([r('new', 'gpt', 'x'), r('current', 'qwen', 'x')], 'new', 'current'), []);
});

test('bar 2 under two rules that disagree says so in its verdict and keeps a row for each rule', () => {
  const pair = (cand: number, readers: ('gpt' | 'qwen')[]) => ({ verified: { cand, other: 100 }, raw: { cand, other: 100 }, perSection: { cand: 29, other: 28 }, readers });
  const lines = passBar({ candidate: 'new', families: [], comparisons: [], textbookFull: null, novice: new Map([['current', pair(69.4, ['gpt'])]]), noviceOriginal: new Map([['current', pair(70.4, ['gpt', 'qwen'])]]), gulpease: new Map(), students: new Map(), correctness: null });
  const bar = lines.filter((l) => l.bar.startsWith('2.') && l.bar.endsWith('current'));
  assert.deepEqual(bar.map((l) => l.status), ['MISS under the original rule, PASS under the amended one', 'MISS', 'PASS']);
  assert.equal(bar[0].detail, 'original rule 29.6% fewer, amended rule 30.6% fewer; both rows below');
  assert.match(bar[1].detail, /per section 29\.0 against 28\.0.*readers gpt, qwen$/);
  assert.match(bar[2].detail, /readers gpt$/);
});

test('a zero novice baseline prints no NaN or Infinity', () => {
  const line = (cand: number, other: number) => passBar({ candidate: 'new', families: [], comparisons: [], textbookFull: null, novice: new Map([['current', { verified: { cand, other }, raw: { cand, other } }]]), gulpease: new Map(), students: new Map(), correctness: null }).find((l) => l.bar.includes('than current'))!.detail;
  assert.match(line(0, 0), /no change, both 0/);
  assert.match(line(2, 0), /the other has 0/);
  assert.doesNotMatch(line(2, 0) + line(0, 0), /NaN|Infinity/);
});

test('a reader whose readings never pair up keeps its line with its count, outside the pool', () => {
  const lines = passBar({ candidate: 'new', families: [], comparisons: [], textbookFull: null, novice: new Map(), noviceByReader: new Map([['qwen', new Map([['current', { pair: null, readings: { have: 4, of: 8 } }]])]]), gulpease: new Map(), students: new Map(), correctness: null });
  assert.deepEqual(lines.find((l) => l.bar === '2. Novice, qwen: against current'), { bar: '2. Novice, qwen: against current', status: 'info', detail: '4 of 8 readings, not pooled under the amended rule; no reading of one arm has its partner in the other' });
  assert.equal(lines.find((l) => l.bar.endsWith('than current'))!.status, 'n/a');
});

test('an option given without its value is an error, not the whole split', () => {
  assert.throws(() => parseOptions(['--split', 'test', '--items']), /--items needs a value/);
  assert.throws(() => parseOptions(['--split', 'test', '--items', '--report-only']), /--items needs a value/);
  assert.deepEqual(parseOptions(['--split', 'test', '--items', 'a,b']).items, ['a', 'b']);
});

test('one length ratio for every pair: no length-controlled rate unless that ratio is 1', () => {
  // Two items, the candidate twice as long on both; it wins one and ties the other.
  const records: JuryRecord[] = [];
  for (const [item, second] of [['x', 'B'], ['y', 'A']] as const) {
    records.push({ item, candidate: 'new', other: 'current', family: 'gpt', candidateIsA: true, prompt: 'standard', overall: 'A', criteria: {}, reason: null });
    records.push({ item, candidate: 'new', other: 'current', family: 'gpt', candidateIsA: false, prompt: 'standard', overall: second, criteria: {}, reason: null });
  }
  const rowAt = (ratio: number) => compare('new', 'current', records, (_item, arm) => (arm === 'new' ? 100 * ratio : 100), ['gpt']).rows.find((r) => r.family === 'pooled')!;
  const doubled = rowAt(2);
  assert.equal(doubled.lengthControlled, null);
  const line = passBar({ candidate: 'new', families: [], comparisons: [compare('new', 'current', records, (_item, arm) => (arm === 'new' ? 200 : 100), ['gpt'])], textbookFull: null, novice: new Map(), gulpease: new Map(), students: new Map(), correctness: null }).find((l) => l.bar.startsWith('1. Not only longer'))!;
  assert.equal(line.status, 'n/a');
  assert.match(line.detail, /^no fit: every pair has length ratio 2\.00;/);
  // At equal length the fit is the plain win rate.
  assert.ok(Math.abs(rowAt(1).lengthControlled! - 0.75) < 0.01);
});

test('thresholds hold exactly at the boundary: 15% length difference and 30% fewer stuck points', () => {
  const records: JuryRecord[] = [true, false].map((candidateIsA) => ({ item: 'x', candidate: 'new', other: 'current', family: 'gpt', candidateIsA, prompt: 'standard', overall: candidateIsA ? 'A' : 'B', criteria: {}, reason: null }));
  const row = compare('new', 'current', records, (_item, arm) => (arm === 'new' ? 85 : 100), ['gpt']).rows.find((r) => r.family === 'gpt')!;
  assert.equal(row.similar.pairs, 1);
  // One verified stuck point in 180 words against one in 126, as noviceByArm computes the rates.
  const v = { cand: (1 / 180) * 1000, other: (1 / 126) * 1000 };
  const line = passBar({ candidate: 'new', families: [], comparisons: [], textbookFull: null, novice: new Map([['current', { verified: v, raw: v }]]), gulpease: new Map(), students: new Map(), correctness: null }).find((l) => l.bar.endsWith('than current'))!;
  assert.equal(line.status, 'PASS');
  assert.match(line.detail, /30\.0% fewer/);
});
