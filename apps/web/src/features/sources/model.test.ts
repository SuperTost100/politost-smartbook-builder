import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Resource, ResourceLink, RunSummary, SourceState } from '@smartbuilder/domain';
import { causeOf, goesWithFile, hasText, linkPlace, linkView, modelsPhrase, numberRuns, inBrackets, pagesPhrase, pageState, readingStarted, runState, isMail, pageNumber, fileLine, failedReasons, groupFiles, groupLine, leftToSettle, linkCounts, nextStep, onward, programWaits, readLine, rowsOf, skippedText, totals, unreadSentences } from './model.ts';

test('a page shows what happened to it, a reading first', () => {
  assert.equal(pageState({ quality: 'good', transcribed: false, reading: null }), 'read');
  assert.equal(pageState({ quality: 'garbled', transcribed: false, reading: null }), 'garbled');
  assert.equal(pageState({ quality: 'empty', transcribed: false, reading: null }), 'image');
  assert.equal(pageState({ quality: 'empty', transcribed: true, reading: null }), 'ai');
  assert.equal(pageState({ quality: 'garbled', transcribed: false, reading: { state: 'queued', error: null, retryAt: null } }), 'reading');
  assert.equal(pageState({ quality: 'garbled', transcribed: true, reading: { state: 'failed', error: 'x', retryAt: null } }), 'failed');
});

test('a page whose reading with AI failed keeps the text it had', () => {
  const failed = { state: 'failed' as const, error: 'x', retryAt: null };
  assert.equal(hasText({ quality: 'good', transcribed: false }), true, 'its text layer');
  assert.equal(pageState({ quality: 'good', transcribed: false, reading: failed }), 'failed', 'and it still shows the failure');
  assert.equal(hasText({ quality: 'garbled', transcribed: true }), true, 'an earlier transcript');
  assert.equal(hasText({ quality: 'garbled', transcribed: false }), false);
  assert.equal(hasText({ quality: 'empty', transcribed: false }), false);
});

test('page numbers read as ranges from three in a row', () => {
  assert.equal(numberRuns([2, 7, 10, 11, 15, 16, 17, 18, 19, 20, 21]), '2, 7, 10, 11, 15 to 21');
  assert.equal(numberRuns([]), '');
  assert.equal(inBrackets([2, 6, 7, 8]), ' (2, 6 to 8)');
  assert.equal(inBrackets(Array.from({ length: 13 }, (_, i) => i * 2 + 1)), '', 'a list nobody would read is left out');
});

test('the read button counts slides and pages apart', () => {
  assert.equal(pagesPhrase([{ slides: true, n: 15 }]), '15 slides');
  assert.equal(pagesPhrase([{ slides: true, n: 1 }, { slides: false, n: 4 }]), '1 slide and 4 pages');
});

test('a link shows a tick box until reading starts, then its state', () => {
  const link = (state: ResourceLink['state'], ticked: boolean) => ({ state, ticked }) as ResourceLink;
  assert.equal(linkView(link('found', false), false), 'choose');
  assert.equal(linkView(link('found', false), true), 'not-chosen');
  assert.equal(linkView(link('found', true), true), 'choose');
  assert.equal(linkView(link('blocked', true), true), 'blocked');
  assert.equal(linkView(link('dead', false), true), 'left-out');
  assert.equal(readingStarted([link('found', true), link('unreadable', true)]), false);
  assert.equal(readingStarted([link('found', true), link('read', true)]), true);
});

test('the cause of a link problem leaves out the advice after it', () => {
  assert.equal(causeOf('The site answered without a page (status 202), which is how some sites turn away automated readers. Open the page in your browser, save it as PDF and add the file to this link.'),
    'The site answered without a page (status 202), which is how some sites turn away automated readers.');
  assert.equal(causeOf('The page no longer exists (error 404). The Internet Archive has a copy from 11 February 2023, which the builder reads only if you accept it.'), 'The page no longer exists (error 404).');
  assert.equal(causeOf('No sentence end'), 'No sentence end');
});

test('a link whose words are its own address reads as printed, not as hidden behind words', () => {
  const l = (anchor: string | null, origin: ResourceLink['origin']) => ({ anchor, origin }) as ResourceLink;
  assert.equal(linkPlace(l('https://it.wikipedia.org/wiki/Circuito_RC', 'annotation'), 'slide'), 'Printed on the slide');
  assert.equal(linkPlace(l(' www.example.com/notes ', 'annotation'), 'page'), 'Printed on the page');
  assert.equal(linkPlace(l('vedi la pagina', 'annotation'), 'slide'), 'Behind the words "vedi la pagina"');
  assert.equal(linkPlace(l(null, 'text'), 'slide'), 'Printed on the slide');
  assert.equal(linkPlace(l(null, 'annotation'), 'slide'), 'A link on the slide');
});

test('the models a button sends to include the fallback that answers when the first model cannot', () => {
  assert.equal(modelsPhrase([{ primary: 'Codex (GPT-6-Luna)', fallback: 'Antigravity (Gemini 3.8 Flash)' }]), 'Codex (GPT-6-Luna), or Antigravity (Gemini 3.8 Flash) when it cannot answer');
  assert.equal(modelsPhrase([{ primary: 'Codex (A)', fallback: 'Claude (C)' }, { primary: 'Codex (B)', fallback: 'Claude (C)' }]), 'Codex (A) and Codex (B), or Claude (C) when they cannot answer');
  assert.equal(modelsPhrase([{ primary: 'Codex (A)', fallback: null }, { primary: 'Codex (A)', fallback: 'Codex (A)' }]), 'Codex (A)', 'no fallback, or one that is already named');
  assert.equal(modelsPhrase([{ primary: null, fallback: null }]), '');
});

test('Sources says what an unfinished Map topics run is doing, and why it waits', () => {
  const run = (status: RunSummary['status'], waiting: RunSummary['waiting'] = null) => ({ status, waiting }) as RunSummary;
  assert.deepEqual(runState('Map topics', run('running')), { title: 'Map topics is running.', moving: true });
  const author = { taskId: 't', kind: 'author', reason: 'Antigravity CLI is not installed.', action: 'Install the CLI or pick another model in Connections, then press Continue.', retryAt: null } as const;
  assert.deepEqual(runState('Map topics', run('waiting', author)), { title: 'Map topics is waiting for you.', detail: 'Antigravity CLI is not installed. Install the CLI or pick another model in Connections, then press Continue.', moving: false });
  assert.deepEqual(runState('Map topics', run('paused')), { title: 'Map topics is paused.', moving: false });
  assert.deepEqual(runState('Map topics', run('pausing')), { title: 'Map topics is pausing.', detail: 'The tasks under way finish first.', moving: true });
  assert.deepEqual(runState('Map topics', run('cancelling')), { title: 'Map topics is stopping.', moving: false });
});

test('deleting a file names the sources read from its links that go with it', () => {
  const links = [
    { resourceId: 'deck', childId: 'wiki' }, { resourceId: 'deck', childId: 'saved' }, { resourceId: 'deck', childId: null },
    { resourceId: 'deck', childId: 'shared' }, { resourceId: 'other', childId: 'shared' }, { resourceId: 'deck', childId: 'mine' },
  ];
  const resources = [
    { id: 'wiki', fromLink: true }, { id: 'saved', fromLink: true }, { id: 'shared', fromLink: true }, { id: 'mine', fromLink: false }, { id: 'deck', fromLink: false },
  ];
  // Another file's link still uses "shared", and the author added "mine" himself: both stay.
  assert.deepEqual(goesWithFile('deck', links, resources).map((r) => r.id), ['wiki', 'saved']);
  assert.deepEqual(goesWithFile('other', links, resources), []);
});

test('a run waiting for a provider\'s limit does not wait for the author', () => {
  const quota = { taskId: 't', reason: 'Claude reached its limit.', action: '', kind: 'quota' as const, retryAt: null };
  assert.deepEqual(runState('The review', { status: 'waiting', waiting: quota }), { title: 'The review is waiting for quota.', detail: 'Claude reached its limit.', moving: false });
});

test('a mail address is told from a page', () => {
  assert.equal(isMail({ address: 'mailto:docente@example.org' }), true);
  assert.equal(isMail({ address: 'https://example.org/mailto:x' }), false);
  assert.equal(isMail({ address: null }), false);
});

test('a page is numbered by its printed label only when that is a number', () => {
  assert.equal(pageNumber('xii', 12), 'xii');
  assert.equal(pageNumber('104', 3), '104');
  assert.equal(pageNumber('Filtri del primo ordine', 1), '1');
  assert.equal(pageNumber(undefined, 2), '2');
});

// ---------- The first view ----------

const res = (id: string, over: Partial<Resource> = {}) => ({ id, kind: 'pdf', role: 'theory', filename: `${id}.pdf`, status: 'ready', included: true, slides: false, ...over }) as Resource;
const noLinks = { total: 0, read: 0, reading: 0, toOpen: 0, choice: 0, failed: 0, notChosen: 0 };
const st = (id: string, over: Partial<SourceState> = {}): SourceState => ({ resourceId: id, pages: 10, read: 10, reading: 0, image: [], garbled: [], failed: [], leftOut: [], links: noLinks, needsYou: false, ...over });
const failedPage = (idx: number, error: string | null = 'Faint scan.') => ({ idx, label: String(idx + 1), error, retryAt: null });

test('a source added after the counts were read still has a row, with nothing read', () => {
  const rows = rowsOf([res('a'), res('new')], [st('a')]);
  assert.deepEqual(rows.map((x) => [x.r.id, x.s.pages, x.s.needsYou]), [['a', 10, false], ['new', 0, false]]);
});

test('the totals count the files of the book, and the pages of a linked page only where it needs the author', () => {
  const files = rowsOf([res('a'), res('b'), res('out', { included: false })], [
    st('a', { pages: 64, read: 52, image: [1, 2], garbled: [3], links: { ...noLinks, total: 5, read: 3, notChosen: 2 } }),
    st('b', { pages: 8, read: 5, failed: [failedPage(0), failedPage(1), failedPage(2)], leftOut: [7] }),
    st('out', { pages: 100, read: 0, image: [1] }),
  ]);
  const child = rowsOf([res('linked', { fromLink: true, linkedFrom: { linkId: 'l', resourceId: 'a', page: 3 } })], [st('linked', { pages: 20, read: 19, image: [4] })]);
  const t = totals(files, [...files, ...child]);
  assert.equal(t.files, 2);
  assert.equal(t.pages, 72);
  assert.deepEqual(t.read, { pages: 57, files: 2 });
  assert.deepEqual(t.unread, { pages: 4, files: 2 }, 'the linked page counts, the file left out does not');
  assert.deepEqual(t.failed, { pages: 3, files: 1 });
  assert.equal(t.leftOut, 1);
  assert.equal(t.excluded, 1);
  assert.equal(linkCounts(t.links), '3 read, 2 not chosen');
});

test('the summary line says what was read, what could not be and what waits', () => {
  const files = rowsOf([res('deck', { slides: true })], [st('deck', { pages: 27, read: 26, links: { ...noLinks, total: 5, read: 3, failed: 2, choice: 1 } })]);
  assert.equal(readLine(totals(files, files), files), '26 of 27 slides read. 3 of 5 links read, 2 could not be read. 1 document waits for your choice.');
});

test('the files are grouped by role, and the ones left out of the book sit apart', () => {
  const rows = rowsOf([res('e', { role: 'exams' }), res('t'), res('x', { included: false }), res('n', { inBook: false })], [st('e'), st('t'), st('x'), st('n')]);
  assert.deepEqual(groupFiles(rows).map((g) => [g.key, g.rows.map((x) => x.r.id)]), [['theory', ['t']], ['exams', ['e']], ['left-out', ['x', 'n']]]);
});

test('a group and a file say in a few words where they stand', () => {
  const read = rowsOf([res('a'), res('b')], [st('a'), st('b')]);
  assert.equal(groupLine(read), '2 files, 20 pages, all read');
  const needs = rowsOf([res('a'), res('b')], [st('a', { needsYou: true }), st('b')]);
  assert.equal(groupLine(needs), '2 files, 20 pages, 1 needs you');
  const left = rowsOf([res('a')], [st('a', { read: 7, leftOut: [1, 2, 3] })]);
  assert.equal(groupLine(left), '1 file, 10 pages, 3 pages not read');
  assert.equal(fileLine(left[0]), '10 pages, 3 left out');
  assert.equal(fileLine(rowsOf([res('a')], [st('a', { pages: 64, read: 52, image: [1], garbled: [2] })])[0]), '64 pages, 2 need AI reading');
  assert.equal(fileLine(rowsOf([res('a', { status: 'extracting' })], [])[0]), 'reading the text on this computer');
});

test('what is wrong with the unread pages is said once, in plain words, with the page numbers', () => {
  const [row] = rowsOf([res('d', { slides: true })], [st('d', { pages: 27, read: 12, image: [1, 5, 6, 7], garbled: [0] })]);
  assert.deepEqual(unreadSentences(row), [
    '4 slides have no text (2, 6 to 8): they are images, tables or charts.',
    '1 slide has garbled text (1), because the PDF stores the letters wrongly.',
    'The other 12 slides are read.',
  ]);
});

test('one reason why pages failed is said once, different reasons name their page', () => {
  assert.deepEqual(failedReasons(st('a', { failed: [failedPage(0), failedPage(1)] }), 'page'), ['Faint scan.']);
  assert.deepEqual(failedReasons(st('a', { failed: [failedPage(0), failedPage(1, 'Usage limit reached.')] }), 'page'), ['Page 1: Faint scan.', 'Page 2: Usage limit reached.']);
  assert.deepEqual(leftToSettle(st('a', { image: [4], garbled: [2], failed: [failedPage(3)] })), [2, 3, 4]);
});

test('before the first map, unread pages come first; after it, the next action leads on', () => {
  const x = { files: 2, included: 2, extracting: 0, reading: 0, unread: 0, topics: false, outdated: false, mapRun: null } as const;
  assert.equal(nextStep({ ...x, files: 0, included: 0 }), 'empty');
  assert.equal(nextStep({ ...x, included: 0 }), 'left-out');
  assert.equal(nextStep({ ...x, extracting: 1, unread: 3 }), 'extracting');
  assert.equal(nextStep({ ...x, reading: 2, unread: 3 }), 'reading');
  assert.equal(nextStep({ ...x, unread: 3 }), 'unread');
  assert.equal(nextStep(x), 'map');
  assert.equal(nextStep({ ...x, mapRun: 'waiting' }), 'mapping');
  assert.equal(nextStep({ ...x, mapRun: 'cancelled', topics: true }), 'failed');
  assert.equal(nextStep({ ...x, mapRun: 'completed', topics: true, unread: 3, reading: 1 }), 'mapped', 'files that still need the author do not hold the book back');
  assert.equal(nextStep({ ...x, mapRun: 'completed', topics: true, outdated: true }), 'outdated');
  assert.equal(nextStep({ ...x, mapRun: 'completed' }), 'map', 'a map that found nothing is offered again');
});

test('a mapped book goes on to the step it stands at', () => {
  assert.deepEqual(onward('outline'), { step: 3, name: 'Outline', path: 'outline' });
  assert.deepEqual(onward('sources'), { step: 3, name: 'Outline', path: 'outline' });
  assert.deepEqual(onward('review'), { step: 5, name: 'Review', path: 'review' });
  assert.deepEqual(onward(undefined).path, 'outline');
});

test('a program saved with the new book and never read is read by Map topics', () => {
  const p = { status: 'idle', parsedAt: null, items: [], text: 'Programma', url: null };
  assert.equal(programWaits(p), true);
  assert.equal(programWaits({ ...p, text: '  ', url: 'https://example.org' }), true);
  assert.equal(programWaits({ ...p, status: 'ready' }), false);
  assert.equal(programWaits({ ...p, parsedAt: '2026-01-01T00:00:00Z' }), false);
  assert.equal(programWaits({ ...p, text: '' }), false);
  assert.equal(programWaits(null), false);
});

test('files of a kind that is not read are named, up to five', () => {
  assert.equal(skippedText(['foto.png']), 'Skipped 1 file: foto.png. Only PDF, DOCX, PPTX and Markdown are read.');
  assert.equal(skippedText(['a', 'b', 'c', 'd', 'e', 'f', 'g']), 'Skipped 7 files: a, b, c, d, e and 2 more. Only PDF, DOCX, PPTX and Markdown are read.');
});
