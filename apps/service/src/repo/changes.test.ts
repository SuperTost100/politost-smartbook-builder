// The marks on what the AI changed, and Undo. This code can lose the author's text, so it is tested on what it leaves in the section.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import type { AiChange } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { newId, now } from '../db/db.ts';
import { makeCtx, seedProject } from '../llm/testkit.ts';
import { relint } from '../routes/views.ts';
import type { NewChanges } from './changeTracking.ts';
import { acceptProposal, createQuestion, currentHead, decideChanges, getQuestion, insertProposal, listChanges, repairHead, repairQuestionText, restoreRevision, saveHuman, updateQuestion } from './index.ts';
import { blockKeys, diffRuns, replaceBlocks, revertAll } from './passages.ts';
import { recordQuestionRevision } from './questions.ts';

const P = 'project01';
const S = 's1';
let kit: ReturnType<typeof makeCtx>;
let ctx: AppContext;
beforeEach(() => { kit = makeCtx(); ctx = kit.ctx; seedProject(ctx, P); });
afterEach(() => kit.cleanup());

const text = (node = S) => currentHead(ctx, P, node)!.markdown;
const human = (markdown: string, node = S) => saveHuman(ctx, P, node, markdown, currentHead(ctx, P, node)?.id ?? null);
/** AI text applied over the head, as sectionRevise applies it. */
const ai = (markdown: string, changes: Partial<NewChanges> = {}, o: { citations?: Record<string, string[]>; taskId?: string } = {}) => {
  const r = insertProposal(ctx, P, S, markdown, currentHead(ctx, P, S)!.id, 'repair', 'claude-x', o.citations ?? {}, { changes: { reason: 'fix', runId: 'run1', ...changes }, taskId: o.taskId });
  assert.ok(r.applied);
  return r.revision;
};
const marks = (f: Parameters<typeof listChanges>[2] = {}) => listChanges(ctx, P, f).items;
const undo = (...ids: string[]) => decideChanges(ctx, P, { action: 'undo', ids });
const keep = (...ids: string[]) => decideChanges(ctx, P, { action: 'keep', ids });
const state = (id: string) => ctx.db.get<{ state: string }>('SELECT state FROM ai_changes WHERE id = ?', id)!.state;
const issue = (id: string, status = 'fixed', o: Record<string, unknown> = {}) => ctx.db.insert('review_issues', { id, project_id: P, node_id: S, source: 'review', severity: 'major', category: 'clarity', quote: '', message: id, suggestion: '', status, resolution: '', created_at: now(), ...o });
const issueStatus = (id: string) => ctx.db.get<{ status: string }>('SELECT status FROM review_issues WHERE id = ?', id)?.status;
const doc = (...blocks: string[]) => blocks.join('\n\n');

describe('what is recorded', () => {
  test('one change per run of changed blocks, with its findings, its model and its place', () => {
    human(doc('Uno.', 'Due.', 'Tre.', 'Quattro.', 'Cinque.'));
    ai(doc('Uno.', 'Due, corretto.', 'Tre, corretto.', 'Quattro.', 'Cinque, corretto.'), { issues: [{ id: 'i1', blocks: [1] }, { id: 'i2', quote: 'Cinque.' }, { id: 'i3' }] });
    const [last, first] = marks();
    assert.deepEqual([first!.before, first!.after, first!.block], ['Due.\n\nTre.', 'Due, corretto.\n\nTre, corretto.', 1]);
    assert.deepEqual([last!.before, last!.after, last!.block], ['Cinque.', 'Cinque, corretto.', 4]);
    assert.deepEqual([first!.issueIds, last!.issueIds], [['i1', 'i3'], ['i2', 'i3']], 'a finding of no known passage goes with every passage');
    assert.deepEqual([first!.reason, first!.runId, first!.model, first!.nodeId, first!.questionId, first!.state], ['fix', 'run1', 'claude-x', S, null, 'new']);
  });

  test('a first draft, a repair by the builder and an edit are not marked', () => {
    insertProposal(ctx, P, S, 'Bozza.', null, 'ai', 'm', {}, { changes: { reason: 'rewrite' } });
    repairHead(ctx, P, S, () => 'Bozza riparata.');
    human('Mio testo.');
    assert.equal(marks().length, 0);
  });

  test('spaces at line ends and blank lines alone are not a change', () => {
    human('Uno.  \n\n\n\nDue.\n');
    ai('Uno.\n\nDue.');
    assert.equal(marks().length, 0);
  });
});

describe('undo', () => {
  test('gives the old text back to the character, with its citations, and opens the findings', () => {
    const old = '## Titolo\nUna riga.  \nUn\'altra.\n\n\n\nDue.\n\n$$\nx = 1\n$$\nFine.\n';
    saveHuman(ctx, P, S, old, null);
    ctx.db.run(`UPDATE content_revisions SET citations = '{"1":["n1"],"2":["n2"]}'`);
    issue('i1');
    ai(doc('## Titolo', 'Una riga.\nUn\'altra.', 'Due, corretto.', '$$\nx = 1\n$$', 'Fine.'), { issues: [{ id: 'i1' }] }, { citations: { 1: ['n1'] } });
    const [c] = marks();
    assert.deepEqual(undo(c!.id), { done: [c!.id], refused: [] });
    assert.equal(text(), old);
    const head = currentHead(ctx, P, S)!;
    assert.deepEqual(head.citations, { 1: ['n1'], 2: ['n2'] });
    assert.deepEqual([head.origin, head.status, head.model], ['human', 'current', null]);
    assert.equal(issueStatus('i1'), 'open');
    assert.equal(state(c!.id), 'undone');
    assert.equal(marks().length, 0);
    const events = ctx.events.since(0, P).map((e) => e.type);
    for (const type of ['content.saved', 'issue.updated', 'change.decided']) assert.ok(events.includes(type as never), type);
  });

  test('a finding the author accepted since stays accepted, and one the compile reported opens again too', () => {
    human(doc('Uno.', 'Due.'));
    issue('i1', 'accepted');
    issue('i2', 'fixed', { source: 'lint', category: 'compile:formula-ref-unknown' });
    ai(doc('Uno, corretto.', 'Due.'), { issues: [{ id: 'i1' }, { id: 'i2' }] });
    undo(marks()[0]!.id);
    assert.deepEqual([issueStatus('i1'), issueStatus('i2')], ['accepted', 'open']);
  });

  test('a compile finding stays open through the lint of the save that brought the old text back', () => {
    const takeBack: ((oldRevId: string, old: string) => void)[] = [(revId) => restoreRevision(ctx, P, S, revId), (_, old) => human(old)];
    takeBack.forEach((back, n) => {
      const old = doc(`Uno ${n}.`, 'Due.');
      const rev = human(old);
      issue(`c${n}`, 'fixed', { source: 'lint', category: 'compile:formula-ref-unknown' });
      ai(doc(`Uno ${n}, corretto.`, 'Due.'), { issues: [{ id: `c${n}` }] });
      back(rev.id, old);
      relint(ctx, P, S);
      assert.equal(issueStatus(`c${n}`), 'open');
    });
  });

  test('one of two changes, whichever it is; the other keeps its place and its Undo', () => {
    for (const first of [0, 1]) {
      human(doc('A.', 'B.', 'C.', 'D.'));
      ai(doc('A, nuovo.', 'Aggiunto.', 'B.', 'C.', 'D, nuovo.'));
      const both = marks().reverse();
      undo(both[first]!.id);
      assert.equal(text(), first ? doc('A, nuovo.', 'Aggiunto.', 'B.', 'C.', 'D.') : doc('A.', 'B.', 'C.', 'D, nuovo.'));
      assert.equal(marks()[0]!.block, first ? 0 : 3);
      undo(both[1 - first]!.id);
      assert.equal(text(), doc('A.', 'B.', 'C.', 'D.'));
    }
  });

  test('all changes of a job in one request make one version, and other jobs are left alone', () => {
    human(doc('A.', 'B.', 'C.'));
    ai(doc('A, nuovo.', 'B.', 'C, nuovo.'));
    ai(doc('A, nuovo.', 'B, altro.', 'C, nuovo.'), { runId: 'run2' });
    const before = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM content_revisions')!.n;
    const r = decideChanges(ctx, P, { action: 'undo', runId: 'run1' });
    assert.equal(r.done.length, 2);
    assert.equal(text(), doc('A.', 'B, altro.', 'C.'));
    assert.equal(ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM content_revisions')!.n, before + 1);
    assert.deepEqual(marks().map((c) => [c.runId, c.block]), [['run2', 1]]);
  });

  test('a bulk answer decides what the author saw: a change recorded after the newest of the list stays as it is', () => {
    human(doc('A.', 'B.', 'C.', 'D.'));
    ai(doc('A, nuovo.', 'B.', 'C, nuovo.', 'D.'));
    // The two answers below go to the same job and to all jobs, so both dates are set by hand.
    ctx.db.run(`UPDATE ai_changes SET created_at = '2026-12-31T10:00:00.000Z'`);
    ai(doc('A, nuovo.', 'B, nuovo.', 'C, nuovo.', 'D.'));
    ctx.db.run(`UPDATE ai_changes SET created_at = '2026-12-31T10:00:05.000Z' WHERE after = 'B, nuovo.'`);
    const until = '2026-12-31T10:00:00.000Z';
    assert.equal(decideChanges(ctx, P, { action: 'undo', runId: 'run1', until }).done.length, 2);
    assert.equal(text(), doc('A.', 'B, nuovo.', 'C.', 'D.'));
    assert.deepEqual(decideChanges(ctx, P, { action: 'keep', until }), { done: [], refused: [] });
    assert.equal(marks().length, 1);
    assert.equal(decideChanges(ctx, P, { action: 'keep', until: marks()[0]!.createdAt }).done.length, 1);
    assert.equal(marks().length, 0);
  });

  test('after the author edited elsewhere: the edit stays, with its blank lines and spaces', () => {
    human(doc('A.', 'B.', 'C.'));
    ai(doc('A.', 'B, nuovo.', 'C.'));
    human('Prima.\n\nA, mia.  \nRiga due.\n\n\nB, nuovo.\n\n\n\nC, mia.\n');
    assert.equal(marks()[0]!.block, 2);
    assert.deepEqual(undo(marks()[0]!.id).refused, []);
    assert.equal(text(), 'Prima.\n\nA, mia.  \nRiga due.\n\n\nB.\n\n\n\nC, mia.\n');
  });

  test('undone, fixed again, undone again', () => {
    human(doc('A.', 'B.'));
    issue('i1');
    for (const words of ['B, uno.', 'B, due.']) {
      ctx.db.run(`UPDATE review_issues SET status = 'fixed' WHERE id = 'i1'`);
      ai(doc('A.', words), { issues: [{ id: 'i1' }] });
      assert.equal(marks().length, 1);
      undo(marks()[0]!.id);
      assert.deepEqual([text(), issueStatus('i1')], [doc('A.', 'B.'), 'open']);
    }
  });

  test('a second click on Undo or Keep changes nothing, and an answer is not taken back', () => {
    human(doc('A.', 'B.', 'C.'));
    ai(doc('A, nuovo.', 'B.', 'C, nuovo.'));
    const [c, a] = marks();
    undo(a!.id);
    const head = currentHead(ctx, P, S)!.id;
    assert.deepEqual(undo(a!.id), { done: [a!.id], refused: [] });
    keep(c!.id);
    assert.deepEqual(keep(c!.id).done, [c!.id]);
    assert.match(undo(c!.id).refused[0]!.reason, /already kept/);
    assert.match(keep(a!.id).refused[0]!.reason, /already undone/);
    assert.match(undo('nothing').refused[0]!.reason, /not in this book/);
    assert.equal(currentHead(ctx, P, S)!.id, head);
  });

  test('waits while a job rewrites the section; a task still in the queue is not in the way', () => {
    human(doc('A.', 'B.'));
    ai(doc('A.', 'B, nuovo.'));
    const [c] = marks();
    ctx.db.insert('runs', { id: 'r', project_id: P, kind: 'regenerate', status: 'running', snapshot: {}, created_at: now() });
    ctx.db.insert('tasks', { id: 't', run_id: 'r', project_id: P, kind: 'section.revise', label: '', key: 'k', input: { nodeId: S }, state: 'running', pool: 'local', attempts: 1, max_attempts: 1, created_at: now() });
    assert.match(undo(c!.id).refused[0]!.reason, /working on this section now/);
    assert.equal(text(), doc('A.', 'B, nuovo.'));
    ctx.db.run(`UPDATE tasks SET state = 'queued'`);
    assert.deepEqual(undo(c!.id).done, [c!.id]);
  });
});

describe('added and removed passages, formulas and figures', () => {
  test('an added passage goes, a removed one comes back in its place, at either end too', () => {
    for (const [a, b] of [[['A.', 'B.'], ['A.', 'X.', 'B.']], [['A.', 'B.'], ['A.', 'B.', 'X.']], [['A.', 'B.'], ['X.', 'A.', 'B.']]] as const) {
      for (const [from, to] of [[a, b], [b, a]]) {
        human(doc(...from));
        ai(doc(...to));
        const [c] = marks();
        assert.ok(from.length < to.length ? c!.before === '' : c!.after === '');
        assert.deepEqual(undo(c!.id).refused, []);
        assert.equal(text(), doc(...from));
      }
    }
  });

  test('neighbours removed by two jobs come back in their order, whichever is undone first', () => {
    for (const [one, two] of [['B.', 'C.'], ['C.', 'B.']]) for (const newest of [true, false]) {
      human(doc('A.', 'B.', 'C.', 'D.'));
      ai(doc(...['A.', 'B.', 'C.', 'D.'].filter((x) => x !== one)));
      ai(doc('A.', 'D.'));
      const all = marks();
      undo(all[newest ? 0 : 1]!.id);
      undo(all[newest ? 1 : 0]!.id);
      assert.equal(text(), doc('A.', 'B.', 'C.', 'D.'), `${one} ${two} ${newest}`);
    }
  });

  test('a removed passage the author wrote again is not put in twice', () => {
    human(doc('A.', 'B.', 'C.'));
    ai(doc('A.', 'C.'));
    const [c] = marks();
    human(doc('A.', 'B.', 'C, mia.'));
    assert.equal(marks().length, 0, 'the mark "removed" would lie');
    undo(c!.id);
    assert.equal(text(), doc('A.', 'B.', 'C, mia.'));
  });

  test('a formula keeps its key and a figure its file', () => {
    const F = (k: string, x: string) => `:::formula{key="${k}" label="L"}\n$$\n${x}\n\n= 1\n$$\n:::`;
    const I = (f: string) => `:::image{src="assets/${f}.svg" alt="a" caption="c"}\n:::`;
    const old = doc('A.', F('k1', 'x'), 'B.', I('uno'), 'C.');
    human(old);
    ai(doc('A.', F('k1', 'y'), 'B.', I('due'), 'C.', I('tre')));
    assert.equal(marks().length, 3);
    decideChanges(ctx, P, { action: 'undo', runId: 'run1' });
    assert.equal(text(), old);
  });

  test('old text that would run into the passage next to it is refused, and nothing changes', () => {
    // An opening fence without its closing line takes the text after it.
    const before = ':::remark{title="R"}\nSenza fine.';
    human(doc('A.', before));
    ai(doc('A.', 'Chiusa.'));
    human(doc('A.', 'Chiusa.', 'Aggiunta mia.'));
    assert.match(undo(marks()[0]!.id).refused[0]!.reason, /would run into/);
    assert.equal(text(), doc('A.', 'Chiusa.', 'Aggiunta mia.'));
    assert.equal(marks().length, 1);
  });
});

describe('a passage that changes again', () => {
  test('the author edits it: the mark goes, Undo is refused, and the finding stays fixed', () => {
    human(doc('A.', 'B.'));
    issue('i1');
    ai(doc('A.', 'B, nuovo.'), { issues: [{ id: 'i1' }] });
    const [c] = marks();
    human(doc('A.', 'B, nuovo e mio.'));
    assert.equal(marks().length, 0);
    assert.equal(state(c!.id), 'kept');
    assert.match(undo(c!.id).refused[0]!.reason, /edited the passage since/);
    assert.equal(text(), doc('A.', 'B, nuovo e mio.'));
    assert.equal(issueStatus('i1'), 'fixed');
    assert.equal(marks({ state: 'kept' })[0]!.block, null, 'its text is not in the section');
  });

  test('the author types the old text again or restores the old version: that is an Undo', () => {
    const old = human(doc('A.', 'B.')).id;
    for (const back of [() => human(doc('A.', 'B.', 'C.')), () => restoreRevision(ctx, P, S, old)]) {
      ctx.db.run('DELETE FROM review_issues');
      human(doc('A.', 'B.'));
      issue('i1');
      ai(doc('A.', 'B, nuovo.'), { issues: [{ id: 'i1' }] });
      const [c] = marks();
      back();
      assert.deepEqual([state(c!.id), issueStatus('i1')], ['undone', 'open']);
    }
  });

  test('a later AI change covers it: the newer one is undone first, or both in any order in one request', () => {
    const start = () => {
      human(doc('A.', 'B.', 'C.'));
      ai(doc('A.', 'B, uno.', 'C.'));
      ai(doc('A.', 'B, due.', 'C, due.'), { runId: 'run2' });
      return marks().reverse();
    };
    let [one, two] = start();
    assert.deepEqual([one!.block, two!.block], [null, 1], 'only the text that is there is marked');
    assert.match(undo(one!.id).refused[0]!.reason, /later/);
    undo(two!.id);
    assert.equal(text(), doc('A.', 'B, uno.', 'C.'));
    assert.deepEqual(marks().map((c) => [c.id, c.block]), [[one!.id, 1]]);
    undo(one!.id);
    assert.equal(text(), doc('A.', 'B.', 'C.'));

    for (const flip of [false, true]) {
      [one, two] = start();
      assert.equal(undo(...(flip ? [two!.id, one!.id] : [one!.id, two!.id])).done.length, 2);
      assert.equal(text(), doc('A.', 'B.', 'C.'));
    }
  });

  test('Keep on the later change keeps what it replaced; two later changes both have to go before it is back', () => {
    human(doc('A.', 'B.', 'C.', 'D.', 'E.'));
    ai(doc('A.', 'B1.', 'C1.', 'D1.', 'E.'));
    ai(doc('A.', 'B2.', 'C1.', 'D2.', 'E.'));
    const [d, b, first] = marks();
    undo(d!.id);
    assert.equal(marks().find((c) => c.id === first!.id)!.block, null, 'B2 still covers it');
    undo(b!.id);
    assert.equal(marks()[0]!.block, 1);
    ai(doc('A.', 'B3.', 'C1.', 'D1.', 'E.'));
    keep(marks()[0]!.id);
    assert.equal(state(first!.id), 'kept');
    assert.equal(marks().length, 0);
  });

  test('a repair by the builder keeps the mark on the repaired text, also when it joins the passage with its neighbour', () => {
    human(doc('A.', 'B.', 'C.', 'D.'));
    ai(doc('A.', 'B, nuovo.', 'C.', 'D.'));
    repairHead(ctx, P, S, (md) => md.replace('B, nuovo.', 'B, *nuovo*.'));
    assert.deepEqual([marks()[0]!.after, marks()[0]!.block], ['B, *nuovo*.', 1]);
    repairHead(ctx, P, S, (md) => md.replace('B, *nuovo*.\n\nC.', ':::remark{title="R"}\nB, *nuovo*.\n\nC.\n:::'));
    assert.deepEqual([marks()[0]!.before, marks()[0]!.after], [doc('B.', 'C.'), ':::remark{title="R"}\nB, *nuovo*.\n\nC.\n:::']);
    undo(marks()[0]!.id);
    assert.equal(text(), doc('A.', 'B.', 'C.', 'D.'));
  });

  test('a repair that joins a passage with a newer one that grew or shrank: the older one is found again in the old text of the newer', () => {
    for (const older of [0, 2]) for (const [was, now] of [['N.', 'N1.\n\nN2.\n\nN3.'], ['N.\n\nM.\n\nL.', 'N1.'], ['N.', '']] as const) {
      const at = (o: string, n: string) => doc('A.', ...(older ? [n, 'X.', o] : [o, 'X.', n]).filter(Boolean), 'Z.');
      human(at('O.', was));
      ctx.db.run('DELETE FROM ai_changes');
      ai(at('O1.', was));
      ai(at('O1.', now));
      const [newer, old] = marks();
      repairHead(ctx, P, S, (md) => md.replace(/A\.\n\n([^]*)\n\nZ\./, (_, m: string) => `A.\n\n- ${m.replaceAll('\n\n', '\n- ')}\n\nZ.`));
      const joined = marks().find((c) => c.id === old!.id)!.block === null;
      assert.equal(joined, now !== '', 'a removed passage beside the repaired text is not part of it');
      if (joined) undo(newer!.id);
      const there = marks().find((c) => c.id === old!.id)!;
      assert.equal(there.block, older && joined ? blockKeys(at('O1.', was)).length - 2 : 1, JSON.stringify([older, was, now]));
      assert.deepEqual(undo(there.id).refused, []);
      if (!joined) assert.deepEqual(undo(newer!.id).refused, []);
      assert.equal(text(), at('O.', was));
    }
  });

  test('a repair that joins two marked passages leaves one mark, and undoing it brings the other back', () => {
    human(doc('A.', 'B.', 'C.', 'D.'));
    ai(doc('A.', 'B1.', 'C.', 'D.'));
    ai(doc('A.', 'B1.', 'C1.', 'D.'));
    repairHead(ctx, P, S, (md) => md.replace('B1.\n\nC1.', '- B1.\n- C1.'));
    assert.deepEqual(marks().map((c) => c.block), [1, null]);
    decideChanges(ctx, P, { action: 'undo', runId: 'run1' });
    assert.equal(text(), doc('A.', 'B.', 'C.', 'D.'));
  });
});

describe('the same paragraph twice', () => {
  test('the copy the AI wrote is followed, not the one that looks like it', () => {
    human(doc('Uguale.', 'M.', 'B.', 'N.'));
    ai(doc('Uguale.', 'M.', 'Uguale.', 'N.'));
    human(doc('Prima.', 'Uguale.', 'M.', 'Uguale.', 'N.'));
    assert.equal(marks()[0]!.block, 3);
    undo(marks()[0]!.id);
    assert.equal(text(), doc('Prima.', 'Uguale.', 'M.', 'B.', 'N.'));
  });

  test('when one copy is deleted and it is not certain which, Undo is refused with the reason and Keep still works', () => {
    human(doc('Uguale.', 'M.', 'B.', 'N.'));
    ai(doc('Uguale.', 'M.', 'Uguale.', 'N.'));
    human(doc('M, mia.', 'Uguale.', 'N.'));
    const [c] = marks();
    assert.equal(c!.block, null);
    assert.match(undo(c!.id).refused[0]!.reason, /more than once/);
    assert.equal(text(), doc('M, mia.', 'Uguale.', 'N.'));
    assert.deepEqual(keep(c!.id).done, [c!.id]);
  });
});

describe('proposals', () => {
  const task = (input: Record<string, unknown>) => {
    ctx.db.insert('runs', { id: 'r', project_id: P, kind: 'regenerate', status: 'running', snapshot: {}, created_at: now() });
    ctx.db.insert('tasks', { id: 't', run_id: 'r', project_id: P, kind: 'section.revise', label: '', key: 'k', input, state: 'succeeded', pool: 'local', attempts: 1, max_attempts: 1, created_at: now() });
  };
  test('one the author accepts is recorded as kept, so the finding can show it and nothing is marked', () => {
    const base = human(doc('A.', 'B.')).id;
    task({ nodeId: S, issueIds: ['i1'] });
    const p = insertProposal(ctx, P, S, doc('A.', 'B, nuovo.'), base, 'repair', 'm', {}, { forceProposal: true, waitReason: 'Perché.', taskId: 't', changes: { reason: 'fix' } });
    assert.equal(p.revision.waitReason, 'Perché.');
    issue('i1', 'proposed', { resolution: `Proposal ${p.revision.id}` });
    assert.equal(listChanges(ctx, P).total, 0, 'text that is not in the book is not a change');
    acceptProposal(ctx, P, S, p.revision.id, base);
    assert.equal(marks().length, 0);
    const [c] = marks({ state: 'kept', issueId: 'i1' });
    assert.deepEqual([c!.before, c!.after, c!.reason, c!.block], ['B.', 'B, nuovo.', 'fix', 1]);
  });

  test('accepting one written before a fix takes the fix out of the text, so the fix is undone and its finding opens', () => {
    const base = human(doc('A.', 'B.')).id;
    issue('i1');
    ai(doc('A, corretto.', 'B.'), { issues: [{ id: 'i1' }] });
    const [fix] = marks();
    const p = insertProposal(ctx, P, S, doc('A.', 'B, riscritto.'), base, 'ai', 'm');
    assert.equal(p.revision.waitReason, 'This section changed while the AI was writing.');
    acceptProposal(ctx, P, S, p.revision.id);
    assert.deepEqual([state(fix!.id), issueStatus('i1')], ['undone', 'open']);
  });
});

describe('questions', () => {
  const Q = { statement: 'Testo.', hint: 'Aiuto.', solution: 'Soluzione.' };
  const revise = (id: string, next: Partial<typeof Q>, taskId = newId(), origin = 'adapted') => {
    const q = getQuestion(ctx, id);
    const after = { statement: q.statement, hint: q.hint, solution: q.solution, ...next };
    if (!ctx.db.get(`SELECT 1 FROM runs WHERE id = 'r'`)) ctx.db.insert('runs', { id: 'r', project_id: P, kind: 'regenerate', status: 'completed', snapshot: {}, created_at: now() });
    ctx.db.insert('tasks', { id: taskId, run_id: 'r', project_id: P, kind: 'question.revise', label: '', key: taskId, input: { questionId: id }, state: 'succeeded', result: { origin: q.origin }, pool: 'local', attempts: 1, max_attempts: 1, created_at: now() });
    ctx.db.run('UPDATE questions SET statement = ?, hint = ?, solution = ?, origin = ?, rev = rev + 1 WHERE id = ?', after.statement, after.hint, after.solution, origin, id);
    recordQuestionRevision(ctx, id, q, after, { origin: 'revised', model: 'm', taskId, changes: { reason: 'fix', runId: 'run1', issues: [{ id: 'i1' }] } });
  };
  const fields = (list: AiChange[]) => list.map((c) => c.field);

  test('one change per field; undoing them all gives back the exam question it was, and it can still be read again', () => {
    const q = createQuestion(ctx, P, { ...Q, origin: 'authentic', status: 'verified', checks: [{ method: 'lint', ok: true, detail: 'x' }], chapterId: 'c1' });
    ctx.db.run('UPDATE questions SET edited_at = NULL WHERE id = ?', q.id);
    issue('i1', 'fixed', { question_id: q.id });
    revise(q.id, { hint: 'Aiuto nuovo.', solution: 'Soluzione nuova.' });
    const list = marks({ questionId: q.id });
    assert.deepEqual(fields(list).sort(), ['hint', 'solution']);
    assert.deepEqual([list[0]!.nodeId, list[0]!.block], ['c1', 0]);
    assert.equal(marks({ nodeId: 'c1' }).length, 0, 'the introduction of the chapter has no change');
    undo(list[0]!.id);
    assert.equal(getQuestion(ctx, q.id).origin, 'adapted', 'the other field is still the AI\'s');
    undo(list[1]!.id);
    const back = getQuestion(ctx, q.id);
    assert.deepEqual([back.statement, back.hint, back.solution, back.origin, back.status, back.checks], [Q.statement, Q.hint, Q.solution, 'authentic', 'draft', []]);
    assert.equal(ctx.db.get<{ edited_at: string | null }>('SELECT edited_at FROM questions WHERE id = ?', q.id)!.edited_at, null);
    assert.equal(issueStatus('i1'), 'open');
    assert.equal(back.rev, q.rev + 3);
  });

  test('an edit of another field leaves the change; an edit of its field takes the mark away, and the author\'s text stays', () => {
    const q = createQuestion(ctx, P, Q);
    revise(q.id, { hint: 'Aiuto nuovo.', solution: 'Soluzione nuova.' });
    const cur = getQuestion(ctx, q.id);
    updateQuestion(ctx, q.id, cur.rev, { solution: 'La mia.' });
    assert.deepEqual(fields(marks()), ['hint']);
    const gone = marks({ state: 'kept' })[0]!;
    assert.match(undo(gone.id).refused[0]!.reason, /edited the passage since/);
    undo(marks()[0]!.id);
    assert.deepEqual([getQuestion(ctx, q.id).hint, getQuestion(ctx, q.id).solution], ['Aiuto.', 'La mia.']);
    assert.throws(() => updateQuestion(ctx, q.id, cur.rev, { hint: 'x' }), (e: { status?: number }) => e.status === 409, 'an editor opened before the undo cannot save over it');
  });

  test('two fixes of one field are undone newest first, and a layout repair between them keeps the mark', () => {
    const q = createQuestion(ctx, P, Q);
    revise(q.id, { solution: 'Uno.' });
    repairQuestionText(ctx, q.id, (t) => t.replace('Uno.', 'Uno!'));
    assert.equal(marks()[0]!.after, 'Uno!');
    revise(q.id, { solution: 'Due.' });
    const [two, one] = marks();
    assert.equal(one!.block, null);
    assert.match(undo(one!.id).refused[0]!.reason, /later/);
    assert.equal(undo(one!.id, two!.id).done.length, 2);
    assert.equal(getQuestion(ctx, q.id).solution, 'Soluzione.');
  });
});

describe('the list', () => {
  test('pages, filters and other books', () => {
    human(doc(...Array.from({ length: 60 }, (_, i) => `P${i}.`)));
    ai(doc(...Array.from({ length: 60 }, (_, i) => (i % 2 ? `P${i}.` : `Q${i}.`))));
    assert.equal(listChanges(ctx, P).total, 30);
    assert.equal(marks().length, 25);
    assert.equal(marks({ offset: 25 }).length, 5);
    assert.equal(marks({ limit: 500 }).length, 30);
    assert.equal(listChanges(ctx, P, { runId: 'other' }).total, 0);
    assert.equal(listChanges(ctx, 'other').total, 0);
    assert.match(decideChanges(ctx, 'other', { action: 'undo', ids: [marks()[0]!.id] }).refused[0]!.reason, /not in this book/);
  });
});

/** A small repeatable random source. */
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

describe('random texts and edits', () => {
  const words = (r: () => number, n: number) => Array.from({ length: n }, () => `${'abcdefghijklmnopqrstuvwxyz'[Math.floor(r() * 26)]}${Math.floor(r() * 1000)}`).join(' ');
  /** Edits a few blocks: changes, adds, removes, and now and then copies another block. */
  const edit = (r: () => number, blocks: string[], copies: boolean) => {
    const out = [...blocks];
    for (let n = 1 + Math.floor(r() * 3); n > 0; n--) {
      const at = Math.floor(r() * (out.length + 1));
      const what = r();
      const fresh = copies && r() < 0.3 && out.length ? out[Math.floor(r() * out.length)]! : words(r, 3);
      if (what < 0.5 && at < out.length) out[at] = fresh;
      else if (what < 0.75) out.splice(at, 0, fresh);
      else if (out.length > 3 && at < out.length) out.splice(at, 1);
    }
    return out;
  };

  test('taking every difference back gives the parent, for any two texts', () => {
    const r = random(7);
    for (let i = 0; i < 2000; i++) {
      const a = Array.from({ length: 1 + Math.floor(r() * 12) }, () => words(r, 2));
      const b = edit(r, a, true);
      assert.equal(revertAll(doc(...a), doc(...b)), doc(...a));
    }
  });

  test('several AI changes undone one at a time in a random order give the first text back', () => {
    const r = random(11);
    for (let i = 0; i < 60; i++) {
      const start = Array.from({ length: 6 + Math.floor(r() * 6) }, () => words(r, 2));
      human(doc(...start));
      ctx.db.run('DELETE FROM ai_changes');
      let blocks = start;
      for (let n = 0; n < 4; n++) { blocks = edit(r, blocks, false); if (doc(...blocks) !== text()) ai(doc(...blocks)); }
      for (let guard = 0; marks({ limit: 100 }).length; guard++) {
        assert.ok(guard < 200, 'a change can never be undone');
        const list = marks({ limit: 100 });
        const keys = blockKeys(text());
        for (const c of list) if (c.block !== null) assert.deepEqual(keys.slice(c.block, c.block + blockKeys(c.after).length), blockKeys(c.after), 'the mark is on the text the AI wrote');
        undo(list[Math.floor(r() * list.length)]!.id);
      }
      assert.equal(text(), doc(...start), `round ${i}`);
    }
  });

  test('with edits by the author in between and copies of paragraphs, an Undo changes its passage and nothing else', () => {
    const r = random(23);
    let undone = 0;
    let refused = 0;
    const why: Record<string, number> = {};
    for (let i = 0; i < 60; i++) {
      let blocks = Array.from({ length: 8 }, () => words(r, 2));
      human(doc(...blocks));
      assert.ok(marks({ limit: 100 }).every((c) => c.after === ''), 'nothing the AI wrote is left, so no mark on it is');
      ctx.db.run('DELETE FROM ai_changes');
      for (let n = 0; n < 6; n++) {
        blocks = edit(r, blockKeys(text()), true);
        const next = doc(...blocks);
        if (next !== text()) { const who = r(); if (who < 0.5) ai(next); else if (who < 0.8) human(next); else repairHead(ctx, P, S, () => next); }
        if (r() < 0.3) {
          // A repair that joins neighbours into one block, as the box and list repairs do.
          const all = blockKeys(text());
          const at = Math.floor(r() * (all.length - 2));
          repairHead(ctx, P, S, () => doc(...all.slice(0, at), all.slice(at, at + 3).join('\n'), ...all.slice(at + 3)));
        }
        const list = marks({ limit: 100 });
        const keys = blockKeys(text());
        for (const c of list) if (c.block !== null) assert.deepEqual(keys.slice(c.block, c.block + blockKeys(c.after).length), blockKeys(c.after));
        if (!list.length || r() < 0.5) continue;
        const c = list[Math.floor(r() * list.length)]!;
        const res = undo(c.id);
        if (res.refused.length) { refused++; why[res.refused[0]!.reason.slice(0, 40)] = (why[res.refused[0]!.reason.slice(0, 40)] ?? 0) + 1; assert.deepEqual(blockKeys(text()), keys, 'a refused Undo changes nothing'); continue; }
        undone++;
        assert.deepEqual(blockKeys(text()), [...keys.slice(0, c.block!), ...blockKeys(c.before), ...keys.slice(c.block! + blockKeys(c.after).length)]);
      }
    }
    assert.ok(undone > 50 && refused > 5, `${undone} undone, ${refused} refused ${JSON.stringify(why)}`);
  });
});

test('replaceBlocks leaves every other line as it is', () => {
  const md = '\n# T\nUna.\n\n\n\nDue.  \n\nTre.\n\n';
  assert.equal(replaceBlocks(md, 2, 3, 'X.'), '\n# T\nUna.\n\n\n\nX.\n\nTre.\n\n');
  assert.equal(replaceBlocks(md, 2, 3, ''), '\n# T\nUna.\n\n\n\nTre.\n\n');
  assert.equal(replaceBlocks(md, 0, 1, 'P.'), '\nP.\n\nUna.\n\n\n\nDue.  \n\nTre.\n\n', 'a paragraph in place of a heading does not run into the next');
  assert.equal(replaceBlocks(md, 4, 4, 'Q.'), '\n# T\nUna.\n\n\n\nDue.  \n\nTre.\n\nQ.\n\n');
  assert.equal(replaceBlocks(md, 1, 2, ':::remark\nAperta.'), null);
  assert.deepEqual(diffRuns(['a', 'b', 'c'], ['a', 'c', 'd']), [{ a0: 1, a1: 2, b0: 1, b1: 1 }, { a0: 3, a1: 3, b0: 2, b1: 3 }]);
});
