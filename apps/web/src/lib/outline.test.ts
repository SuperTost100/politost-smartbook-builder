import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Outline, OutlineSection, RemovedOutlineNode, Resource, Topic } from '@smartbuilder/domain';
import { cannotSave, chapterMeta, comesBackWith, mergeSections, putBack, putBackRemoved, removeSections, sectionSources, sourceStanding } from './outline.ts';

const sec = (id: string, topicIds: string[] = [], over: Partial<OutlineSection> = {}): OutlineSection => ({ id, title: id, objectives: [], topicIds, depth: 'standard', subsections: [], programItems: [], role: 'content', ...over });
const ch = (id: string, sections: OutlineSection[]) => ({ id, slug: id, title: id, objectives: [], prerequisites: [], sections });
const book = (...chapters: Outline['chapters']): Outline => ({ chapters, exclusions: [], programExclusions: [], notation: '' });
const topic = (id: string, ...sources: [string, number, number][]) => ({ id, name: id, sources: sources.map(([resourceId, pageFrom, pageTo]) => ({ resourceId, pageFrom, pageTo })) }) as unknown as Topic;
const file = (id: string) => ({ id, filename: `${id}.pdf` }) as Resource;
const ids = (o: Outline) => o.chapters.map((c) => `${c.id}:${c.sections.map((s) => s.id).join(',')}`);

test('a section needs a choice when no source of the book covers it, unless outside material is allowed', () => {
  const o = book(ch('c1', [sec('a', ['t1']), sec('b', ['t2']), sec('g', [], { role: 'exam-guide' })]), ch('c2', [sec('c'), sec('d', [], { outside: true })]));
  const topics = [topic('t1', ['r1', 0, 1]), topic('t2', ['out', 0, 1])];
  const st = sourceStanding(o, topics, new Set(['r1']), false);
  assert.deepEqual([[...st.covered], [...st.open], st.total], [['a', 'g'], ['b', 'c'], 5]);
  assert.equal(sourceStanding(o, topics, new Set(['r1']), true).open.size, 0);
  assert.equal(chapterMeta(o.chapters[0], st), '3 sections, 1 without source material');
  assert.equal(chapterMeta(o.chapters[1], st), '2 sections, no source material');
  assert.equal(chapterMeta(ch('c3', [sec('d', [], { outside: true })]), st), '1 section, on outside material');
  assert.equal(chapterMeta(ch('c4', [sec('a')]), st), '1 section, with source material');
});

test('the pages of a section join where its topics touch, file by file', () => {
  const topics = new Map([topic('t1', ['r1', 0, 2], ['r2', 4, 4]), topic('t2', ['r1', 3, 5], ['r1', 9, 9])].map((t) => [t.id, t]));
  const got = sectionSources(sec('a', ['t2', 't1', 'gone']), topics, [file('r1'), file('r2')]);
  assert.deepEqual(got.map((s) => [s.resource.id, s.from, s.to]), [['r1', 0, 5], ['r1', 9, 9], ['r2', 4, 4]]);
});

test('a removal can be undone after other edits, and a chapter left with only its exam guide goes too', () => {
  const before = book(ch('c1', [sec('a'), sec('b'), sec('c')]), ch('c2', [sec('d'), sec('g', [], { role: 'exam-guide' })]), ch('c3', [sec('e')]));
  const removed = removeSections(before, new Set(['b', 'd']));
  assert.deepEqual(ids(removed), ['c1:a,c', 'c3:e']);
  const edited = { ...removed, chapters: removed.chapters.map((c) => (c.id === 'c1' ? { ...c, title: 'Nuovo', sections: [...c.sections, sec('z')] } : c)) };
  const back = putBack(edited, before, removed);
  assert.deepEqual(ids(back), ['c1:a,b,c,z', 'c2:d,g', 'c3:e']);
  assert.equal(back.chapters[0].title, 'Nuovo');
});

test('a section that left goes back beside its old neighbours, before the exam guide, and brings its chapter when that left too', () => {
  const gone = (chapter: string, section: OutlineSection | null, earlier: string[] = [], chapterIndex = 0): RemovedOutlineNode => ({
    nodeId: section?.id ?? chapter, kind: section ? 'section' : 'chapter-intro', title: '', number: '', versions: 1, questions: 0, section, chapter: ch(chapter, []), chapterIndex, earlier,
  });
  const now = { ...book(ch('c1', [sec('a'), sec('d'), sec('g', [], { role: 'exam-guide' })])), programExclusions: [{ item: 'p1', reason: 'x' }, { item: 'p2', reason: 'x' }] };
  assert.deepEqual(ids(putBackRemoved(now, gone('c1', sec('c'), ['b', 'a']))), ['c1:a,c,d,g'], 'b is gone, so it follows a');
  assert.deepEqual(ids(putBackRemoved(now, gone('c1', sec('z'), ['d', 'a']))), ['c1:a,d,z,g']);
  assert.deepEqual(ids(putBackRemoved(now, gone('c1', sec('z'), ['g', 'd']))), ['c1:a,d,z,g'], 'the guide stays last');
  assert.deepEqual(putBackRemoved(now, gone('c1', sec('c', [], { programItems: ['p1'] }))).programExclusions.map((e) => e.item), ['p2']);
  const back = putBackRemoved({ ...now, chapters: [{ ...now.chapters[0], slug: 'c0' }] }, gone('c0', sec('x')));
  assert.deepEqual([ids(back), back.chapters.map((c) => c.slug)], [['c0:x', 'c1:a,d,g'], ['c0-2', 'c0']]);
  assert.deepEqual(ids(putBackRemoved(now, gone('c2', null, [], 5))), ['c1:a,d,g', 'c2:']);
  assert.equal(putBackRemoved(now, gone('c1', sec('a'))), now, 'one that is there already changes nothing');
  const list = [gone('c1', sec('c'), ['b', 'a']), gone('c2', null, [], 5), gone('c2', sec('x'), [], 5), gone('c2', sec('y'), ['x'], 5)];
  assert.deepEqual(list.map((n) => ids(comesBackWith(n, list).reduce(putBackRemoved, now))[1] ?? null), [null, 'c2:x,y', 'c2:x', 'c2:y'], 'a chapter brings its removed sections');
});

test('merging keeps the outside material the author allowed', () => {
  assert.equal(mergeSections([sec('a'), sec('b', [], { outside: true })], 1, 0)[0].outside, true);
  assert.equal('outside' in mergeSections([sec('a'), sec('b')], 1, 0)[0], false);
});

test('an outline with a missing or repeated short name is not sent', () => {
  assert.equal(cannotSave(book(ch('c1', []), ch('c2', []))), null);
  assert.match(cannotSave(book({ ...ch('c1', []), slug: '' }))!, /Chapter 1 has no short name/);
  assert.match(cannotSave(book(ch('c1', []), { ...ch('c2', []), slug: 'c1' }))!, /Two chapters/);
});
