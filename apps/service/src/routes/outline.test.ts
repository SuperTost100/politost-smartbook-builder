// What approving an outline takes out of the book: asked first, by id, and brought back whole when the section returns.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Outline, OutlineLoss, RemovedOutlineNode } from '@smartbuilder/domain';
import { createQuestion, saveHuman } from '../repo/index.ts';
import { installFakes, projectBody, startApp, type TestApp } from './testkit.ts';

let t: TestApp;
let fakes: ReturnType<typeof installFakes>;
before(async () => { t = await startApp(); fakes = installFakes(); });
after(async () => { fakes.restore(); await t.close(); });

const sec = (id: string) => ({ id, title: `Sezione ${id}`, outside: true });
const chapters = [
  { id: 'c1', slug: 'uno', title: 'Uno', sections: [sec('s1'), sec('s2'), sec('s3')] },
  { id: 'c2', slug: 'due', title: 'Due', sections: [sec('s4')] },
];

describe('approving an outline that leaves out written sections', () => {
  let p = '';
  let head: string | null = null;
  const save = async (list: unknown[]) => {
    const r = await t.req('PUT', `/api/projects/${p}/outline`, { outline: { chapters: list }, baseRevId: head });
    assert.equal(r.status, 200);
    head = r.body.id;
    return r.body.outline as Outline;
  };
  const approve = (confirmed?: string[]) => t.req('POST', `/api/projects/${p}/outline/approve`, { revId: head, confirmed });
  const removed = async () => (await t.req('GET', `/api/projects/${p}/outline/removed`)).body as RemovedOutlineNode[];
  const lossOf = (r: { body: { error: { details: OutlineLoss } } }) => r.body.error.details;

  it('is refused with the list until the author confirmed each one', async () => {
    p = (await t.req('POST', '/api/projects', projectBody('leaves-out'))).body.id;
    await save(chapters);
    assert.equal((await approve()).status, 200);
    const inUse = head;
    const first = saveHuman(t.ctx, p, 's1', 'Prima stesura.', null);
    saveHuman(t.ctx, p, 's1', 'Seconda stesura.', first.id);
    saveHuman(t.ctx, p, 'c2', 'Introduzione.', null);
    createQuestion(t.ctx, p, { kind: 'exercise', statement: 'Quanto vale?', chapterId: 'c2', topicIds: [] });
    assert.deepEqual(await removed(), []);

    // s2 has no text, and s4 neither: only what was written is named. Chapter 3 is new and empty.
    await save([{ ...chapters[0], sections: [sec('s3')] }, { id: 'c3', slug: 'tre', title: 'Tre', sections: [] }]);
    const refused = await approve();
    assert.deepEqual([refused.status, refused.body.error.code], [409, 'confirm_approval']);
    assert.equal(refused.body.error.message, 'This outline leaves out 1 section with text and 1 chapter with an introduction or questions, and it has 1 chapter without sections.');
    assert.deepEqual(lossOf(refused), {
      leavesOut: [
        { nodeId: 's1', kind: 'section', title: 'Sezione s1', number: '1.1', versions: 2, questions: 0 },
        { nodeId: 'c2', kind: 'chapter-intro', title: 'Due', number: '2', versions: 1, questions: 1 },
      ],
      emptyChapters: [{ id: 'c3', number: '2', title: 'Tre' }],
    });
    assert.equal((await t.req('GET', `/api/projects/${p}`)).body.outlineRevId, inUse, 'the approved outline stays');

    // A section written after the author read the list is asked about too.
    assert.equal((await approve(['s1', 'c3'])).status, 409);
    assert.equal((await approve(['s1', 'c2', 'c3'])).status, 200);
    assert.equal((await t.req('GET', `/api/projects/${p}/sections/s1`)).status, 404);
  });

  it('lists what left with its place, and the old ids bring back text, history and questions', async () => {
    const list = await removed();
    assert.deepEqual(list.map((n) => [n.nodeId, n.number, n.section?.title ?? null, n.chapter.id, n.chapter.sections.length, n.earlier]), [
      ['s1', '1.1', 'Sezione s1', 'c1', 0, []], ['c2', '2', null, 'c2', 0, []],
    ]);
    const [s1, c2] = list;
    await save([{ ...chapters[0], sections: [s1.section, sec('s3')] }, { ...c2.chapter, sections: [sec('s4')] }]);
    assert.deepEqual(await removed(), []);
    // The empty chapter that leaves again had nothing in it, so nothing is asked.
    assert.equal((await approve()).status, 200);
    assert.equal((await t.req('GET', `/api/projects/${p}/sections/s1`)).body.current.markdown, 'Seconda stesura.');
    assert.equal((await t.req('GET', `/api/projects/${p}/sections/s1/history`)).body.length, 2);
    const questions = (await t.req('GET', `/api/projects/${p}/questions`)).body as { chapterId: string }[];
    assert.deepEqual(questions.map((q) => q.chapterId), ['c2']);
  });

  it('finds a section that left several outlines ago', async () => {
    await save([{ ...chapters[0], sections: [sec('s2'), sec('s3')] }, chapters[1]]);
    assert.equal((await approve(['s1'])).status, 200);
    await save([{ ...chapters[0], sections: [sec('s3')] }, chapters[1]]);
    assert.equal((await approve()).status, 200, 'it was asked about once, when it left');
    assert.deepEqual((await removed()).map((n) => n.nodeId), ['s1']);
  });
});
