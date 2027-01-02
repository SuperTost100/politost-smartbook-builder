import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import type { AppContext } from '../context.ts';
import { newId, now } from '../db/db.ts';
import { makeCtx, seedProject, seedResource } from '../llm/testkit.ts';
import { startApp } from '../routes/testkit.ts';
import { registerHandlers } from '../pipeline/index.ts';
import { jobPieces, jobView, outcomeText } from './index.ts';
import { saysFailed } from '../queue/job.ts';

const P = 'p1';
const REV = '7331e901-b781-428f-a0d1-a55df3d63e65';
let kit: ReturnType<typeof makeCtx>;
let ctx: AppContext;
beforeEach(() => {
  kit = makeCtx();
  ctx = kit.ctx;
  seedProject(ctx);
  const sections = (...ids: string[]) => ids.map((id) => ({ id, title: `Sezione ${id}`, objectives: [], topicIds: [], depth: 'standard', subsections: [] }));
  ctx.db.insert('outline_revisions', { id: newId(), project_id: P, origin: 'human', note: '', created_at: now(), outline: { exclusions: [], notation: '', chapters: [
    { id: 'c1', slug: 'c1', title: 'Limiti', objectives: [], prerequisites: [], sections: sections('s1', 's2', 's3', 's4', 's5') },
    { id: 'c2', slug: 'c2', title: 'Derivate', objectives: [], prerequisites: [], sections: sections('s6') },
  ] } });
  ctx.db.insert('content_revisions', { id: newId(), project_id: P, node_id: 's1', kind: 'section', markdown: 'Testo.', origin: 'human', status: 'current', citations: {}, created_at: now() });
  ctx.db.insert('questions', { id: 'q1', project_id: P, kind: 'exercise', origin: 'generated', statement: 'Calcola.', hint: '', solution: '1', difficulty: 'medio', topic_ids: [], status: 'draft', checks: [], rev: 1, chapter_id: 'c1', created_at: now(), updated_at: now() });
});
afterEach(() => kit.cleanup());

const run = (kind: string, status = 'running', snapshot = {}) => { const id = newId(); ctx.db.insert('runs', { id, project_id: P, kind, status, snapshot, created_at: now() }); return id; };
let n = 0;
const task = (runId: string, kind: string, state: string, input: Record<string, unknown> = {}, o: Record<string, unknown> = {}) => {
  const id = `t${++n}`;
  const ended = ['succeeded', 'failed', 'skipped', 'cancelled'].includes(state);
  ctx.db.insert('tasks', { id, run_id: runId, project_id: P, kind, label: kind, key: id, input, state, created_at: now(), started_at: state === 'queued' ? null : now(), finished_at: ended ? now() : null, ...o });
  return id;
};
const finding = (id: string, status = 'open', resolution = '', o: Record<string, unknown> = {}) => {
  ctx.db.insert('review_issues', { id, project_id: P, node_id: 's1', source: 'review', severity: 'major', category: 'missing-hypothesis', quote: '', message: '', suggestion: '', status, resolution, created_at: now(), ...o });
  return id;
};
const fix = (runId: string, nodeId: string, state: string, issueIds: string[], o: Record<string, unknown> = {}) => task(runId, 'section.revise', state, { nodeId, issueIds }, o);
const names = (pieces: { place: { number: string | null } | null; title: string; findings: { id: string }[] }[]) => pieces.map((p) => [p.place?.number ?? p.title, ...p.findings.map((f) => f.id)].join(' '));

test('a fix job counts findings in every state, and its lists add up to the counts', () => {
  const r = run('regenerate');
  finding('done1', 'fixed', `Fixed by AI in revision ${REV}`); finding('done2', 'proposed', `Proposal ${REV}`); finding('no', 'open', 'The AI fix was not applied: the model suggested no change');
  finding('now1'); finding('now2'); finding('next1'); finding('q-done', 'fixed', 'Rewritten by gpt-6-luna', { question_id: 'q1' }); finding('plot'); finding('elsewhere');
  fix(r, 's1', 'succeeded', ['done1', 'done2', 'no', 'gone']);
  fix(r, 's2', 'running', ['now1', 'now2']);
  const later = fix(r, 's3', 'queued', ['next1']);
  // The check after the fix of an exercise can still undo it.
  task(r, 'question.revise', 'succeeded', { questionId: 'q1', issueIds: ['q-done'] });
  task(r, 'question.verify', 'running', { questionId: 'q1' });
  // A plot is corrected in a task of its own, which names one finding.
  fix(r, 's4', 'succeeded', ['plot']);
  task(r, 'figure.plot', 'queued', { nodeId: 's4', issueId: 'plot' });
  run('review', 'completed');

  const v = jobView(ctx, r);
  assert.equal(v.title, 'Fixing 9 findings');
  assert.deepEqual(v.progress, { unit: 'finding', total: 9, done: 3, now: 3, queued: 2, failed: 1 });
  assert.deepEqual(names(v.now), ['1.2 now1 now2', 'E1.1 q-done']);
  assert.deepEqual(v.now.map((p) => p.step), ['Rewriting the passage', 'Solving the exercise again']);
  assert.deepEqual([names(v.next.items), v.next.total, v.next.findings], [['1.3 next1', '1.4 plot'], 2, 2]);
  assert.deepEqual(v.next.items.map((p) => p.step), ['Rewrite the passage', 'Correct the plot']);
  // A later check deleted the row of `gone`: the problem is no longer there.
  assert.deepEqual([names(v.done.items), v.done.total, v.done.findings], [['1.1 done1 done2 gone'], 1, 3]);
  assert.deepEqual(v.failed.map((p) => [p.place?.number, p.findings, p.reason, p.retryTaskIds, p.step]), [['1.1', [{ id: 'no', label: 'Missing hypothesis', status: 'open' }], 'The AI fix was not applied: the AI suggested no change', [], 'Rewriting the passage']]);
  assert.deepEqual([v.held, v.toAnswer + v.held, v.earlier, v.from, v.steps.done, v.steps.total], [4, 6, 1, 'review', 3, 7]);

  assert.deepEqual(jobPieces(ctx, r, 'next', 1, 25), { total: 2, items: [v.next.items[1]] });
  // Once the new text is written, the check of it is what runs.
  ctx.db.run(`UPDATE tasks SET state = 'running', started_at = ? WHERE id = ?`, now(), later);
  ctx.db.insert('usage', { project_id: P, run_id: r, task_id: later, provider: 'codex', model: 'm', role: 'editor', ms: 1, ok: 1, created_at: now() });
  assert.deepEqual(jobView(ctx, r).now.map((p) => p.step), ['Rewriting the passage', 'Checking the fix', 'Solving the exercise again']);
});

test('a finding the author opened again after a good fix is not a failure, and one that a check undid is', () => {
  const r = run('regenerate', 'completed');
  finding('undo', 'open', 'The AI fix was undone, and the text is back as it was before it.'); finding('reopened', 'open', `Fixed by AI in revision ${REV}`); finding('cleared');
  finding('check', 'open', 'The AI fix was undone because the check after it failed: the result differs', { question_id: 'q1' });
  fix(r, 's1', 'succeeded', ['undo', 'reopened', 'cleared']);
  task(r, 'question.revise', 'succeeded', { questionId: 'q1', issueIds: ['check'] });
  task(r, 'question.verify', 'succeeded', { questionId: 'q1' });
  const v = jobView(ctx, r);
  assert.deepEqual(names(v.done.items), ['1.1 undo reopened cleared']);
  assert.deepEqual(v.failed.map((p) => [p.findings[0]!.id, p.reason]), [['check', 'The AI fix was undone because the check after it failed: the result differs']]);
  assert.deepEqual(v.progress, { unit: 'finding', total: 4, done: 3, now: 0, queued: 0, failed: 1 });
});

test('a fix that ended in an error can run again, and its error comes before the reason of an earlier job', () => {
  const r = run('regenerate', 'failed');
  finding('a', 'open', 'The AI fix was not applied: old reason'); finding('b'); finding('behind'); finding('q-fixed', 'fixed', 'Rewritten by m', { question_id: 'q1' });
  const failed = fix(r, 's1', 'failed', ['a'], { error: { message: 'Timed out after 600 s.', action: 'Try again.' } });
  fix(r, 's2', 'succeeded', ['b'], { result: { stale: true } });
  fix(r, 's1', 'cancelled', ['behind'], { error: { message: 'Not run: an earlier task failed.', blocked: true }, started_at: null });
  task(r, 'question.revise', 'succeeded', { questionId: 'q1', issueIds: ['q-fixed'] });
  const check = task(r, 'question.verify', 'failed', { questionId: 'q1' }, { error: { message: 'Timed out.' } });
  const v = jobView(ctx, r);
  assert.deepEqual(v.failed.map((p) => [p.findings.map((f) => f.id), p.reason, p.action, p.retryTaskIds]), [
    [['a'], 'Timed out after 600 s.', 'Try again.', [failed]],
    [['b'], 'The text changed while the AI worked on it, so the fix was not used.', null, []],
    [[], 'The exercise was corrected, but the check after it did not run: Timed out.', null, [check]],
  ]);
  assert.deepEqual(v.progress, { unit: 'finding', total: 4, done: 1, now: 0, queued: 0, failed: 2 }, 'the finding behind the failure was never tried');
});

test('a stopped job lists what it did, and what it never tried is in no list', () => {
  const r = run('regenerate', 'cancelled');
  finding('a', 'fixed', `Fixed by AI in revision ${REV}`); finding('b'); finding('c');
  fix(r, 's1', 'succeeded', ['a']);
  fix(r, 's2', 'cancelled', ['b'], { error: { message: 'Cancelled' } });
  fix(r, 's3', 'cancelled', ['c'], { started_at: null });
  const v = jobView(ctx, r);
  assert.deepEqual(v.progress, { unit: 'finding', total: 3, done: 1, now: 0, queued: 0, failed: 0 });
  assert.deepEqual([v.now, v.failed, v.next.total, names(v.done.items), v.held], [[], [], 0, ['1.1 a'], 0]);

  ctx.db.run(`UPDATE review_issues SET status = 'accepted' WHERE id = 'c'`);
  assert.deepEqual(jobView(ctx, r).done.items.map((p) => [p.place?.number, p.step]).sort(), [['1.1', 'Passage rewritten'], ['1.3', 'Settled outside this job']]);

  const g = run('generate', 'cancelled');
  task(g, 'section.evidence', 'succeeded', { nodeId: 's1' });
  task(g, 'section.draft', 'succeeded', { nodeId: 's1' });
  task(g, 'section.evidence', 'succeeded', { nodeId: 's2' });
  task(g, 'section.draft', 'cancelled', { nodeId: 's2' });
  const w = jobView(ctx, g);
  assert.deepEqual([w.progress, names(w.done.items), w.steps], [{ unit: 'section', total: 2, done: 1, now: 0, queued: 0, failed: 0 }, ['1.1'], { done: 3, total: 4, byState: { succeeded: 3, cancelled: 1 } }]);
});

test('writing the book: pieces by section and chapter, a gate that waits for the author, a limit that lifts by itself', () => {
  const r = run('generate', 'waiting');
  task(r, 'section.evidence', 'succeeded', { nodeId: 's1' });
  task(r, 'section.draft', 'succeeded', { nodeId: 's1' });
  task(r, 'chapter.intro', 'succeeded', { chapterId: 'c1' });
  const draft = task(r, 'section.draft', 'failed', { nodeId: 's2' }, { error: { message: 'Timed out.', action: 'Try again.' } });
  const gate = task(r, 'gate', 'waiting_for_user', {}, { label: 'Your review of the first chapter', wait_reason: '"Limiti" is ready for your review.', error: { message: 'x', action: 'Read it in the Manuscript tab, then press Continue.' } });
  task(r, 'section.evidence', 'succeeded', { nodeId: 's3' });
  task(r, 'section.draft', 'retry_wait', { nodeId: 's3' }, { wait_reason: 'usage limit reached', error: { message: 'usage limit reached' } });
  task(r, 'chapter.intro', 'queued', { chapterId: 'c2' });
  task(r, 'chapter.review', 'queued', { chapterId: 'c2' });
  const v = jobView(ctx, r);
  assert.deepEqual(v.progress, { unit: 'section', total: 3, done: 1, now: 0, queued: 1, failed: 1 });
  assert.deepEqual(v.waiting.map((p) => [p.title, p.place, p.reason, p.action, p.waitingTaskId, p.step]), [['Your review of the first chapter', null, '"Limiti" is ready for your review.', 'Read it in Write, then press Continue.', gate, 'Waiting for you']]);
  assert.deepEqual(v.failed.map((p) => [p.place?.number, p.step, p.reason, p.action, p.retryTaskIds]), [['1.2', 'Writing the section', 'Timed out.', 'Try again.', [draft]]]);
  assert.deepEqual(v.next.items.map((p) => [p.place?.number ?? p.title, p.step, p.reason]), [['1.3', 'Waiting for a usage limit to lift', 'usage limit reached'], ['Chapter 2: Derivate', 'Write the introduction', null]]);
  // The introduction alone is a place in the text, the work on a whole chapter is not.
  assert.deepEqual(v.done.items.map((p) => [p.place?.kind, p.place?.number]).sort(), [['intro', '1'], ['section', '1.1']]);
  assert.deepEqual([v.from, v.pace.left], ['write', null]);
});

test('checks count chapters or questions, and reading the sources counts files', () => {
  const r = run('review', 'running', { reviewScope: { mode: 'changed' } });
  task(r, 'chapter.review', 'running', { chapterId: 'c1' });
  task(r, 'chapter.review', 'queued', { chapterId: 'c2' });
  const v = jobView(ctx, r);
  assert.deepEqual([v.progress, v.from, v.now[0]!.title, v.now[0]!.step], [{ unit: 'chapter', total: 2, done: 0, now: 1, queued: 1, failed: 0 }, 'review', 'Chapter 1: Limiti', 'Checking the chapter']);

  const q = run('review', 'completed');
  task(q, 'question.import', 'succeeded', { questionId: 'q1' });
  task(q, 'question.verify', 'succeeded', { questionId: 'q1' });
  assert.deepEqual([jobView(ctx, q).progress, names(jobView(ctx, q).done.items)], [{ unit: 'question', total: 1, done: 1, now: 0, queued: 0, failed: 0 }, ['E1.1']]);

  const p = run('prepare');
  seedResource(ctx, { id: 'r1', filename: 'Dispense.pdf' });
  seedResource(ctx, { id: 'r2', filename: 'Esami.pdf' });
  task(p, 'resource.extract', 'succeeded', { resourceId: 'r1' });
  task(p, 'resource.index', 'running', { resourceId: 'r1' });
  task(p, 'resource.extract', 'succeeded', { resourceId: 'r2' });
  task(p, 'topics.map', 'queued');
  const s = jobView(ctx, p);
  assert.deepEqual([s.progress, s.now[0]!.title, s.now[0]!.step, s.next.items[0]!.title, s.from], [{ unit: 'file', total: 2, done: 1, now: 1, queued: 0, failed: 0 }, 'Dispense.pdf', 'Finding the topics of the file', 'Map topics and exam frequency', 'sources']);

  // Once every file is read, the bar is not full while the topics are not mapped. The last step waits for the author.
  ctx.db.run(`UPDATE tasks SET state = 'succeeded', finished_at = ? WHERE run_id = ? AND kind = 'resource.index'`, now(), p);
  ctx.db.run(`UPDATE tasks SET state = 'waiting_for_user', wait_reason = 'Codex CLI is not installed.' WHERE run_id = ? AND kind = 'topics.map'`, p);
  const read = jobView(ctx, p);
  assert.deepEqual([read.progress, read.steps.done, read.steps.total], [{ unit: 'step', total: 4, done: 3, now: 0, queued: 1, failed: 0 }, 3, 4]);
  assert.deepEqual([read.done.total, read.done.kinds], [2, { file: 2 }]);
});

test('the pace counts the minutes in which something was in work, not a pause or a wait for the author', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 31, 10, minute)).toISOString();
  const r = run('generate');
  const span = (state: string, from: number, to: number | null, nodeId: string, kind = 'section.draft') => task(r, kind, state, { nodeId }, { started_at: at(from), finished_at: to === null ? null : at(to) });
  span('succeeded', 0, 4, 's1');
  span('succeeded', 2, 6, 's2');
  // Paused from 6 to 30, while the approval of the author was awaited too.
  task(r, 'gate', 'succeeded', {}, { started_at: at(6), finished_at: at(30) });
  span('succeeded', 30, 33, 's3');
  span('running', 32, null, 's4');
  task(r, 'section.draft', 'queued', { nodeId: 's5' });
  const now = Date.parse(at(36));
  assert.deepEqual(jobView(ctx, r, now).pace, { worked: 12, left: 8 });
  ctx.db.run(`UPDATE runs SET status = 'paused' WHERE id = ?`, r);
  assert.deepEqual(jobView(ctx, r, now).pace, { worked: 12, left: null });
  ctx.db.run(`UPDATE runs SET status = 'running' WHERE id = ?`, r);
  ctx.db.run(`UPDATE tasks SET state = 'failed' WHERE run_id = ? AND json_extract(input, '$.nodeId') = 's3'`, r);
  assert.equal(jobView(ctx, r, now).pace.left, null, 'two done are too few to judge by');
});

test('every kind of task has words of its own', () => {
  const kinds: string[] = [];
  const register = ctx.queue.register.bind(ctx.queue);
  ctx.queue.register = (kind, handler) => { kinds.push(kind); register(kind, handler); };
  registerHandlers(ctx);
  assert.ok(kinds.length > 20);
  for (const kind of kinds) for (const state of ['running', 'queued', 'succeeded']) {
    const r = run('generate');
    task(r, kind, state, { nodeId: 's1' });
    const v = jobView(ctx, r);
    assert.notEqual([...v.now, ...v.next.items, ...v.done.items][0]!.step, kind, `${kind} ${state}`);
  }
});

test('outcomeText says how a finding ended, with no ids and no model names', () => {
  const failed: [string, string][] = [
    ['The AI fix was undone because the check after it failed: x', 'The AI fix was undone because the check after it failed: x'],
    ['The AI fix was not applied: the model suggested no change', 'The AI fix was not applied: the AI suggested no change'],
    ['The AI fix did not resolve it: x', 'The AI fix did not resolve it: x'],
    ['The AI fix found the text already right on this point and changed nothing for it: x', 'The AI fix found the text already right on this point and changed nothing for it: x'],
    ['The AI fix changed nothing', 'The AI fix changed nothing'],
    ['The AI fix changed nothing for this problem.', 'The AI fix changed nothing for this problem.'],
    ['The AI fix does not change the data of a statement that was not generated: correct it by hand, or accept the issue.', 'The AI fix does not change the data of a statement that was not generated: correct it by hand, or accept the finding.'],
    ['The AI said the text already fixes this, but the check disagreed: x', 'The AI said the text already fixes this, but the check disagreed: x'],
    ['The section changed while the fix and the check ran, so the check of the old text was not applied. Review it again against the new text.', 'The section changed while the fix and the check ran, so the check of the old text was not applied. Review it again against the new text.'],
    ['The section changed while the plot was being corrected, so the result was not used. Fix the issue again to correct the plot for the new text.', 'The section changed while the plot was being corrected, so the result was not used. Fix the finding again to correct the plot for the new text.'],
    ['The formatter could not fix this, so it stays open for you to edit by hand: x', 'The formatter could not fix this, so it stays open for you to edit by hand: x'],
    ['The graph was not redrawn. x Delete the graph in Extras, or fix it there.', 'The graph was not redrawn. x Delete the graph in Extras, or fix it there.'],
    ['The graph was redrawn but failed its check again: x', 'The graph was redrawn but failed its check again: x'],
    ['The redrawn graph was not applied: x', 'The redrawn graph was not applied: x'],
    ['2 graphs of this section fail their check and this issue does not identify one of them by its title', '2 graphs of this section fail their check and this finding does not identify one of them by its title'],
    ['No figure answered this issue: the figures pass added figures for the other issues only.', 'No figure answered this finding: the AI added figures for the other findings only.'],
    ['No figure was added: the figures pass proposed none', 'No figure was added: the AI proposed none'],
    ['An earlier attempt of this task stored its result, and which issue each figure answers was not kept.', 'The AI added figures, but which finding each one answers was not recorded.'],
    ['No corrected plot matched the text. Change the figure or remove it in the Manuscript.', 'No corrected plot matched the text. Change the figure or remove it in Write.'],
  ];
  for (const [resolution, text] of failed) {
    assert.ok(saysFailed(resolution), resolution);
    assert.equal(outcomeText({ status: 'open', resolution }), text);
  }
  const fixed: [string, string][] = [
    [`Fixed by AI in revision ${REV}`, 'Fixed by the AI.'], [`Fixed by accepting proposal ${REV}`, 'Fixed by the AI, and you approved the change.'], ['Rewritten by gpt-6-luna', 'Fixed by the AI.'],
    ['The printed solution was rewritten by gpt-5.6-sol.', 'The printed solution was rewritten by the AI.'],
    ['The printed solution was corrected by gpt-5.6-sol: I was -2 A and the numeric check gives 1.33 A.', 'The printed solution was corrected by the AI: I was -2 A and the numeric check gives 1.33 A.'],
    [`Fixed by the formatter in revision ${REV}`, 'Fixed by the formatter, which changes only the layout.'], ['Fixed by the formatter.', 'Fixed by the formatter, which changes only the layout.'],
    [`Figure added by the figures pass in revision ${REV}`, 'The AI added a figure.'], [`Plot corrected in revision ${REV}`, 'The AI corrected the plot.'],
    ['Already resolved in the current text: x', 'The current text already fixes it: x'], ['Validate no longer finds this, so it was closed.', 'A later check no longer finds it, so it was closed.'],
  ];
  for (const [resolution, text] of fixed) {
    assert.ok(!saysFailed(resolution));
    assert.equal(outcomeText({ status: 'fixed', resolution }), text);
    assert.equal(outcomeText({ status: 'open', resolution }), 'It was fixed, and then opened again.');
  }
  const kept = ['The text already has it right, so nothing was changed.', 'The graph was redrawn and passes its check.', 'The plot matches the text now.', 'Rewritten by hand with values computed in numbl: x', 'Fixed by hand edit after the AI fix was reverted.'];
  for (const resolution of kept) assert.equal(outcomeText({ status: 'fixed', resolution }), resolution);
  const undone = 'The AI fix was undone, and the text is back as it was before it.';
  assert.ok(!saysFailed(undone));
  assert.equal(outcomeText({ status: 'open', resolution: undone }), undone);
  assert.deepEqual([outcomeText({ status: 'open', resolution: '' }), outcomeText({ status: 'fixed', resolution: '' }), outcomeText({ status: 'fixed', resolution: failed[0]![0] })], ['', 'Fixed.', 'You marked it as fixed.']);
  assert.equal(outcomeText({ status: 'proposed', resolution: `Proposal ${REV}` }), 'The fix waits for your approval in Write.');
  assert.equal(outcomeText({ status: 'accepted', resolution: 'The AI fix was not applied: x' }), 'You accepted it as it is. The AI fix was not applied: x');
  assert.equal(outcomeText({ status: 'accepted', resolution: 'Official solution kept.' }), 'Official solution kept.');
  assert.equal(outcomeText({ status: 'dismissed', resolution: 'Second opinion: not a real problem. x' }), 'A second opinion found that this is not a real problem. x');
  assert.equal(outcomeText({ status: 'dismissed', resolution: '' }), 'You dismissed it.');
});

test('the routes answer with the page of a job and with more of one part', async () => {
  const t = await startApp();
  try {
    seedProject(t.ctx);
    t.ctx.db.insert('runs', { id: 'r', project_id: P, kind: 'plan', status: 'running', snapshot: {}, created_at: now() });
    t.ctx.db.insert('tasks', { id: 'a', run_id: 'r', project_id: P, kind: 'outline.plan', label: 'x', key: 'a', state: 'queued', created_at: now() });
    const job = await t.req('GET', '/api/runs/r/job');
    assert.deepEqual([job.status, job.body.next.items[0].title, job.body.from], [200, 'Plan the outline', 'outline']);
    assert.deepEqual((await t.req('GET', '/api/runs/r/pieces?part=next&offset=0&limit=5')).body, { total: 1, items: job.body.next.items });
    assert.deepEqual(await Promise.all(['part=all', 'part=next&limit=101', 'part=next&offset=-1', ''].map(async (q) => (await t.req('GET', `/api/runs/r/pieces?${q}`)).status)), [400, 400, 400, 400]);
    assert.equal((await t.req('GET', '/api/runs/none/job')).status, 404);
  } finally {
    await t.close();
  }
});
