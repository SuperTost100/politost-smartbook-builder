// The Export step: a final export waits for every finding, what the package check finds lands in Review, and the screen lists
// what changed since the last final export.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { compileBook, packPtsb, readBackPtsb, type CompiledBook, type LintFinding } from '@smartbuilder/content';
import type { ExportOverview, ReviewIssue } from '@smartbuilder/domain';
import { newId, now } from '../db/db.ts';
import { acceptProposal, changedSinceExport, currentHead, deleteQuestion, excerpt, getQuestion, insertProposal, saveHuman, storeAsset, updateQuestion } from '../repo/index.ts';
import { cleanBook, installFakes, projectWithOutline, sampleOutline, startApp, type TestApp } from './testkit.ts';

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

  it('does not wait for the findings of a section that left the approved outline, and waits again when it is back', async () => {
    compiles([]);
    const { projectId, outlineRevId } = await projectWithOutline(t, 'gate-left-out');
    finding(projectId, { node_id: 's2' });
    const graph = finding(projectId, { node_id: 's2', source: 'lint', category: 'compile:graph-lint' });
    const approve = async (sections: unknown[], baseRevId: string) => {
      const rev = (await t.req('PUT', `/api/projects/${projectId}/outline`, { outline: { chapters: [{ ...sampleOutline.chapters[0], sections }] }, baseRevId })).body;
      assert.equal((await t.req('POST', `/api/projects/${projectId}/outline/approve`, { revId: rev.id })).status, 200);
      return rev.id as string;
    };
    const { sections } = sampleOutline.chapters[0];
    const without = await approve([sections[0]], outlineRevId);
    assert.equal((await exportBook(projectId, true)).status, 200);
    assert.equal(t.ctx.db.get<{ status: string }>('SELECT status FROM review_issues WHERE id = ?', graph)!.status, 'open', 'the package check leaves it alone');
    // With the section back, the check no longer finds the problem of the graph, so only the other finding holds the export.
    await approve(sections, without);
    assert.equal((await exportBook(projectId, true)).body.error.message, 'The final export waits for 1 finding without an answer.');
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

  it('asks again when a warning is on another passage than the one answered, and not when only the formatting changed', async () => {
    const { projectId } = await projectWithOutline(t, 'gate-passage');
    const comma = (quote: string): LintFinding => ({ rule: 'decimal-comma', severity: 'major', message: 'Virgola decimale', file: 's1', quote });
    compiles([comma('$3,5$')]);
    assert.equal((await exportBook(projectId, true)).status, 409);
    await t.req('PATCH', `/api/issues/${(await issues(projectId))[0].id}`, { status: 'accepted' });
    assert.equal((await exportBook(projectId, true)).status, 200);
    compiles([comma('**$$ 3,5\n$$**')]);
    assert.equal((await exportBook(projectId, true)).status, 200, 'the same passage, formatted differently');

    for (const other of ['$13,5$', '$3, 5$', '$3,5$ e altro']) {
      compiles([comma('$3,5$'), comma(other)]);
      assert.equal((await exportBook(projectId, true)).body.error?.message, 'The final export waits for 1 finding without an answer.', other);
      const waiting = (await issues(projectId)).filter((i) => i.status === 'open');
      assert.deepEqual(waiting.map((i) => i.quote), [other]);
      await t.req('PATCH', `/api/issues/${waiting[0].id}`, { status: 'dismissed' });
    }
    // Two long passages with the same start are two passages.
    const long = 'La stessa frase iniziale, lunga più di sessanta caratteri, che continua con ';
    compiles([comma(`${long}3,5`)]);
    await exportBook(projectId, true);
    await t.req('PATCH', `/api/issues/${(await issues(projectId)).find((i) => i.status === 'open')!.id}`, { status: 'accepted' });
    compiles([comma(`${long}3,5`), comma(`${long}7,5`)]);
    assert.equal((await exportBook(projectId, true)).status, 409);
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

describe('a double click on Export', () => {
  it('makes one file, and a later export or one of another kind makes its own', async () => {
    compiles([]);
    const { projectId } = await projectWithOutline(t, 'double-click');
    saveHuman(t.ctx, projectId, 's1', 'Un testo.', null);
    const ids = (await Promise.all([exportBook(projectId, false), exportBook(projectId, false)])).map((r) => r.body.id);
    assert.equal(ids[0], ids[1]);
    const final = (await exportBook(projectId, true)).body.id;
    assert.notEqual(final, ids[0]);
    saveHuman(t.ctx, projectId, 's1', 'Un testo nuovo.', currentHead(t.ctx, projectId, 's1')!.id);
    assert.notEqual((await exportBook(projectId, true)).body.id, final);
    assert.equal((await t.req('GET', `/api/projects/${projectId}/exports`)).body.length, 3);
  });
});

describe('the compile shared by the check and the export', () => {
  it('is left as it was by packing and reading back the file', async () => {
    const compiled: CompiledBook[] = [];
    const packed: CompiledBook[] = [];
    const readBack: CompiledBook[] = [];
    fakes.restore();
    fakes = installFakes({
      compileBook: (input) => { const book = compileBook(input); compiled.push(book); return book; },
      packPtsb: (book, opts) => { packed.push(book); return packPtsb(book, opts); },
      readBackPtsb: (bytes, book) => { readBack.push(book); return readBackPtsb(bytes, book); },
    });
    const { projectId } = await projectWithOutline(t, 'shared-compile');
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');
    const figure = storeAsset(t.ctx, projectId, { filename: 'fig.svg', bytes: svg, origin: 'imported' });
    saveHuman(t.ctx, projectId, 's1', `Un testo con $x^2$.\n\n:::image{src="assets/${figure.filename}" alt="Un quadrato" caption="Un quadrato"}\n:::`, null);
    saveHuman(t.ctx, projectId, 's2', 'Un teorema con un $ solo.', null);

    assert.equal((await t.req('POST', `/api/projects/${projectId}/validate`)).status, 200);
    const book = compiled[0]!;
    // Every finding, text file and byte of a figure.
    const was = JSON.stringify(book);
    assert.ok(book.files[`assets/${figure.filename}`] instanceof Uint8Array && book.findings.length, 'the book has bytes and findings to change');
    assert.equal((await exportBook(projectId, false)).status, 200);
    assert.equal(compiled.length, 1, 'the export takes the compile of the check');
    assert.ok(packed[0] === book && readBack[0] === book, 'and packs and reads back that object itself');
    assert.equal(JSON.stringify(book), was);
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

  /** Makes the latest export one from before exports recorded their contents. */
  const forgetContents = (projectId: string) => t.ctx.db.run(`UPDATE exports SET report = json_remove(report, '$.contents') WHERE project_id = ?`, projectId);

  for (const old of [false, true]) {
    it(`compares an accepted rewrite with the text that was exported, not with the one it started from${old ? ' (an older export)' : ''}`, async () => {
      compiles([]);
      const { projectId } = await projectWithOutline(t, `accepted-over-edit${old ? '-old' : ''}`);
      const a = saveHuman(t.ctx, projectId, 's1', 'Testo A.', null);
      const { revision } = insertProposal(t.ctx, projectId, 's1', 'Testo A.', a.id, 'ai', 'claude-sonnet-5', {}, { forceProposal: true, waitReason: 'Da leggere.' });
      await sleep(5);
      const b = saveHuman(t.ctx, projectId, 's1', 'Testo B, scritto a mano.', a.id);
      await sleep(5);
      assert.equal((await exportBook(projectId, true)).status, 200);
      if (old) forgetContents(projectId);
      await sleep(5);
      assert.equal(changedSinceExport(t.ctx, projectId), 0);

      acceptProposal(t.ctx, projectId, 's1', revision.id, b.id);
      assert.equal(changedSinceExport(t.ctx, projectId), 1);
      const [change] = (await overview(projectId)).changed;
      assert.deepEqual([change.id, change.by, change.model, change.added], ['s1', 'ai', 'claude-sonnet-5', false]);
      assert.deepEqual((await t.req('GET', `/api/projects/${projectId}/export-overview/s1`)).body.parts, [{ field: null, before: 'Testo B, scritto a mano.', after: 'Testo A.' }]);

      // Back to the exported text by hand: the file is current again.
      saveHuman(t.ctx, projectId, 's1', 'Testo B, scritto a mano.', revision.id);
      assert.deepEqual((await overview(projectId)).changed, []);
    });
  }

  const addQuestion = async (projectId: string, statement: string, chapterId: string | null) =>
    (await t.req('POST', `/api/projects/${projectId}/questions`, { kind: 'exercise', origin: 'generated', chapterId, statement, solution: 'Sì.', difficulty: 'facile' })).body.id as string;

  it('lists the questions that entered, left or changed chapter', async () => {
    compiles([]);
    const { projectId, outlineRevId } = await projectWithOutline(t, 'questions-move');
    const outline = { chapters: [...sampleOutline.chapters, { id: 'c2', slug: 'derivate', title: 'Derivate', sections: [{ id: 's3', title: 'Regole', outside: true }] }] };
    const rev = (await t.req('PUT', `/api/projects/${projectId}/outline`, { outline, baseRevId: outlineRevId })).body;
    await t.req('POST', `/api/projects/${projectId}/outline/approve`, { revId: rev.id });
    saveHuman(t.ctx, projectId, 's1', 'Un testo.', null);
    saveHuman(t.ctx, projectId, 's3', 'Un altro testo.', null);
    const [kept, deleted, unplaced, moved] = [await addQuestion(projectId, 'Resta.', 'c1'), await addQuestion(projectId, 'Sparisce.', 'c1'), await addQuestion(projectId, 'Esce.', 'c1'), await addQuestion(projectId, 'Si sposta.', 'c1')];
    const entering = await addQuestion(projectId, 'Entra.', null);
    await sleep(5);
    const exported = (await exportBook(projectId, true)).body;
    assert.equal(exported.report.contents, undefined, 'no screen gets the record');
    await sleep(5);
    assert.deepEqual((await overview(projectId)).changed, []);

    const place = (id: string, chapterId: string | null) => updateQuestion(t.ctx, id, getQuestion(t.ctx, id).rev, { chapterId });
    deleteQuestion(t.ctx, deleted);
    place(unplaced, null);
    place(moved, 'c2');
    place(entering, 'c1');
    const { changed } = await overview(projectId);
    assert.deepEqual(changed.map((c) => [c.id, c.title, c.excerpt, c.added, c.removed, c.moved, c.by]), [
      [entering, 'Exercise · Limiti', 'Entra.', true, false, false, null],
      [moved, 'Exercise · Derivate', 'Si sposta.', false, false, true, null],
      [deleted, 'Exercise · Limiti', 'Sparisce.', false, true, false, null],
      [unplaced, 'Exercise · Limiti', 'Esce.', false, true, false, null],
    ]);
    assert.ok(!changed.some((c) => c.id === kept));
    assert.equal(changedSinceExport(t.ctx, projectId), 4);
    const parts = async (id: string) => (await t.req('GET', `/api/projects/${projectId}/export-overview/${id}`)).body.parts;
    assert.deepEqual(await parts(deleted), []);
    assert.deepEqual(await parts(moved), []);
    assert.deepEqual((await parts(unplaced))[0], { field: 'statement', before: 'Esce.', after: '' });
    assert.deepEqual((await parts(entering))[0], { field: 'statement', before: '', after: 'Entra.' });

    // An export from before the record says only what its time can tell.
    forgetContents(projectId);
    assert.deepEqual((await overview(projectId)).changed, []);
  });

  it('lists the chapters and sections that entered or left the book', async () => {
    compiles([]);
    const { projectId, outlineRevId } = await projectWithOutline(t, 'sections-move');
    saveHuman(t.ctx, projectId, 's1', 'Un testo.', null);
    saveHuman(t.ctx, projectId, 's2', 'Un teorema.', null);
    // Text of a section that is not in the outline yet.
    saveHuman(t.ctx, projectId, 's3', 'Scritto prima.', null);
    const q = await addQuestion(projectId, 'Domanda.', 'c1');
    await sleep(5);
    assert.equal((await exportBook(projectId, true)).status, 200);
    await sleep(5);
    let base = outlineRevId;
    const approve = async (chapters: unknown[], confirmed: string[] = []) => {
      base = (await t.req('PUT', `/api/projects/${projectId}/outline`, { outline: { chapters }, baseRevId: base })).body.id;
      assert.equal((await t.req('POST', `/api/projects/${projectId}/outline/approve`, { revId: base, confirmed })).status, 200);
    };
    const list = async () => (await overview(projectId)).changed.map((c) => [c.id, c.kind, c.number, c.title, c.added, c.removed]);

    await approve([{ ...sampleOutline.chapters[0], sections: [{ id: 's1', title: 'Definizione', outside: true }, { id: 's3', title: 'Esempi', outside: true }] }], ['s2']);
    assert.deepEqual(await list(), [['s3', 'section', '1.2', 'Esempi', true, false], ['s2', 'section', '', 'Teoremi', false, true]]);
    assert.deepEqual((await t.req('GET', `/api/projects/${projectId}/export-overview/s2`)).body.parts, [{ field: null, before: 'Un teorema.', after: '' }]);

    await approve([{ id: 'c2', slug: 'esempi', title: 'Esempi', sections: [{ id: 's3', title: 'Esempi', outside: true }] }], ['c1', 's1']);
    assert.deepEqual(await list(), [
      ['s3', 'section', '1.1', 'Esempi', true, false], ['s1', 'section', '', 'Definizione', false, true], ['s2', 'section', '', 'Teoremi', false, true], [q, 'question', '', 'Exercise · Limiti', false, true],
    ]);
    assert.equal(changedSinceExport(t.ctx, projectId), 4);

    await approve(sampleOutline.chapters, ['s3']);
    assert.deepEqual(await list(), []);
  });

  for (const old of [false, true]) {
    it(`counts an outline approved with other titles or sections${old ? ' (an older export)' : ''}`, async () => {
      compiles([]);
      const { projectId, outlineRevId } = await projectWithOutline(t, `outline-since${old ? '-old' : ''}`);
      saveHuman(t.ctx, projectId, 's1', 'Un testo.', null);
      saveHuman(t.ctx, projectId, 's2', 'Un teorema.', null);
      await sleep(5);
      assert.equal((await exportBook(projectId, true)).status, 200);
      if (old) forgetContents(projectId);
      await sleep(5);
      let base = outlineRevId;
      const save = async (sections: { id: string; title: string }[]) => {
        const chapters = [{ ...sampleOutline.chapters[0], sections: sections.map((s) => ({ ...s, outside: true })) }];
        base = (await t.req('PUT', `/api/projects/${projectId}/outline`, { outline: { chapters }, baseRevId: base })).body.id;
      };
      const approve = async (confirmed: string[] = []) => assert.equal((await t.req('POST', `/api/projects/${projectId}/outline/approve`, { revId: base, confirmed })).status, 200);
      const [s1, s2] = [{ id: 's1', title: 'Definizione' }, { id: 's2', title: 'Teoremi' }];
      const ids = async () => (await overview(projectId)).changed.map((c) => c.id);

      await save([s1, { ...s2, title: 'Teoremi sui limiti' }]);
      assert.equal(changedSinceExport(t.ctx, projectId), 0, 'the approved outline is still the exported one');
      await approve();
      assert.deepEqual(await ids(), ['outline']);
      assert.equal(changedSinceExport(t.ctx, projectId), 1);
      assert.deepEqual((await t.req('GET', `/api/projects/${projectId}/export-overview/outline`)).body.parts, [
        { field: null, before: '**Limiti**\n\nDefinizione\n\nTeoremi', after: '**Limiti**\n\nDefinizione\n\nTeoremi sui limiti' }]);
      await save([s2, s1]); await approve();
      assert.deepEqual(await ids(), ['outline'], 'another order');
      // A removed section has a line of its own when the export recorded its contents.
      await save([s1]); await approve(['s2']);
      assert.deepEqual(await ids(), [old ? 'outline' : 's2']);
      await save([s1, s2]); await approve();
      assert.deepEqual(await ids(), [], 'back to the exported outline');
    });
  }

  it('counts the questions that no chapter of the book has', async () => {
    compiles([]);
    const { projectId } = await projectWithOutline(t, 'left-out');
    saveHuman(t.ctx, projectId, 's1', 'Un testo.', null);
    await addQuestion(projectId, 'Dentro.', 'c1');
    await addQuestion(projectId, 'Fuori.', null);
    const o = await overview(projectId);
    assert.deepEqual([o.exercises, o.questionsLeftOut], [1, 1]);
  });

  it('names the author for a question edited in the books checkout, also after an AI fix', async () => {
    compiles([]);
    const { projectId } = await projectWithOutline(t, 'backported');
    saveHuman(t.ctx, projectId, 's1', 'Un testo.', null);
    const [only, afterAi] = [await addQuestion(projectId, 'Prima.', 'c1'), await addQuestion(projectId, 'Seconda.', 'c1')];
    await sleep(5);
    assert.equal((await exportBook(projectId, true)).status, 200);
    await sleep(5);
    updateQuestion(t.ctx, afterAi, getQuestion(t.ctx, afterAi).rev, { solution: 'Sì, sempre.' }, { origin: 'revised', model: 'claude-sonnet-5' });
    for (const id of [only, afterAi]) updateQuestion(t.ctx, id, getQuestion(t.ctx, id).rev, { solution: 'Sì, a mano.' }, { origin: 'backport' });
    assert.deepEqual((await overview(projectId)).changed.map((c) => [c.id, c.by, c.model]), [[only, 'author', null], [afterAi, 'author', null]]);
  });

  it('cuts the start of a question outside its formulas', () => {
    assert.equal(excerpt('Calcola $1+1$.'), 'Calcola $1+1$.');
    assert.equal(excerpt('Si consideri la funzione $f(x) = x^2 + 3 x$ e calcolare', 40), 'Si consideri la funzione …');
    // A "$$" formula counts as one: the cut leaves it out, or keeps it whole when the question starts with it.
    assert.equal(excerpt('Sia $$x + y + z + w + v$$ tail', 15), 'Sia …');
    assert.equal(excerpt('$$x + y + z + w + v$$ tail', 15), '$$x + y + z + w + v$$ …');
  });
});
