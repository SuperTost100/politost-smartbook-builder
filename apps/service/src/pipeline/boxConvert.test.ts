import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { compileChapter, findStatements, writeBoxes } from '@smartbuilder/content';
import { DEFAULT_ROUTES } from '@smartbuilder/domain';
import { formatPlan } from '../bin/convert-boxes.ts';
import type { AppContext } from '../context.ts';
import { newId, now } from '../db/db.ts';
import { resetConnectionsCache, resetLlmState, setFunnel } from '../llm/index.ts';
import { FakeFunnel, makeCtx, seedProject, usageOf } from '../llm/testkit.ts';
import { currentHead, listIssues, listRevisions, saveHuman } from '../repo/index.ts';
import { BOX_END_ROUTES, boxCitations, decideEnd, fileCache, guardSection, planConversion, writeConversion, type EndDecision } from './boxConvert.ts';

let fake: FakeFunnel;
let kit: ReturnType<typeof makeCtx>;
let ctx: AppContext;
const P = 'p1';
const answer = (last: number) => () => ({ structured: { last } as never, text: JSON.stringify({ last }), usage: usageOf(10, 1) });

beforeEach(() => {
  fake = new FakeFunnel();
  setFunnel(fake);
  resetLlmState();
  resetConnectionsCache();
  kit = makeCtx();
  ctx = kit.ctx;
  ctx.saveSettings({ routes: DEFAULT_ROUTES });
  seedProject(ctx, P);
});
afterEach(() => {
  setFunnel(null);
  kit.cleanup();
});

const DEF = '**Definizione** (palla). Sia $r>0$. La palla è\n\n$$\nB_r=\\{x : |x|<r\\}\n$$\n\nmentre la palla chiusa usa $\\le$.\n\nLe palle si usano ovunque.';

test('two answers that agree decide the end; a disagreement asks the third route and marks the box uncertain', async () => {
  const f = findStatements(DEF, 'it');
  const s = f.statements[0];
  fake.next(answer(3), answer(3));
  const agreed = await decideEnd(ctx, { projectId: P }, { markdown: DEF, language: 'it', found: f, statement: s });
  assert.deepEqual(agreed, { end: 2, how: 'agreement', answers: [2, 2], uncertain: false });
  assert.deepEqual(fake.calls.map((c) => `${c.selection.provider}/${c.selection.model}`), ['claude/claude-sonnet-5-5', 'claude/claude-sonnet-5-5']);
  assert.match(fake.calls[0].prompt, /\[1\] \*\*Definizione\*\* \(palla\)\.\nSia \$r>0\$/);
  assert.match(fake.calls[0].prompt, /After block 4 comes the end of the section\./);
  assert.doesNotMatch(fake.calls[0].prompt, /disagreed/);

  fake.calls = [];
  fake.next(answer(3), answer(4), answer(4));
  const split = await decideEnd(ctx, { projectId: P }, { markdown: DEF, language: 'it', found: f, statement: s });
  assert.deepEqual(split, { end: 3, how: 'third', answers: [2, 3], uncertain: true });
  assert.equal(fake.calls.length, 3);
  assert.equal(`${fake.calls[2].selection.provider}/${fake.calls[2].selection.model}`, `${BOX_END_ROUTES.third.provider}/${BOX_END_ROUTES.third.model}`);
  assert.match(fake.calls[2].prompt, /one ended the statement at block 3, the other at block 4/);
});

test('a decision in the cache costs no call, and the file cache keeps it for the next run', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sb-boxes-'));
  try {
    const f = findStatements(DEF, 'it');
    const s = f.statements[0];
    const path = join(dir, 'c.json');
    fake.next(answer(2), answer(2));
    const first = await decideEnd(ctx, { projectId: P }, { markdown: DEF, language: 'it', found: f, statement: s, cache: fileCache(path) });
    const again = await decideEnd(ctx, { projectId: P }, { markdown: DEF, language: 'it', found: f, statement: s, cache: fileCache(path) });
    assert.deepEqual(again, first);
    assert.equal(fake.calls.length, 2);
    // The key is what the model reads, not the revision: other text is another question.
    const other = DEF.replace('ovunque', 'spesso');
    const g = findStatements(other, 'it');
    fake.next(answer(2), answer(2));
    await decideEnd(ctx, { projectId: P }, { markdown: other, language: 'it', found: g, statement: g.statements[0], cache: fileCache(path) });
    assert.equal(fake.calls.length, 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an end code can decide makes no call', async () => {
  const md = '*Dimostrazione.* Vale.\n\nQuindi $a=b$. $\\square$\n\nCommento.';
  const f = findStatements(md, 'it');
  assert.deepEqual(await decideEnd(ctx, { projectId: P }, { markdown: md, language: 'it', found: f, statement: f.statements[0] }), { end: 1, how: 'code', uncertain: false });
  assert.equal(fake.calls.length, 0);
});

test('the guard refuses a conversion that changes a word, ends a box before the formula it announces, or breaks the chapter', () => {
  const f = findStatements(DEF, 'it');
  const planned = [{ statement: f.statements[0], decision: { end: 2, how: 'agreement', uncertain: false } as EndDecision }];
  const compileWith = (markdown: string) => ({ markdown: compileChapter({ id: 'c', slug: 'c', number: 1, title: 'C', intro: '', sections: [{ id: 's1', title: 'S', markdown }] }, undefined).markdown, number: 1 });
  const base = { original: DEF, language: 'it', found: f, planned, sectionId: 's1', knownFormulaKeys: new Set<string>(), compileWith };
  const good = writeBoxes(DEF, 'it', f, [{ statement: f.statements[0], end: 2 }]);
  assert.deepEqual(guardSection({ ...base, converted: good }), []);
  assert.match(guardSection({ ...base, converted: good.replace('chiusa', 'aperta') }).join(), /undoing the boxes does not give the text back/);

  const colon = '**Definizione.** Si pone:\n\n$$\na=b\n$$\n\nDopo.';
  const g = findStatements(colon, 'it');
  const early = writeBoxes(colon, 'it', g, [{ statement: g.statements[0], end: 0 }]);
  const refused = guardSection({ ...base, original: colon, found: g, planned: [{ statement: g.statements[0], decision: { end: 0, how: 'agreement', uncertain: false } }], converted: early });
  assert.match(refused.join(), /new lint finding: colon-dangling/);

  const cut = '**Definizione.** Si pone\n\n$$\na=b\n$$\n\ne si dice che $a$ è uguale a $b$.\n\nDopo.';
  const h = findStatements(cut, 'it');
  const midSentence = writeBoxes(cut, 'it', h, [{ statement: h.statements[0], end: 1 }]);
  const cutRefused = guardSection({ ...base, original: cut, found: h, planned: [{ statement: h.statements[0], decision: { end: 1, how: 'agreement', uncertain: false } }], converted: midSentence });
  assert.match(cutRefused.join(), /new lint finding: box-cut/);

  const unclosed = good.replace(/\n:::\n/, '\n\n');
  assert.ok(guardSection({ ...base, converted: unclosed }).length > 0);
});

test('a box gets the citations of every block it holds, and an exam mark gives its own to its proof', () => {
  const f = findStatements(DEF, 'it');
  const planned = [{ statement: f.statements[0], decision: { end: 2, how: 'agreement', uncertain: false } as EndDecision }];
  assert.deepEqual(boxCitations(f, planned, { '0': ['n1'], '1': ['n2', 'n1'], '2': ['n3'], '3': ['n4'] }), { '0': ['n1', 'n2', 'n3'], '1': ['n4'] });
  const md = "Prima.\n\n**Dimostrazione richiesta all'esame.**\n\n*Dimostrazione.* Si deriva. $\\square$\n\nDopo.";
  const g = findStatements(md, 'it');
  const p = [{ statement: g.statements[0], decision: { end: 2, how: 'code', uncertain: false } as EndDecision }];
  assert.deepEqual(boxCitations(g, p, { '0': ['a'], '1': ['b'], '2': ['c'], '3': ['d'] }), { '0': ['a'], '1': ['b', 'c'], '2': ['d'] });
});

/** An approved outline with one chapter: a section, a second section and the exam guide. */
function seedBook(texts: Record<string, string>) {
  const outline = {
    chapters: [{
      id: 'c1', slug: 'cap-1', title: 'Capitolo 1', objectives: [], prerequisites: [],
      sections: [
        { id: 's1', title: 'Palle', objectives: ['o'], topicIds: [], depth: 'standard', subsections: [] },
        { id: 's2', title: 'Teoremi', objectives: ['o'], topicIds: [], depth: 'standard', subsections: [] },
        { id: 'g1', title: "Come viene chiesto all'esame", objectives: [], topicIds: [], depth: 'standard', subsections: [], role: 'exam-guide' },
      ],
    }],
    exclusions: [], notation: '',
  };
  const id = newId();
  ctx.db.insert('outline_revisions', { id, project_id: P, outline, origin: 'human', note: '', created_at: now(), approved_at: now() });
  ctx.db.run('UPDATE projects SET outline_rev_id = ? WHERE id = ?', id, P);
  const revs: Record<string, string> = {};
  for (const [node, markdown] of Object.entries(texts)) {
    revs[node] = newId();
    ctx.db.insert('content_revisions', { id: revs[node], project_id: P, node_id: node, kind: 'section', markdown, origin: 'ai', model: 'm', parent_rev_id: null, status: 'current', citations: { '0': ['n1'], '1': ['n2'] }, created_at: now() });
  }
  return revs;
}

const THEOREMS = '**Teorema** (di Weierstrass). Sia $f$ continua su $K$ compatto. Allora $f$ ha massimo e minimo.\n\nIl teorema non dice dove.';
const GUIDE = "**Cosa chiede l'esame.** Un esercizio.\n\n**Errore tipico.** Dimenticare la frontiera.";

test('a dry run plans the conversion, --write saves it as a revision made by code with an issue for an uncertain box, and a second run changes nothing', async () => {
  const revs = seedBook({ s1: DEF, s2: THEOREMS, g1: GUIDE });
  // s1: uncertain (the samples disagreed); s2: the theorem ends at its own block.
  const decide = async (_c: AppContext, _call: unknown, a: { statement: { block: number; limit: number }; found: { blocks: unknown[] } }): Promise<EndDecision> =>
    a.statement.limit === 3 ? { end: 2, how: 'third', answers: [2, 3], uncertain: true } : { end: a.statement.block, how: 'agreement', answers: [0, 0], uncertain: false };
  const plans = await planConversion(ctx, P, { decide: decide as never });
  const byNode = Object.fromEntries(plans.map((p) => [p.nodeId, p]));
  assert.equal(byNode.s1.statements.length, 1);
  assert.deepEqual(byNode.s1.refused, []);
  assert.equal(byNode.g1.converted, null);
  assert.deepEqual(byNode.g1.skipped.map((s) => s.reason), ['in the exam guide section', 'in the exam guide section']);
  const report = formatPlan(plans, new Map([[1, 'Capitolo 1']]));
  assert.match(report, /2 statements to convert: definition 1, theorem 1/);
  assert.match(report, /uncertain: Palle, line 1: answers end at blocks 3 and 4, box ends at 3/);
  assert.match(report, /in the exam guide section \(2\)/);
  // Nothing is written by planning.
  assert.equal(currentHead(ctx, P, 's1')!.id, revs.s1);

  const result = writeConversion(ctx, P, plans);
  assert.deepEqual(result, { written: ['s1', 's2'], stale: [], issues: 1 });
  const head = currentHead(ctx, P, 's1')!;
  assert.match(head.markdown, /^:::definition\{title="palla"\}\nSia \$r>0\$/);
  assert.equal(head.origin, 'repair');
  assert.equal(head.parentRevId, revs.s1);
  assert.deepEqual(head.citations, { '0': ['n1', 'n2'] });
  assert.deepEqual(listRevisions(ctx, P, 's1').map((r) => r.status), ['current', 'superseded']);
  const issue = listIssues(ctx, P, { nodeId: 's1' }).find((i) => i.category === 'box-end')!;
  assert.equal(issue.source, 'verification');
  assert.equal(issue.severity, 'minor');
  assert.equal(issue.revId, head.id);
  assert.ok(head.markdown.includes(issue.quote), 'the issue quotes text the section still has');
  assert.match(issue.message, /«mentre la palla chiusa usa \$\\le\$\.»/);
  assert.equal(currentHead(ctx, P, 'g1')!.id, revs.g1);

  const again = await planConversion(ctx, P, { decide: decide as never });
  assert.deepEqual(again.flatMap((p) => p.statements), []);
  assert.deepEqual(writeConversion(ctx, P, again), { written: [], stale: [], issues: 0 });
});

test('a section edited after the plan was made is left alone and listed, with the other sections of its chapter', async () => {
  seedBook({ s1: DEF, s2: THEOREMS });
  const plans = await planConversion(ctx, P, { decide: (async (_c: AppContext, _call: unknown, a: { statement: { block: number; limit: number } }) => ({ end: Math.min(a.statement.block + 2, a.statement.limit), how: 'agreement', uncertain: false })) as never });
  const head = currentHead(ctx, P, 's1')!;
  saveHuman(ctx, P, 's1', `${head.markdown}\n\nUna riga aggiunta.`, head.id);
  const result = writeConversion(ctx, P, plans);
  // s2 waits too: the edit of s1 could cite a number that the plan of s2 dropped.
  assert.deepEqual(result.stale, ['s1', 's2']);
  assert.deepEqual(result.written, []);
  assert.match(currentHead(ctx, P, 's1')!.markdown, /Una riga aggiunta\.$/);
});

const EXAMPLE = '**Esempio** (un punto isolato). Sia $D$ un disco.\n\n- $D$ è aperto.\n\nSe invece si aggiunge un punto lontano, quel punto è isolato.\n\nIn generale vale altro.';
const nextAnswer = (next: string) => () => ({ structured: { next } as never, text: JSON.stringify({ next }), usage: usageOf(10, 1) });

test('a worked example whose agreed end leaves room is checked once more, and a variant after it marks the box uncertain', async () => {
  const f = findStatements(EXAMPLE, 'it');
  const s = f.statements[0];
  fake.next(answer(2), answer(2), nextAnswer('new'), nextAnswer('variant'));
  const marked = await decideEnd(ctx, { projectId: P }, { markdown: EXAMPLE, language: 'it', found: f, statement: s });
  assert.deepEqual(marked, { end: 1, how: 'agreement', answers: [1, 1], next: 'variant', uncertain: true });
  // Two readings: one that misses the variant does not settle it.
  assert.equal(fake.calls.length, 4);
  assert.match(fake.calls[2].prompt, /Title of the worked example: «un punto isolato»/);
  assert.match(fake.calls[2].prompt, /Paragraph after it:\nSe invece si aggiunge/);
  assert.doesNotMatch(fake.calls[2].prompt, /In generale vale altro/);

  fake.calls = [];
  fake.next(answer(3), answer(3), nextAnswer('new'), nextAnswer('new'));
  assert.deepEqual(await decideEnd(ctx, { projectId: P }, { markdown: EXAMPLE, language: 'it', found: f, statement: s }), { end: 2, how: 'agreement', answers: [2, 2], next: 'new', uncertain: false });
  // An end at the last possible block, or a disagreement, gets no check.
  fake.calls = [];
  fake.next(answer(4), answer(4));
  assert.equal((await decideEnd(ctx, { projectId: P }, { markdown: EXAMPLE, language: 'it', found: f, statement: s })).next, undefined);
  fake.next(answer(2), answer(3), answer(3));
  assert.equal((await decideEnd(ctx, { projectId: P }, { markdown: EXAMPLE, language: 'it', found: f, statement: s })).next, undefined);
  assert.equal(fake.calls.length, 5);
});

test('the check of an example is cached apart from the decision, so adding it to a cached run costs only the check', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sb-boxes-'));
  try {
    const f = findStatements(EXAMPLE, 'it');
    const s = f.statements[0];
    const cache = fileCache(join(dir, 'c.json'));
    fake.next(answer(2), answer(2), nextAnswer('new'), nextAnswer('new'));
    await decideEnd(ctx, { projectId: P }, { markdown: EXAMPLE, language: 'it', found: f, statement: s, cache });
    assert.deepEqual(await decideEnd(ctx, { projectId: P }, { markdown: EXAMPLE, language: 'it', found: f, statement: s, cache: fileCache(join(dir, 'c.json')) }), { end: 1, how: 'agreement', answers: [1, 1], next: 'new', uncertain: false });
    assert.equal(fake.calls.length, 4);
    // A theorem is never checked.
    const tText = THEOREMS.replace('Il teorema', 'Il teorema\n\nUn altro paragrafo');
    const t = findStatements(tText, 'it');
    fake.next(answer(1), answer(1));
    assert.equal((await decideEnd(ctx, { projectId: P }, { markdown: tText, language: 'it', found: t, statement: t.statements[0] })).next, undefined);
    assert.equal(fake.calls.length, 6);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a cached decision that does not fit the statement is made again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sb-boxes-'));
  try {
    const f = findStatements(DEF, 'it');
    const s = f.statements[0];
    const cache = fileCache(join(dir, 'c.json'));
    fake.next(answer(3), answer(3));
    const first = await decideEnd(ctx, { projectId: P }, { markdown: DEF, language: 'it', found: f, statement: s, cache });
    // Corrupt the entry: an end outside the question's blocks.
    const path = join(dir, 'c.json');
    const data = JSON.parse(readFileSync(path, 'utf8'));
    for (const k of Object.keys(data)) data[k] = { ...data[k], last: 9 };
    writeFileSync(path, JSON.stringify(data));
    fake.next(answer(3), answer(3));
    assert.deepEqual(await decideEnd(ctx, { projectId: P }, { markdown: DEF, language: 'it', found: f, statement: s, cache: fileCache(path) }), first);
    assert.equal(fake.calls.length, 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('after a failed decision no further statement of the section is asked', async () => {
  seedBook({ s1: `${THEOREMS}\n\n**Esempio.** Uno.\n\nA.\n\n**Esempio.** Due.\n\nB.\n\n**Esempio.** Tre.\n\nC.` });
  let started = 0;
  const decide = (async () => { started++; throw new Error('limit'); }) as never;
  await assert.rejects(planConversion(ctx, P, { decide, concurrency: 1 }), /limit/);
  assert.equal(started, 1);
});

test('the issue of an uncertain box whose label stands alone on its line quotes the first line of the body', async () => {
  const md = '**Definizione.**\nSia $x$ un elemento.\n\nCommento.\n\nAltro commento.';
  seedBook({ s1: md });
  const plans = await planConversion(ctx, P, { decide: (async () => ({ end: 0, how: 'third', answers: [0, 1], uncertain: true })) as never });
  writeConversion(ctx, P, plans);
  const issue = listIssues(ctx, P, { nodeId: 's1' }).find((i) => i.category === 'box-end')!;
  assert.equal(issue.quote, 'Sia $x$ un elemento.');
});

test('the issue of an uncertain box quotes its body as the box writes it, and names the paragraph after a figure', async () => {
  // Catch-up review of 0.7.0 (#168): the quote kept the lowercase word that the box starts in uppercase, and the paragraph
  // the check read was named by the figure in front of it.
  seedBook({
    s1: "**Errore tipico:** dimenticare l'attrito.\n\nCommento.\n\nAltro commento.",
    s2: '**Esempio.** Un caso.\n\n:::image{src="assets/f.svg" alt="figura" caption="Figura"}\n:::\n\nSi scrive la legge.\n\nAltro.',
  });
  const plans = await planConversion(ctx, P, { decide: (async (_c: AppContext, _call: unknown, a: { statement: { block: number } }) => ({ end: a.statement.block, how: 'agreement', answers: [a.statement.block, a.statement.block], next: 'variant', uncertain: true })) as never });
  writeConversion(ctx, P, plans);
  const issue = (nodeId: string) => listIssues(ctx, P, { nodeId }).find((i) => i.category === 'box-end')!;
  assert.equal(issue('s1').quote, "Dimenticare l'attrito.");
  assert.ok(currentHead(ctx, P, 's1')!.markdown.includes(issue('s1').quote));
  assert.match(issue('s2').message, /the paragraph after it, «Si scrive la legge\.»/);
});

test('the example check reads the block after the end the box gets, when that end moved to finish a sentence', async () => {
  const md = '**Esempio.** Sia $D$ un disco. Vale\n\n$$\nx=1\n$$\n\ne quindi $D$ è aperto.\n\nSe invece si aggiunge un punto, è isolato.\n\nIn generale vale altro.';
  const f = findStatements(md, 'it');
  fake.next(answer(2), answer(2), nextAnswer('new'), nextAnswer('new'));
  const d = await decideEnd(ctx, { projectId: P }, { markdown: md, language: 'it', found: f, statement: f.statements[0] });
  assert.equal(d.end, 2);
  assert.equal(fake.calls.length, 4);
  assert.match(fake.calls[2].prompt, /Paragraph after it:\nSe invece si aggiunge/);
});

test('a section is not written when another text of its chapter changed after the plan', async () => {
  seedBook({ s1: '**Teorema 3.1.** Vale.\n\nCommento.', s2: 'Testo.' });
  const plans = await planConversion(ctx, P, { decide: (async (_c: AppContext, _call: unknown, a: { statement: { block: number } }) => ({ end: a.statement.block, how: 'agreement', answers: [0, 0], uncertain: false })) as never });
  const s2 = currentHead(ctx, P, 's2')!;
  saveHuman(ctx, P, 's2', 'Per il Teorema 3.1 vale.', s2.id);
  assert.deepEqual(writeConversion(ctx, P, plans), { written: [], stale: ['s1'], issues: 0 });
  // A new plan keeps the number the new reference uses.
  const again = await planConversion(ctx, P, { decide: (async (_c: AppContext, _call: unknown, a: { statement: { block: number } }) => ({ end: a.statement.block, how: 'agreement', answers: [0, 0], uncertain: false })) as never });
  writeConversion(ctx, P, again);
  assert.match(currentHead(ctx, P, 's1')!.markdown, /^:::theorem\{id="3\.1"\}/);
});

test('two identical statements share one decision, and a second run makes no call', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sb-boxes-'));
  try {
    const twin = '**Esempio.** Uno.\n\nA.\n\nB.\n\n### Altro';
    const text = `${twin}\n\n${twin}`;
    const f = findStatements(text, 'it');
    const [a, b] = f.statements;
    const path = join(dir, 'c.json');
    const decide = (statement: typeof a, cache: ReturnType<typeof fileCache>) => decideEnd(ctx, { projectId: P }, { markdown: text, language: 'it', found: f, statement, cache });
    fake.next(answer(3), answer(3));
    const cache = fileCache(path);
    const first = [await decide(a, cache), await decide(b, cache)];
    assert.equal(fake.calls.length, 2);
    assert.deepEqual(first.map((d) => d.end), [a.block + 2, b.block + 2]);
    const next = fileCache(path);
    assert.deepEqual(await Promise.all([decide(a, next), decide(b, next)]), first);
    assert.equal(fake.calls.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const FIG = ':::image{src="assets/a.svg" alt="a" caption="b"}\n:::';

test('a box cut by a figure is decided again and grows past it, with the figure written after the box', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sb-boxes-'));
  try {
    const old = `:::example\nUn blocco scende.\n:::\n\n${FIG}\n\nSi scrive la legge.\n\nDopo.\n\n### Altro`;
    seedBook({ s1: old });
    fake.next(answer(2), answer(2), nextAnswer('new'), nextAnswer('new'));
    const cache = fileCache(join(dir, 'c.json'));
    const plans = await planConversion(ctx, P, { cache });
    const plan = plans.find((p) => p.nodeId === 's1')!;
    assert.deepEqual([...plan.repairs.values()].map((r) => r.reason), ['figure']);
    assert.equal(plan.converted, `:::example\nUn blocco scende.\n\nSi scrive la legge.\n:::\n\n${FIG}\n\nDopo.\n\n### Altro`);
    // The model saw the box as its label in normal form, without the figure.
    assert.match(fake.calls[0].prompt, /\[1\] \*\*Esempio\*\*\.\nUn blocco scende\.\n\n\[2\] Si scrive la legge\.\n\n\[3\] Dopo\./);
    assert.match(formatPlan(plans, new Map([[1, 'C']])), /1 boxes decided again \(1 cut by a figure, 0 ending mid-sentence\): 1 grow/);
    writeConversion(ctx, P, plans);
    // Planned again with the same cache: nothing is asked and nothing changes.
    const calls = fake.calls.length;
    const again = await planConversion(ctx, P, { cache: fileCache(join(dir, 'c.json')) });
    assert.equal(fake.calls.length, calls);
    assert.equal(again.find((p) => p.nodeId === 's1')!.converted, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a box that ends mid-sentence grows to the end of the sentence by code, and a shorter answer leaves a box as it was', async () => {
  seedBook({
    s1: ':::example\nIl punto ha velocità\n\n$$\nv = 3\n$$\n:::\n\ne le coordinate sono note.\n\nAltro.',
    s2: `:::remark\nNota.\n:::\n\n${FIG}\n\nUn commento.`,
  });
  const plans = await planConversion(ctx, P, { decide: (async (_c: AppContext, _call: unknown, a: { statement: { block: number } }) => ({ end: a.statement.block, how: 'agreement', answers: [0, 0], uncertain: true })) as never });
  const s1 = plans.find((p) => p.nodeId === 's1')!;
  assert.equal(s1.converted, ':::example\nIl punto ha velocità\n\n$$\nv = 3\n$$\n\ne le coordinate sono note.\n:::\n\nAltro.');
  assert.equal(s1.statements[0].decision.how, 'code');
  // The remark's model answer is shorter than the box: it stays, and is not uncertain.
  const s2 = plans.find((p) => p.nodeId === 's2')!;
  assert.equal(s2.converted, null);
  assert.equal(s2.statements[0].decision.uncertain, false);
});

test('a book converted by this version and planned again with the same cache asks nothing and changes nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sb-boxes-'));
  try {
    seedBook({ s1: `**Esempio svolto** (piano). Un blocco scende.\n\n${FIG}\n\nSi scrive la legge.\n\nDopo.\n\n**Errore tipico:** dimenticare l'attrito.\n\n### Altro` });
    fake.next(answer(1), answer(1), nextAnswer('new'), nextAnswer('new'));
    const plans = await planConversion(ctx, P, { cache: fileCache(join(dir, 'c.json')) });
    writeConversion(ctx, P, plans);
    const head = currentHead(ctx, P, 's1')!.markdown;
    assert.match(head, /^:::example\{title="piano"\}\nUn blocco scende\.\n:::\n\n:::image/);
    assert.match(head, /:::mistake\nDimenticare l'attrito\.\n:::/, 'the body after a colon label starts with a capital');
    const calls = fake.calls.length;
    const again = await planConversion(ctx, P, { cache: fileCache(join(dir, 'c.json')) });
    assert.equal(fake.calls.length, calls);
    assert.equal(again.find((p) => p.nodeId === 's1')!.converted, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a box that would not be read back as a statement is not undone, and keeps its end', async () => {
  // Its title cites a statement by number, which a label must not carry: undone, it would stay a bold label.
  const old = `:::example{title="dal Teorema 3.1"}\nUn blocco.\n:::\n\n${FIG}\n\nSi scrive la legge.\n\n**Osservazione.** Nota.`;
  seedBook({ s1: old });
  const plans = await planConversion(ctx, P, { decide: (async (_c: AppContext, _call: unknown, a: { statement: { block: number } }) => ({ end: a.statement.block, how: 'agreement', answers: [0, 0], uncertain: false })) as never });
  const plan = plans.find((p) => p.nodeId === 's1')!;
  assert.equal(plan.repairs.size, 0);
  assert.deepEqual(plan.refused, []);
  // The remark is converted and the box stays as it was.
  assert.equal(plan.converted, `:::example{title="dal Teorema 3.1"}\nUn blocco.\n:::\n\n${FIG}\n\nSi scrive la legge.\n\n:::remark\nNota.\n:::`);
});

test('the id of a box decided again counts in the repeated-id check, so a label with the same number stays a label', async () => {
  // Two theorems with one old number: a proposition and a theorem no longer clash, because ids are told apart by kind.
  const text = `:::theorem{id="8.1"}\nPrima.\n:::\n\n${FIG}\n\nSegue.\n\n**Teorema 8.1** (fondamentale). Seconda.`;
  seedBook({ s1: text, s2: 'Per il Teorema 8.1 vale.' });
  const plans = await planConversion(ctx, P, { decide: (async (_c: AppContext, _call: unknown, a: { statement: { block: number; limit: number } }) => ({ end: a.statement.limit, how: 'agreement', answers: [0, 0], uncertain: false })) as never });
  const plan = plans.find((p) => p.nodeId === 's1')!;
  assert.deepEqual(plan.refused, []);
  assert.match(plan.skipped.map((s) => s.reason).join(), /would repeat the id/);
  assert.match(plan.converted!, /^:::theorem\{id="8\.1"\}\nPrima\.\n\nSegue\.\n:::/);
  assert.match(plan.converted!, /\*\*Teorema 8\.1\*\* \(fondamentale\)\. Seconda\.$/);
});
