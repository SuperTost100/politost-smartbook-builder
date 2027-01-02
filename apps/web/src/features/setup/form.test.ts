import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookOptions, CourseProgram } from '@smartbuilder/domain';
import {
  EMPTY_PROGRAM, adoptProgram, changedFields, changedLines, compareStored, draftFrom, fillDraft, lineSummary, problemsOf, programAsText, programClash, programDraftOf, programEdits, programSummary, takeParts,
  setupValues, shown, splitAuthors, valuesOf, wholeNumberIn, withFields, withKeys, withoutFields, type SetupValues,
} from './form.ts';

test('a number field takes whole numbers in its range and refuses the rest', () => {
  assert.equal(wholeNumberIn('3', 1, 5), 3);
  assert.equal(wholeNumberIn('1', 1, 5), 1);
  assert.equal(wholeNumberIn('5', 1, 5), 5);
  for (const text of ['', ' ', '2.5', '2,5', '0', '6', '-1', 'tre', '1e1']) assert.equal(wholeNumberIn(text, 1, 5), null, JSON.stringify(text));
});

const options = { outsideMaterial: false, ide: true, labLanguage: 'python', graphs: true, figures: true, firstChapterGate: true, outlineGate: true, exercisesPerTopic: 3, exercisesPerHotTopic: 6, chapterScope: [], offProgram: 'delete', noClaudeFallback: false, selfCheck: true, studentCheck: true, reviewSamples: 2, figurePolicy: 'helpful', circuitSymbols: 'american' } satisfies BookOptions;
const book: SetupValues = { title: 'Analisi 1', subject: 'Analisi', slug: 'analisi-1', authors: ['A'], language: 'it', audience: 'Primo anno', goals: 'Esame', options };

test('a form sends only what the author changed in it', () => {
  assert.deepEqual(changedFields(book, book), {});
  assert.deepEqual(changedFields(book, { ...book, audience: 'Primo anno TEST' }), { audience: 'Primo anno TEST' });
  assert.deepEqual(changedFields(book, { ...book, options: { ...options, reviewSamples: 3 } }), { options: { reviewSamples: 3 } });
  assert.deepEqual(changedFields(book, { ...book, authors: ['A', 'B'], options: { ...options, chapterScope: ['c1'] } }), { authors: ['A', 'B'], options: { chapterScope: ['c1'] } });
});

test('going back to an automatic area is sent as null, and an area left alone is not sent', () => {
  const pinned = { ...book, options: { ...options, subjectArea: 'physics' as const } };
  assert.deepEqual(changedFields(pinned, book), { options: { subjectArea: null } });
  assert.deepEqual(changedFields(book, pinned), { options: { subjectArea: 'physics' } });
  assert.deepEqual(changedFields(pinned, pinned), {});
});

test('authors are compared as the form saves them, so a stored name with a comma is not sent when the field is left alone', () => {
  const stored = splitAuthors(['Doe, Jane', 'Rossi'].join(', '));
  assert.deepEqual(stored, ['Doe', 'Jane', 'Rossi']);
  const loaded = { ...book, authors: stored };
  assert.deepEqual(changedFields(loaded, { ...loaded, authors: splitAuthors('Doe, Jane, Rossi') }), {});
  assert.deepEqual(splitAuthors(' Ada ;\nBea,, '), ['Ada', 'Bea']);
});

test('a field this form changed that was saved elsewhere since is stale; other fields saved elsewhere are refreshed', () => {
  const stored = { ...book, audience: 'Secondo tab', goals: 'Orale', options: { ...options, reviewSamples: 4 } };
  const patch = changedFields(book, { ...book, audience: 'Primo tab', title: 'Analisi I' });
  const { stale, refreshed } = compareStored(book, stored, patch);
  assert.deepEqual(stale, [{ key: 'audience', stored: 'Secondo tab', mine: 'Primo tab' }]);
  assert.deepEqual(refreshed.sort(), ['goals', 'options.reviewSamples']);
  assert.deepEqual(compareStored(book, book, patch), { stale: [], settled: [], refreshed: [] });
});

test('an option this form changed and another tab changed too is stale, and an area cleared elsewhere counts', () => {
  const pinned = { ...book, options: { ...options, subjectArea: 'physics' as const } };
  const patch = changedFields(pinned, { ...pinned, options: { ...options, subjectArea: 'chemistry' } });
  assert.deepEqual(compareStored(pinned, book, patch).stale, [{ key: 'options.subjectArea', stored: undefined, mine: 'chemistry' }]);
});

test('withFields takes only the named fields', () => {
  const stored = { ...book, audience: 'B', options: { ...options, ide: false } };
  const next = withFields(book, stored, ['options.ide']);
  assert.equal(next.audience, 'Primo anno');
  assert.equal(next.options.ide, false);
  assert.equal(book.options.ide, true, 'the base is not changed');
});

test('a field both tabs saved with the same value is no conflict, and it is not sent again', () => {
  const stored = { ...book, audience: 'identical again', options: { ...options, ide: false } };
  const patch = changedFields(book, { ...book, audience: 'identical again', goals: 'Orale', options: { ...options, ide: false } });
  const { stale, settled, refreshed } = compareStored(book, stored, patch);
  assert.deepEqual(stale, []);
  assert.deepEqual(settled.sort(), ['audience', 'options.ide']);
  assert.deepEqual(refreshed, []);
  assert.deepEqual(withoutFields(patch, settled), { goals: 'Orale' });
});

test('after a save the saved book is the baseline, so the next edit of the same field is no conflict', () => {
  const saved = { ...book, goals: 'Primo salvataggio' };
  const patch = changedFields(saved, { ...saved, goals: 'Secondo salvataggio' });
  assert.deepEqual(compareStored(saved, saved, patch).stale, []);
  // The baseline from before the save is what made the false conflict.
  assert.deepEqual(compareStored(book, saved, patch).stale.map((f) => f.key), ['goals']);
});

test('an area cleared to Automatic in both tabs is settled', () => {
  const pinned = { ...book, options: { ...options, subjectArea: 'physics' as const } };
  const patch = changedFields(pinned, book);
  assert.deepEqual(compareStored(pinned, book, patch).settled, ['options.subjectArea']);
  assert.deepEqual(withoutFields(patch, ['options.subjectArea']), {});
});

// A book saved before the two exam questions existed: it has neither.
const saved = setupValues({ ...book, options });

test('the exam answers are sent only when changed, and ticking then unticking leaves nothing to send', () => {
  assert.deepEqual(saved.options.examKinds, []);
  assert.deepEqual(changedFields(saved, valuesOf(draftFrom(saved))), {});
  const d = draftFrom(saved);
  const ticked = { ...d, options: { ...d.options, examKinds: ['oral' as const], examNotes: 'Un caso di studio' } };
  assert.deepEqual(changedFields(saved, valuesOf(ticked)), { options: { examKinds: ['oral'], examNotes: 'Un caso di studio' } });
  assert.deepEqual(changedLines(saved, ticked), ['exam']);
  // A stored list in another order is read in the order of the form, so it is not a change.
  assert.deepEqual(setupValues({ ...book, options: { ...options, examKinds: ['oral', 'exercises'] } }).options.examKinds, ['exercises', 'oral']);
});

test('a line is marked changed by its own fields, and a number that is not a number counts', () => {
  const d = draftFrom(saved);
  assert.deepEqual(changedLines(saved, d), []);
  assert.deepEqual(changedLines(saved, { ...d, title: ' Analisi 1 ' }), [], 'spaces around a title are not saved');
  assert.deepEqual(changedLines(saved, { ...d, subject: 'Fisica', slug: 'x', options: { ...d.options, outlineGate: false } }), ['subject', 'about', 'approvals']);
  assert.deepEqual(changedLines(saved, { ...d, numbers: { ...d.numbers, reviewSamples: '' } }), ['usage']);
});

test('what stops a save names the line and the control of each field', () => {
  const d = draftFrom(saved);
  assert.deepEqual(problemsOf(d), []);
  const bad = { ...d, title: ' ', slug: 'No Good', lang: 'other' as const, otherLang: 'f', numbers: { ...d.numbers, exercisesPerHotTopic: '31' } };
  assert.deepEqual(problemsOf(bad).map((p) => [p.line, p.control]), [['title', 'su-title'], ['language', 'su-lang-other'], ['about', 'su-slug'], ['practice', 'su-eph']]);
});

test('each line says its current values in plain words', () => {
  assert.equal(lineSummary('language', saved), 'Italian');
  assert.equal(lineSummary('area', { ...saved, subject: 'Elettronica', options: { ...saved.options, subjectArea: 'physics' } }), 'Physics');
  assert.equal(lineSummary('area', { ...saved, subject: 'Elettronica' }), 'Electronics, chosen automatically');
  assert.equal(lineSummary('exam', saved), 'Not filled in');
  assert.equal(lineSummary('exam', { ...saved, options: { ...saved.options, examKinds: ['exercises', 'quiz'] } }), 'Written with exercises, multiple choice');
  assert.equal(lineSummary('exam', { ...saved, options: { ...saved.options, examNotes: 'Solo orale' } }), 'Solo orale');
  assert.equal(lineSummary('about', saved), 'Authors: A. File name: analisi-1');
  assert.equal(lineSummary('readers', { ...saved, audience: '', goals: '' }), 'Not filled in');
  assert.equal(lineSummary('content', { ...saved, options: { ...saved.options, ide: false, figures: false, graphs: false } }), 'Your material only, no figures, no graphs, no code examples');
  assert.equal(lineSummary('practice', saved), '3 questions per topic, 6 per topic that exams ask often');
  assert.equal(lineSummary('approvals', saved), 'The outline and chapter 1 wait for you');
  assert.equal(lineSummary('approvals', { ...saved, options: { ...saved.options, outlineGate: false, firstChapterGate: false } }), 'Nothing waits for you');
  assert.equal(lineSummary('usage', { ...saved, options: { ...saved.options, noClaudeFallback: true, reviewSamples: 1 } }), 'Pause when Claude usage runs out, 1 reviewer read per chapter');
  assert.equal(shown('options.examKinds', ['oral', 'quiz']), 'Oral; Multiple choice');
  assert.equal(shown('options.examKinds', []), 'None');
});

test('filling the draft keeps what was typed after the form was sent', () => {
  const sent = valuesOf({ ...draftFrom(saved), title: 'Mio' });
  const typed = { ...draftFrom(saved), title: 'Mio', goals: 'Scritto durante la lettura' };
  const stored = { ...saved, audience: 'Altro tab', goals: 'Altro tab' };
  const filled = fillDraft(typed, stored, ['audience', 'goals'], sent);
  assert.equal(filled.audience, 'Altro tab');
  assert.equal(filled.goals, 'Scritto durante la lettura');
  assert.equal(fillDraft(typed, stored, ['goals']).goals, 'Altro tab', 'Reload takes the saved value');
  assert.equal(fillDraft(typed, { ...saved, options: { ...saved.options, reviewSamples: 4 } }, ['options.reviewSamples'], sent).numbers.reviewSamples, '4');
});

const program: CourseProgram = {
  projectId: 'p1', text: 'Programma', url: null, sourceText: '', status: 'ready', error: null, parsedAt: '2026-12-24T10:00:00Z', updatedAt: '2026-12-24T10:00:00Z',
  items: [{ key: 'derivate', title: 'Derivate', details: '', proofs: [] }], examFormat: { written: true, oral: false, proofs: 'some', summary: '' },
};

test('the course program line says how many items it has and when it was read', () => {
  const today = new Date('2026-12-31T10:00:00Z');
  assert.equal(programSummary(null), 'Not added');
  assert.equal(programSummary(program, today), '1 item, read on 24 Dec');
  assert.equal(programSummary(program, new Date('2027-01-02T10:00:00Z')), '1 item, read on 24 Dec 2026');
  assert.equal(programSummary({ ...program, status: 'idle' }, today), '1 item, text changed since they were read');
  assert.equal(programSummary({ ...program, status: 'idle', items: [], parsedAt: null }), 'Saved, not read yet');
  assert.equal(programSummary({ ...program, status: 'parsing' }), 'Being read');
  assert.equal(programSummary({ ...program, status: 'failed', items: [] }), 'Could not be read');
});

test('the program editor takes what the service sends, except in a part the author edited', () => {
  const first = programDraftOf(program);
  assert.deepEqual(programEdits(first, first), { input: false, items: false });
  const next = programDraftOf({ ...program, text: 'Nuovo programma', items: [] });
  assert.deepEqual(adoptProgram(first, first, next), next);
  const typed = { ...first, text: 'Il mio testo' };
  assert.deepEqual(adoptProgram(first, typed, next), { ...next, text: 'Il mio testo', url: '' });
  const edited = { ...first, rows: [{ ...first.rows[0], title: 'Derivate e differenziali' }] };
  assert.deepEqual(programEdits(first, edited), { input: false, items: true });
  assert.equal(adoptProgram(first, edited, next).rows[0].title, 'Derivate e differenziali');
  // What New book could not save is typed before the empty program arrives, and stays.
  assert.equal(adoptProgram(EMPTY_PROGRAM, { ...EMPTY_PROGRAM, text: 'Incollato' }, EMPTY_PROGRAM).text, 'Incollato');
});

test('a part edited here and saved elsewhere is a clash, and its base stays the version it was typed over', () => {
  const opened = { ...EMPTY_PROGRAM, text: 'Prima', rows: [{ rid: 'a', key: 'a', title: 'Limiti', details: '', proofs: [] }] };
  const typed = { ...opened, text: 'La mia' };
  const theirs = { ...opened, text: 'La loro', rows: [{ rid: 'b', key: 'b', title: 'Serie', details: '', proofs: ['Cauchy'] }] };
  // Before the other save arrives there is nothing to compare, and the base is what the tab opened.
  assert.deepEqual(programClash(opened, opened, typed), { input: false, items: false });
  const draft = adoptProgram(opened, typed, theirs);
  const base = adoptProgram(opened, typed, theirs, opened);
  assert.deepEqual([draft.text, base.text], ['La mia', 'Prima']);
  // The list was left alone, so it follows what is stored and raises nothing.
  assert.deepEqual([draft.rows, base.rows], [theirs.rows, theirs.rows]);
  assert.deepEqual(programClash(base, theirs, draft), { input: true, items: false });
  // Both wrote the same text: nothing to ask.
  assert.deepEqual(programClash(base, theirs, { ...draft, text: 'La loro' }), { input: false, items: false });
  // The other version taken, what was typed can be put back over it.
  const taken = takeParts(draft, theirs, { input: true, items: false });
  assert.deepEqual([taken.text, takeParts(taken, draft, { input: true, items: false }).text], ['La loro', 'La mia']);
  assert.equal(programAsText(theirs, { input: true, items: false }), 'Program text:\nLa loro\n\nCourse guide address: (none)');
  assert.match(programAsText(theirs, { input: false, items: true }), /1\. Serie\nProof asked: Cauchy\n\nExam: written\. Only the listed ones\./);
});

test('a new program row gets a key no saved item used', () => {
  const row = { rid: 'r', key: '', title: 'Derivate', details: '', proofs: [' x ', ''] };
  assert.deepEqual(withKeys([row], program.items), [{ key: 'derivate-2', title: 'Derivate', details: '', proofs: ['x'] }]);
});

test('a language saved elsewhere replaces the two language controls together, and only while they show what was sent', () => {
  const sent = (language: string) => ({ ...book, language });
  const typed = (lang: 'it' | 'en' | 'other', otherLang: string) => ({ ...draftFrom(book), lang, otherLang });
  const language = (d: ReturnType<typeof typed>) => valuesOf(d).language;
  // `de` was typed over the `fr` that was sent: both show as Other, and English saved elsewhere must not take its place.
  assert.equal(language(fillDraft(typed('other', 'de'), sent('en'), ['language'], sent('fr'))), 'de');
  // Other and `de` picked after `it` was sent: the text stays.
  assert.equal(language(fillDraft(typed('other', 'de'), sent('fr'), ['language'], sent('it'))), 'de');
  assert.equal(language(fillDraft(typed('other', 'fr'), sent('en'), ['language'], sent('fr'))), 'en');
  assert.equal(language(fillDraft(typed('it', ''), sent('de'), ['language'], sent('it'))), 'de');
  // Reload replaces whatever is there.
  assert.equal(language(fillDraft(typed('other', 'de'), sent('fr'), ['language'])), 'fr');
});

