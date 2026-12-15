import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ResourceLink } from '@smartbuilder/domain';
import { causeOf, linkView, numberRuns, pagesPhrase, pageState, readingStarted } from './model.ts';

test('a page shows what happened to it, a reading first', () => {
  assert.equal(pageState({ quality: 'good', transcribed: false, reading: null }), 'read');
  assert.equal(pageState({ quality: 'garbled', transcribed: false, reading: null }), 'garbled');
  assert.equal(pageState({ quality: 'empty', transcribed: false, reading: null }), 'image');
  assert.equal(pageState({ quality: 'empty', transcribed: true, reading: null }), 'ai');
  assert.equal(pageState({ quality: 'garbled', transcribed: false, reading: { state: 'queued', error: null, retryAt: null } }), 'reading');
  assert.equal(pageState({ quality: 'garbled', transcribed: true, reading: { state: 'failed', error: 'x', retryAt: null } }), 'failed');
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
