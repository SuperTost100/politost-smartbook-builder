import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookPoints, ChapterEntry } from '@smartbuilder/domain';
import { nextStep, type NextInput } from './next.ts';
import { madeBy, when } from './words.ts';

const section = (id: string, more: Partial<ChapterEntry['sections'][number]> = {}) => ({ sectionId: id, title: id, drafted: true, proposal: false, openIssues: 0, ...more });
const chapters: ChapterEntry[] = [
  { chapterId: 'c1', number: 1, title: 'Uno', hasIntro: true, hasText: true, sections: [section('s1'), section('s2')] },
  { chapterId: 'c2', number: 2, title: 'Due', hasIntro: false, hasText: true, sections: [section('s3'), section('s4')] },
];
const points: BookPoints = {
  gate: null, toAnswer: 0, beingFixed: 0, groups: [], rewrites: 0, sources: 0, sectionsWithoutSource: 0, garbledQuestions: 0, textChanged: null,
  lastExport: { id: 'e1', createdAt: '2026-12-04T10:00:00Z', approved: true }, changedSinceExport: 0,
};
const clear = { nodeId: 's1', name: '1.1', written: true, findings: 0, locked: 0, changes: 0, rewrite: false };
const base: NextInput = { chapters, counts: { resources: 1, sections: 4, drafted: 4, questions: 9, openIssues: 0 }, points, job: null, section: clear, now: new Date(2026, 11, 31, 9) };
const step = (more: Partial<NextInput>) => nextStep({ ...base, ...more });
const target = (more: Partial<NextInput>) => { const a = step(more).action; return a && ('to' in a ? a.to : a.do); };

test('the approval of chapter 1 comes before everything else and says how long it has waited and what it holds up', () => {
  const gate = { kind: 'chapter' as const, runId: 'r1', taskId: 't1', chapterId: 'c1', chapterNumber: 1, reason: '', since: new Date(2026, 11, 30, 23, 40).toISOString() };
  const s = step({ points: { ...points, gate, toAnswer: 3 }, job: { title: 'Writing the book', runId: 'r1', moving: false }, section: { ...clear, findings: 3 } });
  assert.equal(s.kind, 'gate');
  assert.equal(`${s.lead} ${s.text}`, 'Chapter 1 is written and waits for your approval. It has waited since yesterday at 23:40. The other chapter, with 2 sections, is not written until you approve it.');
  assert.deepEqual(s.action, { label: 'Approve chapter 1 and write the rest', do: 'approve' });
  // The approval of an outline belongs to its own step.
  assert.equal(step({ points: { ...points, gate: { ...gate, kind: 'outline' } } }).kind, 'clear');
});

test('a rewrite that waits, then the job, then what is open in the section', () => {
  const job = { title: 'Fixing 39 findings', runId: 'r9', moving: true };
  assert.equal(target({ job, section: { ...clear, rewrite: true, findings: 2 } }), 'apply');
  const locked = step({ job, section: { ...clear, locked: 2, findings: 1 } });
  assert.equal(`${locked.lead} ${locked.text}`, 'The AI is working: fixing 39 findings. 2 passages of this section are locked until the job is done with them. You can read and edit the rest.');
  assert.equal(target({ job }), 'run/r9');
  assert.equal(step({ job, section: { ...clear, written: false, job: 'queued' } }).text, 'This section is in the queue.');
  assert.equal(step({ job: { ...job, moving: false }, section: { ...clear, written: false, job: 'queued' } }).text, 'This section waits with the job.');
  assert.equal(target({ section: { ...clear, written: false } }), 'write');
  assert.equal(step({ points: { ...points, toAnswer: 20 }, section: { ...clear, findings: 3, changes: 1 } }).lead, '3 findings are open in this section, 20 in the whole book.');
});

test('with nothing open in the section the block names what the book needs next', () => {
  assert.equal(target({ counts: { ...base.counts, drafted: 3 }, chapters: [chapters[0], { ...chapters[1], sections: [section('s3'), section('s4', { drafted: false })] }] }), 'manuscript/s4');
  assert.equal(target({ chapters: [chapters[0], { ...chapters[1], sections: [section('s3', { proposal: true }), section('s4')] }] }), 'manuscript/s3');
  assert.equal(target({ points: { ...points, toAnswer: 1, changedSinceExport: 2, garbledQuestions: 5 } }), 'review');
  assert.equal(target({ points: { ...points, changedSinceExport: 2, garbledQuestions: 5 } }), 'export');
  assert.equal(target({ points: { ...points, garbledQuestions: 5 } }), 'practice?need=garbled');
  assert.equal(target({ points: { ...points, outlineChanged: true, garbledQuestions: 5 } }), 'outline', 'not all six steps are done while the changed outline waits');
  assert.equal(target({}), undefined);
  // The change stays marked, and the next action is still the book's.
  const changed = step({ section: { ...clear, changes: 1 }, points: { ...points, changedSinceExport: 1 } });
  assert.deepEqual([changed.kind, changed.more], ['changes', 'Next: step 6, Export. The book changed in 1 place since the last export.']);
  // A draft for proofreading is not the export of step 6, also when nothing counts as changed since.
  const draft = { ...points.lastExport!, approved: false };
  assert.equal(target({ points: { ...points, lastExport: draft, lastFinalExport: null } }), 'export');
  assert.equal(target({ points: { ...points, lastExport: draft } }), 'export');
  assert.equal(target({ points: { ...points, lastExport: draft, lastFinalExport: '2026-12-03T10:00:00Z' } }), undefined);
  // A service that does not send the points yet.
  assert.equal(target({ points: undefined, counts: { ...base.counts, openIssues: 4 } }), 'review');
});

test('a version says when it was made and by whom', () => {
  const now = new Date(2026, 11, 31, 0, 30);
  assert.equal(when(new Date(2026, 11, 31, 0, 5).toISOString(), now), 'today at 00:05');
  assert.equal(when(new Date(2026, 11, 30, 23, 40).toISOString(), now), 'yesterday at 23:40');
  assert.equal(when(new Date(2026, 11, 1, 8).toISOString(), now), '1 Dec 2026');
  const by = (origin: 'ai' | 'human' | 'repair', model: string | null, parentRevId: string | null, restoredFromId: string | null = null) => madeBy({ origin, model, parentRevId, restoredFromId });
  assert.deepEqual([by('ai', 'm', null), by('ai', 'm', 'a'), by('repair', 'm', 'a'), by('repair', null, 'a'), by('human', null, 'a'), by('human', null, 'a', 'b')],
    ['written by AI', 'changed by AI', 'changed by AI', 'changed by the builder', 'edited by you', 'restored by you']);
});
