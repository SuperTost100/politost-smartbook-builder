import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { CRITERION_KEYS, candidateScore, combineOrders } from './jury.ts';
import { quotaNotice, type Caller } from './models.ts';
import { compare, studentLead, type JuryRecord } from './report.ts';
import { parseOptions, run } from './run.ts';

let q: string;
beforeEach(() => {
  q = mkdtempSync(join(tmpdir(), 'quality-'));
  const item = (id: string, split: string) => ({ id, split, book: 'analisi-1', projectId: 'p', chapter: 7, chapterTitle: 'Calcolo differenziale', nodeId: `node-${id}`, title: 'Derivata', depth: 'deep', objectives: ['Calcolare derivate'] });
  writeFileSync(join(q, 'manifest.json'), JSON.stringify({ items: [item('a', 'dev'), item('b', 'dev'), item('c', 'test')] }));
  writeFileSync(join(q, 'context.json'), JSON.stringify({ booksCommit: 'abc', items: Object.fromEntries(['a', 'b', 'c'].map((id) => [id, { bookTitle: 'Analisi', prerequisites: ['Limiti'] }])) }));
  mkdirSync(join(q, 'arms/current'), { recursive: true });
  for (const id of ['a', 'b', 'c']) writeFileSync(join(q, 'arms/current', `${id}.md`), `## p2 | Derivata\n\n:::example{id="7.1"}\nTesto corrente ${id}, con una frase.\n:::\n`);
  for (const id of ['a', 'b']) {
    mkdirSync(join(q, 'baseline', id), { recursive: true });
    writeFileSync(join(q, 'baseline', id, 'human-it.md'), `**Esempio.** Testo umano ${id} molto più lungo, con molte parole in più. Seconda frase.\n`);
  }
});
afterEach(() => rmSync(q, { recursive: true, force: true }));

const verdict = (overall: string) => JSON.stringify({ criteria: Object.fromEntries(CRITERION_KEYS.map((k) => [k, { quoteA: 'x', quoteB: 'y', winner: overall }])), overall, confidence: 0.8 });

test('scores: a tie is half, and a verdict that flips with the order is a tie', () => {
  assert.equal(candidateScore('A', true), 1);
  assert.equal(candidateScore('A', false), 0);
  assert.equal(candidateScore('tie', true), 0.5);
  assert.deepEqual(combineOrders(1, 0), { score: 0.5, flip: true });
  assert.deepEqual(combineOrders(1, 1), { score: 1, flip: false });
  assert.deepEqual(combineOrders(1, 0.5), { score: 0.75, flip: false });
});

test('compare pools gpt, gemini and grok and keeps Claude apart', () => {
  const v = (overall: 'A' | 'B') => JSON.parse(verdict(overall));
  const records: JuryRecord[] = [];
  for (const item of ['a', 'b']) {
    for (const family of ['gpt', 'gemini', 'grok', 'claude'] as const) {
      // Everyone prefers the candidate in both orders, except Claude, which always picks text A.
      records.push({ item, other: 'current', family, candidateIsA: true, verdict: v('A') });
      records.push({ item, other: 'current', family, candidateIsA: false, verdict: v(family === 'claude' ? 'A' : 'B') });
    }
  }
  const c = compare('new', 'current', records, () => 100, ['gpt', 'gemini', 'grok', 'claude']);
  const row = (f: string) => c.rows.find((r) => r.family === f)!;
  assert.equal(row('pooled').winRate, 1);
  assert.equal(row('pooled').pairs, 6);
  assert.equal(row('claude').winRate, 0.5);
  assert.equal(row('claude').flipRate, 1);
  assert.equal(row('pooled').criteria.correctness, 1);
  assert.equal(row('pooled').lengthRatio, 1);
});

test('end to end on the dev split with a fake model: cache, retry on bad JSON, report and pass bar', async () => {
  const calls: string[] = [];
  let firstNoviceAnswer = true;
  const fake: Caller = async (spec, prompt) => {
    calls.push(`${spec.family}:${prompt.startsWith('You are an experienced') ? 'jury' : 'novice'}`);
    if (prompt.startsWith('You are an experienced')) {
      // The judge prefers whichever text is the current arm.
      const a = prompt.split('=== TEXT A ===')[1].split('=== END OF TEXT A ===')[0];
      return `Ecco:\n\`\`\`json\n${verdict(a.includes('Testo corrente') ? 'A' : 'B')}\n\`\`\``;
    }
    if (firstNoviceAnswer) {
      firstNoviceAnswer = false;
      return 'not json';
    }
    return JSON.stringify({ stuck: prompt.includes('Testo umano') ? [{ quote: 'Testo umano', kind: 'dense', question: 'Perché?' }, { quote: 'inventata', kind: 'notation', question: '?' }] : [] });
  };
  const opts = parseOptions(['--split', 'dev', '--arms', 'current,human-it', '--judges', 'gpt,grok', '--q', q]);
  const report = (await run(opts, fake))!;
  // 2 items × 1 comparison × 2 judges × 2 orders = 8 jury calls; 2 items × 2 arms × 1 novice family (grok) × 2 runs = 8, plus 1 retry.
  assert.equal(calls.filter((c) => c.endsWith('jury')).length, 8);
  assert.equal(calls.filter((c) => c.endsWith('novice')).length, 9);
  assert.equal(report.unanswered, 0);
  const pooled = report.jury[0].rows.find((r) => r.family === 'pooled')!;
  assert.equal(pooled.winRate, 1);
  assert.ok(pooled.lengthRatio < 1);
  const current = report.novice.find((n) => n.arm === 'current')!;
  const human = report.novice.find((n) => n.arm === 'human-it')!;
  assert.equal(current.per1000, 0);
  assert.equal(human.perSection, 2);
  assert.equal(human.quoteMatch, 0.5);
  assert.ok(report.passBar.some((l) => l.bar.startsWith('2. Novice') && l.bar.endsWith('human-it') && l.status === 'PASS'));
  assert.equal(readFileSync(join(q, 'arms-normalised/current/a.md'), 'utf8'), '**Esempio.** Testo corrente a, con una frase.\n');
  assert.match(readFileSync(join(q, 'report-dev.md'), 'utf8'), /# Quality round: dev split/);

  // A second run answers everything from the cache.
  calls.length = 0;
  await run(opts, fake);
  assert.equal(calls.length, 0);
});

test('a dry run calls nothing', async () => {
  const fake: Caller = async () => {
    throw new Error('called');
  };
  assert.equal(await run(parseOptions(['--split', 'test', '--dry-run', '--q', q]), fake), null);
});

test('Layer 3: the lead of an arm reads the alphabetical pair of students/run.py either way round', () => {
  const scores = { compare: { 'current-vs-new': { 'qwen': { diffPoints: -10 }, pooled: { diffPoints: -8 } } } };
  assert.equal(studentLead(scores, 'new', 'current'), 8);
  assert.equal(studentLead(scores, 'current', 'new'), -8);
  assert.equal(studentLead(scores, 'new', 'human-it'), null);
  assert.equal(studentLead(null, 'new', 'current'), null);
});

test('a quota notice in the answer text is a quota stop, a JSON answer never is', () => {
  assert.equal(quotaNotice('\n⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 4h17m6s.\n'), 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 4h17m6s.');
  assert.equal(quotaNotice('{"stuck": [{"quote": "quota reached", "kind": "dense", "question": "?"}]}'), null);
});
