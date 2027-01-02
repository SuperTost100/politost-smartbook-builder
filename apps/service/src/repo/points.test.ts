// The name and progress of a job, and what is open in a book.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { newId, now } from '../db/db.ts';
import type { TaskSpec } from '../queue/queue.ts';
import { projectBody, startApp, type TestApp } from '../routes/testkit.ts';
import { UNDONE_BY_AUTHOR } from './changeTracking.ts';
import { getProjectSummary } from './projects.ts';

let t: TestApp;
before(async () => { t = await startApp(); });
after(async () => { await t.ctx.queue.stop(); await t.close(); });

const outline = { chapters: [
  { id: 'c1', slug: 'uno', title: 'Uno', sections: [{ id: 's1', title: 'Prima', outside: true }, { id: 's2', title: 'Seconda', outside: true }] },
  { id: 'c2', slug: 'due', title: 'Due', sections: [{ id: 's3', title: 'Terza', outside: true }] },
] };
async function book(slug: string) {
  const p = (await t.req('POST', '/api/projects', projectBody(slug))).body;
  const rev = (await t.req('PUT', `/api/projects/${p.id}/outline`, { outline, baseRevId: null })).body;
  await t.req('POST', `/api/projects/${p.id}/outline/approve`, { revId: rev.id });
  return p.id as string;
}
const finding = (pid: string, status = 'open', more: Record<string, unknown> = {}) => {
  const id = newId();
  t.ctx.db.insert('review_issues', { id, project_id: pid, node_id: 's1', source: 'review', severity: 'major', category: 'math', message: 'm', status, created_at: now(), ...more });
  return id;
};
const fix = (key: string, issueIds: string[], more: Partial<TaskSpec> = {}): TaskSpec => ({ kind: 'section.revise', key, label: 'Fix', input: { nodeId: 's2', issueIds }, ...more });
const set = (runId: string, key: string, state: string, more: Record<string, unknown> = {}) => {
  const id = t.ctx.db.get<{ id: string }>('SELECT id FROM tasks WHERE run_id = ? AND key = ?', runId, key)!.id;
  t.ctx.db.update('tasks', id, { state, ...more });
  return id;
};
const job = (runId: string) => { const { title, progress } = t.ctx.queue.runSummary(runId)!; return { title, progress }; };

test('a fix job counts findings, grows when a fix joins it, and says which could not be fixed', async () => {
  const pid = await book('fix-job');
  const [fixed, stuck, undone, checked, queued, later] = [finding(pid, 'fixed'), finding(pid), finding(pid), finding(pid, 'fixed'), finding(pid), finding(pid)];
  const run = t.ctx.queue.createRun(pid, 'regenerate', [
    fix('a', [fixed, stuck]), fix('b', [undone]), fix('c', [queued]),
    { kind: 'question.revise', key: 'q', label: 'Fix exercise E1.2', input: { questionId: 'q1', issueIds: [checked] } },
    { kind: 'question.verify', key: 'qv', label: 'Check exercise E1.2', input: { questionId: 'q1' }, deps: ['q'] },
  ]);
  for (const key of ['a', 'b', 'q']) set(run, key, 'succeeded');
  // The author opened this one again with Undo: the job did fix it.
  t.ctx.db.update('review_issues', stuck, { resolution: 'The AI fix did not resolve it: the sign is still wrong.' });
  t.ctx.db.update('review_issues', undone, { resolution: UNDONE_BY_AUTHOR });
  assert.deepEqual(job(run), { title: 'Fixing 5 findings', progress: { unit: 'finding', total: 5, done: 2, now: 1, queued: 1, failed: 1 } });

  t.ctx.queue.addTasks(run, pid, [fix('d', [later])]);
  assert.equal(job(run).title, 'Fixing 6 findings');

  // The check undid the fix of the exercise and opened its finding again.
  set(run, 'qv', 'succeeded', { result: { ok: false, restored: true, reopened: 1 } });
  t.ctx.db.update('review_issues', checked, { status: 'open', resolution: 'The AI fix was undone because the check after it failed: the result differs.' });
  assert.deepEqual(job(run).progress, { unit: 'finding', total: 6, done: 2, now: 0, queued: 2, failed: 2 });

  // Stop gives the findings in the queue back: they were not tried, so they did not fail.
  t.ctx.queue.cancel(run);
  assert.deepEqual(job(run).progress, { unit: 'finding', total: 6, done: 2, now: 0, queued: 0, failed: 2 });
});

test('a fix of one finding names its place', async () => {
  const pid = await book('one-fix');
  assert.equal(job(t.ctx.queue.createRun(pid, 'regenerate', [fix('a', [finding(pid)])])).title, 'Fixing 1 finding in 1.2');
  assert.equal(job(t.ctx.queue.createRun(pid, 'regenerate', [fix('a', [finding(pid)], { input: { nodeId: 'c2', issueIds: [finding(pid)] } })])).title, 'Fixing 1 finding in the introduction of chapter 2');
  const exercise = { kind: 'question.revise', key: 'q', label: 'Fix exercise E3.2', input: { questionId: 'q1', issueIds: [finding(pid)] } };
  assert.equal(job(t.ctx.queue.createRun(pid, 'regenerate', [exercise])).title, 'Fixing 1 finding in exercise E3.2');
  assert.equal(job(t.ctx.queue.createRun(pid, 'regenerate', [fix('a', [finding(pid)], { input: { nodeId: 'removed', issueIds: [finding(pid)] } })])).title, 'Fixing 1 finding');
});

test('every other kind of job has a name and counts what the author cares about', async () => {
  const pid = await book('job-names');
  const task = (kind: string, input: Record<string, unknown> = {}, key = kind): TaskSpec => ({ kind, key, label: kind, input });
  const title = (kind: Parameters<typeof t.ctx.queue.createRun>[1], specs: TaskSpec[], snapshot = {}) => job(t.ctx.queue.createRun(pid, kind, specs, snapshot)).title;
  const chapters = [task('chapter.review', { chapterId: 'c1' }, 'r1'), task('chapter.review', { chapterId: 'c2' }, 'r2')];
  assert.equal(title('prepare', [task('topics.map')]), 'Map topics');
  assert.equal(title('plan', [task('outline.plan')]), 'Planning the outline');
  assert.equal(title('program', [task('program.parse')]), 'Reading the course program');
  assert.equal(title('align', [task('program.check')]), 'Checking against the course program');
  assert.equal(title('align', [task('program.apply')]), 'Matching the book to the course program');
  assert.equal(title('review', chapters, { reviewScope: { mode: 'changed' } }), 'Checking what changed');
  assert.equal(title('review', chapters.slice(1), { reviewScope: { mode: 'changed' } }), 'Checking what changed in chapter 2');
  assert.equal(title('review', chapters, { reviewScope: { mode: 'full' } }), 'Checking the whole book');
  assert.equal(title('review', chapters, { reviewScope: { mode: 'recheck' } }), 'Checking the findings again');
  assert.equal(title('review', [task('question.verify')], { reviewScope: { exercises: 1 } }), 'Checking 1 question');
  assert.equal(title('review', [task('question.import'), task('question.verify')], { reviewScope: { exercises: 1 } }), 'Reading 1 question with AI');
  assert.equal(title('figures', [task('section.figures', { nodeId: 's3' })]), 'Adding figures to 2.1');
  assert.equal(title('figures', [task('section.figures', { nodeId: 's1' }, 'a'), task('section.figures', { nodeId: 's3' }, 'b')]), 'Adding figures to 2 sections');
  assert.equal(title('research', [task('section.research', { nodeId: 's1' })]), 'Looking for outside material for 1.1');
  assert.equal(title('figure', [task('figure.draw', { nodeId: 's1' })]), 'Drawing a figure');
  assert.equal(title('figure', [task('figure.redraw', { nodeId: 's1' })]), 'Redrawing a figure');
  assert.equal(title('regenerate', [task('section.revise', { nodeId: 's1', instruction: 'più breve', selection: 'testo' })]), 'Rewriting a passage in 1.1');
  assert.equal(title('regenerate', [task('section.revise', { nodeId: 's1', instruction: '', selection: '' })]), 'Rewriting 1.1');
  assert.equal(title('generate', [task('section.draft', { nodeId: 's3' })], { nodeIds: ['s3'] }), 'Writing 2.1');

  const book1 = t.ctx.queue.createRun(pid, 'generate', [
    ...['s1', 's2', 's3'].map((id) => task('section.draft', { nodeId: id }, id)), task('chapter.intro', { chapterId: 'c1' }, 'i1'), task('chapter.intro', { chapterId: 'c2' }, 'i2'),
  ]);
  set(book1, 's1', 'succeeded'); set(book1, 's2', 'running'); set(book1, 'i1', 'succeeded');
  assert.deepEqual(job(book1), { title: 'Writing the book', progress: { unit: 'section', total: 3, done: 1, now: 1, queued: 1, failed: 0 } });
});

test('the points of a book: the approval it waits for, the findings nobody holds, and the last change of the text', async () => {
  const pid = await book('points');
  assert.deepEqual(getProjectSummary(t.ctx, pid).points, {
    gate: null, outlineChanged: false, toAnswer: 0, beingFixed: 0, proposed: 0, groups: [], rewrites: 0, rewriteNodeId: null, sources: 0, sectionsWithoutSource: getProjectSummary(t.ctx, pid).points!.sectionsWithoutSource, garbledQuestions: 0,
    textChanged: null, lastExport: null, lastFinalExport: null, changedSinceExport: 0,
  });

  const rev = (node: string, origin: string, at: string, more: Record<string, unknown> = {}) =>
    t.ctx.db.insert('content_revisions', { id: newId(), project_id: pid, node_id: node, kind: 'section', markdown: 'x', origin, status: 'current', created_at: at, ...more });
  rev('s1', 'ai', '2026-12-01T10:00:00.000Z');
  rev('s2', 'human', '2026-12-02T10:00:00.000Z');
  rev('s2', 'ai', '2026-12-02T11:00:00.000Z', { status: 'proposal' });
  let points = getProjectSummary(t.ctx, pid).points!;
  assert.deepEqual([points.textChanged, points.rewrites], [{ at: '2026-12-02T10:00:00.000Z', by: 'author' }, 1], 'a rewrite that waits is not in the text yet');
  t.ctx.db.run(`UPDATE content_revisions SET status = 'current', applied_at = '2026-12-02T12:00:00.000Z' WHERE project_id = ? AND status = 'proposal'`, pid);
  assert.deepEqual(getProjectSummary(t.ctx, pid).points!.textChanged, { at: '2026-12-02T12:00:00.000Z', by: 'ai' }, 'an accepted rewrite changed the text when it was accepted');
  const q = (await t.req('POST', `/api/projects/${pid}/questions`, { kind: 'exercise', statement: 'Quanto vale?', solution: '2', difficulty: 'facile', topicIds: [], chapterId: 'c1' })).body;
  t.ctx.db.run(`UPDATE question_revisions SET created_at = '2026-12-03T10:00:00.000Z', origin = 'format' WHERE question_id = ?`, q.id);
  assert.deepEqual(getProjectSummary(t.ctx, pid).points!.textChanged, { at: '2026-12-03T10:00:00.000Z', by: 'builder' });

  const held = finding(pid);
  finding(pid); finding(pid, 'dismissed');
  t.ctx.queue.createRun(pid, 'regenerate', [fix('a', [held])]);
  points = getProjectSummary(t.ctx, pid).points!;
  assert.deepEqual([points.toAnswer, points.beingFixed], [1, 1]);

  const run = t.ctx.queue.createRun(pid, 'generate', [
    { kind: 'chapter.review', key: 'review:c2', label: 'r', input: { chapterId: 'c2' } },
    { kind: 'section.draft', key: 'login', label: 'w', input: { nodeId: 's3' } },
    { kind: 'gate', key: 'gate:first-chapter', label: 'g', input: { reason: 'ready' }, deps: ['review:c2'] },
  ]);
  set(run, 'login', 'waiting_for_user', { wait_reason: 'Sign in to Claude.' });
  const other = getProjectSummary(t.ctx, pid).points!.gate!;
  assert.deepEqual([other.kind, other.reason, other.chapterNumber, other.connect], ['other', 'Sign in to Claude.', null, undefined]);
  // A missing or signed-out program is said with what to do, which the banner links to Connections.
  set(run, 'login', 'waiting_for_user', { error: JSON.stringify({ message: 'Codex CLI is not installed.', action: 'Install the CLI or pick another model in Connections, then press Continue.', kind: 'auth' }) });
  assert.equal(getProjectSummary(t.ctx, pid).points!.gate!.connect, 'Install the CLI or pick another model in Connections, then press Continue.');
  const gateId = set(run, 'gate:first-chapter', 'waiting_for_user', { wait_reason: '"Due" is ready.', started_at: '2026-12-30T22:40:00.000Z' });
  assert.deepEqual(getProjectSummary(t.ctx, pid).points!.gate, {
    kind: 'chapter', runId: run, taskId: gateId, chapterId: 'c2', chapterNumber: 2, reason: '"Due" is ready.', since: '2026-12-30T22:40:00.000Z',
    job: { kind: 'generate', title: 'Writing the book', fixesIssues: false, reviewScope: null },
  }, 'an approval comes before a sign-in');
  t.ctx.queue.cancel(run);
  assert.equal(getProjectSummary(t.ctx, pid).points!.gate, null);

  const exported = (id: string, approved: number, at: string) => t.ctx.db.insert('exports', { id, project_id: pid, filename: 'f', path: 'f', sha256: 'x', size: 1, approved, report: '{}', created_at: at });
  exported('e1', 1, '2026-12-04T10:00:00.000Z'); exported('e2', 0, '2026-12-05T10:00:00.000Z');
  points = getProjectSummary(t.ctx, pid).points!;
  assert.deepEqual([points.lastExport, points.lastFinalExport], [{ id: 'e2', createdAt: '2026-12-05T10:00:00.000Z', approved: false }, '2026-12-04T10:00:00.000Z']);
});

test('a source counts once among the sources to settle, whatever is wrong with it, and only while the book uses it', async () => {
  const pid = await book('points-sources');
  const source = (id: string, more: Record<string, unknown> = {}) => t.ctx.db.insert('resources', { id, project_id: pid, kind: 'pdf', role: 'theory', filename: id, sha256: id, path: id, status: 'ready', created_at: now(), ...more });
  const page = (rid: string, idx: number, quality: string, more: Record<string, unknown> = {}) => t.ctx.db.insert('pages', { id: newId(), resource_id: rid, idx, label: String(idx), text: '', quality, ...more });
  const link = (rid: string, state: string, more: Record<string, unknown> = {}) => t.ctx.db.insert('resource_links', { id: newId(), project_id: pid, resource_id: rid, page: 0, key: newId(), origin: 'text', ticked: 1, state, created_at: now(), updated_at: now(), ...more });
  const count = () => getProjectSummary(t.ctx, pid).points!.sources;
  source('p-ok'); page('p-ok', 0, 'good'); page('p-ok', 1, 'garbled', { transcript: 'letta' }); page('p-ok', 2, 'empty', { vision_state: 'queued' }); link('p-ok', 'read'); link('p-ok', 'dead', { ticked: 0 }); link('p-ok', 'offered', { ticked: 0 });
  source('p-out', { status: 'failed', included: 0 });
  assert.equal(count(), 0);
  source('p-failed', { status: 'failed' });
  source('p-pages'); page('p-pages', 0, 'empty'); page('p-pages', 1, 'garbled'); link('p-pages', 'offered');
  source('p-link'); link('p-link', 'dead', { details: { archive: { url: 'https://web.archive.org/x', capturedAt: '2023-01-01' } } });
  assert.equal(count(), 3);

  // The rule Sources lists files by: a link not opened yet and a split that looks wrong count, pages left out do not.
  source('p-unopened'); link('p-unopened', 'found');
  source('p-split', { role: 'exams', meta: { split: { role: 'exams', warning: 'no_questions' } } });
  source('p-left', { meta: { leftOut: [0] } }); page('p-left', 0, 'empty', { vision_state: 'failed' });
  assert.equal(count(), 5);
  const listed = (await t.req('GET', `/api/projects/${pid}/sources/state`)).body.sources.filter((s: { needsYou: boolean }) => s.needsYou);
  assert.equal(listed.length, 5);
});

test('a rewrite counts only while its section or chapter is in the outline, and the one that answers a finding comes first', async () => {
  const pid = await book('points-rewrites');
  const rewrite = (node: string) => {
    const id = newId();
    t.ctx.db.insert('content_revisions', { id, project_id: pid, node_id: node, kind: 'section', markdown: 'x', origin: 'ai', status: 'proposal', created_at: now() });
    return id;
  };
  const points = () => { const { rewrites, rewriteNodeId, proposed, toAnswer } = getProjectSummary(t.ctx, pid).points!; return { rewrites, rewriteNodeId, proposed, toAnswer }; };
  rewrite('removed');
  assert.deepEqual(points(), { rewrites: 0, rewriteNodeId: null, proposed: 0, toAnswer: 0 });
  rewrite('c2');
  assert.deepEqual(points(), { rewrites: 1, rewriteNodeId: 'c2', proposed: 0, toAnswer: 0 });
  finding(pid, 'proposed', { node_id: 's3', resolution: `Proposal ${rewrite('s3')}` });
  assert.deepEqual(points(), { rewrites: 2, rewriteNodeId: 's3', proposed: 1, toAnswer: 0 });
});

test('a finding whose section left the approved outline counts nowhere until the section is back', async () => {
  const pid = await book('points-left-out');
  const approve = async (chapters: unknown[], confirmed: string[] = []) => {
    const base = (await t.req('GET', `/api/projects/${pid}/outline`)).body.current.id;
    const rev = (await t.req('PUT', `/api/projects/${pid}/outline`, { outline: { chapters }, baseRevId: base })).body;
    assert.equal(getProjectSummary(t.ctx, pid).points!.outlineChanged, true, 'the new outline is not approved yet');
    const before = await counts();
    assert.equal((await t.req('POST', `/api/projects/${pid}/outline/approve`, { revId: rev.id, confirmed })).status, 200);
    assert.equal(getProjectSummary(t.ctx, pid).points!.outlineChanged, false);
    return before;
  };
  const counts = async () => {
    const s = getProjectSummary(t.ctx, pid);
    const review = (await t.req('GET', `/api/projects/${pid}/findings`)).body;
    const total = async (tab: string) => (await t.req('GET', `/api/projects/${pid}/findings/list?tab=${tab}`)).body.total;
    return {
      answer: [s.points!.toAnswer, review.counts.answer, await total('answer'), review.groups.reduce((n: number, g: { count: number }) => n + g.count, 0)], proposed: [s.points!.proposed, review.answers.proposed],
      unanswered: [s.counts.openIssues, (await t.req('GET', `/api/projects/${pid}/export-overview`)).body.findings.unanswered], all: [review.counts.all, await total('all'), (await t.req('GET', `/api/projects/${pid}/issues`)).body.length],
    };
  };
  const ask = async (chapterId: string) => (await t.req('POST', `/api/projects/${pid}/questions`, { kind: 'exercise', statement: 'Quanto vale?', solution: '2', difficulty: 'facile', topicIds: [], chapterId })).body.id as string;
  finding(pid, 'open', { node_id: 's2' });
  finding(pid, 'proposed', { node_id: 's2' });
  finding(pid, 'dismissed', { node_id: 's2' });
  finding(pid, 'open', { node_id: null });
  finding(pid, 'open', { node_id: null, question_id: await ask('c2') });
  finding(pid, 'open', { node_id: 'c1', question_id: await ask('c1') });
  const stored = () => t.ctx.db.all('SELECT * FROM review_issues WHERE project_id = ? ORDER BY rowid', pid);
  const [rows, whole] = [stored(), await counts()];
  assert.deepEqual(whole, { answer: [4, 4, 4, 4], proposed: [1, 1], unanswered: [5, 5], all: [6, 6, 6] });

  const [c1, c2] = outline.chapters;
  assert.deepEqual(await approve([{ ...c1, sections: [c1.sections[0]] }], ['c2']), whole, 'the approved outline still has them');
  // What stays: the finding about the whole book, the one about the question of chapter 1, and the answered one.
  assert.deepEqual(await counts(), { answer: [2, 2, 2, 2], proposed: [0, 0], unanswered: [2, 2], all: [3, 3, 3] });
  await approve([c1, c2]);
  assert.deepEqual(await counts(), whole);
  assert.deepEqual(stored(), rows, 'nothing stored was changed');
});

test('the last change names the job that made it, and the wait names the job that waits, not the newest one', async () => {
  const pid = await book('points-jobs');
  const waiting = t.ctx.queue.createRun(pid, 'regenerate', [{ kind: 'section.revise', key: 'r', label: 'r', input: { nodeId: 's1', instruction: 'più breve' } }]);
  const taskId = set(waiting, 'r', 'waiting_for_user', { wait_reason: 'Sign in to Claude.' });
  const newest = t.ctx.queue.createRun(pid, 'review', [{ kind: 'chapter.review', key: 'c', label: 'c', input: { chapterId: 'c1' } }]);
  t.ctx.db.insert('content_revisions', { id: newId(), project_id: pid, node_id: 's1', kind: 'section', markdown: 'x', origin: 'ai', task_id: taskId, status: 'current', created_at: '2026-12-01T10:00:00.000Z' });
  const p = getProjectSummary(t.ctx, pid);
  assert.equal(p.activeRun!.id, newest);
  assert.deepEqual([p.points!.gate!.runId, p.points!.gate!.job], [waiting, { kind: 'regenerate', title: 'Rewriting 1.1', fixesIssues: false, reviewScope: null }]);
  assert.deepEqual(p.points!.textChanged, { at: '2026-12-01T10:00:00.000Z', by: 'ai', runId: waiting });
});
