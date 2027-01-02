// Adding files and reading their pages, through the API. Adding a file reads it on this computer and starts no run;
// pages go to the vision model only when the author asks, and the page rows say what happened to each reading.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createContext } from '../context.ts';
import { splitQuestions, storeResource } from '../extract/index.ts';
import { makePdf } from '../extract/testkit.ts';
import { setEvidenceDeps } from '../evidence/index.ts';
import { storeAuthenticQuestions } from '../pipeline/examSplit.ts';
import { extractFiles, filesIdle } from '../pipeline/files.ts';
import { pauseReading, readingDeps, readingIdle, readPages, resumeReading, stopReadingTimers } from '../pipeline/pageReading.ts';
import { TaskError } from '../queue/queue.ts';
import { deleteQuestion, updateQuestion } from '../repo/questions.ts';
import { installFakes, multipart, projectBody, startApp, type TestApp } from './testkit.ts';

const PROSE = ['Il corso presenta i concetti principali della materia', 'e mostra come applicarli a casi reali con esempi.'];
// Slide 2 has no text at all, as an image-only slide; slide 3 has text that a font broke.
const DECK = makePdf([PROSE, [], ['La conEgurazione del se%ore', 'dipende dalla crea4vita delle persone', 'e dalla qualiEca del lavoro.', ...PROSE]], [], [842, 595]);

let t: TestApp;
let fakes: ReturnType<typeof installFakes>;
const modelCalls: string[] = [];
const transcribed: number[] = [];
let failNext: Error | null = null;
/** While set, the vision model answers only once it resolves. */
let gate: Promise<void> | null = null;
const realTranscribe = readingDeps.transcribe;
/** The page renderer and the vision model the tests use. */
const vision = {
  renderPageImage: async () => Buffer.from('png'),
  runRole: (async () => { modelCalls.push('vision'); await gate; return { text: 'Trascrizione della slide.', data: undefined, route: { provider: 'fake', model: 'vision' }, fallback: false, usage: { inputTokens: 1, outputTokens: 1 } }; }) as never,
};

before(async () => {
  t = await startApp();
  // The real store and the real background reading, so the file is written and read; startRun stays fake.
  fakes = installFakes({ storeResource, extractFiles });
  setEvidenceDeps(vision);
  readingDeps.transcribe = async (ctx, rid, idx) => {
    if (failNext) { const e = failNext; failNext = null; throw e; }
    transcribed.push(idx);
    return realTranscribe(ctx, rid, idx);
  };
});
after(async () => {
  readingDeps.transcribe = realTranscribe;
  stopReadingTimers();
  setEvidenceDeps();
  fakes.restore();
  await t.close();
});

async function addDeck(slug: string) {
  const { body: p } = await t.req('POST', '/api/projects', projectBody(slug));
  const up = multipart({ role: 'theory' }, [{ name: 'file', filename: 'Lezione.pdf', type: 'application/pdf', data: DECK }]);
  const res = await t.req('POST', `/api/projects/${p.id}/resources`, up.payload, up.headers);
  assert.equal(res.status, 200);
  await filesIdle(p.id);
  return { projectId: p.id as string, rid: res.body[0].id as string };
}

describe('adding a file', () => {
  it('reads its text and page quality on this computer, and starts no run and no model call', async () => {
    const runs = fakes.calls.startRun.length;
    const { projectId, rid } = await addDeck('add-local');
    const r = (await t.req('GET', `/api/projects/${projectId}/resources`)).body[0];
    assert.equal(r.status, 'ready');
    assert.equal(r.pageCount, 3);
    assert.equal(r.slides, true, 'pages wider than tall are slides');
    const pages = (await t.req('GET', `/api/resources/${rid}/pages`)).body;
    assert.deepEqual(pages.map((p: { quality: string; transcribed: boolean; reading: unknown }) => [p.quality, p.transcribed, p.reading]), [
      ['good', false, null], ['empty', false, null], ['garbled', false, null],
    ]);
    assert.equal(fakes.calls.startRun.length, runs, 'no run starts when a file is added');
    assert.deepEqual(modelCalls, [], 'nothing goes to a model when a file is added');
  });
});

describe('reading pages with AI', () => {
  it('reads the garbled and empty pages only after the author asks, one at a time', async () => {
    const { projectId, rid } = await addDeck('read-pages');
    transcribed.length = 0;
    const started = await t.req('POST', `/api/resources/${rid}/pages/read`, {});
    assert.equal(started.status, 200);
    assert.deepEqual(started.body.map((p: { reading: { state: string } | null }) => p.reading?.state ?? null), [null, 'queued', 'queued']);
    await readingIdle(projectId);
    assert.deepEqual(transcribed, [1, 2]);
    const pages = (await t.req('GET', `/api/resources/${rid}/pages`)).body;
    assert.deepEqual(pages.map((p: { transcribed: boolean; reading: unknown }) => [p.transcribed, p.reading]), [[false, null], [true, null], [true, null]]);
    // Asked again with nothing left, it reads nothing.
    transcribed.length = 0;
    await t.req('POST', `/api/resources/${rid}/pages/read`, {});
    await readingIdle(projectId);
    assert.deepEqual(transcribed, []);
    // One page named by the author is read again, even with a transcription.
    await t.req('POST', `/api/resources/${rid}/pages/read`, { pages: [2] });
    await readingIdle(projectId);
    assert.deepEqual(transcribed, [2]);
  });

  it('keeps the reason of a failure, and a usage limit sets the time of the next try', async () => {
    const { projectId, rid } = await addDeck('read-quota');
    failNext = new TaskError('Claude Code (sonnet) has reached its usage limit.', 'quota', undefined, 3_600_000);
    await t.req('POST', `/api/resources/${rid}/pages/read`, { pages: [1] });
    await readingIdle(projectId);
    let page = (await t.req('GET', `/api/resources/${rid}/pages`)).body[1];
    assert.equal(page.reading.state, 'failed');
    assert.equal(page.reading.error, 'Claude Code (sonnet) has reached its usage limit.');
    const wait = Date.parse(page.reading.retryAt) - Date.now();
    assert.ok(wait > 3_500_000 && wait <= 3_600_000, `retry in about an hour, got ${wait} ms`);

    failNext = new Error('The model answered with nothing.');
    await t.req('POST', `/api/resources/${rid}/pages/read`, {});
    await readingIdle(projectId);
    page = (await t.req('GET', `/api/resources/${rid}/pages`)).body[1];
    assert.deepEqual(page.reading, { state: 'failed', error: 'The model answered with nothing.', retryAt: null });

    // "Read" without pages takes the failed page again.
    await t.req('POST', `/api/resources/${rid}/pages/read`, {});
    await readingIdle(projectId);
    page = (await t.req('GET', `/api/resources/${rid}/pages/1`)).body;
    assert.equal(page.reading, null);
    assert.equal(page.transcript, 'Trascrizione della slide.');
  });

  it('retries a failed page with good text when the author names no page', async () => {
    const { projectId, rid } = await addDeck('read-good-retry');
    failNext = new Error('The model answered with nothing.');
    await t.req('POST', `/api/resources/${rid}/pages/read`, { pages: [0] });
    await readingIdle(projectId);
    assert.equal((await t.req('GET', `/api/resources/${rid}/pages`)).body[0].reading.state, 'failed');
    transcribed.length = 0;
    await t.req('POST', `/api/resources/${rid}/pages/read`, {});
    await readingIdle(projectId);
    assert.deepEqual(transcribed, [0, 1, 2]);
    assert.equal((await t.req('GET', `/api/resources/${rid}/pages`)).body[0].reading, null);
  });

  it('does not try a page again once the author leaves it out, now or after a restart, and reads it when they ask', async () => {
    const { projectId, rid } = await addDeck('read-left-retry');
    const row = () => ({ ...t.ctx.db.get<{ vision_state: string | null; vision_retry_at: string | null }>('SELECT vision_state, vision_retry_at FROM pages WHERE resource_id = ? AND idx = 1', rid)! });
    const leave = async (pages: number[]) => assert.equal((await t.req('POST', `/api/resources/${rid}/pages/leave-out`, { pages, out: true })).status, 200);
    const read = async (pages: number[]) => { await t.req('POST', `/api/resources/${rid}/pages/read`, { pages }); await readingIdle(projectId); };
    const past = async () => { await new Promise((r) => setTimeout(r, 80)); await readingIdle(projectId); };
    const limit = () => new TaskError('Rate limit reached.', 'quota', undefined, 40);

    failNext = limit();
    await read([1]);
    transcribed.length = 0;
    await leave([1]);
    await past();
    assert.deepEqual([transcribed, row()], [[], { vision_state: 'failed', vision_retry_at: null }]);
    const restarted = createContext(t.ctx.config);
    try {
      resumeReading(restarted);
      await past();
    } finally {
      restarted.db.close();
    }
    assert.deepEqual(transcribed, []);

    // Asked by name it is in the book again: a usage limit makes it wait and be tried again, as any page.
    failNext = limit();
    await read([1]);
    await past();
    assert.deepEqual([transcribed, row()], [[1], { vision_state: null, vision_retry_at: null }]);
    assert.deepEqual(t.ctx.db.get<{ n: number }>(`SELECT json_array_length(meta, '$.leftOut') AS n FROM resources WHERE id = ?`, rid)!.n, 0);

    // Left out while the model reads it: the limit sets no next try.
    const original = readingDeps.transcribe;
    try {
      readingDeps.transcribe = async () => { await leave([1]); throw limit(); };
      await read([1]);
    } finally {
      readingDeps.transcribe = original;
    }
    assert.deepEqual(row(), { vision_state: 'failed', vision_retry_at: null });

    // Left out while it waits its turn, as a retry that has just fired does: it is not read.
    let open!: () => void;
    gate = new Promise((r) => { open = r; });
    transcribed.length = 0;
    const calls = modelCalls.length;
    await t.req('POST', `/api/resources/${rid}/pages/read`, { pages: [2, 1] });
    while (modelCalls.length === calls) await new Promise((r) => setTimeout(r, 5));
    await leave([1]);
    open();
    gate = null;
    await readingIdle(projectId);
    assert.deepEqual([transcribed, row().vision_state], [[2], null]);
  });

  it('refuses a file left out of the book and a page that does not exist', async () => {
    const { rid } = await addDeck('read-refused');
    assert.equal((await t.req('POST', `/api/resources/${rid}/pages/read`, { pages: [9] })).status, 404);
    await t.req('PATCH', `/api/resources/${rid}`, { included: false });
    const res = await t.req('POST', `/api/resources/${rid}/pages/read`, {});
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'excluded');
  });

  it('sends nothing to the model when the file is left out of the book while its page image renders', async () => {
    const { projectId, rid } = await addDeck('read-excluded-render');
    const calls = modelCalls.length;
    setEvidenceDeps({ ...vision, renderPageImage: async () => { t.ctx.db.run('UPDATE resources SET included = 0 WHERE id = ?', rid); return Buffer.from('png'); } });
    try {
      await t.req('POST', `/api/resources/${rid}/pages/read`, { pages: [2] });
      await readingIdle(projectId);
    } finally {
      setEvidenceDeps(vision);
    }
    assert.equal(modelCalls.length, calls);
    const page = t.ctx.db.get<{ vision_state: string | null; transcript: string | null }>('SELECT vision_state, transcript FROM pages WHERE resource_id = ? AND idx = 2', rid)!;
    assert.deepEqual({ ...page }, { vision_state: null, transcript: null }, 'the reading is cancelled, not failed');
  });

  it('stores nothing when the file is deleted while the model reads one of its pages, not even on a page that took its row id', async () => {
    const { projectId, rid } = await addDeck('read-deleted');
    let open!: () => void;
    gate = new Promise((r) => { open = r; });
    const calls = modelCalls.length;
    await t.req('POST', `/api/resources/${rid}/pages/read`, { pages: [2] });
    while (modelCalls.length === calls) await new Promise((r) => setTimeout(r, 5));
    const rowid = t.ctx.db.get<{ rowid: number }>('SELECT rowid FROM pages WHERE resource_id = ? AND idx = 2', rid)!.rowid;
    assert.equal((await t.req('DELETE', `/api/resources/${rid}`)).status, 200);
    // Another file read now can be given the row ids the deleted pages had.
    const other = await addDeck('read-deleted-other');
    open();
    gate = null;
    await readingIdle(projectId);
    const fts = t.ctx.db.get<{ transcript: string }>('SELECT transcript FROM pages_fts WHERE rowid = ?', rowid);
    const reused = t.ctx.db.get<{ resource_id: string }>('SELECT resource_id FROM pages WHERE rowid = ?', rowid);
    if (reused) {
      assert.equal(reused.resource_id, other.rid);
      assert.equal(fts?.transcript, '', 'the page that took the row id keeps its own empty transcript');
    } else assert.equal(fts, undefined, 'the deleted page has no search row');
  });

  it('turns the page the builder crashed on into a failure to retry', async () => {
    const { rid } = await addDeck('read-restart');
    t.ctx.db.run(`UPDATE pages SET vision_state = 'reading' WHERE resource_id = ? AND idx = 1`, rid);
    const restarted = createContext(t.ctx.config);
    try {
      resumeReading(restarted);
      const row = restarted.db.get<{ vision_state: string; vision_error: string }>('SELECT vision_state, vision_error FROM pages WHERE resource_id = ? AND idx = 1', rid)!;
      assert.equal(row.vision_state, 'failed');
      assert.match(row.vision_error, /stopped while reading/);
    } finally {
      restarted.db.close();
    }
  });

  it('goes on after a normal stop with the page it was reading and the ones that waited', async () => {
    const { projectId, rid } = await addDeck('read-stop');
    const original = readingDeps.transcribe;
    const states = (db = t.ctx.db) => db.all<{ s: string | null }>('SELECT vision_state AS s FROM pages WHERE resource_id = ? ORDER BY idx', rid).map((r) => r.s);
    const stopping = createContext(t.ctx.config);
    const restarted = createContext(t.ctx.config);
    const read: number[] = [];
    let kill!: (e: Error) => void;
    try {
      readingDeps.transcribe = () => new Promise((_, reject) => { kill = reject; });
      readPages(stopping, rid, [0, 1]);
      while (!kill) await new Promise((r) => setTimeout(r, 5));
      assert.deepEqual(states().slice(0, 2), ['reading', 'queued']);
      pauseReading(stopping);
      kill(new Error('killed'));
      await readingIdle(projectId);
      assert.deepEqual(states().slice(0, 2), ['queued', 'queued'], 'the page whose call was killed is not a failure');
      readingDeps.transcribe = async (_ctx, _rid, idx) => { read.push(idx); return undefined as never; };
      resumeReading(restarted);
      await readingIdle(projectId);
      assert.deepEqual([read, states().slice(0, 2)], [[0, 1], [null, null]]);
    } finally {
      readingDeps.transcribe = original;
      stopping.db.close();
      restarted.db.close();
    }
  });

  it('splits an exercise file again from its pages as the model read them, and leaves one the author worked on', async () => {
    const { projectId, rid } = await addDeck('read-exercises');
    const db = t.ctx.db;
    db.run(`UPDATE resources SET role = 'exercises' WHERE id = ?`, rid);
    db.run(`UPDATE pages SET text = 'Esercizio n. ' || (idx + 1) || char(10) || 'R1 = 2 k' || char(61527), transcript = NULL WHERE resource_id = ?`, rid);
    const stored = () => db.all<{ id: string; statement: string }>('SELECT id, statement FROM questions WHERE resource_id = ? ORDER BY rowid', rid);
    const split = () => storeAuthenticQuestions(t.ctx, projectId, rid, splitQuestions(t.ctx, rid).rows);
    const original = readingDeps.transcribe;
    const answer = (text: (idx: number) => string) => {
      readingDeps.transcribe = async (ctx, id, idx) => { ctx.db.run('UPDATE pages SET transcript = ?, transcript_at = ? WHERE resource_id = ? AND idx = ?', text(idx), new Date(Date.now() + 5).toISOString(), id, idx); return undefined as never; };
    };
    const read = async (pages: number[]) => { readPages(t.ctx, rid, pages); await readingIdle(projectId); };
    try {
      split();
      assert.match(stored()[0].statement, /\uf057/);
      const open = stored()[0].id;
      answer((idx) => `## Esercizio n. ${idx + 1}\n\n$R_1 = 2\\ \\text{k}\\Omega$`);
      await read([0, 1, 2]);
      assert.deepEqual(stored().map((q) => q.statement), [1, 2, 3].map((n) => `Esercizio n. ${n}\n$R_1 = 2\\ \\text{k}\\Omega$`));

      // An editor open on an exercise keeps it, and saving what was typed there says that the exercise changed.
      assert.equal(stored()[0].id, open);
      assert.throws(() => updateQuestion(t.ctx, open, 1, { statement: 'Mio testo.' }), /changed somewhere else/);
      // Reading a page once more still updates a file that was split again.
      answer((idx) => `## Esercizio n. ${idx + 1}\n\nRiletto.`);
      await read([0]);
      assert.match(stored()[0].statement, /Riletto/);
      answer((idx) => `## Esercizio n. ${idx + 1}\n\n$\\Omega$`);
      await read([0]);

      // Pages read before the file was split, by a builder that split the text layer: the next start puts that right.
      db.run(`UPDATE questions SET statement = 'R1 = 2 k' || char(61527) WHERE resource_id = ?`, rid);
      resumeReading(t.ctx);
      assert.match(stored()[0].statement, /Omega/);

      // An exercise found only on the page image is added, although the others did not change.
      db.run(`UPDATE pages SET text = '' WHERE resource_id = ? AND idx = 2`, rid);
      db.run(`DELETE FROM questions WHERE resource_id = ? AND number = '3'`, rid);
      resumeReading(t.ctx);
      assert.equal(stored().length, 3);
      db.run(`UPDATE pages SET text = 'Esercizio n. 3' WHERE resource_id = ? AND idx = 2`, rid);

      // A reading that loses a heading, or reads another number, does not lose the exercise.
      answer(() => 'Pagina illeggibile.');
      await read([1]);
      assert.equal(stored().length, 3);
      answer(() => '## Esercizio n. 7');
      await read([1]);
      assert.match(stored()[1].statement, /^Esercizio n\. 2/);

      // Whatever was done to one exercise keeps the file as it is.
      answer((idx) => `## Esercizio n. ${idx + 1}\n\nNuovo.`);
      const kept = async (what: string, touch: (id: string) => void) => {
        split();
        db.run(`UPDATE questions SET statement = 'Vecchio.' WHERE resource_id = ?`, rid);
        await new Promise((r) => setTimeout(r, 3)); // the author comes later than the split
        touch(stored()[0].id);
        const before = stored();
        await read([0, 1, 2]);
        assert.deepEqual(stored(), before, what);
      };
      const rev = (id: string) => db.get<{ rev: number }>('SELECT rev FROM questions WHERE id = ?', id)!.rev;
      await kept('edited', (id) => updateQuestion(t.ctx, id, rev(id), { statement: 'Mio testo.' }));
      await kept('difficulty saved', (id) => updateQuestion(t.ctx, id, rev(id), { difficulty: 'difficile' }));
      await kept('being checked', (id) => t.ctx.queue.createRun(projectId, 'review', [{ kind: 'question.verify', key: 'v', label: 'Check', input: { questionId: id } }]));
      await kept('deleted', (id) => deleteQuestion(t.ctx, id));
    } finally {
      readingDeps.transcribe = original;
    }
  });

  it('calls the pages of a portrait PDF pages, not slides', async () => {
    const { body: p } = await t.req('POST', '/api/projects', projectBody('portrait'));
    const up = multipart({ role: 'theory' }, [{ name: 'file', filename: 'Dispense.pdf', type: 'application/pdf', data: makePdf([PROSE]) }]);
    await t.req('POST', `/api/projects/${p.id}/resources`, up.payload, up.headers);
    await filesIdle(p.id);
    assert.equal((await t.req('GET', `/api/projects/${p.id}/resources`)).body[0].slides, false);
  });

  it('readPages answers with the page list even when every page is already read', () => {
    const rid = t.ctx.db.get<{ id: string }>(`SELECT id FROM resources ORDER BY created_at LIMIT 1`)!.id;
    assert.equal(readPages(t.ctx, rid, []).length, 3);
  });
});
