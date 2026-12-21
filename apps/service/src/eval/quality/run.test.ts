import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { CRITERION_KEYS, REGISTER_KEYS, candidateScore, combineOrders } from './jury.ts';
import { gulpease } from './metrics.ts';
import { extractJson, quotaNotice, type Caller } from './models.ts';
import { compare, correctnessRow, passBar, passBarLength, passBarRegister, studentLead, studentsSplit, type CorrectnessRow, type JuryRecord } from './report.ts';
import { parseOptions, roundsOf, run } from './run.ts';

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
  const records: JuryRecord[] = [];
  for (const item of ['a', 'b']) {
    for (const family of ['gpt', 'gemini', 'grok', 'claude'] as const) {
      // Everyone prefers the candidate in both orders, except Claude, which always picks text A.
      const rec = (candidateIsA: boolean, overall: 'A' | 'B'): JuryRecord => ({ item, candidate: 'new', other: 'current', family, candidateIsA, prompt: 'standard', overall, criteria: Object.fromEntries(CRITERION_KEYS.map((k) => [k, overall])), reason: null });
      records.push(rec(true, 'A'));
      records.push(rec(false, family === 'claude' ? 'A' : 'B'));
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
  const opts = parseOptions(['--split', 'dev', '--arms', 'current,human-it', '--judges', 'gpt,grok', '--readers', 'grok', '--q', q]);
  const report = (await run(opts, fake))!;
  // 2 items × 1 comparison × 2 judges × 2 orders = 8 jury calls; 2 items × 2 arms × 1 novice family (grok) × 2 runs = 8, plus 1 retry.
  assert.equal(calls.filter((c) => c.endsWith('jury')).length, 8);
  assert.equal(calls.filter((c) => c.endsWith('novice')).length, 9);
  assert.equal(report.missing.main.missing, 0);
  const pooled = report.rounds[0].jury[0].rows.find((r) => r.family === 'pooled')!;
  assert.equal(pooled.winRate, 1);
  assert.equal(pooled.lengthControlled, null);
  assert.ok(pooled.lengthRatio < 1);
  const current = report.novice.find((n) => n.arm === 'current')!;
  const human = report.novice.find((n) => n.arm === 'human-it')!;
  assert.equal(current.per1000, 0);
  assert.equal(human.perSection, 2);
  assert.equal(human.quoteMatch, 0.5);
  assert.equal(human.verifiedPerSection, 1);
  assert.equal(human.byFamily.grok!.verifiedPer1000 * 2, human.byFamily.grok!.per1000);
  assert.ok(report.rounds[0].passBar.some((l) => l.bar.startsWith('2. Novice') && l.bar.endsWith('human-it') && l.status === 'PASS'));
  assert.equal(readFileSync(join(q, 'arms-normalised/current/a.md'), 'utf8'), '**Esempio.** Testo corrente a, con una frase.\n');
  assert.match(readFileSync(join(q, 'report-dev.md'), 'utf8'), /# Quality round: dev split/);

  // A second run answers everything from the cache.
  calls.length = 0;
  await run(opts, fake);
  assert.equal(calls.length, 0);

  // The open prompt has its own cache entries and its own table; the standard verdicts stay as they were.
  const openFake: Caller = async (spec, prompt) => {
    calls.push(`${spec.family}:open`);
    assert.ok(prompt.startsWith('Two texts teach the same topic'));
    assert.ok(!/longer|criteria|intuition/i.test(prompt.split('=== TEXT A ===')[0]));
    const a = prompt.split('=== TEXT A ===')[1].split('=== END OF TEXT A ===')[0];
    // Text A always wins, so every pair flips: a tie for the candidate, listed as not won with both reasons.
    return JSON.stringify({ winner: 'A', reason: `A ${a.includes('Testo corrente') ? 'current' : 'human'}`, quoteA: 'x', quoteB: 'y' });
  };
  calls.length = 0;
  const open = (await run(parseOptions(['--split', 'dev', '--arms', 'current,human-it', '--prompt', 'open', '--judges', 'gpt', '--q', q]), openFake))!;
  assert.equal(calls.length, 4);
  assert.equal(open.rounds[0].jury[0].rows.find((r) => r.family === 'pooled')!.winRate, 1);
  const openPooled = open.rounds[0].open[0].rows.find((r) => r.family === 'pooled')!;
  assert.equal(openPooled.winRate, 0.5);
  assert.equal(openPooled.flipRate, 1);
  assert.equal(open.rounds[0].open[0].notWon.length, 2);
  assert.deepEqual(open.rounds[0].open[0].notWon[0].reasons, ['A current', 'A human']);
  assert.match(readFileSync(join(q, 'report-dev.md'), 'utf8'), /- a, gpt, against human-it: score 0\.5 \(flip\)/);

  // Haiku reads apart: its stuck points never enter the counted novice numbers or the bar-2 verdicts.
  const haikuFake: Caller = async (spec, prompt) => {
    assert.equal(spec.model, 'claude-haiku-5-5');
    return JSON.stringify({ stuck: prompt.includes('Testo corrente') ? [{ quote: 'Testo corrente', kind: 'dense', question: '?' }] : [] });
  };
  const withHaiku = (await run(parseOptions(['--split', 'dev', '--arms', 'current,human-it', '--readers', 'haiku', '--layers', 'novice', '--q', q]), haikuFake))!;
  assert.deepEqual(withHaiku.novice, report.novice);
  assert.equal(withHaiku.noviceWriter.find((n) => n.arm === 'current')!.perSection, 1);
  const line = withHaiku.rounds[0].passBar.find((l) => l.bar.startsWith('2. Novice, haiku') && l.bar.endsWith('human-it'))!;
  assert.equal(line.status, 'info');
  assert.ok(withHaiku.rounds[0].passBar.some((l) => l.bar === '2. Novice: at least 30% fewer verified stuck points per 1,000 words than human-it' && l.status === 'PASS'));
});

test('length subsets: win rate where the candidate is shorter and where it is within 15%', () => {
  const records: JuryRecord[] = [];
  const both = (item: string, overall: 'A' | 'B') => {
    for (const candidateIsA of [true, false]) records.push({ item, candidate: 'new', other: 'current', family: 'gpt', candidateIsA, prompt: 'standard', overall: candidateIsA === (overall === 'A') ? 'A' : 'B', criteria: {}, reason: 'r' });
  };
  both('short', 'A'); // the candidate wins, half as long
  both('even', 'B'); // the candidate loses, 10% longer
  both('long', 'A'); // the candidate wins, twice as long
  const len: Record<string, number> = { short: 50, even: 110, long: 200 };
  const c = compare('new', 'current', records, (item, arm) => (arm === 'new' ? len[item] : 100), ['gpt']);
  const gpt = c.rows.find((r) => r.family === 'gpt')!;
  assert.deepEqual(gpt.shorter, { pairs: 1, items: 1, winRate: 1 });
  assert.deepEqual(gpt.similar, { pairs: 1, items: 1, winRate: 0 });
  assert.deepEqual(gpt.criteria, {});
  assert.notEqual(gpt.lengthControlled, null);
  assert.equal(c.notWon.length, 1);
  assert.equal(c.notWon[0].item, 'even');
});

test('bar 5 sums blocker and major findings; scores.json is labelled by the split of the items it scored', () => {
  const side = (blocker: number, major: number, revId = 'r') => ({ revId, counts: { blocker, major, minor: 7 } });
  const row = correctnessRow({ id: 'x', current: side(1, 2), new: side(0, 1, 'n'), newBeforeFix: side(0, 2, 'n') })!;
  assert.deepEqual(row, { item: 'x', current: 3, new: 1, newBeforeFix: 2, sameRevision: true });
  assert.equal(correctnessRow({ id: 'x', current: side(1, 2) }), null);
  const bar = (rows: CorrectnessRow[]) => passBar({ candidate: 'new', families: [], comparisons: [], textbookFull: null, novice: new Map(), gulpease: new Map(), students: new Map(), correctness: rows }).find((l) => l.bar.startsWith('5.'))!;
  assert.equal(bar([row]).status, 'PASS');
  assert.equal(bar([{ ...row, new: 4 }]).status, 'MISS');
  const splitOf = (id: string) => ({ a: 'dev', c: 'test' })[id];
  assert.equal(studentsSplit({ arms: { new: { qwen: { items: { a: {} } } } } }, splitOf), 'dev');
  assert.equal(studentsSplit({ arms: { new: { qwen: { items: { a: {}, c: {} } } } } }, splitOf), 'dev+test');
  assert.equal(studentsSplit({ arms: {} }, splitOf), null);
});

test('a dry run calls nothing', async () => {
  let calls = 0;
  const fake: Caller = async () => {
    calls++;
    throw new Error('called');
  };
  assert.equal(await run(parseOptions(['--split', 'test', '--dry-run', '--q', q]), fake), null);
  assert.equal(calls, 0);
});

test('two arms with the same text, and the two orders of one text, each get their own answers', async () => {
  // human-it of item a is the current text word for word, so its prompts are the same as current's.
  writeFileSync(join(q, 'baseline/a/human-it.md'), '**Esempio.** Testo corrente a, con una frase.\n');
  const calls: string[] = [];
  const seen = new Map<string, number>();
  const fake: Caller = async (_spec, prompt) => {
    if (!prompt.startsWith('You are an experienced')) {
      calls.push('novice');
      return JSON.stringify({ stuck: [] });
    }
    calls.push('jury');
    const [a, b] = [prompt.split('=== TEXT A ===')[1].split('=== END OF TEXT A ===')[0], prompt.split('=== TEXT B ===')[1].split('=== END OF TEXT B ===')[0]];
    if (a !== b) return verdict(a.includes('Testo corrente') ? 'A' : 'B');
    // Same text on both sides: A, then B. One answer reused for both orders would read as A then A, a flip.
    seen.set(prompt, (seen.get(prompt) ?? 0) + 1);
    return verdict(seen.get(prompt) === 1 ? 'A' : 'B');
  };
  await run(parseOptions(['--split', 'dev', '--arms', 'current', '--layers', 'novice', '--readers', 'qwen', '--q', q]), fake);
  assert.equal(readFileSync(join(q, 'arms-normalised/human-it/a.md'), 'utf8'), readFileSync(join(q, 'arms-normalised/current/a.md'), 'utf8'));
  calls.length = 0;
  const report = (await run(parseOptions(['--split', 'dev', '--arms', 'current,human-it', '--judges', 'qwen', '--readers', 'qwen', '--q', q]), fake))!;
  // 2 items × 2 orders, and 2 items × 2 runs of human-it: none of them answered by a cached answer of another job.
  assert.equal(calls.filter((c) => c === 'jury').length, 4);
  assert.equal(calls.filter((c) => c === 'novice').length, 4);
  assert.equal(report.rounds[0].jury[0].rows.find((r) => r.family === 'qwen')!.flipRate, 0);
  assert.equal(report.missing.main.missing, 0);
  // Every answer is read back as its own job's.
  calls.length = 0;
  await run(parseOptions(['--split', 'dev', '--arms', 'current,human-it', '--judges', 'qwen', '--readers', 'qwen', '--q', q]), fake);
  assert.equal(calls.length, 0);
});

test('the Gulpease bar compares the two arms on the items both have a score for', async () => {
  // b's human-it text is a formula with no prose, so it has no Gulpease score; b's current text is much harder to read.
  writeFileSync(join(q, 'baseline/b/human-it.md'), '$$x = 1$$\n');
  writeFileSync(join(q, 'arms/current/b.md'), '## p2 | Derivata\n\nUna considerazione straordinariamente complicata sull\'incrementabilità differenziale.\n');
  const report = (await run(parseOptions(['--split', 'dev', '--arms', 'current,human-it', '--report-only', '--q', q])))!;
  const g = (arm: string) => gulpease(readFileSync(join(q, 'arms-normalised', arm, 'a.md'), 'utf8'))!;
  assert.equal(gulpease(readFileSync(join(q, 'arms-normalised/human-it/b.md'), 'utf8')), null);
  assert.equal(report.rounds[0].passBar.find((l) => l.bar === '4. Gulpease not below human-it')!.detail, `${g('current').toFixed(1)} against ${g('human-it').toFixed(1)}`);
});

test('a report narrowed with --items leaves bar 3 unmeasured, since scores.json is pooled over the whole split', async () => {
  mkdirSync(join(q, 'students'));
  writeFileSync(join(q, 'students/scores.json'), JSON.stringify({ arms: { current: { qwen: { items: { a: {}, b: {} } } } }, compare: { 'current-vs-human-it': { pooled: { diffPoints: 9 } } } }));
  const bar3 = async (extra: string[]) => (await run(parseOptions(['--split', 'dev', '--arms', 'current,human-it', '--report-only', '--q', q, ...extra])))!.rounds[0].passBar.find((l) => l.bar === '3. Small students: at least 5 points above human-it')!;
  assert.equal((await bar3([])).status, 'PASS');
  const narrowed = await bar3(['--items', 'a']);
  assert.equal(narrowed.status, 'n/a');
  assert.match(narrowed.detail, /--items/);
});

test('a round with no text on the split is left out, and the report prints the note of its split only when there is one', async () => {
  mkdirSync(join(q, 'arms/new'), { recursive: true });
  writeFileSync(join(q, 'arms/new/c.md'), 'Testo nuovo c, con una frase.\n');
  const report = (await run(parseOptions(['--split', 'test', '--report-only', '--q', q])))!;
  assert.deepEqual(report.candidates, ['new']);
  assert.equal(report.between, null);
  assert.equal(report.note, null);
  const md = () => readFileSync(join(q, 'report-test.md'), 'utf8');
  assert.doesNotMatch(md(), /new-r2` \(round 2\)|round 2:/);
  // No verdicts at all is not a run in which the candidate lost nothing.
  assert.match(md(), /### Pairs not won\n\nNo pairs judged\./);
  assert.doesNotMatch(md(), /No pair where/);
  writeFileSync(join(q, 'report-note-test.md'), 'Round 2 was stopped.\n');
  await run(parseOptions(['--split', 'test', '--report-only', '--q', q]));
  assert.match(md(), /\. Prompts: [^\n]*\n\nRound 2 was stopped\.\n\nItems:/);
  await run(parseOptions(['--split', 'dev', '--report-only', '--q', q]));
  assert.doesNotMatch(readFileSync(join(q, 'report-dev.md'), 'utf8'), /Round 2 was stopped/);
});

test('Layer 3: the lead of an arm reads the alphabetical pair of students/run.py either way round', () => {
  const scores = { compare: { 'current-vs-new': { 'qwen': { diffPoints: -10 }, pooled: { diffPoints: -8 } } } };
  assert.equal(studentLead(scores, 'new', 'current'), 8);
  assert.equal(studentLead(scores, 'current', 'new'), -8);
  assert.equal(studentLead(scores, 'new', 'human-it'), null);
  assert.equal(studentLead(null, 'new', 'current'), null);
});

test('an answer with LaTeX copied into a quote still parses, and a valid answer is left as it is', () => {
  const latex = String.raw`{"stuck": [{"quote": "la velocità \vec{v} e \mathrm{CO}", "kind": "dense", "question": "?"}]}`;
  assert.equal((extractJson(latex) as { stuck: { quote: string }[] }).stuck[0].quote, String.raw`la velocità \vec{v} e \mathrm{CO}`);
  assert.equal((extractJson('{"q": "a\\nb \\\\x"}') as { q: string }).q, 'a\nb \\x');
  // A LaTeX command that starts like a JSON escape keeps its backslash once the repair runs.
  const mixed = String.raw`{"quote": "\vec{v} e \frac{1}{2} e \theta, fine riga\n"}`;
  assert.equal((extractJson(mixed) as { quote: string }).quote, String.raw`\vec{v} e \frac{1}{2} e \theta, fine riga` + '\n');
  assert.throws(() => extractJson('not json'), /no JSON object/);
});

test('a quota notice in the answer text is a quota stop, a JSON answer never is', () => {
  assert.equal(quotaNotice('\n⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 4h17m6s.\n'), 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 4h17m6s.');
  assert.equal(quotaNotice('{"stuck": [{"quote": "quota reached", "kind": "dense", "question": "?"}]}'), null);
});

test('rounds: each pipeline arm meets every baseline, and round 2 meets round 1 as information', () => {
  assert.deepEqual(roundsOf(parseOptions(['--split', 'test']).arms), {
    candidates: ['new', 'new-r2'],
    baselines: ['current', 'human-it', 'textbook'],
    between: ['new-r2', 'new'],
    pairs: [['new', 'current'], ['new', 'human-it'], ['new', 'textbook'], ['new-r2', 'current'], ['new-r2', 'human-it'], ['new-r2', 'textbook'], ['new-r2', 'new']],
  });
  assert.deepEqual(roundsOf(['new-r2', 'current', 'human-it']).pairs, [['new-r2', 'current'], ['new-r2', 'human-it']]);
  // With no pipeline arm the first arm is the candidate, as before.
  assert.deepEqual(roundsOf(['current', 'human-it']).pairs, [['current', 'human-it']]);
});

test('two rounds on dev: side-by-side pass bar, bar 2 pools only complete readers, bar 5 of round 2 from its record', async () => {
  for (const [dir, words] of [['new-dev', 'Testo nuovo'], ['new-dev-r2', 'Testo secondo giro']]) {
    mkdirSync(join(q, 'arms', dir), { recursive: true });
    for (const id of ['a', 'b']) writeFileSync(join(q, 'arms', dir, `node-${id}.md`), `${words} ${id}, con una frase.\n`);
  }
  const issue = (severity: string) => ({ severity, quote: 'x', category: 'c', message: 'm' });
  writeFileSync(join(q, 'arms/new-dev-r2/node-a.json'), JSON.stringify({ reviewBeforeFix: { revId: 'r', issues: [issue('major'), issue('major')] }, reviewAfterFix: { revId: 'r', issues: [issue('major'), issue('minor')] } }));
  mkdirSync(join(q, 'correctness'));
  const side = (major: number) => ({ revId: 'n', counts: { blocker: 0, major, minor: 0 } });
  writeFileSync(join(q, 'correctness/a.json'), JSON.stringify({ id: 'a', current: side(3), new: side(2), newBeforeFix: side(2) }));

  const rank = (t: string) => (t.includes('secondo giro') ? 2 : t.includes('nuovo') ? 1 : 0);
  const fake: Caller = async (spec, prompt) => {
    if (prompt.startsWith('You are an experienced')) {
      const [a, b] = [prompt.split('=== TEXT A ===')[1].split('=== END OF TEXT A ===')[0], prompt.split('=== TEXT B ===')[1].split('=== END OF TEXT B ===')[0]];
      return verdict(rank(a) > rank(b) ? 'A' : 'B');
    }
    // Qwen never answers on the current text of b: it misses 2 of its 8 readings and leaves the pool.
    if (spec.family === 'qwen' && prompt.includes('Testo corrente b')) return 'not json';
    // Gemini never answers on any current text: none of its readings has a partner, so no rule pools it.
    if (spec.family === 'gemini' && prompt.includes('Testo corrente')) return 'not json';
    return JSON.stringify({ stuck: prompt.includes('Testo corrente') ? [{ quote: 'Testo corrente', kind: 'dense', question: '?' }] : [] });
  };
  const report = (await run(parseOptions(['--split', 'dev', '--arms', 'new,new-r2,current', '--judges', 'gpt', '--readers', 'gpt,qwen,gemini', '--q', q]), fake))!;
  assert.deepEqual(report.candidates, ['new', 'new-r2']);
  assert.equal(report.between!.standard.rows.find((r) => r.family === 'pooled')!.winRate, 1);
  const [r1, r2] = report.rounds;
  assert.equal(r2.jury[0].other, 'current');
  assert.equal(r2.jury[0].rows.find((r) => r.family === 'pooled')!.winRate, 1);
  for (const round of report.rounds) {
    const bar2 = round.passBar.find((l) => l.bar === '2. Novice: at least 30% fewer verified stuck points per 1,000 words than current')!;
    assert.equal(bar2.status, 'PASS');
    assert.match(round.passBar.find((l) => l.bar.startsWith('2. Amended rule') && l.bar.endsWith('current'))!.detail, /readers gpt$/);
    assert.match(round.passBar.find((l) => l.bar.startsWith('2. Original rule') && l.bar.endsWith('current'))!.detail, /readers gpt, qwen$/);
    assert.match(round.passBar.find((l) => l.bar === '2. Novice, qwen: against current')!.detail, /^6 of 8 readings, not pooled under the amended rule;/);
  }
  assert.deepEqual(r1.correctness, [{ item: 'a', current: 3, new: 2, newBeforeFix: 2, sameRevision: true }]);
  assert.deepEqual(r2.correctness, [{ item: 'a', current: 3, new: 1, newBeforeFix: 2, sameRevision: true }]);
  assert.equal(r2.passBar.find((l) => l.bar.startsWith('5.'))!.detail, '1 against 3 on 1 items');
  const md = readFileSync(join(q, 'report-dev.md'), 'utf8');
  assert.match(md, /\| Bar \| `new` \(round 1\) \| `new-r2` \(round 2\) \|/);
  assert.match(md, /### `new-r2` against `new` \(information, no bar\)/);
  assert.match(md, /### round 2: `new-r2` against `current`/);
  // The note of amendment 3 is about the test split only.
  assert.doesNotMatch(md, /no longer untouched/);
});

test('round 3: --candidate new-r3 meets round 1 as a baseline, the register prompt is cached apart, and its pass bar is amendment 5', async () => {
  assert.deepEqual(roundsOf(['new-r3', 'new', 'current'], 'new-r3').pairs, [['new-r3', 'new'], ['new-r3', 'current']]);
  assert.throws(() => parseOptions(['--split', 'dev', '--arms', 'new,current', '--candidate', 'new-r3']), /not one of --arms/);
  // Without --arms a run takes the arms of rounds 1 and 2, as before round 3.
  assert.ok(!parseOptions(['--split', 'dev']).arms.includes('new-r3'));
  for (const [dir, words] of [['new-dev', 'Testo nuovo'], ['new-dev-r3', 'Testo accademico']]) {
    mkdirSync(join(q, 'arms', dir), { recursive: true });
    for (const id of ['a', 'b']) writeFileSync(join(q, 'arms', dir, `node-${id}.md`), `${words} ${id}, con una frase abbastanza lunga da contare come periodo.\n`);
  }
  const prompts: string[] = [];
  const fake: Caller = async (_spec, prompt) => {
    prompts.push(prompt);
    const a = prompt.split('=== TEXT A ===')[1].split('=== END OF TEXT A ===')[0];
    const winner = a.includes('accademico') ? 'A' : 'B';
    return JSON.stringify({ criteria: Object.fromEntries(REGISTER_KEYS.map((k) => [k, { quoteA: 'x', quoteB: 'y', winner }])), overall: winner, confidence: 0.9 });
  };
  const opts = parseOptions(['--split', 'dev', '--arms', 'new-r3,new,current', '--candidate', 'new-r3', '--prompt', 'register', '--judges', 'gpt', '--q', q]);
  const report = (await run(opts, fake))!;
  // 2 items × 2 baselines × 2 orders, all with the register prompt.
  assert.equal(prompts.length, 8);
  assert.ok(prompts.every((p) => p.startsWith('You are a university professor choosing the textbook')));
  assert.equal(readdirSync(join(q, 'jury-register')).length, 8);
  assert.ok(!existsSync(join(q, 'jury')));
  assert.deepEqual(report.candidates, ['new-r3']);
  const [round] = report.rounds;
  assert.equal(round.register.find((c) => c.other === 'new')!.rows.find((r) => r.family === 'pooled')!.criteria.register, 1);
  const bar = (start: string) => round.passBar.find((l) => l.bar.startsWith(start))!;
  assert.equal(bar('1. Register jury pooled: beats round 1 (new)').status, 'PASS');
  assert.equal(bar('1. Register jury pooled: reaches against current').status, 'PASS');
  assert.equal(bar('2. Jury pooled: beats current').status, 'n/a');
  assert.ok(!round.passBar.some((l) => l.bar.startsWith('4. Gulpease')));
  assert.equal(bar('Gulpease against current').status, 'info');
  // The report of a chosen candidate has its own file, so the round-1 report stays as it was.
  assert.ok(existsSync(join(q, 'report-dev-new-r3.md')));
  assert.ok(!existsSync(join(q, 'report-dev.md')));
  assert.match(readFileSync(join(q, 'report-dev-new-r3.md'), 'utf8'), /## Layer 1, register prompt[\s\S]*### `new-r3` against `new`, register prompt/);
});

test('amendment 5, bar 3: the sentence shape passes only inside its range', () => {
  const m = (arm: 'new-r3' | 'current', sentenceWords: number, shortSentences: number) => ({ arm, items: 2, words: 1000, gulpease: 50, longSentences: 0.1, examples: 1, sentenceWords, shortSentences });
  const shape = (words: number, short: number) => passBarRegister({ candidate: 'new-r3', families: [], comparisons: [], register: [], textbookFull: null, novice: new Map(), gulpease: new Map(), students: new Map([['current', -1]]), correctness: null, metrics: [m('new-r3', words, short), m('current', 29, 0.14)] });
  const line = (words: number, short: number) => shape(words, short).find((l) => l.bar.startsWith('3.'))!.status;
  assert.equal(line(25, 0.2), 'PASS');
  assert.equal(line(12, 0.4), 'MISS');
  assert.equal(line(40, 0.05), 'MISS');
  assert.equal(line(25, 0.3), 'MISS');
  assert.equal(shape(25, 0.2).find((l) => l.bar.startsWith('5.'))!.status, 'MISS');
});

test('round 4: --candidate new-r4 reads its dev run, counts each section against the limit of its depth, and its pass bar is amendment 6', async () => {
  for (const [dir, text] of [['new-dev-r3', 'Testo accademico lungo'], ['new-dev-r4', 'Testo accademico breve']]) {
    mkdirSync(join(q, 'arms', dir), { recursive: true });
    for (const id of ['a', 'b']) writeFileSync(join(q, 'arms', dir, `node-${id}.md`), `${text} ${id}, con una frase abbastanza lunga da contare come periodo. $x^2$ [[n1]]\n`);
  }
  // Item b is 2,421 prose words: one over the deep limit plus 10%.
  writeFileSync(join(q, 'arms/new-dev-r4/node-b.md'), `${Array.from({ length: 2421 }, (_, i) => `p${i}`).join(' ')}.\n`);
  const fake: Caller = async (_spec, prompt) => {
    const a = prompt.split('=== TEXT A ===')[1].split('=== END OF TEXT A ===')[0];
    const winner = a.includes('breve') || a.includes('p0 p1') ? 'A' : 'B';
    return JSON.stringify({ criteria: Object.fromEntries(REGISTER_KEYS.map((k) => [k, { quoteA: 'x', quoteB: 'y', winner }])), overall: winner, confidence: 0.9 });
  };
  const report = (await run(parseOptions(['--split', 'dev', '--arms', 'new-r4,new-r3,current', '--candidate', 'new-r4', '--prompt', 'register', '--judges', 'gpt', '--q', q]), fake))!;
  const [round] = report.rounds;
  assert.equal(round.candidate, 'new-r4');
  assert.deepEqual(round.budget!.map((b) => [b.item, b.depth, b.words]), [['a', 'deep', 13], ['b', 'deep', 2421]]);
  const bar = (start: string) => round.passBar.find((l) => l.bar.startsWith(start))!;
  assert.equal(bar('1. Length: every section').status, 'MISS');
  assert.match(bar('1. Length: every section').detail, /1 of 2 within; over: b 2421 \(deep, 2420\)/);
  assert.equal(bar('1. Length: mean words per section').status, 'MISS');
  assert.equal(bar('2. Register jury pooled: against round 3 (new-r3) ≥ 40.0%').status, 'PASS');
  assert.equal(bar('2. Register jury pooled: against current').status, 'PASS');
  assert.equal(bar('3. Jury pooled: beats current').status, 'n/a');
  assert.equal(bar('Teaching jury pooled against round 3').status, 'n/a');
  assert.ok(existsSync(join(q, 'report-dev-new-r4.md')));
  assert.match(readFileSync(join(q, 'report-dev-new-r4.md'), 'utf8'), /## Length budget\n[\s\S]*\| b \| deep \| 2420 \| 2421 \(over\) \|/);
});

test('amendment 6, bar 1: a section without a depth or without a text fails the length bar (none with a depth: not measured), and the mean may reach 1.35 times current (amendment 7)', () => {
  const base = { candidate: 'new-r4' as const, families: [], comparisons: [], register: [], textbookFull: null, novice: new Map(), gulpease: new Map(), students: new Map(), correctness: null, metrics: [] };
  const lines = (budget: { item: string; depth: 'deep' | 'brief' | null; words: number }[], cand: number, total = budget.length) => passBarLength({ ...base, budget, total, meanWords: { cand, other: 1000, items: budget.length } });
  const status = (ls: ReturnType<typeof lines>, start: string) => ls.find((l) => l.bar.startsWith(start))!.status;
  assert.equal(status(lines([{ item: 'a', depth: 'brief', words: 880 }], 1350), '1. Length: every section'), 'PASS');
  assert.equal(status(lines([{ item: 'a', depth: 'brief', words: 880 }], 1350), '1. Length: mean'), 'PASS');
  assert.equal(status(lines([{ item: 'a', depth: 'brief', words: 880 }], 1351), '1. Length: mean'), 'MISS');
  assert.equal(status(lines([{ item: 'a', depth: 'brief', words: 881 }], 1000), '1. Length: every section'), 'MISS');
  assert.equal(status(lines([{ item: 'a', depth: 'brief', words: 10 }, { item: 'b', depth: null, words: 10 }], 1000), '1. Length: every section'), 'MISS');
  assert.equal(status(lines([{ item: 'a', depth: null, words: 10 }], 1000), '1. Length: every section'), 'n/a');
  assert.equal(status(lines([{ item: 'a', depth: 'brief', words: 10 }], 1000, 2), '1. Length: every section'), 'MISS', 'an item without a text of the candidate fails the bar');
  assert.equal(status(lines([{ item: 'a', depth: 'brief', words: 10 }], 1000, 2), '1. Length: mean'), 'MISS', 'and so does the mean taken on fewer items');
});

test('round 5: new-r5 takes the answers of new-r3 where its text is round 3\'s, is never judged against an identical text, and its pass bar is amendment 8', async () => {
  const r3 = (id: string) => `Testo accademico lungo ${id}, con una frase abbastanza lunga da contare come periodo. $x^2$\n\n**Teorema** (di Rolle). Enunciato.\n`;
  for (const dir of ['new-dev-r3', 'new-dev-r5']) mkdirSync(join(q, 'arms', dir), { recursive: true });
  for (const id of ['a', 'b']) writeFileSync(join(q, 'arms/new-dev-r3', `node-${id}.md`), r3(id));
  // a was within its budget, so new-r5 has round 3's text; b was tightened, and its review has one finding round 3's did not.
  writeFileSync(join(q, 'arms/new-dev-r5/node-a.md'), r3('a'));
  writeFileSync(join(q, 'arms/new-dev-r5/node-b.md'), 'Testo accademico stretto b, con una frase abbastanza lunga da contare come periodo.\n');
  const review = (quotes: [string, string][]) => ({ issues: quotes.map(([severity, quote]) => ({ severity, quote, message: 'm' })) });
  writeFileSync(join(q, 'arms/new-dev-r5/node-b.json'), JSON.stringify({ tightening: { limit: 2200, before: 2600, ran: true, after: 2150, kept: true, stillOver: false }, reviewBeforeFix: review([['major', 'vecchio passo']]), reviewAfterFix: review([['major', 'vecchio passo'], ['blocker', 'passo nuovo']]) }));
  const calls: string[] = [];
  const fake: Caller = async (_spec, prompt) => {
    if (!prompt.includes('=== TEXT A ===')) {
      calls.push('novice');
      return JSON.stringify({ stuck: [] });
    }
    const a = prompt.split('=== TEXT A ===')[1].split('=== END OF TEXT A ===')[0];
    calls.push(`jury ${a.includes('stretto') ? 'r5' : a.includes('lungo') ? 'r3' : 'other'}`);
    const winner = a.includes('accademico') ? 'A' : 'B';
    return JSON.stringify({ criteria: Object.fromEntries(REGISTER_KEYS.map((k) => [k, { quoteA: 'x', quoteB: 'y', winner }])), overall: winner, confidence: 0.9 });
  };
  await run(parseOptions(['--split', 'dev', '--arms', 'new-r3,current', '--candidate', 'new-r3', '--prompt', 'register', '--judges', 'gpt', '--q', q]), fake);
  await run(parseOptions(['--split', 'dev', '--arms', 'new-r3', '--layers', 'novice', '--readers', 'gpt', '--q', q]), fake);
  calls.length = 0;
  await run(parseOptions(['--split', 'dev', '--arms', 'new-r5,new-r3,current', '--candidate', 'new-r5', '--prompt', 'register', '--judges', 'gpt', '--q', q]), fake);
  // Only b: against current and against round 3, both orders. a against current is round 3's answer, a against round 3 is not asked.
  assert.deepEqual(calls.sort(), ['jury other', 'jury r3', 'jury r5', 'jury r5']);
  calls.length = 0;
  await run(parseOptions(['--split', 'dev', '--arms', 'new-r5', '--layers', 'novice', '--readers', 'gpt', '--q', q]), fake);
  assert.deepEqual(calls, ['novice', 'novice'], 'the two readings of b; a reads as round 3');
  const report = (await run(parseOptions(['--split', 'dev', '--arms', 'new-r5,new-r3,current', '--candidate', 'new-r5', '--report-only', '--q', q]), fake))!;
  const [round] = report.rounds;
  const bar = (start: string) => round.passBar.find((l) => l.bar.startsWith(start))!;
  const r3bar = bar('2. Register jury pooled, on the tightened sections');
  assert.equal(r3bar.status, 'PASS');
  assert.match(r3bar.detail, /, 1 items; tightened: b$/);
  assert.match(bar('2. Register jury pooled: against current').detail, /2 items/, 'all sections against current');
  const findings = bar('6. On the tightened sections');
  assert.equal(findings.status, 'MISS');
  assert.equal(findings.detail, '1 new on 1 sections: b (blocker)');
  assert.match(bar('7. Sentence shape').detail, /1 of the 1 sentences under 10 words are box labels/);
  assert.equal(bar('Mean words per section against current').status, 'info');
  assert.deepEqual(round.tightening!.sections.map((x) => [x.item, x.before, x.after, x.kept]), [['a', 17, 17, false], ['b', 2600, 2150, true]]);
  assert.match(readFileSync(join(q, 'report-dev-new-r5.md'), 'utf8'), /## Tightening\n[\s\S]*\| b \| deep \| 2200 \| 2600 \| 2150 \| kept \| no \|/);
});
