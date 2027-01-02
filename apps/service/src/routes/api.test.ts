import { ExtractError } from '../extract/errors.ts';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { assertSafeSvg, svgFormatReason, countUnresolvedBlockers, holdSources, insertProposal, saveHuman, usageForRun } from '../repo/index.ts';
import { newId, now } from '../db/db.ts';
import { json } from '../db/db.ts';
import { paths, resolveDataPath } from '../config.ts';
import { deps, overrideDeps } from './deps.ts';
import { HttpError } from '../server.ts';
import { extractResource, renderPageImage, storeResource } from '../extract/index.ts';
import { compileBook, packPtsb, readBackPtsb } from '@smartbuilder/content';
import { regenerateSpecs } from '../pipeline/runs.ts';
import { cleanBook, installFakes, multipart, projectBody, projectWithOutline, sampleOutline, startApp, type TestApp } from './testkit.ts';

let t: TestApp;
let fakes: ReturnType<typeof installFakes>;
before(async () => { t = await startApp(); fakes = installFakes(); });
after(async () => { fakes.restore(); await t.close(); });

describe('security hooks', () => {
  it('refuses mutations without the CSRF header', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/api/projects', payload: projectBody('csrf'), headers: { 'content-type': 'application/json' } });
    assert.equal(res.statusCode, 403);
    assert.equal(JSON.parse(res.body).error.code, 'csrf');
    assert.equal((await t.app.inject({ method: 'GET', url: '/api/connections?fresh=1' })).statusCode, 403, 'a fresh check starts every CLI');
  });
  it('refuses an Origin of "null" instead of failing with a server error', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/api/projects', payload: projectBody('null-origin'), headers: { 'content-type': 'application/json', 'x-smartbuilder': '1', origin: 'null' } });
    assert.equal(res.statusCode, 403);
    assert.equal(JSON.parse(res.body).error.code, 'origin');
  });
  it('refuses a connection from another device even when it sends a loopback Host header', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/health', remoteAddress: '192.168.1.20', headers: { host: 'localhost:5300' } });
    assert.equal(res.statusCode, 403);
    assert.equal(JSON.parse(res.body).error.code, 'host_not_allowed');
  });
  it('allows reads without it', async () => {
    assert.equal((await t.app.inject({ method: 'GET', url: '/api/health' })).statusCode, 200);
  });
});

/** A task the queue is running for this book, as a prepare run has while it reads a source. */
function runningTask(projectId: string, input: Record<string, unknown> = {}, kind = 'resource.extract'): string {
  const runId = newId();
  t.ctx.db.insert('runs', { id: runId, project_id: projectId, kind: 'prepare', status: 'running', snapshot: {}, created_at: now() });
  const id = newId();
  t.ctx.db.insert('tasks', { id, run_id: runId, project_id: projectId, kind, label: 'Read', key: `${kind}:${id}`, input, state: 'running', pool: 'local', attempts: 1, max_attempts: 3, created_at: now() });
  return id;
}

describe('projects', () => {
  it('creates, lists with counts, patches options by merge, archives and rejects a duplicate slug', async () => {
    const created = await t.req('POST', '/api/projects', projectBody('crud'));
    assert.equal(created.status, 201);
    const id = created.body.id;
    assert.equal(created.body.stage, 'sources');
    assert.equal(created.body.options.ide, true);

    const dup = await t.req('POST', '/api/projects', projectBody('crud'));
    assert.equal(dup.status, 409);
    assert.match(dup.body.error.message, /already uses/);
    assert.ok(dup.body.error.action);

    const patched = await t.req('PATCH', `/api/projects/${id}`, { title: 'Nuovo titolo', options: { graphs: false } });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.title, 'Nuovo titolo');
    assert.equal(patched.body.options.graphs, false);
    assert.equal(patched.body.options.ide, true, 'other options keep their value');
    assert.equal(patched.body.options.noClaudeFallback, false, 'a book falls back from Claude by default');
    const stay = await t.req('PATCH', `/api/projects/${id}`, { options: { noClaudeFallback: true } });
    assert.equal(stay.body.options.noClaudeFallback, true);
    assert.equal(stay.body.options.graphs, false);
    assert.equal(patched.body.options.selfCheck, true, 'the writer checks its own draft by default');
    const unchecked = await t.req('PATCH', `/api/projects/${id}`, { options: { selfCheck: false } });
    assert.equal(unchecked.body.options.selfCheck, false);
    assert.equal(unchecked.body.options.noClaudeFallback, true);
    assert.equal((await t.req('PATCH', `/api/projects/${id}`, { options: { selfCheck: true } })).body.options.selfCheck, true);
    assert.equal(patched.body.options.studentCheck, true, 'the student reader pass is on by default');
    assert.equal((await t.req('PATCH', `/api/projects/${id}`, { options: { studentCheck: false } })).body.options.studentCheck, false);
    assert.equal((await t.req('PATCH', `/api/projects/${id}`, { options: { studentCheck: true } })).body.options.studentCheck, true);
    // Reviewer calls per whole-chapter read: 2 by default, 1 to 5 whole numbers.
    assert.equal(created.body.options.reviewSamples, 2);
    assert.equal((await t.req('PATCH', `/api/projects/${id}`, { options: { reviewSamples: 3 } })).body.options.reviewSamples, 3);
    for (const bad of [0, 6, 1.5, '2']) assert.equal((await t.req('PATCH', `/api/projects/${id}`, { options: { reviewSamples: bad } })).status, 400, `reviewSamples ${bad} is refused`);
    assert.equal((await t.req('GET', `/api/projects/${id}`)).body.options.reviewSamples, 3);
    assert.equal(patched.body.language, 'it', 'untouched fields keep their value');
    assert.deepEqual(patched.body.authors, ['Ada']);

    // The subject area and the figure options are set through the same options patch.
    assert.equal(created.body.options.subjectArea, undefined, 'no area until one is set: it is inferred from the subject');
    assert.equal(created.body.options.figurePolicy, 'helpful');
    assert.equal(created.body.options.circuitSymbols, 'american');
    const subject = await t.req('PATCH', `/api/projects/${id}`, { options: { subjectArea: 'electronics', figurePolicy: 'generous', circuitSymbols: 'european' } });
    assert.equal(subject.status, 200);
    assert.deepEqual([subject.body.options.subjectArea, subject.body.options.figurePolicy, subject.body.options.circuitSymbols], ['electronics', 'generous', 'european']);
    const cleared = await t.req('PATCH', `/api/projects/${id}`, { options: { subjectArea: null } });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.options.subjectArea, undefined, 'null clears the area, so it is inferred again');
    assert.equal(cleared.body.options.figurePolicy, 'generous', 'the other options keep their value');
    assert.equal((await t.req('PATCH', `/api/projects/${id}`, { options: { subjectArea: 'electronics' } })).body.options.subjectArea, 'electronics');
    const later = await t.req('PATCH', `/api/projects/${id}`, { options: { graphs: true } });
    assert.deepEqual([later.body.options.subjectArea, later.body.options.figurePolicy], ['electronics', 'generous'], 'a later patch keeps them');
    assert.equal((await t.req('PATCH', `/api/projects/${id}`, { options: { subjectArea: 'poetry' } })).status, 400);
    assert.equal((await t.req('PATCH', `/api/projects/${id}`, { options: { figurePolicy: 'lots' } })).status, 400);

    const list = await t.req('GET', '/api/projects');
    const row = list.body.find((p: { id: string }) => p.id === id);
    assert.deepEqual(row.counts, { resources: 0, sections: 0, drafted: 0, questions: 0, openIssues: 0 });
    assert.equal(row.activeRun, null);

    const archived = await t.req('POST', `/api/projects/${id}/archive`);
    assert.ok(archived.body.archivedAt);
    const back = await t.req('POST', `/api/projects/${id}/unarchive`);
    assert.equal(back.body.archivedAt, null);
    assert.equal((await t.req('GET', `/api/projects/${id}`)).body.archivedAt, null);

    const bad = await t.req('POST', '/api/projects', { title: '', subject: 'x', slug: 'Bad Slug' });
    assert.equal(bad.status, 400);
    const missing = await t.req('GET', '/api/projects/nope');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.message, 'This book was not found. It may have been deleted.', 'the app calls it a book everywhere');
  });

  it('counts as drafted only the sections still in the outline', async () => {
    const { projectId } = await projectWithOutline(t, 'counts-removed');
    saveHuman(t.ctx, projectId, 's1', 'Testo.', null);
    saveHuman(t.ctx, projectId, 's-removed', 'Sezione tolta dallo schema.', null);
    saveHuman(t.ctx, projectId, 'c1', 'Introduzione.', null, 'chapter-intro');
    const row = (await t.req('GET', '/api/projects')).body.find((p: { id: string }) => p.id === projectId);
    assert.deepEqual([row.counts.drafted, row.counts.sections], [1, 2]);
    assert.equal(row.stage, 'drafting', 'one of two sections drafted is not review');
  });

  it('deletes rows and folder and reports that a notebook is kept', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('doomed'));
    const nid = newId();
    t.ctx.db.insert('notebooks', { id: nid, project_id: p.id, remote_id: 'r1', title: 'nb', created_at: now() });
    const up = multipart({ role: 'theory' }, [{ name: 'file', filename: 'a.pdf', type: 'application/pdf', data: 'pdf bytes' }]);
    await t.req('POST', `/api/projects/${p.id}/resources`, up.payload, up.headers);
    const dir = paths.project(t.ctx.config, p.id);
    assert.ok(existsSync(dir));
    const res = await t.req('DELETE', `/api/projects/${p.id}`);
    assert.deepEqual(res.body, { ok: true, remoteNotebookKept: true });
    assert.ok(!existsSync(dir));
    assert.equal((await t.req('GET', `/api/projects/${p.id}`)).status, 404);
    assert.equal(t.ctx.db.get('SELECT 1 FROM resources WHERE project_id = ?', p.id), undefined);
  });

  it('refuses to delete a book while a task of it is running, and deletes it once the run is cancelled', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('busy-book'));
    const up = multipart({ role: 'theory' }, [{ name: 'file', filename: 'a.pdf', type: 'application/pdf', data: 'pdf bytes' }]);
    await t.req('POST', `/api/projects/${p.id}/resources`, up.payload, up.headers);
    const task = runningTask(p.id);
    const refused = await t.req('DELETE', `/api/projects/${p.id}`);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, 'run_active');
    assert.match(refused.body.error.action, /Cancel the run/);
    assert.ok(existsSync(paths.project(t.ctx.config, p.id)), 'nothing was deleted');
    assert.equal((await t.req('GET', `/api/projects/${p.id}`)).status, 200);
    t.ctx.db.run(`UPDATE tasks SET state = 'cancelled' WHERE id = ?`, task);
    assert.equal((await t.req('DELETE', `/api/projects/${p.id}`)).status, 200);
    assert.ok(!existsSync(paths.project(t.ctx.config, p.id)));
  });
});

describe('resources', () => {
  it('stores each uploaded file, reads it on this computer without starting a run, and deletes the file with the last reference', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('uploads'));
    const before = fakes.calls.startRun.length;
    const readBefore = fakes.calls.extractFiles.length;
    const up = multipart({ role: 'exams' }, [
      { name: 'file', filename: 'one.pdf', type: 'application/pdf', data: 'one' },
      { name: 'file', filename: 'two.pdf', type: 'application/pdf', data: 'two' },
    ]);
    const res = await t.req('POST', `/api/projects/${p.id}/resources`, up.payload, up.headers);
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 2);
    assert.equal(res.body[0].role, 'exams');
    // Adding files sends nothing to a model: no run starts until the author clicks Map topics.
    assert.equal(fakes.calls.startRun.length, before);
    assert.equal(fakes.calls.extractFiles.length, readBefore + 1);
    assert.deepEqual(fakes.calls.extractFiles.at(-1), { projectId: p.id, resourceIds: res.body.map((r: { id: string }) => r.id) });

    const path = resolveDataPath(t.ctx.config, (t.ctx.db.get<{ path: string }>('SELECT path FROM resources WHERE id = ?', res.body[0].id))!.path);
    assert.ok(existsSync(path));
    await t.req('DELETE', `/api/resources/${res.body[0].id}`);
    assert.ok(!existsSync(path));
    assert.equal((await t.req('GET', `/api/projects/${p.id}/resources`)).body.length, 1);
  });

  it('refuses to delete a source while a task reads it; another source of the book can go', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('busy-source'));
    const up = multipart({ role: 'theory' }, [
      { name: 'file', filename: 'one.pdf', type: 'application/pdf', data: 'one' },
      { name: 'file', filename: 'two.pdf', type: 'application/pdf', data: 'two' },
    ]);
    const [busy, idle] = (await t.req('POST', `/api/projects/${p.id}/resources`, up.payload, up.headers)).body as { id: string }[];
    const task = runningTask(p.id, { resourceId: busy.id });
    const refused = await t.req('DELETE', `/api/resources/${busy.id}`);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, 'run_active');
    assert.ok(t.ctx.db.get('SELECT 1 FROM resources WHERE id = ?', busy.id), 'the source is still there');
    assert.equal((await t.req('DELETE', `/api/resources/${idle.id}`)).status, 200);
    t.ctx.db.run(`UPDATE tasks SET state = 'cancelled' WHERE id = ?`, task);
    assert.equal((await t.req('DELETE', `/api/resources/${busy.id}`)).status, 200);
  });

  it('refuses to delete a source while a task works on a source read from its links, on one of its questions, or an upload holds it', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('busy-around'));
    const up = multipart({ role: 'exams' }, [
      { name: 'file', filename: 'deck.pdf', type: 'application/pdf', data: 'deck' },
      { name: 'file', filename: 'page.pdf', type: 'application/pdf', data: 'page' },
    ]);
    const [deck, child] = (await t.req('POST', `/api/projects/${p.id}/resources`, up.payload, up.headers)).body as { id: string }[];
    // The page was read from the deck's link: it goes with the deck.
    t.ctx.db.run(`UPDATE resources SET from_link = 1 WHERE id = ?`, child.id);
    t.ctx.db.insert('resource_links', { id: newId(), project_id: p.id, resource_id: deck.id, page: 0, key: 'k', origin: 'annotation', address: 'https://example.org/a.pdf', ticked: 1, state: 'read', child_id: child.id, created_at: now(), updated_at: now() });
    const questionId = newId();
    t.ctx.db.insert('questions', { id: questionId, project_id: p.id, kind: 'exam', origin: 'exam', resource_id: deck.id, created_at: now(), updated_at: now() });
    const refused = async (label: string) => {
      const r = await t.req('DELETE', `/api/resources/${deck.id}`);
      assert.equal(r.status, 409, label);
      assert.equal(r.body.error.code, 'run_active', label);
    };
    for (const [input, kind] of [[{ resourceId: child.id }, 'resource.index'], [{ questionId }, 'question.import']] as const) {
      const task = runningTask(p.id, input, kind);
      await refused(kind);
      t.ctx.db.run(`UPDATE tasks SET state = 'cancelled' WHERE id = ?`, task);
    }
    // An upload that picked the linked page holds it even if the author leaves it out meanwhile.
    t.ctx.db.run(`UPDATE resources SET included = 0 WHERE id = ?`, child.id);
    const release = holdSources([child.id]);
    await refused('upload');
    release();
    assert.equal((await t.req('DELETE', `/api/resources/${deck.id}`)).status, 200);
  });

  it('lets the author delete a source that no work in progress needs', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('busy-other'));
    const up = multipart({ role: 'theory' }, [
      { name: 'file', filename: 'deck.pdf', type: 'application/pdf', data: 'deck' },
      { name: 'file', filename: 'page.pdf', type: 'application/pdf', data: 'page' },
      { name: 'file', filename: 'other.pdf', type: 'application/pdf', data: 'other' },
    ]);
    const [deck, page, other] = (await t.req('POST', `/api/projects/${p.id}/resources`, up.payload, up.headers)).body as { id: string }[];
    // The page the deck links to was also added by the author, so it stays when the deck goes: work on it does not block.
    t.ctx.db.insert('resource_links', { id: newId(), project_id: p.id, resource_id: deck.id, page: 0, key: 'k', origin: 'annotation', address: 'https://example.org/a.pdf', ticked: 1, state: 'read', child_id: page.id, created_at: now(), updated_at: now() });
    runningTask(p.id, { resourceId: page.id }, 'resource.index');
    const release = holdSources([page.id, other.id]);
    try {
      assert.equal((await t.req('DELETE', `/api/resources/${deck.id}`)).status, 200);
    } finally {
      release();
    }
    // A NotebookLM run that did not pick this source does not hold it.
    runningTask(p.id, {}, 'notebook.sync');
    assert.equal((await t.req('DELETE', `/api/resources/${other.id}`)).status, 200);
  });

  it('marks a file the book already has as a duplicate and does not read it again', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('uploads-dup'));
    const once = multipart({}, [{ name: 'file', filename: 'one.pdf', type: 'application/pdf', data: 'same bytes' }]);
    const first = await t.req('POST', `/api/projects/${p.id}/resources`, once.payload, once.headers);
    assert.equal(first.body[0].duplicate, false);
    const before = fakes.calls.extractFiles.length;
    const again = multipart({}, [{ name: 'file', filename: 'one copy.pdf', type: 'application/pdf', data: 'same bytes' }]);
    const second = await t.req('POST', `/api/projects/${p.id}/resources`, again.payload, again.headers);
    assert.equal(second.status, 200);
    assert.deepEqual(second.body.map((r: { id: string; duplicate: boolean }) => [r.id, r.duplicate]), [[first.body[0].id, true]]);
    assert.equal(fakes.calls.extractFiles.length, before, 'nothing to read for a pure duplicate');

    // A new file next to a duplicate is read, and the duplicate is still marked.
    const mixed = multipart({}, [
      { name: 'file', filename: 'one.pdf', type: 'application/pdf', data: 'same bytes' },
      { name: 'file', filename: 'two.pdf', type: 'application/pdf', data: 'other bytes' },
    ]);
    const third = await t.req('POST', `/api/projects/${p.id}/resources`, mixed.payload, mixed.headers);
    assert.deepEqual(third.body.map((r: { duplicate: boolean }) => r.duplicate), [true, false]);
    assert.equal(fakes.calls.extractFiles.length, before + 1);
    assert.deepEqual(fakes.calls.extractFiles.at(-1)!.resourceIds, [third.body[1].id]);

    // A link whose page content is already stored comes back the same way.
    const restore = overrideDeps({ storeResource: async () => first.body[0].id });
    try {
      const link = await t.req('POST', `/api/projects/${p.id}/resources/url`, { url: 'https://example.com/notes' });
      assert.equal(link.status, 200);
      assert.deepEqual([link.body.id, link.body.duplicate], [first.body[0].id, true]);
      assert.equal(fakes.calls.extractFiles.length, before + 1);
    } finally { restore(); }
  });

  // Release check of 0.8.0-alpha: one refused file kept the ones after it out of the book, and the message named only that file.
  it('adds the good files of an upload and names each refused one', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('uploads-partial'));
    const store = deps.storeResource;
    const restore = overrideDeps({
      storeResource: async (ctx, projectId, input) => {
        if ('filename' in input && input.filename === 'bad.pdf') throw new ExtractError('This file is damaged.');
        return store(ctx, projectId, input);
      },
    });
    const before = fakes.calls.extractFiles.length;
    const file = (filename: string, data: string) => ({ name: 'file', filename, type: 'application/pdf', data });
    const up = multipart({}, [file('bad.pdf', 'bad'), file('vuoto.md', ''), file('one.pdf', 'one'), file('nota.txt', 'x'), file('two.pdf', 'two')]);
    const res = await t.req('POST', `/api/projects/${p.id}/resources`, up.payload, up.headers);
    restore();
    assert.equal(res.status, 400);
    assert.equal(res.body.error.message, '3 files were not added. "bad.pdf": This file is damaged. "vuoto.md" is empty. "nota.txt" is not a supported file type. 2 files were added.');
    const again = multipart({}, [file('vuoto.md', ''), file('one.pdf', 'one')]);
    const second = await t.req('POST', `/api/projects/${p.id}/resources`, again.payload, again.headers);
    assert.equal(second.body.error.message, '1 file was not added. "vuoto.md" is empty. Already in the book: one.pdf.');
    assert.deepEqual((await t.req('GET', `/api/projects/${p.id}/resources`)).body.map((r: { filename: string }) => r.filename).sort(), ['one.pdf', 'two.pdf']);
    assert.equal(fakes.calls.extractFiles.length, before + 1);
  });

  it('answers 404, not 500, when a source has no page images (Markdown)', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('md-page-image'));
    const restore = overrideDeps({ storeResource, renderPageImage }); // the fakes would store a PDF and draw a picture for any source
    try {
      const up = multipart({}, [{ name: 'file', filename: 'note.md', type: 'text/markdown', data: '# Titolo\n\nUn paragrafo.' }]);
      const res = await t.req('POST', `/api/projects/${p.id}/resources`, up.payload, up.headers);
      assert.equal(res.status, 200);
      const rid = res.body[0].id as string;
      assert.equal(res.body[0].kind, 'md');
      await extractResource(t.ctx, rid, new AbortController().signal);
      assert.ok((await t.req('GET', `/api/resources/${rid}/pages`)).body.length > 0);
      const img = await t.req('GET', `/api/resources/${rid}/pages/0/image?scale=1.5&highlight=Un%20paragrafo`);
      assert.equal(img.status, 404);
      assert.equal(img.body.error.code, 'not_found');
      assert.match(img.body.error.message, /no page images/);
    } finally { restore(); }
  });

  it('rejects unsupported types with a plain message', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('uploads-bad'));
    const up = multipart({}, [{ name: 'file', filename: 'x.exe', type: 'application/octet-stream', data: 'x' }]);
    const res = await t.req('POST', `/api/projects/${p.id}/resources`, up.payload, up.headers);
    assert.equal(res.status, 400);
    assert.match(res.body.error.action, /PDF/);
  });
});

describe('outline', () => {
  it('detects a stale base revision and approval moves the project to drafting', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('outline'));
    const outline = { chapters: [{ id: 'c1', slug: 'uno', title: 'Uno', sections: [{ id: 's1', title: 'A', outside: true }] }] };

    const first = await t.req('PUT', `/api/projects/${p.id}/outline`, { outline, baseRevId: null });
    assert.equal(first.status, 200);
    assert.equal(first.body.origin, 'human');

    const stale = await t.req('PUT', `/api/projects/${p.id}/outline`, { outline, baseRevId: null });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.action, 'Your changes are not saved. Load the other version, or save yours over it.');

    const second = await t.req('PUT', `/api/projects/${p.id}/outline`, { outline, baseRevId: first.body.id });
    assert.equal(second.status, 200);
    assert.equal((await t.req('GET', `/api/projects/${p.id}`)).body.stage, 'outline', 'an outline waits for approval');

    const dupIds = await t.req('PUT', `/api/projects/${p.id}/outline`, {
      outline: { chapters: [{ id: 'c1', slug: 'uno', title: 'Uno', sections: [{ id: 'c1', title: 'A' }] }] }, baseRevId: second.body.id,
    });
    assert.equal(dupIds.status, 400);

    const approved = await t.req('POST', `/api/projects/${p.id}/outline/approve`, { revId: second.body.id });
    assert.ok(approved.body.approvedAt);
    const project = (await t.req('GET', `/api/projects/${p.id}`)).body;
    assert.equal(project.outlineRevId, second.body.id);
    assert.equal(project.stage, 'drafting');
    assert.equal(project.counts.sections, 1);
    saveHuman(t.ctx, p.id, outline.chapters[0].sections[0].id, 'Testo.', null);
    assert.equal((await t.req('GET', `/api/projects/${p.id}`)).body.stage, 'review', 'every section is drafted');

    const got = (await t.req('GET', `/api/projects/${p.id}/outline`)).body;
    assert.equal(got.current.id, second.body.id);
    assert.equal(got.history.length, 2);
  });
});

describe('sections', () => {
  it('saves human edits with a revision check, lints on save and keeps history', async () => {
    const lintCalls: string[] = [];
    const r2 = installFakes({ lintSection: (md, o) => { lintCalls.push(o.sectionId); return [{ rule: 'demo', severity: 'minor', message: `len ${md.length}`, file: o.sectionId }]; } });
    try {
      const { projectId } = await projectWithOutline(t, 'sections');
      const url = `/api/projects/${projectId}/sections/s1`;

      const first = await t.req('PUT', url, { markdown: 'Primo testo', baseRevId: null });
      assert.equal(first.status, 200);
      assert.equal(first.body.current.markdown, 'Primo testo');
      assert.equal(first.body.issues.length, 1);
      assert.equal(first.body.issues[0].source, 'lint');
      assert.match(first.body.compiled, /Primo testo/);

      const stale = await t.req('PUT', url, { markdown: 'Altro', baseRevId: null });
      assert.equal(stale.status, 409);
      assert.equal(stale.body.error.action, 'Compare your text with the latest version, then keep yours or discard it.');

      const second = await t.req('PUT', url, { markdown: 'Secondo testo', baseRevId: first.body.current.id });
      assert.equal(second.status, 200);
      assert.equal(second.body.issues.length, 1, 'open lint issues are replaced, not accumulated');
      assert.equal(second.body.issues[0].message, 'len 13');
      assert.deepEqual(lintCalls, ['s1', 's1']);

      const history = (await t.req('GET', `${url}/history`)).body;
      assert.deepEqual(history.map((h: { status: string }) => h.status), ['current', 'superseded']);

      const moved = await t.req('POST', `${url}/restore`, { revId: first.body.current.id, headRevId: first.body.current.id });
      assert.deepEqual([moved.status, moved.body.error.code], [409, 'conflict'], 'a restore over another text than the one the author saw');
      assert.equal((await t.req('GET', url)).body.current.id, second.body.current.id);
      const restored = await t.req('POST', `${url}/restore`, { revId: first.body.current.id, headRevId: second.body.current.id });
      assert.equal(restored.body.current.markdown, 'Primo testo');
      assert.equal(restored.body.current.origin, 'human');
      assert.notEqual(restored.body.current.id, first.body.current.id);

      const events = t.ctx.events.since(0, projectId).filter((e) => e.type === 'content.saved');
      assert.equal(events.length, 3);

      const contents = (await t.req('GET', `/api/projects/${projectId}/contents`)).body;
      assert.equal(contents.chapters.length, 1);
      assert.deepEqual(contents.chapters[0].sections.map((s: { drafted: boolean }) => s.drafted), [true, false]);
      assert.equal(JSON.stringify(contents).includes('Primo testo'), false, 'the list of sections does not carry their text');
      assert.equal((await t.req('GET', `${url.replace('s1', 'zzz')}`)).status, 404);

      const preview = (await t.req('GET', `/api/projects/${projectId}/chapters/c1/preview`)).body;
      assert.equal(preview.number, 1);
      assert.match(preview.markdown, /Primo testo/);
    } finally {
      r2.restore();
      fakes = installFakes();
    }
  });

  it('turns a late AI draft into a proposal that can be accepted or rejected', async () => {
    const { projectId } = await projectWithOutline(t, 'proposals');
    const url = `/api/projects/${projectId}/sections/s1`;
    const human = (await t.req('PUT', url, { markdown: 'Testo umano', baseRevId: null })).body.current;

    // The model started from nothing (base null), but the author has typed since: proposal.
    const late = insertProposal(t.ctx, projectId, 's1', 'Bozza AI', null, 'ai', 'm1', {});
    assert.equal(late.applied, false);
    assert.equal(late.revision.status, 'proposal');
    let view = (await t.req('GET', url)).body;
    assert.equal(view.current.id, human.id);
    assert.equal(view.proposal.markdown, 'Bozza AI');

    // The author compared the proposal with `human`; newer work saved since must not be replaced silently.
    const newer = (await t.req('PUT', url, { markdown: 'Testo umano, ancora', baseRevId: human.id })).body.current;
    const refused = await t.req('POST', `${url}/proposal`, { action: 'accept', revId: late.revision.id, headRevId: human.id });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.message, 'The section changed after you opened this proposal.');
    assert.equal(refused.body.error.action, 'Reload to compare the proposal with the latest text.');
    assert.equal((await t.req('GET', url)).body.current.id, newer.id, 'the newer text is still current');
    assert.equal((await t.req('GET', url)).body.proposal.id, late.revision.id, 'the proposal is still waiting');
    assert.equal((await t.req('POST', `${url}/proposal`, { action: 'accept', revId: late.revision.id })).status, 400, 'headRevId is required to accept');

    const accepted = await t.req('POST', `${url}/proposal`, { action: 'accept', revId: late.revision.id, headRevId: newer.id });
    assert.equal(accepted.status, 200);
    assert.deepEqual(t.ctx.events.since(0, projectId).filter((e) => e.type === 'proposal.decided').map((e) => e.data), [{ nodeId: 's1', revId: late.revision.id, action: 'accept' }]);
    assert.equal(accepted.body.current.markdown, 'Bozza AI');
    assert.equal(accepted.body.proposal, null);
    assert.equal(accepted.body.current.id, late.revision.id);

    const again = await t.req('POST', `${url}/proposal`, { action: 'accept', revId: late.revision.id, headRevId: late.revision.id });
    assert.equal(again.status, 409);

    // Output based on the current head applies directly.
    const direct = insertProposal(t.ctx, projectId, 's1', 'Seconda bozza', late.revision.id, 'ai', 'm1');
    assert.equal(direct.applied, true);
    assert.equal(direct.revision.status, 'current');

    // A stale one is stored as proposal and can be rejected.
    const stale = insertProposal(t.ctx, projectId, 's1', 'Terza bozza', late.revision.id, 'ai', 'm1');
    assert.equal(stale.applied, false);
    // Rejecting does not look at headRevId.
    const rejected = await t.req('POST', `${url}/proposal`, { action: 'reject', revId: stale.revision.id, headRevId: 'anything' });
    assert.equal(rejected.body.proposal, null);
    assert.deepEqual(t.ctx.events.since(0, projectId).filter((e) => e.type === 'proposal.decided').map((e) => e.data.action), ['accept', 'reject']);
    assert.equal(rejected.body.current.markdown, 'Seconda bozza');
    view = (await t.req('GET', `${url}/history`)).body;
    assert.ok(view.some((r: { status: string }) => r.status === 'rejected'));

    // saveHuman straight through the repo keeps the same check.
    assert.throws(() => saveHuman(t.ctx, projectId, 's1', 'x', 'wrong'), (e: { status?: number }) => e.status === 409);
  });

  it('starts regenerate runs with the right scope', async () => {
    const { projectId } = await projectWithOutline(t, 'regen');
    const res = await t.req('POST', `/api/projects/${projectId}/sections/s2/regenerate`, { instruction: 'più breve', selection: 'frase' });
    assert.equal(res.status, 200);
    assert.deepEqual(fakes.calls.startRun.at(-1), { projectId, kind: 'regenerate', scope: { nodeIds: ['s2'], instruction: 'più breve', selection: 'frase' } });
    assert.equal((await t.req('POST', `/api/projects/${projectId}/sections/nope/regenerate`, {})).status, 404);
    // With neither a passage nor an instruction the job would end with nothing written, so it is not started.
    const started = fakes.calls.startRun.length;
    const empty = await t.req('POST', `/api/projects/${projectId}/sections/s2/regenerate`, { instruction: '  ' });
    assert.equal(empty.status, 400);
    assert.equal(empty.body.error.message, 'Say what to change first.');
    assert.equal(fakes.calls.startRun.length, started);
  });
});

describe('filing a finding from outside', () => {
  it('stores an open issue on the section that the list shows and the fix takes', async () => {
    const { projectId } = await projectWithOutline(t, 'filed-issue');
    const head = saveHuman(t.ctx, projectId, 's1', 'Il limite vale $0$.\n\nOgni   successione convergente è limitata.\nNe segue il teorema.', null);
    const filed = await t.req('POST', `/api/projects/${projectId}/issues`, { nodeId: 's1', quote: 'Ogni successione convergente è limitata.', message: 'Manca la dimostrazione.', suggestion: 'Aggiungere la dimostrazione.' });
    assert.equal(filed.status, 201);
    assert.deepEqual(
      [filed.body.source, filed.body.status, filed.body.severity, filed.body.category, filed.body.nodeId, filed.body.revId, filed.body.suggestion],
      ['filed', 'open', 'major', 'correctness', 's1', head.id, 'Aggiungere la dimostrazione.'],
    );
    const minor = await t.req('POST', `/api/projects/${projectId}/issues`, { nodeId: 's1', quote: 'Il limite vale $0$.', message: 'Simbolo.', severity: 'minor', category: 'notation' });
    assert.deepEqual([minor.body.severity, minor.body.category], ['minor', 'notation']);
    const open = (await t.req('GET', `/api/projects/${projectId}/issues?status=open&nodeId=s1`)).body as { id: string }[];
    assert.deepEqual(open.map((i) => i.id), [filed.body.id, minor.body.id]);
    await t.req('POST', `/api/projects/${projectId}/issues/fix`, { issueIds: [filed.body.id] });
    assert.deepEqual(fakes.calls.startRun.at(-1), { projectId, kind: 'regenerate', scope: { issueIds: [filed.body.id] } });
    assert.equal((await t.req('PATCH', `/api/issues/${minor.body.id}`, { status: 'dismissed' })).body.status, 'dismissed');
  });

  it('takes a finding on a section of an outline that is not approved, as the Manuscript shows it', async () => {
    // Release check of 0.8.0-alpha: "Report a problem" said "This section is not in this book" when the outline was not approved.
    const p = (await t.req('POST', '/api/projects', projectBody('filed-issue-unapproved'))).body;
    await t.req('PUT', `/api/projects/${p.id}/outline`, { outline: sampleOutline, baseRevId: null });
    saveHuman(t.ctx, p.id, 's1', 'Ogni successione convergente è limitata.', null);
    const filed = await t.req('POST', `/api/projects/${p.id}/issues`, { nodeId: 's1', quote: 'Ogni successione convergente è limitata.', message: 'm' });
    assert.equal(filed.status, 201);
    assert.equal((await t.req('POST', `/api/projects/${p.id}/issues`, { nodeId: 'nope', quote: 'Ogni successione convergente è limitata.', message: 'm' })).status, 404);
  });

  it('refuses a node of another book, a quote that is not in the section, and a category the review does not use', async () => {
    const { projectId } = await projectWithOutline(t, 'filed-issue-refused');
    const other = (await t.req('POST', '/api/projects', projectBody('filed-issue-other'))).body.id as string;
    saveHuman(t.ctx, projectId, 's1', 'Primo paragrafo.\n\nSecondo paragrafo.', null);
    const foreign = await t.req('POST', `/api/projects/${other}/issues`, { nodeId: 's1', quote: 'Primo paragrafo.', message: 'm' });
    assert.equal(foreign.status, 404);
    assert.equal(foreign.body.error.item, 'nodeId');
    const missing = await t.req('POST', `/api/projects/${projectId}/issues`, { nodeId: 's1', quote: 'Terzo paragrafo.', message: 'm' });
    assert.equal(missing.status, 422);
    assert.equal(missing.body.error.code, 'quote_not_found');
    // A quote across two blocks cannot be located by the fix either.
    assert.equal((await t.req('POST', `/api/projects/${projectId}/issues`, { nodeId: 's1', quote: 'Primo paragrafo. Secondo paragrafo.', message: 'm' })).status, 422);
    assert.equal((await t.req('POST', `/api/projects/${projectId}/issues`, { nodeId: 's2', quote: 'Primo paragrafo.', message: 'm' })).status, 422, 'a section with no text');
    assert.equal((await t.req('POST', `/api/projects/${projectId}/issues`, { nodeId: 's1', quote: 'Primo paragrafo.', message: 'm', category: 'math' })).status, 400);
    assert.equal(t.ctx.db.all('SELECT 1 FROM review_issues WHERE project_id IN (?, ?)', projectId, other).length, 0);
  });
  it('takes a sentence copied from the page without its markup, and stores the source sentence', async () => {
    // Release check of 0.7.1-alpha: the rendered sentence has no ** around the bold words, and the route refused it.
    const { projectId } = await projectWithOutline(t, 'filed-issue-rendered');
    const source = "In questa sezione si studia la configurazione più semplice, l'**amplificatore invertente**, con un modello ideale del componente.";
    saveHuman(t.ctx, projectId, 's1', `${source} Un op-amp è un componente attivo a più morsetti.\n\nL'amplificatore è un *componente* attivo.`, null);
    const file = (quote: string) => t.req('POST', `/api/projects/${projectId}/issues`, { nodeId: 's1', quote, message: 'm' });
    const rendered = await file("In questa sezione si studia la configurazione più semplice, l'amplificatore invertente, con un modello ideale del componente.");
    assert.equal(rendered.status, 201);
    assert.equal(rendered.body.quote, source);
    // The exact source text is stored as it was sent.
    assert.equal((await file(source)).body.quote, source);
    // A fragment of one sentence is stored as that sentence, as the Manuscript files it.
    assert.equal((await file('componente attivo a più')).body.quote, 'Un op-amp è un componente attivo a più morsetti.');
    // Text that matches two sentences once its markup is dropped is refused with a reason that says so.
    const twice = await file('*componente attivo*');
    assert.equal(twice.status, 422);
    assert.equal(twice.body.error.code, 'quote_ambiguous');
    assert.equal(twice.body.error.item, 'quote');
  });

  it('refuses text that is in more than one place, also a whole sentence written twice, and stores nothing', async () => {
    // Release check of 0.7.1-alpha, round two: "il modulo", in seven places of a section, was stored as the bare fragment.
    const { projectId } = await projectWithOutline(t, 'filed-issue-twice');
    saveHuman(t.ctx, projectId, 's1', 'Il modulo vale uno. Il guadagno è negativo.\n\nPoi il modulo scende. Il guadagno è negativo. Fine del paragrafo.', null);
    const file = (quote: string) => t.req('POST', `/api/projects/${projectId}/issues`, { nodeId: 's1', quote, message: 'm' });
    for (const quote of ['il modulo', 'Il guadagno è negativo.']) {
      const res = await file(quote);
      assert.equal(res.status, 422, quote);
      assert.equal(res.body.error.code, 'quote_ambiguous');
      assert.match(res.body.error.message, /more than one place/);
    }
    assert.equal(t.ctx.db.all('SELECT 1 FROM review_issues WHERE project_id = ?', projectId).length, 0);
    // The sentence with the one after it is in one place, and is stored as the source text of both.
    const pair = await file('Il guadagno è negativo. Fine del paragrafo.');
    assert.equal(pair.status, 201);
    assert.equal(pair.body.quote, 'Il guadagno è negativo. Fine del paragrafo.');
  });
});

describe('questions and issues', () => {
  it('rejects a PATCH with a stale rev and bumps rev otherwise', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('questions'));
    const q = (await t.req('POST', `/api/projects/${p.id}/questions`, { statement: 'Calcola il limite', kind: 'exercise' })).body;
    assert.equal(q.rev, 1);
    assert.equal(q.status, 'draft');

    const ok = await t.req('PATCH', `/api/questions/${q.id}`, { rev: 1, solution: 'Vale 0', status: 'verified' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.rev, 2);
    assert.equal(ok.body.status, 'verified');

    const stale = await t.req('PATCH', `/api/questions/${q.id}`, { rev: 1, statement: 'Altro' });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.action, 'Try again once the latest version has loaded.');

    const edited = await t.req('PATCH', `/api/questions/${q.id}`, { rev: 2, statement: 'Calcola il limite per x che tende a 0' });
    assert.equal(edited.body.status, 'draft', 'editing the text invalidates verification');

    const verify = await t.req('POST', `/api/questions/${q.id}/verify`);
    assert.equal(verify.status, 200);
    assert.deepEqual(fakes.calls.startRun.at(-1), { projectId: p.id, kind: 'review', scope: { questionIds: [q.id] } });

    assert.equal((await t.req('DELETE', `/api/questions/${q.id}`)).body.ok, true);
  });

  it('deleting a question removes its review issues, so a blocker on it no longer stops the export', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('question-issues'));
    const q = (await t.req('POST', `/api/projects/${p.id}/questions`, { statement: 'Calcola il limite', kind: 'exercise' })).body;
    t.ctx.db.insert('review_issues', { id: newId(), project_id: p.id, node_id: 'ch1', question_id: q.id, source: 'review', severity: 'blocker', category: 'math', message: 'La soluzione è sbagliata', created_at: now() });
    assert.equal(countUnresolvedBlockers(t.ctx, p.id), 1);
    assert.equal((await t.req('DELETE', `/api/questions/${q.id}`)).body.ok, true);
    assert.equal(countUnresolvedBlockers(t.ctx, p.id), 0);
    assert.equal(t.ctx.db.all('SELECT 1 FROM review_issues WHERE question_id = ?', q.id).length, 0);
  });

  it('updates issues and starts fix runs', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('issues'));
    const id = newId();
    t.ctx.db.insert('review_issues', { id, project_id: p.id, node_id: 's1', source: 'review', severity: 'major', category: 'math', message: 'Errore', created_at: now() });
    const list = await t.req('GET', `/api/projects/${p.id}/issues?status=open`);
    assert.equal(list.body.length, 1);
    const fixed = await t.req('PATCH', `/api/issues/${id}`, { status: 'dismissed', resolution: 'ok' });
    assert.equal(fixed.body.status, 'dismissed');
    const fix = await t.req('POST', `/api/projects/${p.id}/issues/fix`, { issueIds: [id] });
    assert.equal(fix.status, 200);
    assert.deepEqual(fakes.calls.startRun.at(-1), { projectId: p.id, kind: 'regenerate', scope: { issueIds: [id] } });
    assert.equal((await t.req('POST', `/api/projects/${p.id}/issues/fix`, { issueIds: ['nope'] })).status, 404);
  });
});

describe('assets', () => {
  const svg = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${inner}</svg>`;

  it('rejects an SVG with a script and stores a clean one', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('assets'));
    const bad = multipart({}, [{ name: 'file', filename: 'evil.svg', type: 'image/svg+xml', data: svg('<script>alert(1)</script>') }]);
    const res = await t.req('POST', `/api/projects/${p.id}/assets`, bad.payload, bad.headers);
    assert.equal(res.status, 400);
    assert.match(res.body.error.message, /script/);

    const good = multipart({ caption: 'Un cerchio' }, [{ name: 'file', filename: '../Fig ure è.svg', type: 'image/svg+xml', data: svg('<circle cx="5" cy="5" r="4"/>') }]);
    const ok = await t.req('POST', `/api/projects/${p.id}/assets`, good.payload, good.headers);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.filename, 'Fig-ure-e.svg');
    assert.equal(ok.body.mime, 'image/svg+xml');
    const file = await t.req('GET', `/api/assets/${ok.body.id}/file`);
    assert.equal(file.headers['content-type'], 'image/svg+xml');
    assert.match(file.raw, /<circle/);
    assert.ok(existsSync(paths.assets(t.ctx.config, p.id)));

    const again = await t.req('POST', `/api/projects/${p.id}/assets`, good.payload, good.headers);
    assert.equal(again.body.filename, 'Fig-ure-e-2.svg');
  });

  it('sanitizer refuses the dangerous constructs', () => {
    const bad = [
      svg('<script>x</script>'),
      svg('<s:script xmlns:s="http://www.w3.org/2000/svg">alert(1)</s:script>'),
      svg('<é:script xmlns:é="http://www.w3.org/2000/svg">alert(1)</é:script>'),
      svg('<é:rect xmlns:é="http://www.w3.org/2000/svg" onload="x()"/>'),
      // U+1680 may start an XML name, and JavaScript's "\s" counts it as white space.
      svg('<\u1680:script xmlns:\u1680="http://www.w3.org/2000/svg">alert(1)</\u1680:script>'),
      svg('<rect/><\u1680x onload="x()"/>'),
      // A name may also start with "_" or ":".
      svg('<_s:rect xmlns:_s="http://www.w3.org/2000/svg" width="10" height="10" onload="alert(1)"/>'),
      svg('<svg:script>alert(1)</svg:script>'),
      svg('<s:foreignObject xmlns:s="http://www.w3.org/2000/svg"><div/></s:foreignObject>'),
      svg('<x:iframe src="/"/>'),
      svg('<rect onclick="x()"/>'),
      svg('<rect title=">" onload="x()"/>'),
      svg('<a href="javascript:alert(1)"><rect/></a>'),
      svg('<image href="https://example.com/x.png"/>'),
      svg('<image xlink:href="http://example.com/x.png"/>'),
      svg('<foreignObject><div/></foreignObject>'),
      svg('<rect style="fill:url(http://example.com/a)"/>'),
      svg('<style>@import url(http://example.com/a.css);</style>'),
      'not svg at all',
      // The book format's own check (content-core 0.8), which export runs: refused here too, so the author learns it at upload.
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">' + svg('<rect width="1" height="1"/>'),
      '<?xml-stylesheet href="#s"?>' + svg('<rect width="1" height="1"/>'),
      svg('<rect width="1" height="1">'),
      svg('<a href="#r"><rect id="r" width="1" height="1"/></a>'),
      // Deep nesting would hold the parser for seconds: refused before it runs.
      svg('<g>'.repeat(10_000) + '</g>'.repeat(10_000)),
      svg(`<!--${'</g>'.repeat(10_000)}-->` + '<g>'.repeat(10_000) + '</g>'.repeat(10_000)),
    ];
    for (const s of bad) assert.throws(() => assertSafeSvg(s), (e: { status?: number }) => e.status === 400, s);
    assert.doesNotThrow(() => assertSafeSvg(svg('<g>'.repeat(199) + '<rect width="1" height="1"/>' + '</g>'.repeat(199))), '200 levels, the svg element included, pass');
    assert.doesNotThrow(() => assertSafeSvg(svg('<defs><linearGradient id="g"/></defs><rect fill="url(#g)"/><use href="#g"/><text>depends on x=1</text>')));
  });

  it('gives the book format\'s refusals in English, whole', () => {
    const reason = (s: string) => { try { assertSafeSvg(s); } catch (e) { return (e as Error).message; } return 'accepted'; };
    const cases: [string, RegExp][] = [
      ['<!DOCTYPE svg>' + svg('<rect/>'), /because it has a DOCTYPE\.$/],
      ['<?xml-stylesheet href="#s"?>' + svg('<rect/>'), /instruction other than the XML declaration\.$/],
      [svg('<rect>'), /is not well-formed XML\.$/],
      [svg('<a href="#r"><rect id="r"/></a>'), /has an <a> element, which a book image cannot contain\.$/],
      [svg('<set attributeName="x" to="1"/>'), /has a <set> element/],
      [svg('<rect fill="a\\62 "/>'), /has a CSS escape \(\\\) in fill=\.$/],
    ];
    for (const [s, re] of cases) {
      const m = reason(s);
      assert.match(m, re, s);
      assert.doesNotMatch(m, /\b(ha|un|senza|elemento)\b/, `no Italian left: ${m}`);
    }
    assert.equal(svgFormatReason('una regola nuova'), 'breaks a rule of the book format ("una regola nuova")');
  });
});

describe('exports', () => {
  it('refuses a blocked approval with 409 even when the package would not read back', async () => {
    const { projectId } = await projectWithOutline(t, 'exports-unreadable');
    const fake = installFakes({
      compileBook: () => ({ files: {}, formulaNumbers: {}, sectionNumbers: {}, findings: [{ rule: 'katex', severity: 'blocker', message: 'Formula non valida', file: 's1' }] }),
      readBackPtsb: () => ({ ok: false, errors: ['chapters/01.md: content differs after round trip'], warnings: [] }),
    });
    try {
      const refused = await t.req('POST', `/api/projects/${projectId}/exports`, { approved: true });
      assert.equal(refused.status, 409);
      assert.equal(refused.body.error.message, 'The final export waits for 1 finding without an answer.');
      // A draft has no approval to refuse, so the read-back error is what it gets.
      assert.equal((await t.req('POST', `/api/projects/${projectId}/exports`, { approved: false })).status, 500);
    } finally {
      fake.restore();
      fakes = installFakes();
    }
  });

  it('compiles an unchanged book once for the check and the export, and again after a change', async () => {
    const { projectId } = await projectWithOutline(t, 'compile-once');
    let compiled = 0;
    const fake = installFakes({ compileBook: () => { compiled++; return cleanBook([{ rule: 'graph-stale', severity: 'minor', message: 'The graph "Rampa" was checked against an earlier text of its section. Check it again with check-graphs --stale, or redraw it.', file: 'grafici.json' }]); } });
    try {
      const report = await t.req('POST', `/api/projects/${projectId}/validate`);
      assert.deepEqual(report.body.warnings, [{ file: 'grafici.json', message: 'The graph "Rampa" was checked against an earlier text of its section.' }], 'the report names no command');
      await t.req('POST', `/api/projects/${projectId}/validate`);
      await t.req('POST', `/api/projects/${projectId}/exports`, { approved: false });
      assert.equal(compiled, 1);
      saveHuman(t.ctx, projectId, 's2', 'Un testo nuovo.', null);
      await t.req('POST', `/api/projects/${projectId}/validate`);
      assert.equal(compiled, 2);
    } finally {
      fake.restore();
      fakes = installFakes();
    }
  });

  it('refuses an approved export while a blocker finding exists and allows a draft', async () => {
    const { projectId } = await projectWithOutline(t, 'exports');
    const blocker = installFakes({
      compileBook: () => ({ files: {}, formulaNumbers: {}, sectionNumbers: {}, findings: [
        { rule: 'unknown-formula', severity: 'blocker', message: 'Formula non trovata', file: 's1' },
        { rule: 'style', severity: 'minor', message: 'Frase lunga', file: 's2', line: 3 },
      ] }),
    });
    try {
      const refused = await t.req('POST', `/api/projects/${projectId}/exports`, { approved: true });
      assert.equal(refused.status, 409);
      assert.equal(refused.body.error.message, 'The final export waits for 1 finding without an answer.');
      assert.ok(refused.body.error.action);
      assert.equal((await t.req('GET', `/api/projects/${projectId}/exports`)).body.length, 0);

      const draft = await t.req('POST', `/api/projects/${projectId}/exports`, { approved: false });
      assert.equal(draft.status, 200);
      assert.match(draft.body.filename, /^exports-\d{8}-\d{4}-draft\.ptsb$/);
      assert.equal(draft.body.approved, false);
      assert.equal(draft.body.report.ok, false);
      assert.deepEqual(draft.body.report.errors, [{ file: 's1', message: 'Formula non trovata' }]);
      assert.equal(draft.body.report.warnings.length, 1);
      assert.equal(draft.body.report.lint[1].line, 3);
      assert.equal(draft.body.size, 7);
      assert.equal(draft.body.sha256.length, 64);

      const dl = await t.req('GET', `/api/exports/${draft.body.id}/download`);
      assert.equal(dl.status, 200);
      assert.match(String(dl.headers['content-disposition']), /attachment; filename="exports-.*-draft\.ptsb"/);
      assert.equal(dl.raw.length, 7);

      const validate = await t.req('POST', `/api/projects/${projectId}/validate`);
      assert.equal(validate.body.ok, false);
      assert.equal(validate.body.errors.length, 1);
    } finally {
      blocker.restore();
      fakes = installFakes();
    }
  });

  it('refuses a draft the reader cannot open with the problem Validate lists: its section, its line and in English', async () => {
    // Release check of 0.8.0-alpha: the refusal quoted content-core, in Italian and with the line of the chapter file.
    const { projectId } = await projectWithOutline(t, 'exports-refused-draft');
    saveHuman(t.ctx, projectId, 's1', 'Un paragrafo.\n\n:::example{title="Carico"}\nCalcola il carico massimo.\n\n:::solution\n:::\n:::', null);
    const real = installFakes({ compileBook, packPtsb, readBackPtsb });
    try {
      const refused = await t.req('POST', `/api/projects/${projectId}/exports`, { approved: false });
      assert.equal(refused.status, 409);
      assert.match(refused.body.error.message, /^The draft was not exported, because the reader could not open it\. Definizione, line 6: The :::solution block of this example is empty\./);
      assert.doesNotMatch(refused.body.error.message, /Riga|vuoto|readPtsb/);
      assert.equal((await t.req('GET', `/api/projects/${projectId}/exports`)).body.length, 0);
    } finally {
      real.restore();
      fakes = installFakes();
    }
  });

  it('lists each warning of the package once, and says which book format the file has', async () => {
    // Release check of 0.8.0-alpha: "hint mancante" was in the report of an export twice as a warning and once as lint.
    const { projectId } = await projectWithOutline(t, 'exports-once');
    saveHuman(t.ctx, projectId, 's1', 'Un paragrafo.\n\n:::example{title="Carico"}\nCalcola il carico massimo.\n\n:::solution\nIl carico vale $2$.\n:::\n:::', null);
    await t.req('POST', `/api/projects/${projectId}/questions`, { kind: 'exercise', origin: 'generated', chapterId: 'c1', statement: 'Calcola $1+1$.', solution: '$2$', difficulty: 'facile' });
    const real = installFakes({ compileBook, packPtsb, readBackPtsb });
    try {
      const draft = await t.req('POST', `/api/projects/${projectId}/exports`, { approved: false });
      assert.equal(draft.status, 200);
      assert.deepEqual(draft.body.report.warnings.filter((w: { message: string }) => /hint/.test(w.message)), [{ file: 'esercizi.md', message: 'Exercise E1.1 has no hint.' }]);
      assert.equal(draft.body.report.format, '1.5');
      assert.equal((await t.req('GET', `/api/projects/${projectId}/exports`)).body[0].report.format, '1.5');
    } finally {
      real.restore();
      fakes = installFakes();
    }
  });

  it('names the files in the report of an export too, so the Export screen keeps the section titles after a draft export', async () => {
    const { projectId } = await projectWithOutline(t, 'exports-files');
    const fake = installFakes({ compileBook: () => cleanBook([{ rule: 'unknown-formula', severity: 'blocker', message: 'Formula non trovata', file: 's1' }]) });
    try {
      const validated = (await t.req('POST', `/api/projects/${projectId}/validate`)).body;
      const draft = await t.req('POST', `/api/projects/${projectId}/exports`, { approved: false });
      assert.equal(draft.status, 200);
      assert.deepEqual(draft.body.report.files, validated.files);
      assert.deepEqual(draft.body.report.files.s1, { label: 'Definizione', target: { nodeId: 's1' } });
    } finally {
      fake.restore();
      fakes = installFakes();
    }
  });

  it('names the files in the report and sends their errors and warnings to the AI fix', async () => {
    const { projectId } = await projectWithOutline(t, 'validate-fix');
    const qid = newId();
    t.ctx.db.insert('questions', { id: qid, project_id: projectId, kind: 'exercise', origin: 'generated', number: '3', chapter_id: 'c1', statement: 'x', topic_ids: [], status: 'verified', checks: [], rev: 1, created_at: now(), updated_at: now() });
    // The section already has the same lint finding open: it is reused, not duplicated.
    t.ctx.db.insert('review_issues', { id: 'lint-s1', project_id: projectId, node_id: 's1', source: 'lint', severity: 'major', category: 'colon-dangling', quote: 'Si ottiene:', message: 'm', status: 'open', resolution: '', created_at: now() });
    const fake = installFakes({
      compileBook: () => cleanBook([
        { rule: 'exercise-fence', severity: 'blocker', message: 'Niente blocchi', file: `question:${qid}`, quote: ':::figure' },
        { rule: 'colon-dangling', severity: 'major', message: 'Due punti', file: 's1', quote: 'Si ottiene:' },
        { rule: 'content-core', severity: 'blocker', message: 'blocchi ::: non bilanciati', file: 'esami.md' },
        { rule: 'style', severity: 'minor', message: 'Frase lunga', file: 's2' },
      ]),
    });
    try {
      const report = (await t.req('POST', `/api/projects/${projectId}/validate`)).body;
      assert.deepEqual(report.files[`question:${qid}`], { label: 'Exercise 3 · Limiti', target: { questionId: qid, kind: 'exercise' } });
      assert.deepEqual(report.files.s1, { label: 'Definizione', target: { nodeId: 's1' } });
      assert.equal(report.files['esami.md'], undefined);

      const run = await t.req('POST', `/api/projects/${projectId}/validate/fix`);
      assert.equal(run.status, 200);
      const call = fake.calls.startRun.at(-1)!;
      assert.equal(call.kind, 'regenerate');
      const ids = (call.scope as { issueIds: string[] }).issueIds;
      assert.equal(ids.length, 2, 'the minor finding and the generated file are left out');
      assert.ok(ids.includes('lint-s1'));
      const q = t.ctx.db.get<Record<string, any>>(`SELECT * FROM review_issues WHERE question_id = ?`, qid)!;
      assert.deepEqual([q.id, q.node_id, q.category, q.status], [ids.find((i) => i !== 'lint-s1'), 'c1', 'compile:exercise-fence', 'open']);
      assert.match(q.suggestion, /Describe what the block showed/);
    } finally {
      fake.restore();
      fakes = installFakes();
    }
  });

  describe('Validate closes the compile notes whose finding is gone', () => {
    const BLOCK = ':::formula{key="green-lavoro" label="Teorema di Green"}\n$$\\oint F = 1$$\n:::';
    const status = (id: string) => t.ctx.db.get<{ status: string; resolution: string }>('SELECT status, resolution FROM review_issues WHERE id = ?', id)!;
    const note = (projectId: string, o: { id: string; questionId?: string | null; nodeId?: string; category: string; quote?: string; source?: string; status?: string }) =>
      t.ctx.db.insert('review_issues', { id: o.id, project_id: projectId, node_id: o.nodeId ?? 'c1', question_id: o.questionId ?? null, source: o.source ?? 'lint', severity: 'blocker', category: o.category, quote: o.quote ?? '', message: 'm', status: o.status ?? 'open', resolution: '', created_at: now() });

    it('opens a note on the section of a graph for each graph finding, with the message Validate shows, and closes it when the finding is gone', async () => {
      const { projectId } = await projectWithOutline(t, 'validate-graph');
      await t.req('PUT', `/api/projects/${projectId}/sections/s1`, { markdown: 'Testo di prova.', baseRevId: null });
      const eid = newId();
      const payload = { id: 'g', title: 'Corrente nel condensatore', type: 'plotly', config: { data: [{ type: 'scatter', mode: 'lines', name: 'i', x: [0, 1, 2], y: [0, 1, 2] }], layout: { yaxis: { title: { text: 'Corrente i_C (A)' } } } } };
      t.ctx.db.insert('enrichments', { id: eid, project_id: projectId, node_id: 's1', kind: 'graph', payload, status: 'verified', checks: [], created_at: now() });
      const notes = () => t.ctx.db.all<Record<string, any>>(`SELECT id, node_id, source, severity, category, quote, message, status, resolution FROM review_issues WHERE project_id = ? AND category LIKE 'compile:graph-%'`, projectId);
      const fake = installFakes({ compileBook });
      try {
        const report = (await t.req('POST', `/api/projects/${projectId}/validate`)).body;
        const found = report.lint.filter((f: { rule: string }) => f.rule === 'graph-lint');
        assert.equal(found.length, 1);
        assert.match(found[0].message, /^The graph "Corrente nel condensatore": raw-notation/);
        const [n] = notes();
        assert.deepEqual({ ...n, id: undefined }, { id: undefined, node_id: 's1', source: 'lint', severity: 'minor', category: 'compile:graph-lint', quote: '', message: found[0].message, status: 'open', resolution: '' });
        assert.ok((await t.req('GET', `/api/projects/${projectId}/issues`)).body.some((i: { id: string }) => i.id === n.id), 'Review lists it');

        // Validate again: no second note. A dismissed note is not opened again either.
        await t.req('POST', `/api/projects/${projectId}/validate`);
        assert.equal(notes().length, 1);
        // The AI fix of the text does not take it: alone it is refused with a pointer to Extras, with another issue it is left out.
        assert.throws(() => regenerateSpecs(t.ctx, projectId, { issueIds: [n.id] }), (e: unknown) => e instanceof HttpError && e.status === 409 && e.code === 'graph_notes');
        t.ctx.db.insert('review_issues', { id: 'other-s1', project_id: projectId, node_id: 's1', source: 'review', severity: 'major', category: 'clarity', quote: 'Testo di prova.', message: 'm', status: 'open', resolution: '', created_at: now() });
        assert.deepEqual(regenerateSpecs(t.ctx, projectId, { issueIds: [n.id, 'other-s1'] }).map((x) => x.input), [{ nodeId: 's1', issueIds: ['other-s1'] }]);

        // The finding is accepted in Extras: the next Validate closes the note.
        await t.req('PATCH', `/api/enrichments/${eid}`, { payload, acceptLint: true });
        await t.req('POST', `/api/projects/${projectId}/validate`);
        assert.deepEqual(notes().map((x) => [x.status, x.resolution]), [['fixed', 'The package check no longer finds this, so it was closed.']]);
      } finally {
        fake.restore();
        fakes = installFakes();
      }
    });

    it('puts a graph finding only on the section of the graph that has it, also when another graph has the same title, and keeps the note when the section is saved', async () => {
      const { projectId } = await projectWithOutline(t, 'validate-graph-twins');
      await t.req('PUT', `/api/projects/${projectId}/sections/s1`, { markdown: 'Testo di prova.', baseRevId: null });
      await t.req('PUT', `/api/projects/${projectId}/sections/s2`, { markdown: 'Altro testo.', baseRevId: null });
      const graph = (axis: string) => ({ id: 'g', title: 'Corrente nel condensatore', type: 'plotly', config: { data: [{ type: 'scatter', mode: 'lines', name: 'i', x: [0, 1, 2], y: [0, 1, 2] }], layout: { yaxis: { title: { text: axis } } } } });
      t.ctx.db.insert('enrichments', { id: newId(), project_id: projectId, node_id: 's1', kind: 'graph', payload: graph('Corrente (A)'), status: 'verified', checks: [], created_at: now() });
      t.ctx.db.insert('enrichments', { id: newId(), project_id: projectId, node_id: 's2', kind: 'graph', payload: graph('Corrente i_C (A)'), status: 'verified', checks: [], created_at: now() });
      const notes = () => t.ctx.db.all<{ node_id: string; status: string }>(`SELECT node_id, status FROM review_issues WHERE project_id = ? AND category LIKE 'compile:graph-%'`, projectId).map((r) => ({ ...r }));
      const fake = installFakes({ compileBook });
      try {
        await t.req('POST', `/api/projects/${projectId}/validate`);
        assert.deepEqual(notes(), [{ node_id: 's2', status: 'open' }]);
        // A prose edit lints the section again: the graph note is the graph sync's to close, so it stays.
        const head = t.ctx.db.get<{ id: string }>(`SELECT id FROM content_revisions WHERE project_id = ? AND node_id = 's2' AND status = 'current'`, projectId)!;
        assert.equal((await t.req('PUT', `/api/projects/${projectId}/sections/s2`, { markdown: 'Altro testo, corretto.', baseRevId: head.id })).status, 200);
        assert.deepEqual(notes(), [{ node_id: 's2', status: 'open' }]);
      } finally {
        fake.restore();
        fakes = installFakes();
      }
    });

    it('closes a question note after a hand edit, and leaves the rows it must not touch', async () => {
      const { projectId } = await projectWithOutline(t, 'validate-close');
      await t.req('PUT', `/api/projects/${projectId}/sections/s1`, { markdown: 'Testo di prova.', baseRevId: null });
      const qid = newId();
      t.ctx.db.insert('questions', { id: qid, project_id: projectId, kind: 'exam', origin: 'generated', number: '1', chapter_id: 'c1', statement: 'Calcola il lavoro.', solution: `Si ha\n\n${BLOCK}\n\nquindi $L=1$.`, topic_ids: [], status: 'verified', checks: [], rev: 1, created_at: now(), updated_at: now() });
      // A question in a chapter the book does not contain yet: Validate does not read it, so its note must stay.
      const unread = newId();
      t.ctx.db.insert('questions', { id: unread, project_id: projectId, kind: 'exam', origin: 'generated', chapter_id: null, statement: 'Altro.', solution: BLOCK, topic_ids: [], status: 'verified', checks: [], rev: 1, created_at: now(), updated_at: now() });
      const quote = ':::formula{key="green-lavoro" label="Teorema di Green"}';
      note(projectId, { id: 'n-block', questionId: qid, category: 'compile:formula-malformed', quote });
      note(projectId, { id: 'n-math', questionId: qid, category: 'compile:math-mixed' });
      note(projectId, { id: 'n-bare', questionId: qid, category: 'compile' });
      note(projectId, { id: 'n-review', questionId: qid, category: 'compile:formula-malformed', source: 'review' });
      note(projectId, { id: 'n-dismissed', questionId: qid, category: 'compile:formula-malformed', status: 'dismissed' });
      note(projectId, { id: 'n-unread', questionId: unread, category: 'compile:formula-malformed', quote });
      note(projectId, { id: 'n-section', nodeId: 's1', category: 'compile:katex', quote: 'Testo' });
      const fake = installFakes({ compileBook });
      try {
        const changed: string[] = [];
        const off = t.ctx.events.subscribe((e) => { if (e.type === 'issue.updated') changed.push(...(e.data.issueIds as string[])); });
        const before = (await t.req('POST', `/api/projects/${projectId}/validate`)).body;
        assert.ok(before.errors.some((e: { file: string }) => e.file === `question:${qid}`), 'the compile finds the block');
        assert.equal(status('n-block').status, 'open', 'its finding is there');

        // The author edits the solution by hand, as the question editor does.
        const edit = await t.req('PATCH', `/api/questions/${qid}`, { rev: 1, solution: 'Si ha\n\n$$\\oint F = 1$$\n\nquindi $L=1$.' });
        assert.equal(edit.status, 200);
        const after = (await t.req('POST', `/api/projects/${projectId}/validate`)).body;
        assert.equal(after.errors.filter((e: { file: string }) => e.file === `question:${qid}`).length, 0);

        assert.deepEqual([status('n-block').status, status('n-block').resolution], ['fixed', 'The package check no longer finds this, so it was closed.']);
        assert.equal(status('n-math').status, 'fixed', 'a note whose rule finds nothing on the question closes');
        assert.equal(status('n-section').status, 'fixed', 'a section note closes the same way');
        for (const id of ['n-bare', 'n-review', 'n-unread']) assert.equal(status(id).status, 'open', id);
        assert.equal(status('n-dismissed').status, 'dismissed');
        assert.equal(t.ctx.db.all('SELECT 1 FROM review_issues WHERE project_id = ?', projectId).length, 7, 'no row is deleted');
        off();
        assert.deepEqual(changed.sort(), ['n-block', 'n-math', 'n-section'], 'clients are told which notes closed');
      } finally {
        fake.restore();
        fakes = installFakes();
      }
    });

    it('keeps a note open while the same passage still has a finding of its rule, and also when only the rule is the same on another passage', async () => {
      const { projectId } = await projectWithOutline(t, 'validate-keep');
      await t.req('PUT', `/api/projects/${projectId}/sections/s1`, { markdown: 'Testo di prova.', baseRevId: null });
      const qid = newId();
      t.ctx.db.insert('questions', { id: qid, project_id: projectId, kind: 'exam', origin: 'generated', chapter_id: 'c1', statement: 'Calcola.', solution: BLOCK, topic_ids: [], status: 'verified', checks: [], rev: 1, created_at: now(), updated_at: now() });
      note(projectId, { id: 'same', questionId: qid, category: 'compile:formula-malformed', quote: ':::formula{key="green-lavoro" label="Teorema di Green"}' });
      note(projectId, { id: 'other', questionId: qid, category: 'compile:formula-malformed', quote: ':::formula{key="altra" label="Un altro"}' });
      const fake = installFakes({ compileBook });
      try {
        await t.req('POST', `/api/projects/${projectId}/validate`);
        assert.equal(status('same').status, 'open');
        assert.equal(status('other').status, 'fixed', 'the passage it quoted is gone');
      } finally {
        fake.restore();
        fakes = installFakes();
      }
    });
  });

  it('keeps a chapter note open while its rule still finds something in a generated file, and closes it when that is gone', async () => {
    const { projectId } = await projectWithOutline(t, 'validate-chapter-note');
    await t.req('PUT', `/api/projects/${projectId}/sections/s1`, { markdown: 'Testo di prova.', baseRevId: null });
    const row = (id: string, nodeId: string, quote = '') => t.ctx.db.insert('review_issues', { id, project_id: projectId, node_id: nodeId, question_id: null, source: 'lint', severity: 'blocker', category: 'compile:content-core', quote, message: 'm', suggestion: '', status: 'open', resolution: '', created_at: now() });
    const status = (id: string) => t.ctx.db.get<{ status: string }>('SELECT status FROM review_issues WHERE id = ?', id)!.status;
    // The review stores a finding it cannot place in a section under the chapter id.
    row('on-chapter', 'c1');
    // The finding it was made from quoted another passage of the generated file than today's finding does.
    row('on-chapter-quoted', 'c1', 'Un passaggio di prima');
    row('on-section', 's1');
    let fake = installFakes({ compileBook: () => cleanBook([{ rule: 'content-core', severity: 'blocker', message: 'x', file: 'esami.md', quote: 'Un altro passaggio, più sotto' }]) });
    try {
      await t.req('POST', `/api/projects/${projectId}/validate`);
      assert.equal(status('on-chapter'), 'open', 'the finding in esami.md may be the one this note is about');
      assert.equal(status('on-chapter-quoted'), 'open', 'also when that finding quotes another passage');
      assert.equal(status('on-section'), 'fixed', 'a section note is only about its section');
      fake.restore();
      fake = installFakes({ compileBook: () => cleanBook([]) });
      await t.req('POST', `/api/projects/${projectId}/validate`);
      assert.equal(status('on-chapter'), 'fixed');
      assert.equal(status('on-chapter-quoted'), 'fixed');
    } finally {
      fake.restore();
      fakes = installFakes();
    }
  });

  it('closes a gone compile blocker before an approval counts the open blockers', async () => {
    const { projectId } = await projectWithOutline(t, 'export-closes-notes');
    await t.req('PUT', `/api/projects/${projectId}/sections/s1`, { markdown: 'Testo di prova.', baseRevId: null });
    t.ctx.db.insert('review_issues', { id: 'stale', project_id: projectId, node_id: 's1', question_id: null, source: 'lint', severity: 'blocker', category: 'compile:katex', quote: 'Testo', message: 'm', suggestion: '', status: 'open', resolution: '', created_at: now() });
    const fake = installFakes({ compileBook: () => cleanBook([]) });
    try {
      const res = await t.req('POST', `/api/projects/${projectId}/exports`, { approved: false });
      assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 300));
      assert.equal(t.ctx.db.get<{ status: string }>(`SELECT status FROM review_issues WHERE id = 'stale'`)!.status, 'fixed');
    } finally {
      fake.restore();
      fakes = installFakes();
    }
  });

  it('refuses to start a validation fix when nothing can be fixed', async () => {
    const { projectId } = await projectWithOutline(t, 'validate-fix-none');
    const fake = installFakes({ compileBook: () => cleanBook([{ rule: 'content-core', severity: 'blocker', message: 'x', file: 'esami.md' }]) });
    try {
      const r = await t.req('POST', `/api/projects/${projectId}/validate/fix`);
      assert.equal(r.status, 409);
      assert.equal(r.body.error.code, 'nothing_to_fix');
    } finally {
      fake.restore();
      fakes = installFakes();
    }
  });

  it('refuses an approved export while a review blocker is open, then exports once it is dismissed', async () => {
    const { projectId } = await projectWithOutline(t, 'exports-ok');
    const id = newId();
    t.ctx.db.insert('review_issues', { id, project_id: projectId, node_id: 's1', source: 'review', severity: 'blocker', category: 'math', message: 'Soluzione errata', created_at: now() });
    const refused = await t.req('POST', `/api/projects/${projectId}/exports`, { approved: true });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.message, 'The final export waits for 1 finding without an answer.');

    await t.req('PATCH', `/api/issues/${id}`, { status: 'dismissed' });
    const ok = await t.req('POST', `/api/projects/${projectId}/exports`, { approved: true });
    assert.equal(ok.status, 200);
    assert.ok(!ok.body.filename.includes('draft'));
    assert.equal((await t.req('GET', `/api/projects/${projectId}`)).body.stage, 'export');
    assert.equal(t.ctx.events.since(0, projectId).filter((e) => e.type === 'export.ready').length, 1);
  });

  it('requires an approved outline for an approved export', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('exports-noapprove'));
    await t.req('PUT', `/api/projects/${p.id}/outline`, { outline: { chapters: [{ id: 'c1', slug: 'a', title: 'A', sections: [] }] }, baseRevId: null });
    const res = await t.req('POST', `/api/projects/${p.id}/exports`, { approved: true });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'outline_not_approved');
  });
});

describe('runs', () => {
  it('sums the last 30 days of model calls per provider, with a cached share only where it was reported', async () => {
    const day = 86_400_000;
    const row = (provider: string, model: string, input: number | null, cached: number | null, ok: number, kind: string | null, age: number) =>
      t.ctx.db.run(`INSERT INTO usage (provider, model, role, input_tokens, output_tokens, cached_input_tokens, error_kind, ms, ok, created_at) VALUES (?, ?, 'writer', ?, 10, ?, ?, 1, ?, ?)`,
        provider, model, input, cached, kind, ok, new Date(Date.now() - age * day).toISOString());
    row('claude', 'sonnet', 1000, 750, 1, null, 1);
    row('claude', 'sonnet', 1000, 250, 0, 'timeout', 2);
    row('claude', 'opus', 500, null, 0, 'aborted', 3); // an old row without the cache count, and a stopped call
    row('claude', 'sonnet', 9999, 0, 1, null, 40); // outside the period
    row('codex', 'gpt', 200, null, 1, null, 1); // no call reported its cache
    t.ctx.db.run(`INSERT INTO usage (provider, model, role, input_tokens, output_tokens, cached_input_tokens, error_kind, ms, ok, created_at) VALUES ('agy', 'm', 'writer', NULL, NULL, NULL, NULL, 1, 1, ?)`, new Date().toISOString());
    const { body } = await t.req('GET', '/api/usage');
    assert.equal(body.days, 30);
    const claude = body.providers.find((p: { provider: string }) => p.provider === 'claude');
    assert.deepEqual([claude.models, claude.calls, claude.inputTokens, claude.cachedShare, claude.failed, claude.timeouts], [['sonnet', 'opus'], 3, 2500, 0.5, 1, 1]);
    assert.equal(body.providers.find((p: { provider: string }) => p.provider === 'codex').cachedShare, null);
    const agy = body.providers.find((p: { provider: string }) => p.provider === 'agy');
    assert.deepEqual([agy.calls, agy.inputTokens, agy.outputTokens], [1, null, null], 'a provider whose calls reported no counts has no totals, not zero');
    assert.deepEqual([body.total.calls, body.total.failed, body.total.cachedShare, body.total.inputTokens], [5, 1, 0.5, 2700]);
    assert.equal((await t.req('GET', '/api/usage?days=0')).status, 400);
  });

  it('names the source of a task and whether a split with AI replaced its questions', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('split-task'));
    const runId = t.ctx.queue.createRun(p.id, 'prepare', [{ kind: 'resource.split', key: 'split:r1', label: 'Split a.pdf with AI', input: { resourceId: 'r1' } }, { kind: 'login', key: 'l', label: 'L' }]);
    t.ctx.db.run(`UPDATE tasks SET state = 'succeeded', result = ? WHERE run_id = ? AND key = 'split:r1'`, JSON.stringify({ applied: false, warning: 'x' }), runId);
    const { body } = await t.req('GET', `/api/runs/${runId}`);
    const [split, other] = body.tasks;
    assert.deepEqual([split.resourceId, split.applied, other.resourceId, other.applied], ['r1', false, null, null]);
  });

  it('controls runs through the queue and aggregates usage with NULL propagation', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('runs'));
    const runId = t.ctx.queue.createRun(p.id, 'plan', [{ kind: 'login', key: 'a', label: 'A' }, { kind: 'gate', key: 'g', label: 'Gate' }]);
    // Park both tasks right away so the queue does not try to run them.
    t.ctx.db.run(`UPDATE tasks SET state = 'waiting_for_user', wait_reason = 'Approve' WHERE run_id = ?`, runId);
    for (const [i, o] of [[10, 5], [20, null], [30, 7]] as const) {
      t.ctx.db.run(`INSERT INTO usage (project_id, run_id, provider, model, role, input_tokens, output_tokens, ms, ok, created_at) VALUES (?, ?, 'codex', ?, 'writer', ?, ?, 1, 1, ?)`, p.id, runId, 'm', i, o, now());
    }
    t.ctx.db.run(`INSERT INTO usage (project_id, run_id, provider, model, role, input_tokens, output_tokens, cached_input_tokens, ms, ok, created_at) VALUES (?, ?, 'claude', 'c', 'planner', 1, 2, 1, 1, 1, ?)`, p.id, runId, now());
    assert.deepEqual(usageForRun(t.ctx, runId).map((u) => [u.provider, u.calls, u.inputTokens, u.outputTokens, u.cachedInputTokens]), [['claude', 1, 1, 2, 1], ['codex', 3, 60, null, null]]);
    // A reviewer call to a CLI that is not installed is a failed call; one the author stopped is not.
    t.ctx.db.run(`INSERT INTO usage (project_id, run_id, provider, model, role, ms, ok, error_kind, created_at) VALUES (?, ?, 'agy', 'a', 'reviewer', 1, 0, 'unavailable', ?)`, p.id, runId, now());
    t.ctx.db.run(`INSERT INTO usage (project_id, run_id, provider, model, role, ms, ok, error_kind, created_at) VALUES (?, ?, 'agy', 'a', 'reviewer', 1, 0, 'aborted', ?)`, p.id, runId, now());
    assert.deepEqual(usageForRun(t.ctx, runId).map((u) => [u.provider, u.calls, u.failed]), [['agy', 2, 1], ['claude', 1, 0], ['codex', 3, 0]]);
    t.ctx.db.run(`DELETE FROM usage WHERE provider = 'agy'`);

    const detail = (await t.req('GET', `/api/runs/${runId}`)).body;
    assert.equal(detail.tasks.length, 2);
    assert.equal(detail.usage.length, 2);
    assert.equal(detail.waiting.reason, 'Approve');
    assert.equal(detail.waiting.kind, 'author');
    assert.equal(detail.waiting.retryAt, null);
    assert.equal(detail.counts.waiting_for_user, 2);
    assert.equal((await t.req('GET', `/api/projects/${p.id}/runs`)).body.length, 1);

    const gate = detail.tasks.find((x: { kind: string }) => x.kind === 'gate');
    const resolved = await t.req('POST', `/api/tasks/${gate.id}/resolve`, { decision: 'continue' });
    assert.equal(resolved.body.state, 'succeeded');
    assert.equal((await t.req('POST', `/api/tasks/${gate.id}/resolve`, { decision: 'continue' })).status, 409);

    assert.equal((await t.req('POST', `/api/runs/${runId}/pause`)).body.status, 'paused');
    assert.equal((await t.req('POST', `/api/runs/${runId}/resume`)).body.status, 'running');
    // Resume while the run is still stopping after a cancel would bring back only the task still stopping: Retry is the way.
    t.ctx.db.run(`UPDATE runs SET status = 'cancelling' WHERE id = ?`, runId);
    const stopping = await t.req('POST', `/api/runs/${runId}/resume`);
    assert.equal(stopping.status, 409);
    assert.equal(stopping.body.error.code, 'run_cancelling');
    // Pause and then Resume would be the same way round, so Pause is refused too.
    const paused = await t.req('POST', `/api/runs/${runId}/pause`);
    assert.equal(paused.status, 409);
    assert.equal(paused.body.error.code, 'run_cancelling');
    t.ctx.db.run(`UPDATE runs SET status = 'running' WHERE id = ?`, runId);
    assert.equal((await t.req('POST', `/api/runs/${runId}/cancel`)).body.status, 'cancelled');
    assert.equal((await t.req('POST', `/api/runs/${runId}/retry`, {})).body.status, 'running');
    assert.equal((await t.req('GET', '/api/runs/nope')).status, 404);

    const started = await t.req('POST', `/api/projects/${p.id}/runs`, { kind: 'generate', scope: { chapterIds: ['c1'] } });
    assert.equal(started.status, 200);
    assert.deepEqual(fakes.calls.startRun.at(-1), { projectId: p.id, kind: 'generate', scope: { chapterIds: ['c1'] } });
    assert.equal((await t.req('POST', `/api/projects/${p.id}/runs`, { kind: 'bogus' })).status, 400);
  });
});

describe('settings and system', () => {
  it('merges settings patches and calls the shutdown hook after replying', async () => {
    const before = (await t.req('GET', '/api/settings')).body;
    const put = await t.req('PUT', '/api/settings', { evidenceMode: 'local', routes: { writer: { primary: { provider: 'codex', model: 'gpt-6-sol' } } } });
    assert.equal(put.status, 200);
    assert.equal(put.body.evidenceMode, 'local');
    assert.equal(put.body.routes.writer.primary.provider, 'codex');
    assert.deepEqual(put.body.routes.reviewer, before.routes.reviewer, 'other roles untouched');
    assert.deepEqual(put.body.concurrency, before.concurrency);
    assert.equal((await t.req('PUT', '/api/settings', { routes: { nobody: { primary: { provider: 'a', model: 'b' } } } })).status, 400);

    let called = false;
    const r = installFakes({ shutdown: () => { called = true; } });
    try {
      assert.deepEqual((await t.req('POST', '/api/shutdown')).body, { ok: true });
      await new Promise((resolve) => setTimeout(resolve, 150));
      assert.equal(called, true);
    } finally {
      r.restore();
      fakes = installFakes();
    }
  });
});

describe('review fixes (server)', () => {
  const eventTypes = (projectId: string, type: string) => t.ctx.events.since(0, projectId).filter((e) => e.type === type);
  const qrow = (id: string) => t.ctx.db.get<Record<string, any>>('SELECT * FROM questions WHERE id = ?', id)!;

  it('3. editing a question marks it author-edited and keeps the import marker; every question change is announced', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('q-edited'));
    const q = (await t.req('POST', `/api/projects/${p.id}/questions`, { statement: 'Grezzo', kind: 'exam', origin: 'authentic' })).body;
    assert.equal(qrow(q.id).edited_at, null);
    t.ctx.db.run(`UPDATE questions SET imported_at = '2026-01-01', status = 'verified', checks = ? WHERE id = ?`, JSON.stringify([{ method: 'lint', ok: true, detail: 'imported' }]), q.id);

    const meta = await t.req('PATCH', `/api/questions/${q.id}`, { rev: 1, difficulty: 'facile' });
    assert.equal(meta.status, 200);
    assert.equal(qrow(q.id).edited_at, null, 'changing the difficulty is not a text edit');

    const edit = await t.req('PATCH', `/api/questions/${q.id}`, { rev: 2, solution: 'Riparata a mano' });
    assert.equal(edit.status, 200);
    const row = qrow(q.id);
    assert.ok(row.edited_at);
    assert.equal(row.imported_at, '2026-01-01', 'the import marker survives an edit');
    assert.equal(row.status, 'draft');
    assert.deepEqual(json(row.checks, []), [], 'checks are cleared, the marker is not one of them');

    await t.req('DELETE', `/api/questions/${q.id}`);
    // create, two patches, delete
    assert.equal(eventTypes(p.id, 'question.updated').length, 4);
    assert.ok(eventTypes(p.id, 'question.updated').every((e) => Array.isArray(e.data.questionIds)));
  });

  it('6. issue status changes are announced', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('issue-events'));
    const id = newId();
    t.ctx.db.insert('review_issues', { id, project_id: p.id, node_id: 's1', source: 'review', severity: 'major', category: 'math', message: 'Errore', created_at: now() });
    await t.req('PATCH', `/api/issues/${id}`, { status: 'dismissed' });
    assert.deepEqual(eventTypes(p.id, 'issue.updated').map((e) => e.data), [{ issueIds: [id] }]);
  });

  it('6. figures and extras announce their changes', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('asset-events'));
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
    const up = multipart({}, [{ name: 'file', filename: 'c.svg', type: 'image/svg+xml', data: svg }]);
    await t.req('POST', `/api/projects/${p.id}/assets`, up.payload, up.headers);
    assert.equal(eventTypes(p.id, 'asset.updated').length, 1);
    const eid = newId();
    t.ctx.db.insert('enrichments', { id: eid, project_id: p.id, node_id: 's1', kind: 'ide', payload: { id: 'x', title: 'x', language: 'python', code: 'print(1)' }, status: 'draft', checks: [], created_at: now() });
    await t.req('PATCH', `/api/enrichments/${eid}`, { payload: { id: 'x', title: 'y', language: 'python', code: 'print(2)' } });
    await t.req('DELETE', `/api/enrichments/${eid}`);
    assert.equal(eventTypes(p.id, 'enrichment.updated').length, 2);
  });

  it('6b. an edited graph is checked again and set to verified or issue', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('graph-recheck'));
    const eid = newId();
    const good = { id: 'g', title: 'G', type: 'plotly', config: { data: [{ x: [0, 1, 2], y: [0, 1, 4] }], layout: { yaxis: { range: [0, 4] } } } };
    t.ctx.db.insert('enrichments', { id: eid, project_id: p.id, node_id: 's1', kind: 'graph', payload: good, status: 'issue', checks: [{ method: 'numeric', ok: false, detail: 'old' }], created_at: now() });
    const fixed = (await t.req('PATCH', `/api/enrichments/${eid}`, { payload: good })).body;
    assert.equal(fixed.status, 'verified');
    assert.equal(fixed.checks[0].ok, true);
    const broken = (await t.req('PATCH', `/api/enrichments/${eid}`, { payload: { ...good, config: { data: [], layout: {} } } })).body;
    assert.equal(broken.status, 'issue');
    assert.match(broken.checks[0].detail, /at least one curve/);
  });

  it('6c. an edited graph is linted, and "Accept anyway" keeps the accepted finding from failing it again', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('graph-lint'));
    const eid = newId();
    const trace = (name: string) => ({ type: 'scatter', mode: 'lines', name, x: [0, 1, 2], y: [0, 1, 2] });
    const twins = { id: 'g', title: 'G', type: 'plotly', config: { data: [trace('Charles'), trace('Gay-Lussac')], layout: {} } };
    t.ctx.db.insert('enrichments', { id: eid, project_id: p.id, node_id: 's1', kind: 'graph', payload: twins, status: 'verified', checks: [], created_at: now() });
    const linted = (await t.req('PATCH', `/api/enrichments/${eid}`, { payload: twins })).body;
    assert.equal(linted.status, 'issue');
    assert.deepEqual(linted.checks.map((c: { method: string; ok: boolean }) => [c.method, c.ok]), [['numeric', true], ['lint', false]]);
    assert.deepEqual(linted.lintAccepted, []);
    const accepted = (await t.req('PATCH', `/api/enrichments/${eid}`, { payload: twins, acceptLint: true })).body;
    assert.equal(accepted.status, 'verified');
    assert.deepEqual(accepted.lintAccepted, ['duplicate:Gay-Lussac']);
    assert.match(accepted.checks[1].detail, /accepted by the author/);
    // A later edit keeps the acceptance; a new finding on another trace still fails.
    const renamed = { ...twins, config: { ...twins.config, data: [trace('Charles'), trace('Gay-Lussac'), trace('Boyle')] } };
    const again = (await t.req('PATCH', `/api/enrichments/${eid}`, { payload: renamed })).body;
    assert.equal(again.status, 'issue');
    assert.match(again.checks[1].detail, /duplicate \("Boyle"\)/);
  });

  it('6d. an accepted graph finding is listed as accepted, and "Stop accepting" opens it again', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('graph-unaccept'));
    const eid = newId();
    const trace = (name: string) => ({ type: 'scatter', mode: 'lines', name, x: [0, 1, 2], y: [0, 1, 2] });
    // A duplicate trace blocks; the raw "_C" in the axis title is a warning.
    const twins = { id: 'g', title: 'G', type: 'plotly', config: { data: [trace('Charles'), trace('Gay-Lussac')], layout: { yaxis: { title: { text: 'Corrente i_C (A)' } } } } };
    t.ctx.db.insert('enrichments', { id: eid, project_id: p.id, node_id: 's1', kind: 'graph', payload: twins, status: 'issue', checks: [], created_at: now() });
    const accepted = (await t.req('PATCH', `/api/enrichments/${eid}`, { payload: twins, acceptLint: true })).body;
    const keys = accepted.lintAcceptedFindings.map((f: { key: string }) => f.key);
    assert.ok(keys.includes('duplicate:Gay-Lussac'));
    assert.ok(keys.some((k: string) => k.startsWith('raw-notation:')), 'the warning is listed as accepted too');
    assert.deepEqual(accepted.lintOpen, []);
    assert.doesNotMatch(accepted.checks[1].detail, /\(warning\)/, 'an accepted warning reads as accepted in the check results');
    // No payload: Stop accepting works on the graph as stored.
    const reopened = (await t.req('PATCH', `/api/enrichments/${eid}`, { stopAccepting: ['duplicate:Gay-Lussac'] })).body;
    assert.deepEqual(reopened.payload, accepted.payload);
    assert.equal(reopened.status, 'issue');
    assert.deepEqual(reopened.lintOpen.map((f: { key: string }) => f.key), ['duplicate:Gay-Lussac']);
    assert.ok(!reopened.lintAccepted.includes('duplicate:Gay-Lussac'));
    assert.ok(reopened.lintAcceptedFindings.some((f: { key: string }) => f.key.startsWith('raw-notation:')), 'the other acceptance stays');
    assert.equal((await t.req('PATCH', `/api/enrichments/${eid}`, {})).status, 400, 'a patch with neither a payload nor findings is refused');
  });

  it('6e. Stop accepting holds after a later save when the acceptance was stored under the raw trace name', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('graph-unaccept-raw'));
    const eid = newId();
    const trace = (name: string) => ({ type: 'scatter', mode: 'lines', name, x: [0, 1, 2], y: [0, 1, 2] });
    const twins = { id: 'g', title: 'G', type: 'plotly', config: { data: [trace('y = x'), trace('y = x^2')], layout: {} } };
    // Accepted before the formatter wrote "x²": the stored key keeps the raw name.
    t.ctx.db.insert('enrichments', { id: eid, project_id: p.id, node_id: 's1', kind: 'graph', payload: twins, status: 'verified', checks: [], lint_accepted: ['duplicate:y = x^2'], created_at: now() });
    const stopped = (await t.req('PATCH', `/api/enrichments/${eid}`, { payload: twins, stopAccepting: ['duplicate:y = x²'] })).body;
    const dup = (e: { lintOpen: { key: string }[] }) => e.lintOpen.map((f) => f.key).filter((k) => k.startsWith('duplicate:'));
    assert.deepEqual(dup(stopped), ['duplicate:y = x²']);
    const saved = (await t.req('PATCH', `/api/enrichments/${eid}`, { payload: stopped.payload })).body;
    assert.deepEqual(dup(saved), ['duplicate:y = x²'], 'a later save does not bring the acceptance back');
    assert.equal(saved.status, 'issue');
  });

  it('6f. a card that still shows the raw trace name stops the formatted acceptance too', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('graph-unaccept-stale'));
    const eid = newId();
    const trace = (name: string) => ({ type: 'scatter', mode: 'lines', name, x: [0, 1, 2], y: [0, 1, 2] });
    const twins = { id: 'g', title: 'G', type: 'plotly', config: { data: [trace('y = x'), trace('y = x^2')], layout: {} } };
    // Another tab's save stored both forms of the key.
    t.ctx.db.insert('enrichments', { id: eid, project_id: p.id, node_id: 's1', kind: 'graph', payload: twins, status: 'verified', checks: [], lint_accepted: ['duplicate:y = x^2', 'duplicate:y = x²'], created_at: now() });
    const stopped = (await t.req('PATCH', `/api/enrichments/${eid}`, { stopAccepting: ['duplicate:y = x^2'] })).body;
    assert.ok(stopped.lintOpen.some((f: { key: string }) => f.key.startsWith('duplicate:')), 'the duplicate is open again');
    assert.ok(!stopped.lintAccepted.some((k: string) => k.startsWith('duplicate:')));
  });

  it('6g. Stop accepting is refused for a lab example, which it would send back to draft', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('ide-unaccept'));
    const eid = newId();
    t.ctx.db.insert('enrichments', { id: eid, project_id: p.id, node_id: 's1', kind: 'ide', payload: { code: 'print(1)' }, status: 'verified', checks: [{ method: 'run', ok: true, detail: 'ok' }], created_at: now() });
    assert.equal((await t.req('PATCH', `/api/enrichments/${eid}`, { stopAccepting: [] })).status, 400);
    const row = t.ctx.db.get<{ status: string }>('SELECT status FROM enrichments WHERE id = ?', eid)!;
    assert.equal(row.status, 'verified');
  });

  it('6h. Accept anyway without a payload accepts the listed findings of the stored graph and keeps a newer graph', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('graph-accept-stale'));
    const eid = newId();
    const trace = (name: string, k = 1) => ({ type: 'scatter', mode: 'lines', name, x: [0, 1, 2], y: [0, k, 2 * k] });
    const seen = { id: 'g', title: 'G', type: 'plotly', config: { data: [trace('Charles'), trace('Gay-Lussac')], layout: {} } };
    t.ctx.db.insert('enrichments', { id: eid, project_id: p.id, node_id: 's1', kind: 'graph', payload: seen, status: 'issue', checks: [], created_at: now() });
    const card = (await t.req('GET', `/api/projects/${p.id}/enrichments`)).body[0];
    const listed = card.lintOpen.map((f: { key: string }) => f.key);
    assert.deepEqual(listed, ['duplicate:Gay-Lussac']);
    // Another tab saves a newer graph: a third trace, a copy of the first, has a finding the card never showed.
    const newer = (await t.req('PATCH', `/api/enrichments/${eid}`, { payload: { ...seen, title: 'G nuovo', config: { data: [trace('Charles'), trace('Gay-Lussac'), trace('Boyle')], layout: {} } } })).body;
    const keys = (e: { lintOpen: { key: string }[] }) => [...new Set(e.lintOpen.map((f) => f.key))].sort();
    assert.deepEqual(keys(newer), ['duplicate:Boyle', 'duplicate:Gay-Lussac']);
    const accepted = (await t.req('PATCH', `/api/enrichments/${eid}`, { acceptLint: listed })).body;
    assert.equal(accepted.payload.title, 'G nuovo', 'the newer graph is kept');
    assert.deepEqual(accepted.lintAccepted, ['duplicate:Gay-Lussac']);
    assert.deepEqual(keys(accepted), ['duplicate:Boyle'], 'a finding the card did not list stays open');
    // A listed key that is no longer a finding of the stored graph is not stored.
    const gone = (await t.req('PATCH', `/api/enrichments/${eid}`, { acceptLint: ['duplicate:Avogadro'] })).body;
    assert.ok(!gone.lintAccepted.includes('duplicate:Avogadro'));
  });

  it('6i. Accept anyway from a card that is up to date accepts what it listed', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('graph-accept-current'));
    const eid = newId();
    const trace = (name: string) => ({ type: 'scatter', mode: 'lines', name, x: [0, 1, 2], y: [0, 1, 2] });
    const twins = { id: 'g', title: 'G', type: 'plotly', config: { data: [trace('Charles'), trace('Gay-Lussac')], layout: { yaxis: { title: { text: 'Corrente i_C (A)' } } } } };
    t.ctx.db.insert('enrichments', { id: eid, project_id: p.id, node_id: 's1', kind: 'graph', payload: twins, status: 'issue', checks: [], created_at: now() });
    const card = (await t.req('GET', `/api/projects/${p.id}/enrichments`)).body[0];
    const res = await t.req('PATCH', `/api/enrichments/${eid}`, { acceptLint: card.lintOpen.map((f: { key: string }) => f.key) });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.lintOpen, []);
    assert.equal(res.body.status, 'verified');
    assert.deepEqual(res.body.payload, card.payload);
    // Keys need a graph, and an empty request is still refused.
    assert.equal((await t.req('PATCH', `/api/enrichments/${eid}`, { acceptLint: true })).status, 400, 'true without a payload has no graph to read from the request');
  });

  it('7. the generate route forwards scope.nodeIds', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('node-scope'));
    await t.req('POST', `/api/projects/${p.id}/runs`, { kind: 'generate', scope: { nodeIds: ['s3'] } });
    assert.deepEqual(fakes.calls.startRun.at(-1), { projectId: p.id, kind: 'generate', scope: { nodeIds: ['s3'] } });
  });

  it('8. changing a source role or inclusion recomputes exam frequency without a model call', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('priorities'));
    const res = (id: string) => t.ctx.db.insert('resources', { id, project_id: p.id, kind: 'pdf', role: 'exams', filename: `${id}.pdf`, sha256: id.padEnd(64, 'a'), size: 1, path: `x/${id}.pdf`, included: 1, status: 'ready', created_at: now() });
    res('rA'); res('rB');
    const pre = p.id.slice(0, 8);
    for (const k of ['t1', 't2']) t.ctx.db.insert('topics', { id: `${pre}-${k}`, project_id: p.id, name: k, aliases: [], description: '', prerequisites: [], sources: [], exam_sessions: 0, priority: 'normal' });
    const exam = (resource: string, group: string, topic: string) => t.ctx.db.insert('questions', {
      id: newId(), project_id: p.id, kind: 'exam', origin: 'authentic', resource_id: resource, exam_group: group, number: '1', statement: 'x', topic_ids: [`${pre}-${topic}`],
      status: 'draft', checks: [], rev: 1, created_at: now(), updated_at: now(),
    });
    exam('rA', 'S1', 't1'); exam('rA', 'S2', 't1'); exam('rB', 'S3', 't2');
    const topic = (k: string) => t.ctx.db.get<Record<string, any>>('SELECT * FROM topics WHERE id = ?', `${pre}-${k}`)!;

    assert.equal((await t.req('PATCH', '/api/resources/rB', { included: true })).status, 200);
    assert.equal(topic('t1').priority, 'normal', 'no change, no recompute');
    await t.req('PATCH', '/api/resources/rB', { included: false });
    assert.deepEqual([topic('t1').exam_sessions, topic('t1').priority, topic('t2').exam_sessions, topic('t2').priority], [2, 'high', 0, 'low']);
    await t.req('PATCH', '/api/resources/rA', { role: 'theory' });
    assert.equal(topic('t1').exam_sessions, 0, 'a theory source holds no exam sessions');
    await t.req('PATCH', '/api/resources/rA', { role: 'exams' });
    await t.req('PATCH', '/api/resources/rB', { included: true });
    assert.deepEqual([topic('t1').exam_sessions, topic('t1').priority, topic('t2').exam_sessions], [2, 'high', 1]);
  });

  it('15. the approval gate counts a blocker whose fix is only proposed as unresolved', async () => {
    const { projectId } = await projectWithOutline(t, 'proposed-blocker');
    const id = newId();
    t.ctx.db.insert('review_issues', { id, project_id: projectId, node_id: 's1', source: 'review', severity: 'blocker', category: 'math', message: 'Errore', status: 'proposed', resolution: 'Proposal p1', created_at: now() });
    const refused = await t.req('POST', `/api/projects/${projectId}/exports`, { approved: true });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.message, 'The final export waits for 1 finding without an answer.');
    await t.req('PATCH', `/api/issues/${id}`, { status: 'fixed' });
    assert.equal((await t.req('POST', `/api/projects/${projectId}/exports`, { approved: true })).status, 200);
  });
});
