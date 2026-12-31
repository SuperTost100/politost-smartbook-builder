import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FindingGroupInfo, FindingsOverview, RunSummary } from '@smartbuilder/domain';
import { checksWait, flowText, groupLine, lastCheckLine, lineText, markedParts, modelText, nextAction, passageSource, refusedLines, wordChanges } from './findingText.ts';

const group = (over: Partial<FindingGroupInfo> = {}): FindingGroupInfo => ({
  key: 'clarity', label: 'Hard to follow', count: 3, severity: 'minor', what: '', fix: 'Fix rewrites it.', hand: null, severities: { minor: 3 }, sections: ['1.2', '2.1'], sectionCount: 2, questionCount: 0, ...over,
});
const overview = (over: Partial<FindingsOverview> = {}): FindingsOverview => ({
  counts: { answer: 0, fixing: 0, answered: 0, all: 0 }, answers: { fixed: 0, accepted: 0, dismissed: 0, proposed: 0 }, severities: { blocker: 0, major: 0, minor: 0 }, groups: [], fixJob: null, job: null,
  checks: { last: { at: '2026-12-03T10:00:00Z', scope: { mode: 'changed' }, chapters: 1 }, review: null, callsPerChapter: 4, program: null }, ...over,
});
const run = (over: Partial<RunSummary>): RunSummary => ({ id: 'r1', projectId: 'p1', kind: 'regenerate', status: 'running', createdAt: '2026-12-31T10:00:00Z', finishedAt: null, counts: {}, waiting: null, warnings: [], ...over });

test('a passage becomes one line, with its formulas in the line and no marks of the source', () => {
  assert.equal(lineText('### Esercizio 2\n\nCalcolare\n\n$$\nx^2\n$$\n\n- primo\n- secondo'), 'Esercizio 2 Calcolare $x^2$ primo secondo');
  assert.equal(lineText('$$\\begin{align*}a&=b \\tag{1}\\\\c&=d\\end{align*}$$'), '$\\begin{aligned}a&=b \\\\c&=d\\end{aligned}$');
  assert.equal(lineText(':::image{src="assets/a.svg" alt="Il grafico" caption="Seno di $x$"}'), 'Seno di $x$');
  assert.equal(lineText(':::example{title="Uno"}\nTesto {{formula:@k}}\n:::', { k: '3.2' }), 'Testo (3.2)');
});

test('a passage keeps a whole box and drops the marks of one it only has a part of', () => {
  assert.equal(passageSource(':::remark\nTesto\n:::'), ':::remark\nTesto\n:::');
  assert.equal(passageSource(':::remark\nTesto'), 'Testo');
  assert.equal(passageSource(':::formula{key="k" label=""}\n$$x$$\n:::', { k: '3.2' }), ':::formula{id="3.2" label=""}\n$$x$$\n:::');
});

test('changes are marked in whole words, and a formula is one word', () => {
  const show = (a: string, b: string) => wordChanges(a, b).map((p) => (p.type === 'eq' ? p.text : p.type === 'del' ? `[-${p.text}-]` : `{+${p.text}+}`)).join('');
  assert.equal(show('La matrice $A^T A$ è definita', 'La matrice $A^T A + I$ è definita'), 'La matrice [-$A^T A$-]{+$A^T A + I$+} è definita');
  const long = wordChanges('uno due tre quattro', 'uno DUE TRE quattro');
  assert.deepEqual(long.map((p) => p.type), ['eq', 'del', 'add', 'eq']);
  assert.equal(long.filter((p) => p.type !== 'del').map((p) => p.text).join(''), 'uno DUE TRE quattro');
});

test('marked changes show the title of a box and no markers, and mark the source when only the kind of box changed', () => {
  assert.equal(flowText(':::mistake{title="Costante di tempo"}\nUno scrive:\n\n$$\nx\n$$\n\nSbagliato.\n:::'), 'Costante di tempo\nUno scrive:\n$$\nx\n$$\nSbagliato.');
  assert.equal(flowText('### Esercizio\n\nTesto.'), 'Esercizio\n\nTesto.');
  const show = (a: string, b: string) => markedParts(a, b).filter((p) => p.type !== 'eq').map((p) => p.text.trim());
  assert.deepEqual(show(':::remark\nUno due\n:::', ':::remark\nUno tre\n:::'), ['due', 'tre']);
  assert.deepEqual(show(':::remark\nUno\n:::', ':::mistake\nUno\n:::'), [':::remark', ':::mistake']);
});

test('a group says how many findings, how serious and in which sections', () => {
  assert.equal(groupLine(group()), '3 findings, minor, in sections 1.2, 2.1');
  assert.equal(groupLine(group({ count: 1, severities: { blocker: 1 }, sections: ['5.3'], sectionCount: 1 })), '1 finding, must fix, in section 5.3');
  assert.equal(groupLine(group({ count: 9, severities: { major: 7, minor: 2 }, sections: ['1.1', '1.2', '1.3', '1.4', '2.1'], sectionCount: 12 })), '9 findings, 7 major, 2 minor, in sections 1.1, 1.2, 1.3, 1.4 and 8 more');
});

test('the next action follows the state of the findings', () => {
  const waiting = { counts: { answer: 5, fixing: 0, answered: 0, all: 5 }, groups: [group({ count: 1, key: 'graph-note', fix: null }), group({ count: 1, key: 'a' }), group({ sectionCount: 2, questionCount: 1 })] };
  const largest = nextAction(overview(waiting), null, true);
  assert.deepEqual(largest.main, { do: 'fix-group', kind: 'clarity', label: 'Fix all 3' });
  assert.match(largest.more, /sends 2 sections and 1 exercise to the AI/);
  assert.equal(nextAction(overview({ ...waiting, groups: [waiting.groups[0]!] }), null, true).main.do, 'next-finding');
  assert.equal(nextAction(overview({ ...waiting, fixJob: { runId: 'r1', status: 'running' } }), null, true).also?.do, 'see-job');
  assert.equal(nextAction(overview({ job: run({ kind: 'review' }) }), null, true).main.do, 'see-job');
  assert.equal(nextAction(overview({ answers: { fixed: 1, accepted: 0, dismissed: 0, proposed: 2 } }), null, true).main.do, 'write');
  assert.equal(nextAction(overview({ checks: { ...overview().checks, last: null } }), null, true).main.do, 'check');
  assert.equal(nextAction(overview({ checks: { ...overview().checks, last: null } }), null, false).main.do, 'write');
  const done = nextAction(overview({ counts: { answer: 0, fixing: 0, answered: 128, all: 128 }, answers: { fixed: 100, accepted: 2, dismissed: 26, proposed: 0 } }), null, true);
  assert.equal(done.main.do, 'export');
  assert.equal(done.text, '128 answered: 100 fixed, 26 dismissed, 2 accepted as they are.');
});

test('the checks say when they ran, what they read and why they wait', () => {
  const now = new Date(2026, 11, 31, 12);
  assert.equal(lastCheckLine({ at: new Date(2026, 11, 31, 11, 5).toISOString(), scope: { mode: 'changed' }, chapters: 2 }, now), 'Last check: today at 11:05, what changed in 2 chapters');
  assert.equal(lastCheckLine({ at: new Date(2026, 11, 3, 9, 0).toISOString(), scope: { mode: 'full' }, chapters: 4 }, now), 'Last check: 3 Dec at 09:00, the whole book');
  assert.match(checksWait({ fixJob: { runId: 'r', status: 'running' }, job: null })!.title, /fix job/);
  assert.equal(checksWait({ fixJob: null, job: run({ kind: 'review', title: 'Checking what changed' }) })!.title, 'Checking what changed:');
  assert.equal(checksWait({ fixJob: null, job: run({ kind: 'export' }) }), null);
});

test('a model is named in words', () => {
  assert.equal(modelText('claude-sonnet-5-6'), 'Claude Sonnet 5.6');
  assert.equal(modelText('claude-sonnet-5'), 'Claude Sonnet 5');
  assert.equal(modelText('gpt-6-sol'), 'GPT 6 Sol');
});

test('no refused change is left out: the ones not loaded are counted by reason', () => {
  const [known, others] = refusedLines([{ id: 'a', reason: 'Edited.' }, { id: 'x', reason: 'Edited.' }, { id: 'y', reason: 'Edited.' }, { id: 'z', reason: 'Busy.' }], [{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual(known, [{ change: { id: 'a' }, reason: 'Edited.' }]);
  assert.deepEqual(others, [['Edited.', 2], ['Busy.', 1]]);
});
