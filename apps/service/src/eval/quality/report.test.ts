import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ollamaContext } from './models.ts';
import { passBar, type ComparisonResult } from './report.ts';

const comparison = (other: ComparisonResult['other'], winRate: number, families: string[] = ['gpt', 'gemini', 'qwen']): ComparisonResult => ({
  candidate: 'new',
  other,
  prompt: 'standard',
  notWon: [],
  rows: [...families, 'pooled'].map((family) => ({ family: family as never, items: 10, pairs: 30, winRate, lo: winRate - 0.1, hi: winRate + 0.1, flipRate: 0, criteria: {} as never, lengthRatio: 1, lengthControlled: winRate, slope: 0, shorter: { pairs: 0, items: 0, winRate: null }, similar: { pairs: 0, items: 0, winRate: null } })),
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
  assert.equal(find('1. Jury pooled: new beats textbook').status, 'PASS');
  assert.equal(find('1. Sensitivity').status, 'info');
  assert.match(find('1. Sensitivity').detail, /^misses it/);
  assert.equal(find('1. Each judge family prefers new over current').status, 'PASS');
  assert.equal(find('2. Novice against textbook').status, 'info');
  assert.equal(find('3. Small students against textbook').detail, '-2.0 points');
});

test('pass bar: a judge family that ran but has no verdicts leaves the family line open', () => {
  const lines = passBar({ candidate: 'new', families: ['gpt', 'gemini', 'qwen'], comparisons: [comparison('current', 0.8, ['gpt', 'qwen'])], textbookFull: null, novice: new Map(), gulpease: new Map(), students: new Map(), correctness: null });
  assert.equal(lines.find((l) => l.bar === '1. Each judge family prefers new over current')!.status, 'n/a');
});

test('the local model gets a context in steps of 8,192 and refuses a prompt that does not fit', () => {
  assert.equal(ollamaContext(10_000), 8_192);
  assert.equal(ollamaContext(40_000), 24_576);
  assert.equal(ollamaContext(200_000), null);
});
