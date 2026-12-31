// The Export step: a final export waits for every finding, what the package check finds lands in Review, and the screen lists
// what changed since the last final export.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import type { LintFinding } from '@smartbuilder/content';
import type { ExportOverview, ReviewIssue } from '@smartbuilder/domain';
import { newId, now } from '../db/db.ts';
import { acceptProposal, changedSinceExport, currentHead, excerpt, getQuestion, insertProposal, saveHuman, updateQuestion } from '../repo/index.ts';
import { cleanBook, installFakes, projectWithOutline, startApp, type TestApp } from './testkit.ts';

let t: TestApp;
let fakes: ReturnType<typeof installFakes>;
before(async () => { t = await startApp(); fakes = installFakes(); });
after(async () => { fakes.restore(); await t.close(); });

const compiles = (findings: LintFinding[]) => {
  fakes.restore();
  fakes = installFakes({ compileBook: () => cleanBook(findings) });
};

const finding = (projectId: string, extra: Record<string, unknown> = {}) => {
  const id = newId();
  t.ctx.db.insert('review_issues', { id, project_id: projectId, node_id: 's1', source: 'review', severity: 'minor', category: 'language', message: 'Frase lunga', created_at: now(), ...extra });
  return id;
};
const issues = async (projectId: string): Promise<ReviewIssue[]> => (await t.req('GET', `/api/projects/${projectId}/issues`)).body;
const exportBook = (projectId: string, approved: boolean) => t.req('POST', `/api/projects/${projectId}/exports`, { approved });
const overview = async (projectId: string): Promise<ExportOverview> => (await t.req('GET', `/api/projects/${projectId}/export-overview`)).body;

describe('the final export gate', () => {
  it('waits for minor findings and proposed fixes too, and counts them in the refusal', async () => {
    compiles([]);
    const { projectId } = await projectWithOutline(t, 'gate-count');
    const open = finding(projectId);
    const proposed = finding(projectId, { status: 'proposed', severity: 'major' });
    const refused = await exportBook(projectId, true);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.message, 'The final export waits for 2 findings without an answer.');
    assert.equal((await exportBook(projectId, false)).status, 200, 'a draft is possible at any time');

    await t.req('PATCH', `/api/issues/${open}`, { status: 'accepted' });
    await t.req('PATCH', `/api/issues/${proposed}`, { status: 'dismissed' });
    assert.equal((await exportBook(projectId, true)).status, 200);
  });

  it('files what the package check finds in Review, once, and keeps an answered warning answered', async () => {
    const { projectId } = await projectWithOutline(t, 'gate-files');
    compiles([
      { rule: 'katex', severity: 'blocker', message: 'Formula non valida', file: 's1' },
      { rule: 'decimal-comma', severity: 'major', message: 'Numero con il punto', file: 's2', quote: '3.5' },
      { rule: 'heading-level', severity: 'minor', message: 'Titolo', file: 's2' },
      { rule: 'extra-excluded', severity: 'major', message: 'Grafico escluso', file: 'grafici.json' },
    ]);
    const refused = await exportBook(projectId, true);
    assert.equal(refused.body.error.message, 'The final export waits for 2 findings without an answer.');
    assert.equal((await exportBook(projectId, true)).status, 409);
    let list = await issues(projectId);
    assert.deepEqual(list.map((i) => [i.nodeId, i.category, i.status]).sort(), [['s1', 'compile:katex', 'open'], ['s2', 'compile:decimal-comma', 'open']]);

    // Both are accepted: the warning stays accepted, the error opens again, because a final book cannot carry it.
    for (const i of list) await t.req('PATCH', `/api/issues/${i.id}`, { status: 'accepted' });
    const again = await exportBook(projectId, true);
    assert.equal(again.body.error.message, 'The final export waits for 1 finding without an answer.');
    list = await issues(projectId);
    assert.deepEqual(list.map((i) => [i.category, i.status]).sort(), [['compile:decimal-comma', 'accepted'], ['compile:katex', 'open']]);
  });

  it('says so when the check fails only in a file nobody wrote', async () => {
    const { projectId } = await projectWithOutline(t, 'gate-outside');
    compiles([{ rule: 'image', severity: 'blocker', message: 'Immagine mancante', file: 'smartbook.json' }]);
    assert.equal((await exportBook(projectId, true)).body.error.message, 'The final export waits: the package check found 1 error.');
    assert.equal((await issues(projectId)).length, 0);
  });

  it('files the findings of a check without an export', async () => {
    const { projectId } = await projectWithOutline(t, 'gate-validate');
    compiles([{ rule: 'decimal-comma', severity: 'major', message: 'Numero con il punto', file: 's2' }]);
    await t.req('POST', `/api/projects/${projectId}/validate`);
    await t.req('POST', `/api/projects/${projectId}/validate`);
    assert.equal((await issues(projectId)).length, 1);
  });
});

describe('changed since the last export', () => {
  it('lists the sections and questions whose text differs, with who changed them, and opens one before and after', async () => {
    compiles([]);
    const { projectId } = await projectWithOutline(t, 'since');
    saveHuman(t.ctx, projectId, 's1', 'Primo paragrafo.\n\nSecondo paragrafo.', null);
    saveHuman(t.ctx, projectId, 's2', 'Un teorema.', null);
    const q = (await t.req('POST', `/api/projects/${projectId}/questions`, { kind: 'exercise', origin: 'generated', chapterId: 'c1', statement: 'Calcola $1+1$.', solution: '$2$', difficulty: 'facile' })).body;
    assert.equal(changedSinceExport(t.ctx, projectId), 0, 'nothing was exported yet');
    await sleep(5);
    assert.equal((await exportBook(projectId, true)).status, 200);
    await sleep(5);
    let o = await overview(projectId);
    assert.deepEqual(o.changed, []);
    assert.deepEqual([o.chapters, o.sections, o.exercises, o.exports], [1, 2, 1, 1]);

    // The author edits a passage, then the builder repairs the layout: the change stays the author's.
    saveHuman(t.ctx, projectId, 's1', 'Primo paragrafo corretto.\n\nSecondo paragrafo.', currentHead(t.ctx, projectId, 's1')!.id);
    updateQuestion(t.ctx, q.id, getQuestion(t.ctx, q.id).rev, { solution: '$2$, perché $1+1=2$.' }, { origin: 'revised', model: 'claude-sonnet-5' });
    // A draft export does not move the point of comparison.
    assert.equal((await exportBook(projectId, false)).status, 200);
    assert.equal(changedSinceExport(t.ctx, projectId), 2, 'the section and the question');
    o = await overview(projectId);
    assert.deepEqual(o.changed.map((c) => [c.kind, c.number, c.by, c.passages, c.added]), [['section', '1.1', 'author', 1, false], ['question', '', 'ai', 1, false]]);
    assert.equal(o.changed[1].model, 'claude-sonnet-5');
    assert.equal(o.changed[1].excerpt, 'Calcola $1+1$.');

    const section = (await t.req('GET', `/api/projects/${projectId}/export-overview/s1`)).body;
    assert.deepEqual(section.parts, [{ field: null, before: 'Primo paragrafo.\n\nSecondo paragrafo.', after: 'Primo paragrafo corretto.\n\nSecondo paragrafo.' }]);
    const question = (await t.req('GET', `/api/projects/${projectId}/export-overview/${q.id}`)).body;
    assert.deepEqual(question.parts, [{ field: 'solution', before: '$2$', after: '$2$, perché $1+1=2$.' }]);
    assert.equal((await t.req('GET', `/api/projects/${projectId}/export-overview/s2`)).status, 404);

    // Two AI writes and back to the exported text: nothing differs.
    insertProposal(t.ctx, projectId, 's2', 'Un altro teorema.', currentHead(t.ctx, projectId, 's2')!.id, 'ai', 'claude-sonnet-5');
    assert.equal(changedSinceExport(t.ctx, projectId), 3);
    insertProposal(t.ctx, projectId, 's2', 'Un teorema.', currentHead(t.ctx, projectId, 's2')!.id, 'ai', 'claude-sonnet-5');
    assert.equal(changedSinceExport(t.ctx, projectId), 2);
  });

  it('counts a rewrite that waited over an export from the moment the author accepted it', async () => {
    compiles([]);
    const { projectId } = await projectWithOutline(t, 'accepted-later');
    const base = saveHuman(t.ctx, projectId, 's1', 'Un testo.', null);
    const { revision } = insertProposal(t.ctx, projectId, 's1', 'Un testo riscritto.', base.id, 'ai', 'claude-sonnet-5', {}, { forceProposal: true });
    await sleep(5);
    assert.equal((await exportBook(projectId, true)).status, 200);
    await sleep(5);
    assert.equal(changedSinceExport(t.ctx, projectId), 0, 'it still waits');
    acceptProposal(t.ctx, projectId, 's1', revision.id);
    assert.equal(changedSinceExport(t.ctx, projectId), 1);
    const change = (await overview(projectId)).changed[0];
    assert.deepEqual([change.id, change.by, change.added], ['s1', 'ai', false]);
    assert.deepEqual((await t.req('GET', `/api/projects/${projectId}/export-overview/s1`)).body.parts, [{ field: null, before: 'Un testo.', after: 'Un testo riscritto.' }]);
  });

  it('cuts the start of a question outside its formulas', () => {
    assert.equal(excerpt('Calcola $1+1$.'), 'Calcola $1+1$.');
    assert.equal(excerpt('Si consideri la funzione $f(x) = x^2 + 3 x$ e calcolare', 40), 'Si consideri la funzione …');
  });
});
