// The list of what the AI changed and the author's answer to it, over HTTP.
import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { currentHead, insertProposal, saveHuman } from '../repo/index.ts';
import { projectBody, startApp, type TestApp } from './testkit.ts';

let t: TestApp;
before(async () => { t = await startApp(); });
after(async () => { await t.close(); });

it('lists the changes, undoes one, keeps the rest of the job, and refuses a request that names nothing', async () => {
  const { body: p } = await t.req('POST', '/api/projects', projectBody('changes'));
  const head = saveHuman(t.ctx, p.id, 's1', 'Uno.\n\nDue.\n\nTre.', null);
  insertProposal(t.ctx, p.id, 's1', 'Uno, nuovo.\n\nDue.\n\nTre, nuovo.', head.id, 'repair', 'm', {}, { changes: { reason: 'fix', runId: 'run1', issues: [{ id: 'i1', quote: 'Tre.' }] } });
  const url = `/api/projects/${p.id}/changes`;
  const list = await t.req('GET', `${url}?runId=run1&limit=1`);
  assert.deepEqual([list.status, list.body.total, list.body.items.length], [200, 2, 1]);
  assert.equal((await t.req('GET', `${url}?issueId=i1`)).body.items[0].after, 'Tre, nuovo.');
  assert.equal((await t.req('GET', `${url}?state=other`)).status, 400);

  const id = list.body.items[0].id;
  assert.deepEqual((await t.req('POST', `${url}/decide`, { action: 'undo', ids: [id] })).body, { done: [id], refused: [] });
  assert.equal(currentHead(t.ctx, p.id, 's1')!.markdown, 'Uno, nuovo.\n\nDue.\n\nTre.');
  // Without a job named, a date alone takes every change recorded up to it. One from before them takes none.
  assert.deepEqual((await t.req('POST', `${url}/decide`, { action: 'keep', until: '2000-01-01T00:00:00.000Z' })).body, { done: [], refused: [] });
  assert.equal((await t.req('POST', `${url}/decide`, { action: 'keep', until: 'today' })).status, 400);
  assert.equal((await t.req('POST', `${url}/decide`, { action: 'keep', until: new Date().toISOString() })).body.done.length, 1);
  assert.equal((await t.req('GET', url)).body.total, 0);
  assert.equal((await t.req('GET', `${url}?state=kept`)).body.items[0].block, 0);
  assert.equal((await t.req('POST', `${url}/decide`, { action: 'undo' })).status, 400);
  assert.equal((await t.req('POST', `${url}/decide`, { action: 'undo', ids: [] })).status, 400);
  assert.equal((await t.req('GET', '/api/projects/none/changes')).status, 404);
});
