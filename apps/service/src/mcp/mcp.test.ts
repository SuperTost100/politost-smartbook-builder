import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { paths } from '../config.ts';
import { createContext } from '../context.ts';
import { newId, now } from '../db/db.ts';
import { createQuestion, currentHead, getIssue, getQuestion, insertIssue, saveHuman, updateQuestion } from '../repo/index.ts';
import { installFakes, projectWithOutline, startApp, type Calls, type TestApp } from '../routes/testkit.ts';
import { buildServer, lanToken } from '../server.ts';
import { applyEdits } from './edits.ts';

let t: TestApp;
let calls: Calls;
let restore: () => void;
let projectId: string;
let key: string;

before(async () => {
  t = await startApp();
  ({ calls, restore } = installFakes());
  ({ projectId } = await projectWithOutline(t));
  key = readFileSync(paths.mcpKey(t.ctx.config), 'utf8');
});
after(async () => { restore(); await t.close(); });

async function rpc(method: string, params: unknown, headers: Record<string, string> = { authorization: `Bearer ${key}` }) {
  const r = await t.req('POST', '/mcp', { jsonrpc: '2.0', id: 1, method, params }, { accept: 'application/json, text/event-stream', ...headers });
  const sse = /^data: (.+)$/m.exec(r.raw);
  return { status: r.status, body: sse ? JSON.parse(sse[1]!) : r.body };
}

/** The parts of a tool's answer, the JSON one read. `error` is the text of a refusal. */
async function tool(name: string, args: Record<string, unknown>): Promise<{ data: any; parts: string[]; error: string | null }> {
  const { body } = await rpc('tools/call', { name, arguments: args });
  const parts = (body.result?.content ?? []).map((c: { text: string }) => c.text) as string[];
  if (body.error || body.result.isError) return { data: null, parts, error: body.error?.message ?? parts.join(' ') };
  let data: unknown = parts[0];
  try { data = JSON.parse(parts[0]!); } catch { /* plain text */ }
  return { data, parts, error: null };
}

const TEXT = 'Il limite è unico.\n\n$$\\frac{1}{x} \\to 0$$\n\nUna funzione continua è limitata.';
const write = (markdown = TEXT) => saveHuman(t.ctx, projectId, 's1', markdown, currentHead(t.ctx, projectId, 's1')?.id ?? null);
const text = () => currentHead(t.ctx, projectId, 's1')!.markdown;
const changes = async () => (await tool('list_ai_changes', { bookId: projectId })).data.changes as any[];

test('the endpoint opens with its key only, and the key opens nothing else', async () => {
  assert.equal((await rpc('tools/list', {}, {})).status, 401);
  assert.equal((await rpc('tools/list', {}, { authorization: 'Bearer wrong' })).status, 401);
  const list = await rpc('tools/list', {});
  assert.equal(list.status, 200);
  const names = list.body.result.tools.map((x: { name: string }) => x.name);
  assert.ok(names.includes('edit_section'));
  assert.ok(!names.some((n: string) => /delete|final|publish|settings|accept|dismiss/.test(n)), names.join());
});

test('with --lan the key does not open the app, and the access cookie does not open the endpoint', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'smartbuilder-mcp-'));
  const ctx = createContext({ ...t.ctx.config, dataDir: dir, lan: true });
  const app = await buildServer(ctx);
  try {
    const mcpKey = readFileSync(paths.mcpKey(ctx.config), 'utf8');
    const post = (headers: Record<string, string>) => app.inject({ method: 'POST', url: '/mcp', headers: { accept: 'application/json, text/event-stream', ...headers }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_books', arguments: {} } } });
    assert.equal((await app.inject({ url: '/api/projects', headers: { authorization: `Bearer ${mcpKey}` } })).statusCode, 401);
    assert.equal((await post({ cookie: `smartbuilder_token=${lanToken(ctx)}` })).statusCode, 401);
    const ok = await post({ authorization: `Bearer ${mcpKey}` });
    assert.equal(ok.statusCode, 200);
    assert.ok(!/isError/.test(ok.body), ok.body);
  } finally { await app.close(); ctx.db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('a section comes with its source as it is, and search finds the passage', async () => {
  const rev = write();
  const r = await tool('read_section', { bookId: projectId, nodeId: 's1' });
  assert.equal(r.data.revId, rev.id);
  assert.equal(r.parts[1], TEXT);
  const hits = (await tool('search_book', { bookId: projectId, text: 'FUNZIONE continua' })).data;
  assert.equal(hits.total, 1);
  assert.equal(hits.hits[0].nodeId, 's1');
});

test('a figure inside a box is listed with its id', async () => {
  write(`${TEXT}\n\n:::example{title="Una rampa"}\nEcco il grafico.\n\n:::image{src="assets/rampa.svg" alt="Una rampa"}\n:::\n:::`);
  t.ctx.db.insert('assets', { id: 'rampa', project_id: projectId, node_id: 's1', filename: 'rampa.svg', mime: 'image/svg+xml', path: 'x.svg', origin: 'plot', spec: null, caption: '', alt: 'Una rampa', checks: [], created_at: now() });
  assert.deepEqual((await tool('read_section', { bookId: projectId, nodeId: 's1' })).data.figures.map((f: { figureId: string }) => f.figureId), ['rampa']);
});

test('an edit applies at once under the name of the agent, closes its finding, and comes off with Undo', async () => {
  const rev = write();
  const issue = insertIssue(t.ctx, { projectId, nodeId: 's1', revId: rev.id, source: 'review', severity: 'major', category: 'correctness', quote: 'Una funzione continua è limitata.', message: 'Manca il compatto.', suggestion: '' });
  const r = await tool('edit_section', { bookId: projectId, nodeId: 's1', revId: rev.id, model: 'Claude Opus 5.6', findingIds: [issue.id], edits: [{ oldText: 'Una funzione continua è', newText: 'Una funzione continua su un compatto è' }] });
  assert.equal(r.error, null);
  const head = currentHead(t.ctx, projectId, 's1')!;
  assert.equal(head.id, r.data.revId);
  assert.equal(head.markdown, TEXT.replace('continua è', 'continua su un compatto è'));
  assert.deepEqual([head.origin, head.model], ['ai', 'Claude Opus 5.6']);
  assert.equal(getIssue(t.ctx, issue.id).status, 'fixed');

  const [change] = await changes();
  assert.deepEqual([change.reason, change.model, change.before], ['agent', 'Claude Opus 5.6', 'Una funzione continua è limitata.']);
  assert.deepEqual(r.data.changeIds, [change.changeId]);
  const undone = await tool('undo_changes', { bookId: projectId, changeIds: r.data.changeIds, model: 'Claude Opus 5.6' });
  assert.deepEqual(undone.data, { done: [change.changeId], refused: [] });
  assert.equal(text(), TEXT);
  const back = currentHead(t.ctx, projectId, 's1')!;
  assert.deepEqual([back.origin, back.model], ['ai', 'Claude Opus 5.6'], 'the undo of an agent is not an edit of the author');
  assert.equal(getIssue(t.ctx, issue.id).status, 'open');
});

test('an edit is refused, and nothing changes, when the text moved on, the passage is not certain or structure would go', async () => {
  const old = write();
  const rev = write(`${TEXT}\n\n### Esempi\n\nIl limite è unico.`);
  const edit = (o: object) => tool('edit_section', { bookId: projectId, nodeId: 's1', revId: rev.id, model: 'GPT', ...o });
  const one = [{ oldText: 'limitata', newText: 'chiusa' }];
  assert.match((await edit({ revId: old.id, edits: one })).error!, /changed since you read it/);
  assert.match((await edit({ edits: [{ oldText: 'Il limite è unico.', newText: 'x' }] })).error!, /more than one place/);
  assert.match((await edit({ edits: [...one, { oldText: 'non esiste', newText: 'x' }] })).error!, /not there/);
  // A space at the end of a line is no change to undo, so it must not close a finding either.
  const here = insertIssue(t.ctx, { projectId, nodeId: 's1', revId: rev.id, source: 'review', severity: 'major', category: 'correctness', quote: 'Una funzione continua è limitata.', message: 'Manca il compatto.', suggestion: '' });
  assert.match((await edit({ edits: [{ oldText: 'è limitata.', newText: 'è limitata. ' }], findingIds: [here.id] })).error!, /change nothing/);
  assert.equal(getIssue(t.ctx, here.id).status, 'open');
  assert.match((await edit({ edits: [{ oldText: '### Esempi\n\n', newText: '' }] })).error!, /drops or rewrites the heading/);
  const other = insertIssue(t.ctx, { projectId, nodeId: 's2', revId: null, source: 'review', severity: 'major', category: 'correctness', quote: '', message: 'Altrove.', suggestion: '' });
  assert.match((await edit({ edits: one, findingIds: [other.id] })).error!, /not about the text you edit/);
  assert.equal(currentHead(t.ctx, projectId, 's1')!.id, rev.id);
  assert.equal((await edit({ edits: [{ oldText: '### Esempi\n\n', newText: '' }], allowRemoval: true })).error, null);
});

test('a section a job is writing now is not edited', async () => {
  const rev = write();
  const runId = newId();
  const taskId = newId();
  t.ctx.db.insert('runs', { id: runId, project_id: projectId, kind: 'regenerate', status: 'running', created_at: now() });
  t.ctx.db.insert('tasks', { id: taskId, run_id: runId, project_id: projectId, kind: 'section.revise', key: 'k', label: 'l', input: { nodeId: 's1' }, pool: 'local', state: 'running', created_at: now() });
  try {
    assert.match((await tool('edit_section', { bookId: projectId, nodeId: 's1', revId: rev.id, model: 'GPT', edits: [{ oldText: 'limitata', newText: 'chiusa' }] })).error!, /writing this section now/);
  } finally { t.ctx.db.run('DELETE FROM tasks WHERE id = ?', taskId); t.ctx.db.run('DELETE FROM runs WHERE id = ?', runId); }
});

test('an edit of a question keeps its origin, puts it back to draft and can be undone', async () => {
  const q = createQuestion(t.ctx, projectId, { kind: 'exam', origin: 'authentic', chapterId: 'c1', statement: 'Calcola $\\int x\\,dx$.', solution: '$x^2$', status: 'verified' });
  const args = { bookId: projectId, questionId: q.id, rev: q.rev, model: 'Claude Opus 5.6' };
  const r = await tool('edit_question', { ...args, edits: [{ part: 'solution', oldText: '$x^2$', newText: '$x^2/2 + c$' }, { part: 'hint', oldText: '', newText: 'Usa la formula delle potenze.' }] });
  assert.equal(r.error, null);
  const next = getQuestion(t.ctx, q.id);
  assert.deepEqual([next.solution, next.hint, next.status, next.origin, next.rev], ['$x^2/2 + c$', 'Usa la formula delle potenze.', 'draft', 'authentic', r.data.rev]);
  assert.match((await tool('edit_question', { ...args, edits: [{ part: 'solution', oldText: '$x^2', newText: 'y' }] })).error!, /changed somewhere else/);
  const mine = (await changes()).filter((c) => c.questionId === q.id);
  assert.deepEqual(mine.map((c) => c.part).sort(), ['hint', 'solution']);
  assert.deepEqual(r.data.changeIds.sort(), mine.map((c) => c.changeId).sort());
  await tool('undo_changes', { bookId: projectId, changeIds: r.data.changeIds, model: 'Claude Opus 5.6' });
  assert.deepEqual([getQuestion(t.ctx, q.id).solution, getQuestion(t.ctx, q.id).hint], ['$x^2$', '']);
});

test('an agent\'s edit keeps a question from being read again while it stands, and the mark of the author outlives its undo', async () => {
  const marked = (id: string) => t.ctx.db.get<{ edited_at: string | null }>('SELECT edited_at FROM questions WHERE id = ?', id)!.edited_at;
  const make = () => createQuestion(t.ctx, projectId, { kind: 'exam', origin: 'authentic', chapterId: 'c1', statement: 'Calcola.', solution: '$x^2$' });
  const edit = async (id: string, part: string, oldText: string, newText: string) =>
    (await tool('edit_question', { bookId: projectId, questionId: id, rev: getQuestion(t.ctx, id).rev, model: 'GPT-6', edits: [{ part, oldText, newText }] })).data.changeIds as string[];
  const undo = (changeIds: string[]) => tool('undo_changes', { bookId: projectId, changeIds, model: 'GPT-6' });

  const q = make();
  const first = await edit(q.id, 'solution', 'x^2', 'x^3');
  const second = await edit(q.id, 'hint', '', 'Deriva.');
  assert.ok(marked(q.id));
  await undo(first);
  assert.ok(marked(q.id), 'the other edit still stands');
  await undo(second);
  assert.equal(marked(q.id), null);

  const own = make();
  updateQuestion(t.ctx, own.id, own.rev, { statement: 'Calcola l\'integrale.' });
  const at = marked(own.id);
  assert.ok(at);
  await undo(await edit(own.id, 'solution', 'x^2', 'x^3'));
  assert.equal(marked(own.id), at);
});

test('an agent does not undo a fix of the builder', async () => {
  const id = newId();
  t.ctx.db.insert('ai_changes', { id, project_id: projectId, node_id: 's1', reason: 'fix', before: 'a', after: 'b', block: 0, block_end: 1, ord: 0, created_at: now() });
  assert.match((await tool('undo_changes', { bookId: projectId, changeIds: [id], model: 'GPT-6' })).error!, /Not an agent's change/);
  assert.equal(t.ctx.db.get<{ state: string }>('SELECT state FROM ai_changes WHERE id = ?', id)!.state, 'new');
  t.ctx.db.run('DELETE FROM ai_changes WHERE id = ?', id);
});

test('a job covers the findings named, and not more than twenty', async () => {
  const rev = write();
  const filed = await tool('report_finding', { bookId: projectId, nodeId: 's1', quote: 'Il limite è unico.', message: 'Serve un punto di accumulazione.', model: 'GPT-6.2-Sol' });
  assert.equal(filed.error, null);
  calls.startRun.length = 0;
  const r = await tool('fix_findings', { bookId: projectId, findingIds: [filed.data.findingId] });
  assert.equal(r.error, null);
  assert.deepEqual(calls.startRun.map((c) => [c.kind, c.scope]), [['regenerate', { issueIds: [filed.data.findingId] }]]);
  assert.ok((await tool('fix_findings', { bookId: projectId, findingIds: Array.from({ length: 21 }, () => filed.data.findingId) })).error);
  assert.equal(calls.startRun.length, 1);
  assert.equal(currentHead(t.ctx, projectId, 's1')!.id, rev.id);
});

test('a draft is the only export', async () => {
  const r = await tool('export_draft', { bookId: projectId, approved: true });
  assert.match(r.data.filename, /-draft\.ptsb$/);
});

test('edits apply in order, and a replacement is taken literally', () => {
  assert.equal(applyEdits('a b', [{ oldText: 'a', newText: 'c' }, { oldText: 'c b', newText: '$& $1' }]), '$& $1');
  assert.throws(() => applyEdits('aaa', [{ oldText: 'aa', newText: 'b' }]), /more than one place/);
  assert.throws(() => applyEdits('a', [{ oldText: '', newText: 'b' }]), /already/);
});
