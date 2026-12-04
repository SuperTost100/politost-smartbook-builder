import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReviewIssue } from '@smartbuilder/domain';
import { quoteState, type MappedBlock } from './blocks.ts';

const blocks = (...texts: string[]): MappedBlock[] => texts.map((source, index) => ({ index, kind: 'paragraph', source, compiled: null }));
const issue = (quote: string) => ({ quote } as ReviewIssue);
const SENTENCE = 'Nella sezione [Il circuito RC nel dominio del tempo](ref:section/s1) il circuito RC è stato studiato nel tempo, con la costante $\\tau = RC$ come scala del transitorio.';

test('a quote still in the text has no note, one changed inside its block or gone from the section has one', () => {
  // Release check of 0.7.1-alpha: an edit inside the quoted sentence kept the issue on its block, with no word that the quote
  // was no longer in the text, because the block is found by the start of the quote.
  assert.equal(quoteState(issue(SENTENCE), blocks('Prima.', `${SENTENCE} Altro.`)), null);
  assert.equal(quoteState(issue(SENTENCE.replace(/\s+/g, '  ')), blocks(`${SENTENCE}`)), null, 'spaces do not count');
  assert.equal(quoteState(issue(SENTENCE), blocks('Prima.', SENTENCE.replace('è stato studiato', 'venne analizzato'))), 'changed');
  assert.equal(quoteState(issue(SENTENCE), blocks('Prima.', 'Tutt’altro testo.')), 'gone');
  assert.equal(quoteState(issue(''), blocks('Prima.')), null, 'an issue on the section as a whole quotes nothing');
});
