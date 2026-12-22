import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ResourceLink, RunSummary } from '@smartbuilder/domain';
import { causeOf, goesWithFile, hasText, linkPlace, linkView, modelsPhrase, numberRuns, pagesPhrase, pageState, readingStarted, runState, isMail, pageNumber, beforeMapTopics } from './model.ts';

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
  const author = { taskId: 't', kind: 'author', reason: 'Antigravity CLI is not installed.', action: 'Install the CLI or pick another model in Settings, then press Continue.', retryAt: null } as const;
  assert.deepEqual(runState('Map topics', run('waiting', author)), { title: 'Map topics is waiting for you.', detail: 'Antigravity CLI is not installed. Install the CLI or pick another model in Settings, then press Continue.', moving: false });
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

test('what Map topics waits for names only what is unread', () => {
  assert.equal(beforeMapTopics([], 2), 'every ticked link is read or unticked');
  assert.equal(beforeMapTopics([{ slides: true }], 0), 'every slide is read');
  assert.equal(beforeMapTopics([{ slides: true }, { slides: false }], 1), 'every slide and page is read and every ticked link is read or unticked');
});
