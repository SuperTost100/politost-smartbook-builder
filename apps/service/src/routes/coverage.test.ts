// What the sources give the book: the files that need the author, the sections no source covers, and the outline saved while typing.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { SourceState, SourcesState } from '@smartbuilder/domain';
import { newId, now } from '../db/db.ts';
import type { Handler, TaskContext } from '../queue/queue.ts';
import { jobView } from '../repo/job.ts';
import { registerHandlers } from '../pipeline/index.ts';
import { pagesToRead } from '../pipeline/pageReading.ts';
import { startRun } from '../pipeline/runs.ts';
import { draftPrompt } from '../pipeline/prompts.ts';
import { readyProgram, saveHuman, saveProgramItems, sectionsWithoutSource, sourcesThatNeedAuthor } from '../repo/index.ts';
import { installFakes, projectBody, startApp, type TestApp } from './testkit.ts';

let t: TestApp;
let fakes: ReturnType<typeof installFakes>;
before(async () => { t = await startApp(); fakes = installFakes(); await t.ctx.queue.stop(); });
after(async () => { fakes.restore(); await t.close(); });

const book = async (slug: string) => (await t.req('POST', '/api/projects', projectBody(slug))).body.id as string;
/** A source that was read. Its links count as looked for, so the first view does not open the file. */
function source(projectId: string, over: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) {
  const id = newId();
  t.ctx.db.insert('resources', { id, project_id: projectId, kind: 'pdf', role: 'theory', filename: `${id}.pdf`, sha256: id, size: 1, path: 'x', status: 'ready', created_at: now(), meta: { linksScannedAt: now(), ...meta }, ...over });
  return id;
}
function page(resourceId: string, idx: number, quality: string, over: Record<string, unknown> = {}) {
  t.ctx.db.insert('pages', { id: newId(), resource_id: resourceId, idx, label: String(idx + 1), text: 'x', quality, ...over });
}
function link(projectId: string, resourceId: string, state: string, ticked = 1) {
  t.ctx.db.insert('resource_links', { id: newId(), project_id: projectId, resource_id: resourceId, page: 0, key: newId(), origin: 'text', state, ticked, created_at: now(), updated_at: now() });
}
function topic(projectId: string, id: string, resourceId: string | null) {
  t.ctx.db.insert('topics', { id, project_id: projectId, name: id, sources: resourceId ? [{ resourceId, pageFrom: 0, pageTo: 1 }] : [] });
}
const stateOf = async (projectId: string) => (await t.req('GET', `/api/projects/${projectId}/sources/state`)).body as SourcesState;

describe('sources that need the author', () => {
  it('counts pages and links per file, and lists only the files that wait for a decision', async () => {
    const p = await book('need-author');
    const clean = source(p);
    page(clean, 0, 'good'); page(clean, 1, 'empty', { transcript: 'letto' });
    link(p, clean, 'read'); link(p, clean, 'found', 0);
    const slides = source(p);
    page(slides, 0, 'good'); page(slides, 1, 'empty'); page(slides, 2, 'garbled'); page(slides, 3, 'empty', { vision_state: 'failed', vision_error: 'no answer' }); page(slides, 4, 'empty', { vision_state: 'queued' });
    const links = source(p);
    page(links, 0, 'good'); link(p, links, 'unreadable'); link(p, links, 'offered'); link(p, links, 'dead');
    const broken = source(p, { status: 'failed', error: 'x' });
    const split = source(p, { role: 'exams' }, { split: { role: 'exams', sessions: 0, questions: 0, warning: 'No exercises were found.' } });
    const out = source(p, { included: 0 });
    page(out, 0, 'empty');

    const state = await stateOf(p);
    const of = (id: string) => state.sources.find((s) => s.resourceId === id) as SourceState;
    assert.deepEqual([of(clean).pages, of(clean).read, of(clean).needsYou], [2, 2, false]);
    assert.deepEqual(of(clean).links, { total: 2, read: 1, reading: 0, toOpen: 0, choice: 0, failed: 0, notChosen: 1 });
    assert.deepEqual([of(slides).image, of(slides).garbled, of(slides).failed.map((f) => f.idx), of(slides).reading], [[1], [2], [3], 1]);
    assert.deepEqual([of(links).links.toOpen, of(links).links.choice, of(links).links.failed], [1, 1, 1]);
    assert.deepEqual(sourcesThatNeedAuthor(t.ctx, p).sort(), [slides, links, broken, split].sort());
    assert.equal(state.topics, null);
  });

  it('stops asking about pages the author leaves out, does not read them with the others, and takes them back', async () => {
    const p = await book('leave-out');
    const r = source(p);
    page(r, 0, 'good'); page(r, 1, 'empty'); page(r, 2, 'garbled');
    assert.equal((await t.req('POST', `/api/resources/${r}/pages/leave-out`, { pages: [1], out: true })).status, 200);
    assert.deepEqual([(await stateOf(p)).sources[0].leftOut, pagesToRead(t.ctx, r)], [[1], [2]]);
    await t.req('POST', `/api/resources/${r}/pages/leave-out`, { out: true });
    assert.deepEqual([sourcesThatNeedAuthor(t.ctx, p), pagesToRead(t.ctx, r)], [[], []]);
    await t.req('POST', `/api/resources/${r}/pages/leave-out`, { out: false });
    assert.deepEqual([sourcesThatNeedAuthor(t.ctx, p), pagesToRead(t.ctx, r)], [[r], [1, 2]]);
    assert.equal((await t.req('POST', `/api/resources/${r}/pages/leave-out`, { pages: [9], out: true })).status, 404);
  });
});

describe('sections without source material', () => {
  const outline = (extra: Record<string, unknown> = {}) => ({ chapters: [{ id: 'c1', slug: 'uno', title: 'Uno', sections: [
    { id: 's1', title: 'Coperta', topicIds: ['T-a'] }, { id: 's2', title: 'Scoperta', topicIds: ['T-b'], ...extra }, { id: 's3', title: 'Esame', role: 'exam-guide' }] }] });

  it('need a choice before the outline is approved, and an approved outline needs none', async () => {
    const p = await book('without-source');
    topic(p, 'T-a', source(p));
    topic(p, 'T-b', source(p, { included: 0 }));
    assert.equal(sectionsWithoutSource(t.ctx, p), null);
    const first = (await t.req('PUT', `/api/projects/${p}/outline`, { outline: outline(), baseRevId: null })).body;
    assert.equal(sectionsWithoutSource(t.ctx, p), 1, 'a topic of a source left out of the book covers nothing, and the exam guide needs nothing');
    const refused = await t.req('POST', `/api/projects/${p}/outline/approve`, { revId: first.id });
    assert.deepEqual([refused.status, refused.body.error.message], [400, 'One section has no source material.']);

    const second = (await t.req('PUT', `/api/projects/${p}/outline`, { outline: outline({ outside: true }), baseRevId: first.id })).body;
    assert.equal(sectionsWithoutSource(t.ctx, p), 0);
    assert.equal((await t.req('POST', `/api/projects/${p}/outline/approve`, { revId: second.id })).status, 200);

    // Approved before the rule existed: it stays approved and can be approved again.
    const third = (await t.req('PUT', `/api/projects/${p}/outline`, { outline: outline(), baseRevId: second.id })).body;
    assert.equal(sectionsWithoutSource(t.ctx, p), 1);
    t.ctx.db.update('outline_revisions', third.id, { approved_at: now() });
    assert.equal(sectionsWithoutSource(t.ctx, p), 0);
    assert.equal((await t.req('POST', `/api/projects/${p}/outline/approve`, { revId: third.id })).status, 200);
  });

  it('need no choice in a book that allows outside material everywhere', async () => {
    const p = await book('outside-everywhere');
    const rev = (await t.req('PUT', `/api/projects/${p}/outline`, { outline: outline(), baseRevId: null })).body;
    assert.equal(sectionsWithoutSource(t.ctx, p), 2);
    await t.req('PATCH', `/api/projects/${p}`, { options: { outsideMaterial: true } });
    assert.equal(sectionsWithoutSource(t.ctx, p), 0);
    assert.equal((await t.req('POST', `/api/projects/${p}/outline/approve`, { revId: rev.id })).status, 200);
  });

  it('hold back the automatic approval too, with the words of the manual one, and an approved outline stays approved', async () => {
    const handlers = new Map<string, Handler>();
    const register = t.ctx.queue.register;
    t.ctx.queue.register = (kind, handler) => { handlers.set(kind, handler); };
    registerHandlers(t.ctx);
    t.ctx.queue.register = register;
    /** Runs the automatic approval of `revId`, as the plan job does after it wrote the outline. */
    const approveAfterPlan = async (p: string, revId: string) => {
      const run = startRun(t.ctx, p, 'plan');
      const task = t.ctx.db.get<{ id: string }>(`SELECT id FROM tasks WHERE run_id = ? AND kind = 'outline.autoapprove'`, run.id)!;
      const result = await handlers.get('outline.autoapprove')!({ task: { id: task.id, projectId: p, runId: run.id }, deps: { outline: { revId } } } as unknown as TaskContext);
      t.ctx.db.run(`UPDATE tasks SET state = 'succeeded', finished_at = ?, result = CASE WHEN id = ? THEN ? END WHERE run_id = ?`, now(), task.id, JSON.stringify(result), run.id);
      t.ctx.db.run(`UPDATE runs SET status = 'completed', finished_at = ? WHERE id = ?`, now(), run.id);
      return run.id;
    };
    const summary = async (p: string) => (await t.req('GET', `/api/projects/${p}`)).body;
    const writing = (p: string) => t.ctx.db.all(`SELECT id FROM runs WHERE project_id = ? AND kind = 'generate'`, p).length;

    const p = await book('auto-approve');
    await t.req('PATCH', `/api/projects/${p}`, { options: { outlineGate: false } });
    topic(p, 'T-c', source(p));
    const o = outline();
    o.chapters[0].sections[0].topicIds = ['T-c'];
    const bare = (await t.req('PUT', `/api/projects/${p}/outline`, { outline: o, baseRevId: null })).body;
    const planned = await approveAfterPlan(p, bare.id);
    assert.deepEqual([(await summary(p)).outlineRevId, writing(p)], [null, 0], 'nothing is approved and nothing is written');
    assert.equal((await summary(p)).points.sectionsWithoutSource, 1);
    const refused = (await t.req('POST', `/api/projects/${p}/outline/approve`, { revId: bare.id })).body.error;
    const job = jobView(t.ctx, planned);
    assert.deepEqual(job.run.warnings.map((w) => w.message), [`${refused.message} ${refused.action}`]);
    assert.ok(job.done.items.some((i) => i.step === 'Waits for your approval') && !job.done.items.some((i) => i.step === 'Outline approved'));

    // Approved before the source was left out: the approval stands, and the writing starts.
    t.ctx.db.update('outline_revisions', bare.id, { approved_at: '2026-12-01T00:00:00.000Z' });
    await approveAfterPlan(p, bare.id);
    assert.deepEqual([(await summary(p)).outlineRevId, writing(p)], [bare.id, 1]);
    assert.equal(t.ctx.db.get<{ at: string }>('SELECT approved_at AS at FROM outline_revisions WHERE id = ?', bare.id)!.at, '2026-12-01T00:00:00.000Z');

    const q = await book('auto-approve-covered');
    await t.req('PATCH', `/api/projects/${q}`, { options: { outlineGate: false } });
    topic(q, 'T-d', source(q));
    const all = outline({ outside: true });
    all.chapters[0].sections[0].topicIds = ['T-d'];
    const ok = (await t.req('PUT', `/api/projects/${q}/outline`, { outline: all, baseRevId: null })).body;
    await approveAfterPlan(q, ok.id);
    assert.deepEqual([(await summary(q)).outlineRevId, writing(q)], [ok.id, 1]);

    // A new plan of a written book has none of its sections: the job leaves the approval to the author instead of dropping them.
    saveHuman(t.ctx, q, 's1', 'Testo.', null);
    const again = { chapters: all.chapters.map((c) => ({ ...c, id: 'n1', sections: c.sections.map((s) => ({ ...s, id: `n-${s.id}`, topicIds: ['T-d'] })) })) };
    const next = (await t.req('PUT', `/api/projects/${q}/outline`, { outline: again, baseRevId: ok.id })).body;
    const waits = await approveAfterPlan(q, next.id);
    assert.deepEqual([(await summary(q)).outlineRevId, writing(q)], [ok.id, 1], 'the written outline stays, and no second writing starts');
    assert.match(jobView(t.ctx, waits).run.warnings[0].message, /^This outline leaves out 1 section with text\./);
  });

  it('can be researched only when the outline allows outside material for them', async () => {
    const p = await book('research-one');
    const rev = (await t.req('PUT', `/api/projects/${p}/outline`, { outline: outline({ outside: true }), baseRevId: null })).body;
    t.ctx.db.update('outline_revisions', rev.id, { approved_at: now() });
    t.ctx.db.update('projects', p, { outline_rev_id: rev.id });
    for (const node of ['s1', 's2']) t.ctx.db.insert('content_revisions', { id: newId(), project_id: p, node_id: node, kind: 'section', markdown: 'Testo.', origin: 'ai', status: 'current', citations: {}, created_at: now() });
    assert.throws(() => startRun(t.ctx, p, 'research', { nodeIds: ['s1'] }), (e: { code?: string }) => e.code === 'outside_off');
    const run = startRun(t.ctx, p, 'research');
    const nodes = t.ctx.db.all<{ n: string }>(`SELECT json_extract(input, '$.nodeId') AS n FROM tasks WHERE run_id = ?`, run.id).map((r) => r.n);
    assert.deepEqual(nodes, ['s2']);
    t.ctx.queue.cancel(run.id);
  });
});

it('the writer is told about outside material only in the section that allows it, and the cached system prompt stays the same', () => {
  const base = { language: 'it', bookTitle: 'B', audience: '', notation: '', chapterTitle: 'C', chapterPlan: '', section: { id: 's1', title: 'S', objectives: [], depth: 'standard' as const, subsections: '' }, topics: '', earlier: '', knownFormulas: '', sectionIds: '', evidence: '', pages: '', summary: '', figures: null, outside: false };
  const plain = draftPrompt(base);
  const allowed = draftPrompt({ ...base, sectionOutside: true });
  assert.equal(allowed.system, plain.system);
  assert.doesNotMatch(plain.prompt, /allows outside material/);
  assert.match(allowed.prompt, /allows outside material for this section/);
});

describe('the outline saved while typing', () => {
  const o = (title: string, sections = ['s1', 's2']) => ({ chapters: [{ id: 'c1', slug: 'uno', title, sections: sections.map((id) => ({ id, title: id })) }] });
  it('keeps one version per sitting, still refuses a stale window, and keeps the version before a removal', async () => {
    const p = await book('typing');
    const put = (outline: unknown, baseRevId: string | null, typing = true) => t.req('PUT', `/api/projects/${p}/outline`, { outline, baseRevId, typing });
    const ids = async () => ((await t.req('GET', `/api/projects/${p}/outline`)).body.history as { id: string }[]).map((h) => h.id);
    const saved = (await put(o('U'), null, false)).body.id;
    const a = (await put(o('Un'), saved)).body.id;
    const b = (await put(o('Uno'), a)).body.id;
    assert.deepEqual(await ids(), [b, saved], 'the second typing save took the place of the first');
    assert.equal((await put(o('Altro'), a)).status, 409, 'a window that still shows the first one is told');
    const c = (await put(o('Uno', ['s1']), b)).body.id;
    assert.deepEqual(await ids(), [c, b, saved], 'the outline before a removal stays in the history');
  });
});

describe('the exam and the program of a new book', () => {
  it('saves the program without sending it, and Map topics reads it with the sources', async () => {
    const p = await book('program-later');
    const runs = fakes.calls.startRun.length;
    const saved = await t.req('PUT', `/api/projects/${p}/program`, { text: 'Limiti. Derivate.', read: false });
    assert.deepEqual([saved.status, saved.body.run, saved.body.program.status], [200, null, 'idle']);
    assert.equal(fakes.calls.startRun.length, runs);
    source(p);
    const run = startRun(t.ctx, p, 'prepare');
    assert.ok(t.ctx.db.get(`SELECT id FROM tasks WHERE run_id = ? AND kind = 'program.parse'`, run.id));
    assert.equal((await t.req('PUT', `/api/projects/${p}/program`, { text: 'Altro' })).body.error.code, 'program_running');
    t.ctx.queue.cancel(run.id);
  });

  it('does not send the saved program when the author splits one exam file with AI, only on Map topics', async () => {
    const p = await book('split-program');
    await t.req('PUT', `/api/projects/${p}/program`, { text: 'Limiti. Derivate.', read: false });
    const exams = source(p, { role: 'exams' });
    const reads = (runId: string) => t.ctx.db.all(`SELECT id FROM tasks WHERE run_id = ? AND kind = 'program.parse'`, runId).length;
    const split = startRun(t.ctx, p, 'prepare', { splitResourceId: exams });
    assert.equal(reads(split.id), 0);
    const map = startRun(t.ctx, p, 'prepare');
    assert.equal(reads(map.id), 1);
    t.ctx.queue.cancel(map.id);
  });

  it('gives the planner and the writer what the author said about the exam', async () => {
    const p = await book('exam-answer');
    saveProgramItems(t.ctx, p, { items: [{ key: 'limiti', title: 'Limiti', details: '', proofs: [] }], examFormat: { written: true, oral: false, proofs: 'some', summary: 'Due ore.' } });
    assert.equal(readyProgram(t.ctx, p)!.examFormat.summary, 'Due ore.');
    await t.req('PATCH', `/api/projects/${p}`, { options: { examKinds: ['quiz', 'oral'], examNotes: 'Si passa con 18.' } });
    const f = readyProgram(t.ctx, p)!.examFormat;
    assert.equal(f.oral, true);
    assert.match(f.summary, /^Due ore\. The author says the exam has multiple choice questions, an oral exam\. .*Si passa con 18\.$/);
  });
});
