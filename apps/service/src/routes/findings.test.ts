import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { LINT_RULES } from '@smartbuilder/content';
import { findingKind, type FindingDetail, type FindingRow, type FindingsOverview, type IssueSource, type ReviewIssue } from '@smartbuilder/domain';
import { now } from '../db/db.ts';
import { cutText, findingGroups } from '../repo/index.ts';
import { cleanBook, installFakes, projectWithOutline, startApp, type TestApp } from './testkit.ts';

let t: TestApp;
let P: string;
beforeEach(async () => { t = await startApp(); P = (await projectWithOutline(t)).projectId; });
afterEach(async () => { await t.close(); });

const finding = (id: string, more: Partial<Record<string, unknown>> = {}) => t.ctx.db.insert('review_issues', {
  id, project_id: P, node_id: 's1', source: 'review', severity: 'major', category: 'missing-hypothesis', quote: 'Il limite esiste.', message: 'Manca una condizione.', status: 'open', resolution: '', created_at: now(), ...more,
});
const question = (id: string, more: Partial<Record<string, unknown>> = {}) => t.ctx.db.insert('questions', {
  id, project_id: P, kind: 'exercise', origin: 'generated', chapter_id: 'c1', statement: 'Calcola.', solution: '', topic_ids: [], status: 'issue', checks: [], rev: 1, created_at: now(), updated_at: now(), ...more,
});
const text = (nodeId: string, markdown: string) => t.ctx.db.insert('content_revisions', { id: `rev-${nodeId}`, project_id: P, node_id: nodeId, kind: 'section', status: 'current', markdown, origin: 'human', created_at: now() });
/** A fix job that holds these findings, as the database has it. The queue does not run in these tests. */
const job = (id: string, issueIds: string[], status = 'running') => {
  t.ctx.db.insert('runs', { id, project_id: P, kind: 'regenerate', status, snapshot: {}, created_at: now() });
  t.ctx.db.insert('tasks', { id: `t-${id}`, run_id: id, project_id: P, kind: 'section.revise', key: 'k', label: 'Fix', input: { nodeId: 's1', issueIds }, state: 'queued', pool: 'editor', max_attempts: 3, created_at: now() });
};
const overview = async (): Promise<FindingsOverview> => (await t.req('GET', `/api/projects/${P}/findings`)).body;
const list = async (query: string): Promise<{ total: number; items: FindingRow[] }> => (await t.req('GET', `/api/projects/${P}/findings/list?${query}`)).body;

// ---------- the kinds ----------

const KNOWN: [IssueSource, string[]][] = [
  ['review', ['correctness', 'missing-hypothesis', 'coverage', 'notation', 'figure', 'unsupported', 'clarity', 'language', 'repetition', 'external-review', 'plot']],
  ['verification', ['solution', 'box-end', 'graph', 'data', 'unreadable', 'ide', 'plot']],
  ['program', ['program-off', 'program-proof', 'program-thin']],
  ['filed', ['correctness', 'clarity']],
  ['lint', [...LINT_RULES, ...LINT_RULES.map((r) => `compile:${r}`), ...['book-structure', 'content-core', 'section-ref-omitted', 'extra-excluded', 'graph-lint', 'graph-stale'].map((r) => `compile:${r}`), 'compile']],
];

test('every category the builder writes has a kind of its own words, and a new one never shows its code', () => {
  for (const [source, categories] of KNOWN) for (const category of categories) {
    const k = findingKind({ source, category });
    assert.notEqual(k.key, 'other', `${source}|${category} has no name`);
    for (const s of [k.label, k.what, k.fix ?? '', k.hand ?? '']) assert.ok(!/compile:|[a-z]+-[a-z]+-[a-z]+|—/.test(s), s);
    assert.ok(k.fix || k.hand, `${k.key} says neither what Fix does nor what the author can do`);
  }
  for (const source of ['review', 'verification', 'program', 'lint'] as const) {
    const k = findingKind({ source, category: 'brand-new-rule' });
    assert.ok(k.label && !k.label.includes('brand'));
  }
  // An inherited property of an object is not a category.
  assert.equal(findingKind({ source: 'review', category: 'constructor' }).key, 'other');
});

test('the same rule found while writing and in the exported file is one kind, and what the author reported is a kind of its own', () => {
  assert.equal(findingKind({ source: 'lint', category: 'formula-ref-unknown' }).key, findingKind({ source: 'lint', category: 'compile:formula-ref-unknown' }).key);
  assert.equal(findingKind({ source: 'filed', category: 'correctness' }).label, 'Reported by you');
  assert.notEqual(findingKind({ source: 'filed', category: 'correctness' }).key, findingKind({ source: 'review', category: 'correctness' }).key);
  assert.equal(findingKind({ source: 'lint', category: 'compile:graph-stale' }).fix, null);
});

// ---------- the counts and the groups ----------

test('groups hold the findings that wait for an answer: the most serious first, then the largest', async () => {
  finding('a1'); finding('a2', { node_id: 's2' }); finding('a3', { node_id: 's2' });
  finding('b1', { category: 'notation', severity: 'minor' });
  finding('c1', { source: 'filed', category: 'correctness', severity: 'blocker' });
  finding('d1', { status: 'fixed' }); finding('d2', { status: 'proposed' }); finding('d3', { status: 'dismissed' });
  finding('e1'); job('r1', ['e1']);
  const o = await overview();
  assert.deepEqual(o.counts, { answer: 5, fixing: 1, answered: 3, all: 9 });
  assert.deepEqual(o.answers, { fixed: 1, accepted: 0, dismissed: 1, proposed: 1 });
  assert.deepEqual(o.severities, { blocker: 1, major: 3, minor: 1 });
  assert.deepEqual(o.groups.map((g) => [g.key, g.count, g.severity]), [['reported', 1, 'blocker'], ['missing-hypothesis', 3, 'major'], ['notation', 1, 'minor']]);
  assert.deepEqual(o.groups[1]!.sections, ['1.1', '1.2']);
  assert.deepEqual([o.groups[1]!.sectionCount, o.groups[1]!.questionCount], [2, 0]);
  assert.deepEqual(findingGroups(t.ctx, P), o.groups.map(({ key, label, count, severity }) => ({ key, label, count, severity })));
  assert.deepEqual(o.fixJob, { runId: 'r1', status: 'running' });
  assert.equal(o.checks.last, null);
  assert.equal(o.checks.program, null);
});

test('a list has 25 at a time in the order of the book, and names the place', async () => {
  text('s1', 'Testo.');
  question('q1');
  finding('q', { node_id: 'c1', question_id: 'q1' });
  for (let i = 0; i < 30; i++) finding(`s2-${i}`, { node_id: 's2' });
  finding('first', { node_id: 's1' });
  const one = await list('tab=answer');
  assert.equal(one.total, 32);
  assert.equal(one.items.length, 25);
  assert.deepEqual(one.items[0]!.place, { kind: 'section', number: '1.1', title: 'Definizione', nodeId: 's1', questionId: null });
  const two = await list('tab=answer&offset=25');
  assert.equal(two.items.length, 7);
  assert.equal(new Set([...one.items, ...two.items].map((i) => i.id)).size, 32);
  assert.deepEqual([two.items.at(-1)!.place.kind, two.items.at(-1)!.place.number], ['exercise', 'E1.1']);
  assert.equal((await list('tab=answer&kind=notation')).total, 0);
  assert.equal((await t.req('GET', `/api/projects/${P}/findings/list?limit=500`)).status, 400);
});

// ---------- one finding ----------

test('the quote of a finding is whole, although it is stored cut in the middle of a formula', async () => {
  const statement = `Data la funzione $f(A,B,C) = \\sum m(0,1,2,5,6,7)$, ${'scrivere la forma minima '.repeat(8)}e verificare che $f = \\overline{A}\\,\\overline{B} + BC$.`;
  question('q1', { statement });
  const at = statement.indexOf('\\overline{B}');
  finding('v1', { node_id: 'c1', question_id: 'q1', source: 'verification', category: 'solution', quote: `${statement.slice(0, at)} […]` });
  const d: FindingDetail = (await t.req('GET', '/api/findings/v1')).body;
  assert.equal(d.quote, statement);
  assert.equal(d.foundBy, 'the solution check');
  assert.ok(!/\$[^$]*$/.test(d.text.replace(/\$[^$]*\$/g, '')), `the line ends inside a formula: ${d.text}`);

  const paragraph = `Un paragrafo ${'molto lungo '.repeat(20)}con $x^2 + y^2 = r^2$ alla fine.`;
  text('s1', `Prima.\n\n${paragraph}\n\nDopo.`);
  finding('l1', { source: 'lint', category: 'decimal-comma', quote: `${paragraph.slice(0, paragraph.indexOf('y^2'))}…` });
  assert.equal((await t.req('GET', '/api/findings/l1')).body.quote, paragraph);

  // The text is gone: the quote stops before the formula that was cut.
  finding('l2', { source: 'lint', category: 'decimal-comma', quote: 'Una frase che non esiste più con $a + b…' });
  const gone: FindingDetail = (await t.req('GET', '/api/findings/l2')).body;
  assert.equal(gone.quote, 'Una frase che non esiste più con …');
  assert.equal(gone.quoteState, 'gone');
});

test('a fix that waits for approval says why, and one stored without a reason says only that it waits', async () => {
  const reason = 'This fix waits for you because you edited this section while the AI was writing.';
  t.ctx.db.insert('content_revisions', { id: 'p1', project_id: P, node_id: 's1', kind: 'section', status: 'proposal', markdown: 'x', origin: 'repair', wait_reason: reason, created_at: now() });
  t.ctx.db.insert('content_revisions', { id: 'p2', project_id: P, node_id: 's2', kind: 'section', status: 'proposal', markdown: 'x', origin: 'repair', created_at: now() });
  finding('w1', { status: 'proposed', resolution: 'Proposal p1' });
  finding('w2', { status: 'proposed', resolution: 'Proposal p2', node_id: 's2' });
  const outcome = async (id: string) => ((await t.req('GET', `/api/findings/${id}`)).body as FindingDetail).outcome;
  assert.equal(await outcome('w1'), reason);
  assert.equal(await outcome('w2'), 'The fix waits for your approval in Write.');
});

test('a line is cut between words and never inside a formula', () => {
  assert.equal(cutText('Sia $a + b + c$ un numero', 10), 'Sia …');
  assert.equal(cutText('Sia $a + b$ un numero molto grande', 16), 'Sia $a + b$ un …');
  assert.equal(cutText('Breve.', 10), 'Breve.');
  assert.equal(cutText('$$x = \\frac{1}{2}$$ e poi altro testo', 6), '$$x = \\frac{1}{2}$$ …');
  assert.equal(cutText('Costa 5\\$ e poi altro testo ancora', 14), 'Costa 5\\$ e …');
  for (let max = 1; max < 60; max++) {
    const s = cutText('Per $x>0$ vale $$\\int_0^1 f$$ e quindi $y$ è minore di $z^2$.', max);
    assert.equal((s.match(/\$/g) ?? []).length % 2, 0, `${max}: ${s}`);
  }
});

test('a message of a check says it in words: no field name, line number or command', async () => {
  finding('m1', { source: 'lint', category: 'compile:colon-dangling', quote: '', message: '[solution] Paragraph ends with ":" but no formula follows. (line 3)' });
  finding('m2', { source: 'lint', category: 'compile:graph-stale', quote: '', message: 'The graph "Rampa" was checked against an earlier text of its section. Check it again with check-graphs --stale, or redraw it.' });
  assert.equal((await t.req('GET', '/api/findings/m1')).body.message, 'In the solution: Paragraph ends with ":" but no formula follows.');
  const graph: FindingDetail = (await t.req('GET', '/api/findings/m2')).body;
  assert.equal(graph.message, 'The graph "Rampa" was checked against an earlier text of its section.');
  assert.equal(graph.fix, null);
  assert.match(graph.hand!, /Extras/);
});

// ---------- the answers ----------

test('one answer for a whole group leaves out what a job holds, and can be taken back', async () => {
  finding('a1'); finding('a2'); finding('held'); finding('other', { category: 'notation' });
  job('r1', ['held']);
  const answer = (body: unknown) => t.req('POST', `/api/projects/${P}/findings/answer`, body);
  const r = await answer({ answer: 'accepted', kind: 'missing-hypothesis' });
  assert.deepEqual(r.body.ids.sort(), ['a1', 'a2']);
  const status = (id: string) => (t.ctx.db.get('SELECT status FROM review_issues WHERE id = ?', id) as { status: string }).status;
  assert.deepEqual(['a1', 'a2', 'held', 'other'].map(status), ['accepted', 'accepted', 'open', 'open']);
  await answer({ answer: 'open', ids: r.body.ids });
  assert.equal(status('a1'), 'open');
  assert.equal((await answer({ answer: 'dismissed', ids: ['held'] })).body.error.code, 'being_fixed');
  assert.equal((await answer({ answer: 'dismissed', kind: 'box-end' })).body.error.code, 'nothing_to_answer');
  assert.equal((await answer({ answer: 'dismissed' })).status, 400);
  assert.equal((await answer({ answer: 'dismissed', kind: 'notation', ids: ['a1'] })).status, 400);
});

test('a second answer to the same finding, as from another tab, is refused and the first one stays', async () => {
  finding('a1'); finding('a2');
  const answer = (body: unknown) => t.req('POST', `/api/projects/${P}/findings/answer`, body);
  const status = (id: string) => t.ctx.db.get<{ status: string }>('SELECT status FROM review_issues WHERE id = ?', id)!.status;
  await answer({ answer: 'accepted', ids: ['a1'] });
  for (const second of ['dismissed', 'fixed', 'accepted', 'fix']) {
    const r = await answer({ answer: second, ids: ['a1'] });
    assert.deepEqual([r.status, r.body.error?.code], [409, 'already_answered'], second);
    assert.match(r.body.error.message, /^This finding already has an answer/);
  }
  assert.equal(status('a1'), 'accepted');
  // A group takes the answer where it still waits, and only those can be taken back.
  assert.deepEqual((await answer({ answer: 'dismissed', ids: ['a1', 'a2'] })).body.ids, ['a2']);
  assert.deepEqual(['a1', 'a2'].map(status), ['accepted', 'dismissed']);
  await answer({ answer: 'open', ids: ['a1'] });
  assert.deepEqual((await answer({ answer: 'dismissed', ids: ['a1'] })).body.ids, ['a1']);
});

test('Fix of a group sends its open findings, and says whether a job was already going', async () => {
  finding('a1'); finding('a2'); finding('g1', { source: 'lint', category: 'compile:graph-stale', severity: 'minor' });
  const { calls, restore } = installFakes();
  try {
    const r = await t.req('POST', `/api/projects/${P}/findings/answer`, { answer: 'fix', kind: 'missing-hypothesis' });
    assert.deepEqual([r.body.ids, r.body.joined], [['a1', 'a2'], false]);
    assert.deepEqual(calls.startRun.map((c) => c.scope), [{ issueIds: ['a1', 'a2'] }]);
    const g = await t.req('POST', `/api/projects/${P}/findings/answer`, { answer: 'fix', kind: 'graph-note' });
    assert.equal(g.body.error.code, 'nothing_to_fix');
    assert.match(g.body.error.action, /Extras/);
  } finally { restore(); }
  // With the real planner, a second Fix joins the job of the first.
  (t.ctx.queue as unknown as { wake(): void }).wake = () => undefined;
  text('s1', 'Il limite esiste.');
  const first = (await t.req('POST', `/api/projects/${P}/findings/answer`, { answer: 'fix', ids: ['a1'] })).body;
  const second = (await t.req('POST', `/api/projects/${P}/findings/answer`, { answer: 'fix', ids: ['a2'] })).body;
  assert.deepEqual([first.joined, second.joined, second.run.id], [false, true, first.run.id]);
  assert.equal((await overview()).counts.fixing, 2);
});

test('taking back an answer gives a finding its proposal again, as long as that waits in the section', async () => {
  const answer = (body: unknown) => t.req('POST', `/api/projects/${P}/findings/answer`, body);
  const rev = (id: string, status: string, applied: string | null = null) => t.ctx.db.insert('content_revisions', { id, project_id: P, node_id: 's1', kind: 'section', status, markdown: 'x', origin: 'repair', applied_at: applied, created_at: now() });
  const state = (id: string) => ({ ...t.ctx.db.get<{ status: string; resolution: string }>('SELECT status, resolution FROM review_issues WHERE id = ?', id)! });
  rev('wait', 'proposal'); rev('gone', 'rejected'); rev('used', 'superseded', now());
  for (const [id, proposal] of [['p1', 'wait'], ['p2', 'gone'], ['p3', 'used']] as const) finding(id, { status: 'proposed', resolution: `Proposal ${proposal}` });
  finding('p4');
  const ids = ['p1', 'p2', 'p3', 'p4'];
  for (const given of ['accepted', 'dismissed', 'fixed']) {
    await answer({ answer: given, ids });
    await answer({ answer: 'open', ids });
    assert.deepEqual(state('p1'), { status: 'proposed', resolution: 'Proposal wait' }, given);
    // The rejected proposal was never applied, so the finding does not read as fixed once.
    assert.deepEqual(state('p2'), { status: 'open', resolution: '' }, given);
    assert.deepEqual(state('p3'), { status: 'open', resolution: 'Proposal used' }, given);
    assert.equal(state('p4').status, 'open', given);
  }
});

// ---------- the check of the exported file (N15) ----------

test('a long formula with an escaped dollar sign is kept whole', () => {
  const formula = '$' + String.raw`\text{cost \$5} ` + '+x'.repeat(100) + '$';
  assert.equal(cutText(formula, 180), formula);
  assert.equal(cutText(`${formula} and more`, 180), `${formula} …`);
  const display = '$$' + String.raw`\$$ ` + '+x'.repeat(100) + '$$';
  assert.equal(cutText(display, 180), display);
});

test('what the check of the exported file finds waits in Review, once, and an answer holds unless the export cannot go', async () => {
  text('s1', 'Vedi la formula.');
  const f = (rule: string, severity: 'blocker' | 'major' | 'minor', file = 's1', quote = 'Vedi la formula.') => ({ rule, severity, message: `${rule} message`, file, quote }) as never;
  const { restore } = installFakes({ compileBook: () => cleanBook([f('colon-dangling', 'major'), f('formula-ref-unknown', 'blocker'), f('list-start', 'minor'), f('book-structure', 'major', 'manifest.json')]) });
  try {
    const validate = async () => (await t.req('POST', `/api/projects/${P}/validate`)).body.review;
    assert.deepEqual(await validate(), { toAnswer: 2, mustFix: 1, noPlace: 1, answered: 0 });
    assert.deepEqual(await validate(), { toAnswer: 2, mustFix: 1, noPlace: 1, answered: 0 });
    const open = () => (t.ctx.db.all(`SELECT id, category, status FROM review_issues WHERE project_id = ? ORDER BY rowid`, P) as unknown as Pick<ReviewIssue, 'id' | 'category' | 'status'>[]);
    assert.deepEqual(open().map((i) => i.category), ['compile:colon-dangling', 'compile:formula-ref-unknown']);
    for (const i of open()) await t.req('PATCH', `/api/issues/${i.id}`, { status: 'accepted' });
    // The major one keeps its answer. The blocker comes back, because the export is still closed for it.
    assert.deepEqual(await validate(), { toAnswer: 1, mustFix: 1, noPlace: 1, answered: 1 });
    assert.deepEqual(open().filter((i) => i.status === 'open').map((i) => i.category), ['compile:formula-ref-unknown']);
  } finally { restore(); }
});

test('Fix of the package check says that its findings are answered, and not that they are in generated files', async () => {
  text('s1', 'Vedi la formula.');
  const { restore } = installFakes({ compileBook: () => cleanBook([{ rule: 'colon-dangling', severity: 'major', message: 'm', file: 's1', quote: 'Vedi la formula.' } as never]) });
  try {
    await t.req('POST', `/api/projects/${P}/validate`);
    const { id } = t.ctx.db.get<{ id: string }>('SELECT id FROM review_issues WHERE project_id = ?', P)!;
    await t.req('PATCH', `/api/issues/${id}`, { status: 'dismissed' });
    assert.deepEqual((await t.req('POST', `/api/projects/${P}/validate`)).body.review, { toAnswer: 0, mustFix: 0, noPlace: 0, answered: 1 });
    const r = await t.req('POST', `/api/projects/${P}/validate/fix`);
    assert.equal(r.status, 409);
    assert.match(r.body.error.message, /already has your answer/);
  } finally { restore(); }
});

test('a finding whose fix waits as a proposal is not filed a second time by the check of the exported file', async () => {
  text('s1', 'Vedi la formula.');
  const f = (rule: string, severity: 'blocker' | 'major', quote = 'Vedi la formula.') => ({ rule, severity, message: `${rule} message`, file: 's1', quote }) as never;
  const { restore } = installFakes({ compileBook: () => cleanBook([f('colon-dangling', 'major'), f('formula-ref-unknown', 'blocker', '')]) });
  try {
    const validate = async () => (await t.req('POST', `/api/projects/${P}/validate`)).body.review;
    await validate();
    t.ctx.db.run(`UPDATE review_issues SET status = 'proposed', resolution = 'Proposal r1' WHERE project_id = ?`, P);
    assert.deepEqual(await validate(), { toAnswer: 0, mustFix: 0, noPlace: 0, answered: 0 });
    assert.equal(t.ctx.db.all('SELECT id FROM review_issues WHERE project_id = ?', P).length, 2);
  } finally { restore(); }
});
